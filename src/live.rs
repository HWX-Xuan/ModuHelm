//! Bounded in-memory live state for active jobs and harness runs.
//! Eliminates high-frequency SQLite full-row writes/reads during streaming,
//! terminal execution, RPC calls, and `/live` polling.
use super::*;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tokio::sync::Notify;

const MAX_ACTIVE_ENTRIES: usize = 512;

#[derive(Clone)]
pub struct JobLiveSnapshot {
    pub attempt: u64,
    pub state: String,
    pub partial: Value,
    pub progress: Value,
    pub revision: u64,
}

#[derive(Clone)]
pub struct RunLiveSnapshot {
    pub worker_epoch: String,
    pub active_job: String,
    pub current_model_call: String,
    pub state: String,
    pub event_seq: u64,
    pub cancel_requested: bool,
}

struct JobEntry {
    attempt: u64,
    state: String,
    partial: Value,
    progress: Value,
    cancel_requested: Arc<AtomicBool>,
    cancel_notify: Arc<Notify>,
    state_notify: Arc<Notify>,
    revision: u64,
    updated: Instant,
}

struct RunEntry {
    worker_epoch: String,
    active_job: String,
    current_model_call: String,
    state: String,
    event_seq: u64,
    cancel_requested: Arc<AtomicBool>,
    cancel_notify: Arc<Notify>,
    updated: Instant,
}

impl JobEntry {
    fn is_evictable(&self) -> bool {
        !matches!(self.state.as_str(), "queued" | "waiting" | "running")
            && Arc::strong_count(&self.cancel_requested) <= 1
            && Arc::strong_count(&self.cancel_notify) <= 1
            && Arc::strong_count(&self.state_notify) <= 1
    }
}

impl RunEntry {
    fn is_evictable(&self) -> bool {
        !harness::active_state(&self.state)
            && Arc::strong_count(&self.cancel_requested) <= 1
            && Arc::strong_count(&self.cancel_notify) <= 1
    }
}

#[derive(Default)]
pub struct LiveState {
    jobs: Mutex<HashMap<String, JobEntry>>,
    runs: Mutex<HashMap<String, RunEntry>>,
}

impl LiveState {
    pub fn register_job(&self, job: &Value) {
        let id = s(job, "id");
        if id.is_empty() {
            return;
        }
        let state = s(job, "state");
        if !matches!(state, "queued" | "waiting" | "running") {
            self.remove_job(id);
            return;
        }
        let attempt = conversations::attempt(job);
        let mut map = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        if map.len() >= MAX_ACTIVE_ENTRIES && !map.contains_key(id) {
            // Never evict active entries or entries with live cancel/state handle holders.
            if let Some(oldest) = map
                .iter()
                .filter(|(_, e)| e.is_evictable())
                .min_by_key(|(_, e)| e.updated)
                .map(|(k, _)| k.clone())
            {
                map.remove(&oldest);
            }
        }
        let entry = map.entry(id.to_owned()).or_insert_with(|| JobEntry {
            attempt,
            state: state.to_owned(),
            partial: job["partial"].clone(),
            progress: job["progress"].clone(),
            cancel_requested: Arc::new(AtomicBool::new(false)),
            cancel_notify: Arc::new(Notify::new()),
            state_notify: Arc::new(Notify::new()),
            revision: 1,
            updated: Instant::now(),
        });
        if entry.attempt != attempt {
            entry.attempt = attempt;
            entry.cancel_requested.store(false, Ordering::Release);
            entry.partial = Value::Null;
            entry.progress = Value::Null;
        }
        entry.state = state.to_owned();
        if !job["partial"].is_null() {
            entry.partial = job["partial"].clone();
        }
        if !job["progress"].is_null() {
            entry.progress = job["progress"].clone();
        }
        entry.revision = entry.revision.saturating_add(1);
        entry.updated = Instant::now();
        entry.state_notify.notify_waiters();
    }

