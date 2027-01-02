use super::*;
use crate::platform::process::Managed;
use rusqlite::{params, Connection, OptionalExtension};
use std::sync::Mutex;

pub type App = Arc<Core>;
pub struct Core {
    pub plugins: plugins::Registry,
    pub events: events::Bus,
    pub root: PathBuf,
    pub token: String,
    pub management: String,
    pub catalog: Mutex<catalog::Snapshot>,
    pub base: String,
    pub http: reqwest::Client,
    pub(crate) db: Mutex<Connection>,
    pub children: tokio::sync::Mutex<HashMap<String, Managed>>,
    pub audio: tokio::sync::Mutex<()>,
    pub voice: Mutex<HashMap<String, Arc<voice::VoiceSlot>>>,
    pub scheduler: scheduler::Scheduler,
    pub gpu: Mutex<Value>,
    pub system: Mutex<Value>,
    // Held through all database and scheduler operations, even if the listener changes.
    _writer: fs::File,
    pub instance: String,
    pub desk: Mutex<workbench::Desk>,
    pub ui_ready: std::sync::atomic::AtomicU32,
    pub ui_starting: std::sync::atomic::AtomicBool,
    pub ui_window_notify: tokio::sync::Notify,
    pub operations: tokio::sync::Mutex<()>,
    pub delete_tickets: Mutex<HashMap<String, models::DeleteTicket>>,
    pub pending_jobs: Mutex<HashMap<String, Value>>,
    pub live: live::LiveState,
}
pub fn read(path: impl AsRef<Path>) -> Value {
    std::fs::read(path)
        .ok()
        .and_then(|s| serde_json::from_slice(&s).ok())
        .unwrap_or(Value::Null)
}
pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
}
pub fn uid() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}
pub fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
// Local discovery is read-only. Only the explicitly configured executable runs.
pub fn lm_backends() -> Vec<PathBuf> {
    let Some(home) = std::env::var_os("USERPROFILE") else {
        return vec![];
    };
    let root = PathBuf::from(home).join(".lmstudio/extensions/backends");
    let mut paths: Vec<_> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("llama.cpp-"))
        .map(|e| e.path().join("llama-server.exe"))
        .filter(|p| p.is_file())
        .collect();
    paths.sort_by_cached_key(|p| {
        let dir = p.parent().unwrap().file_name().unwrap().to_string_lossy();
        let ver = dir
            .rsplit('-')
            .next()
            .unwrap_or("")
            .split('.')
            .filter_map(|v| v.parse::<u32>().ok())
            .collect::<Vec<_>>();
        std::cmp::Reverse((ver, dir.contains("cuda")))
    });
    paths
}
pub fn command(exe: impl AsRef<std::ffi::OsStr>) -> tokio::process::Command {
    let mut c = tokio::process::Command::new(exe);
    #[cfg(windows)]
    c.creation_flags(0x08000000);
    c.kill_on_drop(true);
    c
}
impl Core {
    pub fn replace_catalog(
        &self,
        old: &[Value],
        providers: &[Value],
        models: &[Value],
    ) -> Result<()> {
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        tx.execute("DELETE FROM records WHERE bucket='cloud_providers'", [])?;
        for m in old {
            tx.execute(
                "DELETE FROM records WHERE bucket='models' AND id=?",
                [s(m, "id")],
            )?;
        }
        for provider in providers {
            tx.execute(
                "INSERT INTO records VALUES('cloud_providers',?,?)",
                params![s(provider, "id"), provider.to_string()],
            )?;
        }
        for m in models {
            tx.execute(
                "INSERT INTO records VALUES('models',?,?)",
                params![s(m, "id"), m.to_string()],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn open(root: PathBuf, base: String) -> Result<App> {
        security::check_home(&root)?;
        fs::create_dir_all(&root)?;
        let mut options = fs::OpenOptions::new();
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            // Let contenders observe the lock but never delete or replace its inode.
            options.share_mode(3);
        }
        let writer = options
            .create(true)
            .truncate(false)
            .write(true)
            .open(root.join("core.writer"))?;
        writer
            .try_lock()
            .context("此应用数据目录已有运行中的 Core")?;
        security::setup(&root)?;
        platform::sandbox::prepare(&root)?;
        let existed = root.join("console.sqlite").exists();
        let db = Connection::open(root.join("console.sqlite"))?;
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA cache_size=-16384; CREATE TABLE IF NOT EXISTS records(bucket TEXT,id TEXT,value TEXT,PRIMARY KEY(bucket,id));")?;
        db.execute_batch(
            "CREATE INDEX IF NOT EXISTS idx_active_jobs ON records(bucket)
 WHERE bucket='jobs' AND json_extract(value, '$.state') IN ('queued','waiting','running');
 CREATE INDEX IF NOT EXISTS idx_jobs_unbound ON records(bucket)
 WHERE bucket='jobs' AND json_extract(value, '$.binding') IS NULL;
 CREATE INDEX IF NOT EXISTS idx_harness_runs_rowid ON records(bucket)
 WHERE bucket='harness_runs';
 CREATE INDEX IF NOT EXISTS idx_harness_runs_session ON records(json_extract(value, '$.session'))
 WHERE bucket='harness_runs';
 CREATE INDEX IF NOT EXISTS idx_active_harness_runs ON records(bucket)
 WHERE bucket='harness_runs' AND json_extract(value, '$.state') IN ('queued','running','waiting_resource','waiting_approval','cancelling');
 CREATE INDEX IF NOT EXISTS idx_harness_approvals_state ON records(json_extract(value, '$.state'))
 WHERE bucket='harness_approvals';
 CREATE INDEX IF NOT EXISTS idx_context_versions_session ON records(json_extract(value, '$.session'))
 WHERE bucket='context_versions';",
        )?;
        crate::images::init(&db)?;
        crate::conversations::init(&db)?;
        search::init(&db)?;
        for file in ["console.sqlite", "console.sqlite-wal", "console.sqlite-shm"] {
            let path = root.join(file);
            if path.try_exists()? {
                security::secure_file(&path)?;
            }
        }
        let token = platform::credentials::token(&root)?;
        ensure!(token.len() >= 32, "token 文件无效");
        let app = Arc::new(Core {
            plugins: plugins::Registry::new(),
            events: Default::default(),
            db: Mutex::new(db),
            root,
            token,
            management: uid() + &uid(),
            catalog: Default::default(),
            base,
            http: reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(4))
                .build()?,
            children: Default::default(),
            audio: Default::default(),
            voice: Default::default(),
            scheduler: Default::default(),
            gpu: Mutex::new(Value::Null),
            system: Default::default(),
            _writer: writer,
            instance: uid(),
            desk: Default::default(),
            ui_ready: Default::default(),
            ui_starting: Default::default(),
            ui_window_notify: Default::default(),
            operations: Default::default(),
            delete_tickets: Default::default(),
            pending_jobs: Default::default(),
            live: Default::default(),
        });
        // Replay only the exact active attempt. Never recreate deleted jobs or
        // overwrite a later retry after a crash between commit and file removal.
        for mut j in app.active_jobs()? {
            if let Some(path) = app.terminal_path(&j) {
                let finished = read(&path);
                if finished["id"] == j["id"]
                    && finished["created"] == j["created"]
                    && conversations::attempt(&finished) == conversations::attempt(&j)
                    && matches!(s(&finished, "state"), "done" | "failed" | "cancelled")
                {
                    if app.save("jobs", &finished).is_ok() {
                        let _ = fs::remove_file(path);
                    } else {
                        app.mark_pending(finished, true);
                    }
                    continue;
                }
            }
            if matches!(s(&j, "state"), "queued" | "running" | "waiting") {
                j["state"] = json!("interrupted");
                app.save("jobs", &j)?;
            }
        }
        crate::images::expire(&app)?;
        app.migrate_legacy(existed)?;
        catalog::initialize(&app)?;
        crate::harness::recover(&app)?;
        app.db.lock().unwrap().execute("DELETE FROM records WHERE bucket='cancel' AND id NOT IN (SELECT id FROM records WHERE bucket='jobs' AND json_extract(value,'$.state') IN ('queued','running','waiting'))",[])?;
        Ok(app)
    }
    pub fn create_run(&self, run: &Value) -> Result<()> {
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let session = s(run, "session");
        let row: Option<String> = tx
            .query_row(
                "SELECT value FROM records WHERE bucket='harness_sessions' AND id=?",
                [session],
                |r| r.get(0),
            )
            .optional()?;
        let mut cfg: Value = match row {
            Some(v) => serde_json::from_str(&v)?,
            None => json!({"id":session,"grants":[]}),
        };
        let fixed = s(&cfg, "fixedMode");
        ensure!(
            fixed.is_empty() || fixed == s(run, "mode"),
            "会话模式已固定为 {fixed}，请新建会话或分支"
        );
        for k in ["permission", "mode", "model"] {
            cfg[k] = run[k].clone()
        }
        cfg["fixedMode"] = run["mode"].clone();
        cfg["updated"] = run["updated"].clone();
        let inserted = tx.execute(
            "INSERT INTO records VALUES('harness_runs',?,?) ON CONFLICT(bucket,id) DO NOTHING",
            params![s(run, "id"), run.to_string()],
        )?;
        crate::conversations::project(&tx, "harness_runs", run, false)?;
        ensure!(inserted == 1, "运行 ID 已存在，请使用新的 ID");
        tx.execute("INSERT INTO records VALUES('harness_sessions',?,?) ON CONFLICT(bucket,id) DO UPDATE SET value=excluded.value",params![session,cfg.to_string()])?;
        tx.commit()?;
        drop(db);
        self.live.sync_run(run);
        self.events.record("harness_runs", run);
        Ok(())
    }

    pub fn admit_job(
        &self,
        job: &Value,
        old: Option<&Value>,
        summary: Option<&Value>,
    ) -> Result<()> {
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let id = s(job, "id");
        if let Some(prior) = old {
            let raw: String = tx
                .query_row(
                    "SELECT value FROM records WHERE bucket='jobs' AND id=?",
                    [id],
                    |r| r.get(0),
                )
                .optional()?
                .context(conversations::CHANGED)?;
            let current: Value = serde_json::from_str(&raw)?;
            ensure!(
                current == *prior
                    && conversations::attempt(&current).checked_add(1) == job["attempt"].as_u64(),
                conversations::CHANGED
            );
            let parent = conversations::retry_parent(&tx, &current)?;
            ensure!(
                job["input"]["kind"] != "chat" || job["input"]["conversation"]["parent"] == parent,
                conversations::CHANGED
            );
        } else {
            ensure!(
                !tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM records WHERE bucket='jobs' AND id=?)",
                    [id],
                    |r| r.get::<_, bool>(0)
                )?,
                "任务 ID 已存在"
            );
        }
        tx.execute("DELETE FROM records WHERE bucket='cancel' AND id=?", [id])?;
        Self::write_record(&tx, "jobs", job)?;
        if let Some(version) = summary {
            Self::write_record(&tx, "context_versions", version)?;
        }
        tx.commit()?;
        drop(db);
        self.live.register_job(job);
        self.events.record("jobs", job);
        Ok(())
    }

    pub fn write_record(tx: &Connection, bucket: &str, v: &Value) -> Result<()> {
        let id = s(v, "id");
        ensure!(!id.is_empty(), "缺少 id");
        let sid = match bucket {
            "jobs" => {
                let owner = s(&v["input"], "ownerSession");
                if owner.is_empty() {
                    s(&v["input"], "session")
                } else {
                    owner
                }
            }
            "context_versions" | "harness_approvals" | "harness_runs" => s(v, "session"),
            "session_context" | "usage_anchor" | "harness_bindings" | "harness_sessions" => id,
            "harness_memory" if v["scope"] == "session" => s(v, "owner"),
            _ => "",
        };
        conversations::live(tx, sid)?;
        conversations::project(tx, bucket, v, false)?;
        if bucket == "jobs" && !matches!(s(v, "state"), "running" | "queued" | "waiting") {
            tx.execute("DELETE FROM records WHERE bucket='cancel' AND id=?", [id])?;
        }
        if bucket == "harness_runs"
            && (v["state"] == "cancelled" || v["acknowledgedAt"].is_number())
        {
            tx.execute("UPDATE records SET value=json_set(value,'$.state','cancelled','$.decided',?2)
                WHERE bucket='harness_approvals' AND json_extract(value,'$.run')=?1 AND json_extract(value,'$.state')='pending'",params![id,now()])?;
        }
        let index;
        let value = if bucket == "models" && v["cloud"] == true {
            index = catalog::index(v);
            &index
        } else {
            v
        };
        tx.execute("INSERT INTO records VALUES(?,?,?) ON CONFLICT(bucket,id) DO UPDATE SET value=excluded.value",params![bucket,id,value.to_string()])?;
        Ok(())
    }
    pub fn save_records(&self, records: &[(&str, &Value)]) -> Result<()> {
        self.change_records(records, &[])
    }
    pub fn change_records(
        &self,
        records: &[(&str, &Value)],
        remove: &[(&str, &str)],
    ) -> Result<()> {
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        for (bucket, v) in records {
            Self::write_record(&tx, bucket, v)?;
        }
        for (bucket, id) in remove {
            tx.execute(
                "DELETE FROM records WHERE bucket=? AND id=?",
                params![bucket, id],
            )?;
        }
        tx.commit()?;
        drop(db);
        for (b, v) in records {
            if *b == "jobs" {
                self.live.register_job(v);
            } else if *b == "harness_runs" {
                self.live.sync_run(v);
            }
            self.events.record(b, v);
        }
        Ok(())
    }
    fn terminal_path(&self, j: &Value) -> Option<PathBuf> {
        let id = s(j, "id");
        let created = j["created"].as_u64()?;
        valid(id).then(|| self.root.join(format!("pending-job-{id}-{created}.json")))
    }

    fn mark_pending(&self, mut j: Value, journaled: bool) {
        j["storageError"] = json!({"code":"JOB_SAVE_PENDING","journaled":journaled,
            "message":"作业已结束，数据库写入失败。请检查数据目录与磁盘空间，勿重复执行。"});
        self.pending_jobs
            .lock()
            .unwrap()
            .insert(s(&j, "id").into(), j.clone());
        self.events.record("jobs", &j);
    }

    // Late completions, including storage-only retries, cannot recreate a
    // deleted record or overwrite a later attempt sharing the same job ID.
    fn commit_terminal(&self, j: &Value) -> Result<()> {
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        let current=tx.query_row("SELECT EXISTS(SELECT 1 FROM records WHERE bucket='jobs' AND id=?1
            AND json_extract(value,'$.created') IS ?2 AND coalesce(json_extract(value,'$.attempt'),1)=?3
            AND json_extract(value,'$.state') IN ('queued','running','waiting'))",
            params![s(j,"id"),j["created"].as_u64(),conversations::attempt(j)],|r|r.get::<_,bool>(0))?;
        if !current {
            return Ok(());
        }
        Self::write_record(&tx, "jobs", j)?;
        tx.commit()?;
        drop(db);
        self.live.remove_job(s(j, "id"));
        self.events.record("jobs", j);
        Ok(())
    }
    fn try_write_journal(&self, j: &Value) -> bool {
        let Some(path) = self.terminal_path(j) else {
            return false;
        };
        if path.is_file() {
            return true;
        }
        let write = || -> Result<()> {
            use std::io::Write;
            let cleanup;
            let mut file = fs::File::create_new(&path)?;
            cleanup = security::Temporary(&path);
            file.write_all(&serde_json::to_vec(j)?)?;
            file.sync_all()?;
            std::mem::forget(cleanup);
            Ok(())
        };
        write().is_ok()
    }

    pub async fn flush_pending_jobs(&self, max_wait: Duration) -> (usize, usize) {
        let deadline = Instant::now() + max_wait;
        let delays = [80u64, 150, 250, 350];
        let mut attempt = 0usize;
        loop {
            let snapshot: Vec<(String, Value)> = self
                .pending_jobs
                .lock()
                .unwrap()
                .iter()
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            if snapshot.is_empty() {
                return (0, 0);
            }
            for (id, stored) in snapshot {
                let mut clean = stored.clone();
                if let Some(obj) = clean.as_object_mut() {
                    obj.remove("storageError");
                }
                if self.commit_terminal(&clean).is_ok() {
                    self.pending_jobs.lock().unwrap().remove(&id);
                    if let Some(path) = self.terminal_path(&clean) {
                        let _ = fs::remove_file(path);
                    }
                    self.events.record("jobs", &clean);
                } else if stored["storageError"]["journaled"] != true
                    && self.try_write_journal(&clean)
                {
                    if let Some(entry) = self.pending_jobs.lock().unwrap().get_mut(&id) {
                        entry["storageError"]["journaled"] = json!(true);
                    }
                }
            }
            if self.pending_jobs.lock().unwrap().is_empty() {
                return (0, 0);
            }
            let Some(rem) = deadline.checked_duration_since(Instant::now()) else {
                break;
            };
            if rem.is_zero() {
                break;
            }
            let step = Duration::from_millis(delays[attempt.min(delays.len() - 1)]).min(rem);
            attempt += 1;
            tokio::time::sleep(step).await;
        }
        let pending = self.pending_jobs.lock().unwrap();
        let total = pending.len();
        let unjournaled = pending
            .values()
            .filter(|j| {
                j["storageError"]["journaled"] != true
                    || !self.terminal_path(j).is_some_and(|p| p.is_file())
            })
            .count();
        (total, unjournaled)
    }

    pub async fn finish_job(&self, j: Value) {
        self.live.remove_job(s(&j, "id"));
        if self.commit_terminal(&j).is_ok() {
            return;
        }
        let path = self.terminal_path(&j);
        let journaled = self.try_write_journal(&j);
        self.mark_pending(j.clone(), journaled);
        for delay in [100, 400, 1500] {
            tokio::time::sleep(Duration::from_millis(delay)).await;
            if self.commit_terminal(&j).is_ok() {
                self.pending_jobs.lock().unwrap().remove(s(&j, "id"));
                if let Some(path) = path {
                    let _ = fs::remove_file(path);
                }
                self.events.record("jobs", &j);
                return;
            }
        }
    }

    pub fn revision(&self) -> u64 {
        self.db.lock().unwrap().total_changes()
    }
    pub fn get(&self, b: &str, id: &str) -> Result<Value> {
        if b == "jobs" {
            if let Some(j) = self.pending_jobs.lock().unwrap().get(id) {
                return Ok(j.clone());
            }
        }
        let row: Option<String> = self
            .db
            .lock()
            .unwrap()
            .query_row(
                "SELECT value FROM records WHERE bucket=? AND id=?",
                params![b, id],
                |r| r.get(0),
            )
            .optional()?;
        let mut val: Value = serde_json::from_str(row.as_deref().unwrap_or("null"))?;
        if b == "jobs" {
            self.live.overlay_job(&mut val);
        }
        Ok(val)
    }
    pub fn save(&self, b: &str, v: &Value) -> Result<()> {
        if b == "cancel" {
            let id = s(v, "id");
            self.live.cancel_job(id);
            // Conditional insert shares the same SQLite writer as terminal cleanup.
            self.db.lock().unwrap().execute("INSERT OR REPLACE INTO records SELECT 'cancel',id,?2 FROM records WHERE bucket='jobs' AND id=?1 AND json_extract(value,'$.state') IN ('queued','running','waiting')",params![id,v.to_string()])?;
            return Ok(());
        }
        self.save_records(&[(b, v)])
    }
    pub fn remove(&self, b: &str, id: &str) -> Result<()> {
        self.db.lock().unwrap().execute(
            "DELETE FROM records WHERE bucket=? AND id=?",
            params![b, id],
        )?;
        Ok(())
    }
    pub fn active_jobs(&self) -> Result<Vec<Value>> {
        let db = self.db.lock().unwrap();
        let mut q = db.prepare("SELECT value FROM records WHERE bucket='jobs'
            AND json_extract(value, '$.state') IN ('queued','waiting','running') ORDER BY rowid DESC")?;
        let rows = q.query_map([], |r| r.get::<_, String>(0))?;
        let mut jobs = rows
            .map(|r| Ok(serde_json::from_str(&r?)?))
            .collect::<Result<Vec<Value>>>()?;
        let pending = self.pending_jobs.lock().unwrap();
        jobs.retain(|j| !pending.contains_key(s(j, "id")));
        drop(pending);
        for j in &mut jobs {
            self.live.overlay_job(j);
        }
        Ok(jobs)
    }
    pub fn list_jobs_page(
        &self,
        limit: usize,
        before_rowid: Option<i64>,
    ) -> Result<(Vec<Value>, Option<String>, bool)> {
        let fetch = (limit.clamp(1, 200) + 1) as i64;
        let raw_rows: Vec<(i64, String)> = {
            let db = self.db.lock().unwrap();
            match before_rowid {
                None => {
                    let mut q = db.prepare(
                        "SELECT rowid, value FROM records
                         WHERE bucket='jobs'
                           AND json_extract(value, '$.binding') IS NULL
                         ORDER BY rowid DESC
                         LIMIT ?1",
                    )?;
                    let rows = q.query_map(params![fetch], |r| {
                        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
                    })?;
                    rows.collect::<rusqlite::Result<Vec<_>>>()?
                }
                Some(before) => {
                    let mut q = db.prepare(
                        "SELECT rowid, value FROM records
                         WHERE bucket='jobs'
                           AND json_extract(value, '$.binding') IS NULL
                           AND rowid < ?1
                         ORDER BY rowid DESC
                         LIMIT ?2",
                    )?;
                    let rows = q.query_map(params![before, fetch], |r| {
                        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
                    })?;
                    rows.collect::<rusqlite::Result<Vec<_>>>()?
                }
            }
        };
        let has_more = raw_rows.len() > limit;
        let slice = if has_more {
            &raw_rows[..limit]
        } else {
            &raw_rows[..]
        };
        let next_cursor = if has_more {
            slice.last().map(|(rowid, _)| rowid.to_string())
        } else {
            None
        };
        let pending = self.pending_jobs.lock().unwrap().clone();
        let mut items = Vec::with_capacity(slice.len());
        for (_, raw) in slice {
            let mut j: Value = serde_json::from_str(raw)?;
            if let Some(done) = pending.get(s(&j, "id")) {
                j = done.clone();
            } else {
                self.live.overlay_job(&mut j);
            }
            items.push(j);
        }
        Ok((items, next_cursor, has_more))
    }
    pub fn list_tasks_page(&self, state: &str, limit: usize) -> Result<Vec<Value>> {
        let cap = limit.clamp(1, 200) as i64;
        let raw_rows: Vec<String> = {
            let db = self.db.lock().unwrap();
            let mut q = db.prepare(
                "SELECT value FROM records
                 WHERE bucket='jobs'
                   AND json_extract(value, '$.binding') IS NULL
                   AND (?1 = '' OR json_extract(value, '$.state') = ?1)
                 ORDER BY rowid DESC
                 LIMIT ?2",
            )?;
            let rows = q.query_map(params![state, cap], |r| r.get::<_, String>(0))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        let pending = self.pending_jobs.lock().unwrap().clone();
        let mut out = Vec::with_capacity(raw_rows.len());
        for raw in raw_rows {
            let mut j: Value = serde_json::from_str(&raw)?;
            if let Some(done) = pending.get(s(&j, "id")) {
                j = done.clone();
            } else {
                self.live.overlay_job(&mut j);
            }
            out.push(j);
        }
        Ok(out)
    }
    pub fn list_harness_runs_cursor(
        &self,
        session: Option<&str>,
        limit: usize,
        before_rowid: Option<i64>,
    ) -> Result<(Vec<Value>, Option<String>, bool)> {
        let cap = limit.clamp(1, 500);
        let fetch = (cap + 1) as i64;
        let sess = session.filter(|s| !s.is_empty());
        let raw_rows: Vec<(i64, String)> = {
            let db = self.db.lock().unwrap();
            match (sess, before_rowid) {
                (None, None) => {
                    let mut q = db.prepare(
                        "SELECT rowid, value FROM records
                         WHERE bucket='harness_runs'
                         ORDER BY rowid DESC
                         LIMIT ?1",
                    )?;
                    let rows = q.query_map(params![fetch], |r| {
                        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
                    })?;
                    rows.collect::<rusqlite::Result<Vec<_>>>()?
                }
                (None, Some(before)) => {
                    let mut q = db.prepare(
                        "SELECT rowid, value FROM records
                         WHERE bucket='harness_runs'
                           AND rowid < ?1
                         ORDER BY rowid DESC
                         LIMIT ?2",
                    )?;
                    let rows = q.query_map(params![before, fetch], |r| {
                        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
                    })?;
                    rows.collect::<rusqlite::Result<Vec<_>>>()?
                }
                (Some(s_id), None) => {
                    let mut q = db.prepare(
                        "SELECT rowid, value FROM records
                         WHERE bucket='harness_runs'
                           AND json_extract(value, '$.session') = ?1
                         ORDER BY rowid DESC
                         LIMIT ?2",
                    )?;
                    let rows = q.query_map(params![s_id, fetch], |r| {
                        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
                    })?;
                    rows.collect::<rusqlite::Result<Vec<_>>>()?
                }
                (Some(s_id), Some(before)) => {
                    let mut q = db.prepare(
                        "SELECT rowid, value FROM records
                         WHERE bucket='harness_runs'
                           AND json_extract(value, '$.session') = ?1
                           AND rowid < ?2
                         ORDER BY rowid DESC
                         LIMIT ?3",
                    )?;
                    let rows = q.query_map(params![s_id, before, fetch], |r| {
                        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
                    })?;
                    rows.collect::<rusqlite::Result<Vec<_>>>()?
                }
            }
        };
        let has_more = raw_rows.len() > cap;
        let slice = if has_more {
            &raw_rows[..cap]
        } else {
            &raw_rows[..]
        };
        let next_cursor = if has_more {
            slice.last().map(|(rowid, _)| rowid.to_string())
        } else {
            None
        };
        let items = slice
            .iter()
            .map(|(_, r)| Ok(serde_json::from_str(r)?))
            .collect::<Result<Vec<Value>>>()?;
        Ok((items, next_cursor, has_more))
    }
    pub fn list_harness_runs_page(
        &self,
        session: Option<&str>,
        limit: usize,
        before_rowid: Option<i64>,
    ) -> Result<Vec<Value>> {
        self.list_harness_runs_cursor(session, limit, before_rowid)
            .map(|(runs, _, _)| runs)
    }
    pub fn list_harness_approvals_page(
        &self,
        state: Option<&str>,
        limit: usize,
    ) -> Result<Vec<Value>> {
        let cap = limit.clamp(1, 500) as i64;
        let st = state.filter(|s| !s.is_empty());
        let raw_rows: Vec<String> = {
            let db = self.db.lock().unwrap();
            let mut q = db.prepare(
                "SELECT value FROM records
                 WHERE bucket='harness_approvals'
                   AND (?1 IS NULL OR json_extract(value, '$.state') = ?1)
                 ORDER BY rowid DESC
                 LIMIT ?2",
            )?;
            let rows = q.query_map(params![st, cap], |r| r.get::<_, String>(0))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        raw_rows
            .into_iter()
            .map(|r| Ok(serde_json::from_str(&r)?))
            .collect()
    }
    pub fn list_context_versions_for(&self, session: &str) -> Result<Vec<Value>> {
        let sess = (!session.is_empty()).then_some(session);
        let raw_rows: Vec<String> = {
            let db = self.db.lock().unwrap();
            let mut q = db.prepare(
                "SELECT value FROM records
                 WHERE bucket='context_versions'
                   AND (?1 IS NULL OR json_extract(value, '$.session') = ?1)
                 ORDER BY rowid DESC
                 LIMIT 500",
            )?;
            let rows = q.query_map(params![sess], |r| r.get::<_, String>(0))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        raw_rows
            .into_iter()
            .map(|r| Ok(serde_json::from_str(&r)?))
            .collect()
    }
    pub fn latest_session_messages(&self, session: &str) -> Option<Vec<Value>> {
        if session.is_empty() {
            return None;
        }
        let db = self.db.lock().unwrap();
        let run_raw: Option<String> = db
            .query_row(
                "SELECT value FROM records
                 WHERE bucket='harness_runs'
                   AND json_extract(value, '$.session') = ?1
                   AND json_type(value, '$.messages') = 'array'
                   AND json_array_length(value, '$.messages') > 1
                 ORDER BY coalesce(json_extract(value,'$.ended'), json_extract(value,'$.updated'), json_extract(value,'$.created'), 0) DESC, rowid DESC
                 LIMIT 1",
                [session],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten();
        if let Some(raw) = run_raw {
            drop(db);
            if let Ok(run) = serde_json::from_str::<Value>(&raw) {
                if let Some(msgs) = run["messages"].as_array() {
                    return Some(msgs.clone());
                }
            }
            return None;
        }
        let job_raw: Option<String> = db
            .query_row(
                "SELECT value FROM records
                 WHERE bucket='jobs'
                   AND json_extract(value, '$.input.kind') = 'chat'
                   AND json_extract(value, '$.input.session') = ?1
                   AND json_type(value, '$.input.messages') = 'array'
                   AND json_array_length(value, '$.input.messages') > 0
                 ORDER BY coalesce(json_extract(value,'$.ended'), json_extract(value,'$.created'), 0) DESC, rowid DESC
                 LIMIT 1",
                [session],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten();
        drop(db);
        let raw = job_raw?;
        let job: Value = serde_json::from_str(&raw).ok()?;
        job["input"]["messages"].as_array().cloned()
    }
    pub fn shrink_memory(&self) {
        if let Ok(db) = self.db.try_lock() {
            let _ = db.execute_batch("PRAGMA shrink_memory;");
        }
    }
    pub fn list(&self, b: &str) -> Result<Vec<Value>> {
        let db = self.db.lock().unwrap();
        let mut q = db.prepare("SELECT value FROM records WHERE bucket=? ORDER BY rowid DESC")?;
        let rows = q.query_map([b], |r| r.get::<_, String>(0))?;
        let mut items = rows
            .map(|r| Ok(serde_json::from_str(&r?)?))
            .collect::<Result<Vec<Value>>>()?;
        if b == "jobs" {
            let pending = self.pending_jobs.lock().unwrap();
            if !pending.is_empty() {
                for j in &mut items {
                    if let Some(done) = pending.get(s(j, "id")) {
                        *j = done.clone();
                    }
                }
            }
        }
        Ok(items)
    }
    pub fn config(&self) -> Value {
        // v0.2.3 has no machine-specific defaults. Models and engines are explicit records.
        let mut c = json!({"id":"paths","reserve":384,"policy":"ask","voicePolicy":"auto","voiceIdleMinutes":5,"voiceTimeoutSeconds":120});
        if let Ok(Value::Object(custom)) = self.get("settings", "paths") {
            c.as_object_mut().unwrap().extend(custom)
        }
        c
    }
    pub fn voices(&self) -> Result<Vec<Value>> {
        let mut list = self.list("voices")?;
        let root = PathBuf::from(s(&self.config(), "studio"));
        let data = read(root.join("app/data/state.json"));
        if let Some(voices) = data["voices"].as_array() {
            for v in voices {
                let mut v = v.clone();
                v["ref_wav"] = json!(root.join(s(&v, "ref_wav")));
                v["legacy"] = json!(true);
                list.push(v);
            }
        }
        Ok(list)
    }
    pub fn models(&self) -> Result<Vec<Value>> {
        let state = self.catalog.lock().unwrap();
        let mut list = self.list("models")?;
        catalog::expand(&mut list, &state.providers);
        list.sort_by_key(|m| m["order"].as_u64().unwrap_or(u64::MAX));
        Ok(list)
    }
    pub fn model(&self, id: &str) -> Result<Value> {
        self.models()?
            .into_iter()
            .find(|m| s(m, "id") == id)
            .context("找不到模型，请检查路径或重新登记")
    }
    pub fn engines(&self) -> Result<Vec<Value>> {
        let mut list = self.list("engines")?;
        list.sort_by_key(|e| e["order"].as_u64().unwrap_or(u64::MAX));
        for e in list.iter_mut() {
            e["available"] = json!(engines::engine_ok(e));
            if e["kind"].is_null() {
                e["kind"] = json!(engines::adapter_kind(s(e, "adapter")));
            }
        }
        Ok(list)
    }
    pub fn engine(&self, id: &str) -> Result<Value> {
        self.engines()?
            .into_iter()
            .find(|e| s(e, "id") == id)
            .context("找不到引擎，请在设置的引擎与路径中重新选择或添加")
    }
    // One-time migration from v0.2.2. The old build derived models from four
    // machine-specific default paths. v0.2.3 has no runtime defaults: only a
    // database that already carries old usage/settings gets explicit records,
    // and everything is written in one transaction with the completion marker.
    fn migrate_legacy(&self, existed: bool) -> Result<()> {
        if self.get("settings", "legacy-v023")?.is_object() {
            return Ok(());
        }
        if !existed {
            self.save(
                "settings",
                &json!({"id":"legacy-v023","done":true,"fresh":true,"at":now()}),
            )?;
            return Ok(());
        }
        let stored = self.get("settings", "paths").unwrap_or(Value::Null);
        let old_models = self.list("models")?;
        let has_usage = stored.as_object().is_some_and(|o| {
            o.iter()
                .any(|(k, v)| k != "id" && v.as_str().is_some_and(|x| !x.is_empty()))
        }) || !old_models.is_empty()
            || !self.list("jobs")?.is_empty()
            || !self.list("voices")?.is_empty()
            || !self.list("recent")?.is_empty()
            || !self.list("metadata")?.is_empty()
            || !self.list("desktop")?.is_empty();
        let mut writes: Vec<(&'static str, Value)> = vec![];
        if !has_usage {
            // An old but never-used database is still empty: do not invent models.
            self.save(
                "settings",
                &json!({"id":"legacy-v023","done":true,"empty":true,"at":now()}),
            )?;
            return Ok(());
        }
        // Recover only registered paths from the user’s own database.
        let mut old = json!({"studio":"","kintsugi":"","gguf":"","server":""});
        if let Value::Object(custom) = &stored {
            for (k, v) in custom {
                if k != "id" {
                    old[k] = v.clone();
                }
            }
        }
        let meta_for = |id: &str| self.get("metadata", id).unwrap_or(Value::Null);
        let alias = |id: &str| {
            meta_for(id)["alias"]
                .as_str()
                .map(str::trim)
                .filter(|x| !x.is_empty())
                .map(str::to_string)
        };
        let mut engines_out: Vec<Value> = vec![];
        let mut models_out: Vec<Value> = vec![];
        let gguf_path = s(&old, "gguf").to_string();
        let server = s(&old, "server").to_string();
        let has_llama = !server.is_empty() && Path::new(&server).is_file();
        let has_gguf = !gguf_path.is_empty() && Path::new(&gguf_path).is_file();
        if has_llama || has_gguf {
            engines_out.push(json!({"id":"legacy-llama","name":"llama.cpp · 本机引擎","adapter":"llama.cpp","kind":"chat","exe":server,"path":Path::new(&server).parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),"origin":"legacy","order":0,"at":now()}));
        }
        let k = PathBuf::from(s(&old, "kintsugi"));
        let kintsugi = !k.as_os_str().is_empty() && k.join("start-server.ps1").is_file();
        if kintsugi {
            engines_out.push(json!({"id":"legacy-kintsugi","name":"Kintsugi · EXL3 启动脚本","adapter":"kintsugi","kind":"chat","path":k,"exe":k.join("start-server.ps1"),"origin":"legacy","order":engines_out.len() as u64,"at":now()}));
        }
        let studio = PathBuf::from(s(&old, "studio"));
        let mut order = 0u64;
        if kintsugi {
            let name = alias("kintsugi").unwrap_or_else(|| {
                k.file_name()
                    .map(|x| x.to_string_lossy().to_string())
                    .unwrap_or_else(|| "未命名exl3模型".into())
            });
            models_out.push(json!({"id":"kintsugi","name":name,"kind":"chat","source":"dir","engineId":"legacy-kintsugi","caps":["对话"],"base":"http://127.0.0.1:8080/v1","need":11162,"ctx":262144,"origin":"legacy","custom":true,"order":order}));
            order += 1;
        }
        if has_gguf {
            let need = std::fs::metadata(&gguf_path)
                .map(|x| x.len() / 1048576)
                .unwrap_or(0)
                + 1024;
            let name = alias("qwen9").unwrap_or_else(|| {
                Path::new(&gguf_path)
                    .file_stem()
                    .map(|x| x.to_string_lossy().to_string())
                    .unwrap_or_else(|| "未命名GGUF模型".into())
            });
            models_out.push(json!({"id":"qwen9","name":name,"kind":"chat","source":"file","path":gguf_path,"engineId":if has_llama {"legacy-llama"} else {""},"caps":["对话"],"base":"http://127.0.0.1:18091/v1","port":18091,"need":need,"ctx":4096,"origin":"legacy","custom":true,"order":order}));
            order += 1;
        }
        for (id, default_dir, adapter, kind, dir, need, default_name) in [
            (
                "voxcpm2", "VoxCPM2", "voxcpm", "tts", "VoxCPM2", 5650, "VoxCPM2",
            ),
            (
                "qwen3tts",
                "Qwen3-TTS-12Hz-1.7B-Base",
                "qwen3tts",
                "tts",
                "Qwen3-TTS-12Hz-1.7B-Base",
                4250,
                "Qwen3 TTS",
            ),
            (
                "asr",
                "Qwen3-ASR-1.7B",
                "qwen3asr",
                "asr",
                "Qwen3-ASR-1.7B",
                4608,
                "Qwen3 ASR",
            ),
        ] {
            let dir_path = studio.join("models").join(dir);
            if !studio.as_os_str().is_empty() && dir_path.is_dir() {
                let eid = format!("legacy-{adapter}");
                let venv = if kind == "asr" {
                    ".venv-asr"
                } else {
                    ".venv-tts"
                };
                engines_out.push(json!({"id":eid,"name":format!("{default_name} · 本地语音环境"),"adapter":adapter,"kind":kind,"path":studio,"python":studio.join(venv).join("Scripts/python.exe"),"origin":"legacy","order":engines_out.len() as u64,"at":now()}));
                let name = alias(id).unwrap_or_else(|| {
                    if dir == default_dir {
                        default_name.to_string()
                    } else {
                        dir_path
                            .file_name()
                            .map(|x| x.to_string_lossy().to_string())
                            .unwrap_or_else(|| default_name.into())
                    }
                });
                let caps = if kind == "asr" {
                    json!(["转写", "字幕"])
                } else {
                    json!(["配音", "音色设计"])
                };
                models_out.push(json!({"id":id,"name":name,"kind":kind,"source":"dir","path":dir_path,"engineId":eid,"caps":caps,"need":need,"origin":"legacy","custom":true,"order":order}));
                order += 1;
            }
        }
        for (_, m) in writes.iter().enumerate() {
            let _ = m;
        }
        let mut existing_written = vec![];
        // Existing v0.2.2 records created through the API: give them a source and engine.
        let llama_engine = engines_out
            .iter()
            .find(|e| s(e, "adapter") == "llama.cpp")
            .map(|e| s(e, "id").to_string())
            .unwrap_or_default();
        for mut m in old_models {
            let id = s(&m, "id").to_string();
            if models_out.iter().any(|x| s(x, "id") == id) {
                continue;
            }
            if m["source"].is_null() {
                let http = m["base"].is_string() && m["remote"].is_string();
                m["source"] = json!(if http { "http" } else { "file" });
                if !http && m["engineId"].is_null() {
                    m["engineId"] = json!(llama_engine);
                }
            }
            m["origin"] = json!("legacy");
            m["custom"] = json!(true);
            m["order"] = json!(order);
            order += 1;
            existing_written.push(m);
        }
        models_out.extend(existing_written);
        let mut saved_studio = stored.clone();
        if studio.is_dir() {
            if !saved_studio.is_object() {
                saved_studio = json!({"id":"paths"});
            }
            if saved_studio.get("id").is_none() {
                saved_studio["id"] = json!("paths");
            }
            saved_studio["studio"] = json!(studio.to_string_lossy().to_string());
            writes.push(("settings", saved_studio));
        }
        for (i, mut e) in engines_out.into_iter().enumerate() {
            e["order"] = json!(i as u64);
            writes.push(("engines", e));
        }
        for m in models_out {
            writes.push(("models", m));
        }
        writes.push((
            "settings",
            json!({"id":"legacy-v023","done":true,"at":now()}),
        ));
        // All records plus the completion marker commit atomically: an interrupted
        // migration leaves the old database untouched and retries on the next start.
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        for (bucket, v) in &writes {
            tx.execute("INSERT INTO records VALUES(?,?,?) ON CONFLICT(bucket,id) DO UPDATE SET value=excluded.value", params![bucket, s(v, "id"), v.to_string()])?;
        }
        tx.commit()?;
        Ok(())
    }
    pub fn jobdir(&self, id: &str) -> PathBuf {
        self.root.join("jobs").join(id)
    }
}

#[test]
fn cp2_attempt_commit_and_tombstone_guards() -> Result<()> {
    struct TemporaryHome(PathBuf);
    impl Drop for TemporaryHome {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    let root = TemporaryHome(std::env::temp_dir().join(format!("mh-cp2-{}", uid())));
    let app = Core::open(root.0.join("home"), "http://127.0.0.1:17846".into())?;
    let failed = json!({"id":"chat","created":1,"state":"failed","input":{"session":"s","kind":"chat","messages":[{"role":"user","content":"test"}],"conversation":{"expected":"","parent":""}}});
    app.admit_job(&failed, None, None)?;
    let mut retry = failed.clone();
    retry["input"]["conversation"]["expected"] = json!("jobs/chat");
    retry["state"] = json!("queued");
    retry["attempt"] = json!(2);
    let mut other = failed.clone();
    other["id"] = json!("changed");
    other["input"]["conversation"] = json!({"expected":"jobs/chat","parent":"jobs/chat"});
    app.admit_job(&other, None, None)?;
    assert_eq!(
        app.admit_job(&retry, Some(&failed), None)
            .unwrap_err()
            .to_string(),
        conversations::CHANGED
    );
    let deletion =
        json!({"session":"s","action":"delete","expected":"jobs/changed","confirm":true});
    conversations::api(&app, &deletion, true)?;
    app.commit_terminal(&failed)?;
    assert!(app.get("jobs", "chat")?.is_null());
    assert!(app
        .save("context_versions", &json!({"id":"late","session":"s"}))
        .is_err());
    assert!(app.get("context_versions", "late")?.is_null());
    let job = json!({"id":"b","created":2,"attempt":2,"state":"running"});
    app.admit_job(&job, None, None)?;
    app.commit_terminal(&json!({"id":"b","created":2,"attempt":1,"state":"done"}))?;
    assert_eq!(app.get("jobs", "b")?, job);
    Ok(())
}

#[test]
fn f08_f10_n08_index_binding_parity_and_runs_cursor() -> Result<()> {
    struct TemporaryHome(PathBuf);
    impl Drop for TemporaryHome {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    let root = TemporaryHome(std::env::temp_dir().join(format!("mh-f08-{}", uid())));
    let app = Core::open(root.0.join("home"), "http://127.0.0.1:17846".into())?;

    // Seed jobs: omitted binding, explicit binding: null, and non-null binding object
    app.save(
        "jobs",
        &json!({"id":"j1","state":"done","created":1,"input":{"kind":"chat"}}),
    )?;
    app.save(
        "jobs",
        &json!({"id":"j2","state":"done","created":2,"binding":null,"input":{"kind":"chat"}}),
    )?;
    app.save(
        "jobs",
        &json!({"id":"j3","state":"done","created":3,"binding":{"id":"b1"},"input":{"kind":"chat"}}),
    )?;

    // F10: both omitted binding and explicit binding: null appear in summary page; bound job excluded
    let (items, next_cursor, has_more) = app.list_jobs_page(50, None)?;
    assert!(!has_more);
    assert!(next_cursor.is_none());
    let ids: Vec<&str> = items.iter().map(|j| s(j, "id")).collect();
    assert_eq!(ids, vec!["j2", "j1"]);
    assert!(items[0].get("binding") == Some(&Value::Null));

    // F08: verify SQLite EXPLAIN QUERY PLAN uses idx_jobs_unbound without TEMP B-TREE
    {
        let db = app.db.lock().unwrap();
        let mut q = db.prepare(
            "EXPLAIN QUERY PLAN
             SELECT rowid, value FROM records
             WHERE bucket='jobs'
               AND json_extract(value, '$.binding') IS NULL
               AND rowid < 999999
             ORDER BY rowid DESC
             LIMIT 50",
        )?;
        let details: Vec<String> = q
            .query_map([], |r| r.get::<_, String>(3))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let joined = details.join(" | ");
        assert!(
            joined.contains("idx_jobs_unbound"),
            "expected idx_jobs_unbound in query plan: {joined}"
        );
        assert!(
            !joined.contains("TEMP B-TREE"),
            "unexpected TEMP B-TREE in query plan: {joined}"
        );
    }

    // N-08: harness runs cursor pagination
    for i in 0..5 {
        app.save(
            "harness_runs",
            &json!({"id":format!("r{i}"),"session":"s1","state":"done","created":i}),
        )?;
    }
    let (p1, cur1, more1) = app.list_harness_runs_cursor(None, 2, None)?;
    assert_eq!(p1.len(), 2);
    assert!(more1);
    let cur1 = cur1.unwrap().parse::<i64>()?;
    let (p2, cur2, more2) = app.list_harness_runs_cursor(None, 2, Some(cur1))?;
    assert_eq!(p2.len(), 2);
    assert!(more2);
    let cur2 = cur2.unwrap().parse::<i64>()?;
    let (p3, cur3, more3) = app.list_harness_runs_cursor(None, 2, Some(cur2))?;
    assert_eq!(p3.len(), 1);
    assert!(!more3);
    assert!(cur3.is_none());
    let mut all_ids: Vec<&str> = p1
        .iter()
        .chain(p2.iter())
        .chain(p3.iter())
        .map(|r| s(r, "id"))
        .collect();
    all_ids.sort_unstable();
    assert_eq!(all_ids, vec!["r0", "r1", "r2", "r3", "r4"]);
    Ok(())
}