    pub fn update_job_state(&self, id: &str, state: &str) {
        let mut map = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(e) = map.get_mut(id) {
            e.state = state.to_owned();
            e.revision = e.revision.saturating_add(1);
            e.updated = Instant::now();
            e.state_notify.notify_waiters();
        }
    }

    pub fn update_job_partial(&self, id: &str, attempt: u64, partial: Value) {
        let mut map = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(e) = map.get_mut(id) {
            if e.attempt == attempt {
                e.partial = partial;
                e.revision = e.revision.saturating_add(1);
                e.updated = Instant::now();
            }
        }
    }

    pub fn update_job_progress(&self, id: &str, attempt: u64, progress: Value) {
        let mut map = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(e) = map.get_mut(id) {
            if e.attempt == attempt {
                e.progress = progress;
                e.revision = e.revision.saturating_add(1);
                e.updated = Instant::now();
            }
        }
    }

    pub fn cancel_job(&self, id: &str) {
        let map = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(e) = map.get(id) {
            e.cancel_requested.store(true, Ordering::Release);
            e.cancel_notify.notify_waiters();
            e.state_notify.notify_waiters();
        }
    }

    pub fn remove_job(&self, id: &str) {
        let mut map = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(e) = map.remove(id) {
            e.state_notify.notify_waiters();
            e.cancel_notify.notify_waiters();
        }
    }

    pub fn is_job_cancelled(&self, id: &str) -> bool {
        self.jobs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .is_some_and(|e| e.cancel_requested.load(Ordering::Acquire))
    }

    pub fn job_cancel_handles(&self, id: &str) -> Option<(Arc<AtomicBool>, Arc<Notify>)> {
        self.jobs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .map(|e| (e.cancel_requested.clone(), e.cancel_notify.clone()))
    }

    pub fn job_state_notify(&self, id: &str) -> Option<Arc<Notify>> {
        self.jobs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .map(|e| e.state_notify.clone())
    }

    pub fn job_snapshot(&self, id: &str) -> Option<JobLiveSnapshot> {
        self.jobs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .map(|e| JobLiveSnapshot {
                attempt: e.attempt,
                state: e.state.clone(),
                partial: e.partial.clone(),
                progress: e.progress.clone(),
                revision: e.revision,
            })
    }

    pub fn overlay_job(&self, job: &mut Value) {
        let id = s(job, "id");
        if id.is_empty() || !matches!(s(job, "state"), "queued" | "waiting" | "running") {
            return;
        }
        if let Some(snap) = self.job_snapshot(id) {
            if snap.revision > 0 && snap.attempt == conversations::attempt(job) {
                if !snap.partial.is_null() {
                    job["partial"] = snap.partial;
                }
                if !snap.progress.is_null() {
                    job["progress"] = snap.progress;
                }
            }
        }
    }

    pub fn active_job_count(&self) -> usize {
        self.jobs.lock().unwrap_or_else(|e| e.into_inner()).len()
    }

    pub fn sync_run(&self, run: &Value) {
        let id = s(run, "id");
        if id.is_empty() {
            return;
        }
        let state = s(run, "state");
        if !harness::active_state(state) {
            self.remove_run(id);
            return;
        }
        let cancel = run["cancelRequested"] == true || state == "cancelling";
        let mut map = self.runs.lock().unwrap_or_else(|e| e.into_inner());
        if map.len() >= MAX_ACTIVE_ENTRIES && !map.contains_key(id) {
            // Never evict active runs or runs with live cancel handle holders.
            if let Some(oldest) = map
                .iter()
                .filter(|(_, e)| e.is_evictable())
                .min_by_key(|(_, e)| e.updated)
                .map(|(k, _)| k.clone())
            {
                map.remove(&oldest);
            }
        }
        let entry = map.entry(id.to_owned()).or_insert_with(|| RunEntry {
            worker_epoch: s(run, "workerEpoch").to_owned(),
            active_job: s(run, "activeJob").to_owned(),
            current_model_call: s(run, "currentModelCall").to_owned(),
            state: state.to_owned(),
            event_seq: run["eventSeq"].as_u64().unwrap_or(0),
            cancel_requested: Arc::new(AtomicBool::new(cancel)),
            cancel_notify: Arc::new(Notify::new()),
            updated: Instant::now(),
        });
        entry.worker_epoch = s(run, "workerEpoch").to_owned();
        entry.active_job = s(run, "activeJob").to_owned();
        entry.current_model_call = s(run, "currentModelCall").to_owned();
        entry.state = state.to_owned();
        entry.event_seq = run["eventSeq"].as_u64().unwrap_or(0);
        entry.cancel_requested.store(cancel, Ordering::Release);
        entry.updated = Instant::now();
        if cancel {
            entry.cancel_notify.notify_waiters();
        }
    }

    pub fn cancel_run(&self, id: &str) {
        let map = self.runs.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(e) = map.get(id) {
            e.cancel_requested.store(true, Ordering::Release);
            e.cancel_notify.notify_waiters();
        }
    }

    pub fn remove_run(&self, id: &str) {
        let mut map = self.runs.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(e) = map.remove(id) {
            e.cancel_notify.notify_waiters();
        }
    }

    pub fn run_snapshot(&self, id: &str) -> Option<RunLiveSnapshot> {
        self.runs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .map(|e| RunLiveSnapshot {
                worker_epoch: e.worker_epoch.clone(),
                active_job: e.active_job.clone(),
                current_model_call: e.current_model_call.clone(),
                state: e.state.clone(),
                event_seq: e.event_seq,
                cancel_requested: e.cancel_requested.load(Ordering::Acquire),
            })
    }

    pub fn run_cancel_handles(&self, id: &str) -> Option<(Arc<AtomicBool>, Arc<Notify>)> {
        self.runs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .map(|e| (e.cancel_requested.clone(), e.cancel_notify.clone()))
    }

    pub fn active_run_count(&self) -> usize {
        self.runs.lock().unwrap_or_else(|e| e.into_inner()).len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn f05_eviction_never_drops_active_or_held_cancel_handles() {
        let live = LiveState::default();
        // Register 512 active runs and hold a cancel handle on the oldest one.
        for i in 0..MAX_ACTIVE_ENTRIES {
            live.sync_run(&json!({
                "id": format!("run-{i:04}"),
                "state": "running",
                "workerEpoch": "e1",
                "eventSeq": 1
            }));
        }
        let (flag0, _notify0) = live.run_cancel_handles("run-0000").unwrap();
        // Adding #513 must NOT evict run-0000!
        live.sync_run(&json!({
            "id": "run-overflow",
            "state": "running",
            "workerEpoch": "e1",
            "eventSeq": 1
        }));
        assert_eq!(live.active_run_count(), MAX_ACTIVE_ENTRIES + 1);
        assert!(live.run_snapshot("run-0000").is_some());
        live.cancel_run("run-0000");
        assert!(flag0.load(Ordering::Acquire));

        // Same guarantee for jobs with active state / live cancel handles.
        for i in 0..MAX_ACTIVE_ENTRIES {
            live.register_job(&json!({
                "id": format!("job-{i:04}"),
                "state": "running",
                "attempt": 1
            }));
        }
        let (jflag0, _jnotify0) = live.job_cancel_handles("job-0000").unwrap();
        live.register_job(&json!({
            "id": "job-overflow",
            "state": "running",
            "attempt": 1
        }));
        assert_eq!(live.active_job_count(), MAX_ACTIVE_ENTRIES + 1);
        assert!(live.job_snapshot("job-0000").is_some());
        live.cancel_job("job-0000");
        assert!(jflag0.load(Ordering::Acquire));

        // If a job becomes terminal and has no external handle holders, it IS evictable.
        live.update_job_state("job-0001", "done");
        live.register_job(&json!({
            "id": "job-evict-trigger",
            "state": "running",
            "attempt": 1
        }));
        assert!(live.job_snapshot("job-0001").is_none());
        assert!(live.job_snapshot("job-0000").is_some());
    }
}
