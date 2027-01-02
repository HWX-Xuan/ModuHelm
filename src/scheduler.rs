//! Admission is serialized only for sampling/checking/reserving, never for loading.
use super::*;
use std::sync::Mutex;
use tokio::sync::Mutex as AsyncMutex;

#[derive(Default)]
pub struct Scheduler {
    pub admission: AsyncMutex<()>,
    active: Mutex<usize>,
    gates: Mutex<HashMap<String, Arc<AsyncMutex<()>>>>,
    pending: Mutex<HashMap<String, Claim>>,
    streams: Mutex<HashMap<String, usize>>,
    pub closing: std::sync::atomic::AtomicBool,
}

#[derive(Clone, Copy)]
struct Claim {
    gpu: u64,
    vram: u64,
    ram: u64,
    // Limit against the sample prior to the first overlapping allocation.
    // A later hardware sample may already include part of a pending allocation.
    gpu_start: Option<u64>,
    ram_start: Option<u64>,
}

pub struct Reservation<'a>(&'a Scheduler, String);
impl Drop for Reservation<'_> {
    fn drop(&mut self) {
        self.0.pending.lock().unwrap().remove(&self.1);
    }
}

pub struct StreamLease(App, String);
impl Drop for StreamLease {
    fn drop(&mut self) {
        let mut streams = self.0.scheduler.streams.lock().unwrap();
        if let Some(n) = streams.get_mut(&self.1) {
            *n -= 1;
            if *n == 0 {
                streams.remove(&self.1);
            }
        }
    }
}

pub fn stream(a: &App, id: &str) -> StreamLease {
    *a.scheduler
        .streams
        .lock()
        .unwrap()
        .entry(id.into())
        .or_default() += 1;
    StreamLease(a.clone(), id.into())
}

fn available(
    sample: Option<u64>,
    pending: impl Iterator<Item = (Option<u64>, u64)>,
) -> Option<u64> {
    let mut before = None;
    let mut used = 0u64;
    for (start, n) in pending {
        if n == 0 {
            continue;
        }
        before = before.or(start);
        used = used.saturating_add(n);
    }
    match (sample, before) {
        (Some(free), Some(limit)) => Some(free.min(limit.saturating_sub(used))),
        (None, _) if used > 0 => Some(0),
        _ => sample,
    }
}
impl Scheduler {
    pub fn in_use(&self, id: &str) -> bool {
        self.streams.lock().unwrap().contains_key(id)
    }
    pub fn streaming(&self) -> bool {
        !self.streams.lock().unwrap().is_empty()
    }
    pub fn stream_rows(&self) -> Vec<(String, usize)> {
        let mut rows: Vec<(String, usize)> = self
            .streams
            .lock()
            .unwrap()
            .iter()
            .map(|(k, v)| (k.clone(), *v))
            .collect();
        rows.sort_by(|a, b| a.0.cmp(&b.0));
        rows
    }
    pub fn gate(&self, id: &str) -> Arc<AsyncMutex<()>> {
        self.gates
            .lock()
            .unwrap()
            .entry(id.into())
            .or_default()
            .clone()
    }
    pub fn pending_for(&self, gpu: u64) -> u64 {
        self.pending
            .lock()
            .unwrap()
            .values()
            .filter(|c| c.gpu == gpu)
            .map(|c| c.vram)
            .sum()
    }
    pub fn reserve(
        &self,
        m: &mut Value,
        req: &Value,
        cfg: &Value,
        hardware: &Value,
        ram: Option<u64>,
    ) -> Result<Option<Reservation<'_>>> {
        let gpu = req["gpu"].as_u64().unwrap_or(0);
        let card = &hardware["devices"][gpu as usize];
        let vram = m["need"].as_u64().unwrap_or(0);
        let need_ram = m["needRam"].as_u64().unwrap_or(0);
        if vram > 0 && req["gpu"].is_number() {
            ensure!(card.is_object(), "所选 GPU 不可用，请重新选择设备");
        }
        let mut pending = self.pending.lock().unwrap();
        let same = || pending.values().filter(|c| c.gpu == gpu && c.vram > 0);
        let free = card["free"].as_u64();
        let gpu_start = same().find_map(|c| c.gpu_start).or(free);
        let ram_start = pending
            .values()
            .filter(|c| c.ram > 0)
            .find_map(|c| c.ram_start)
            .or(ram);
        let vf = available(free, same().map(|c| (c.gpu_start, c.vram)));
        let rf = available(ram, pending.values().map(|c| (c.ram_start, c.ram)));
        recommend(m, &json!({"free":vf}), cfg);
        let low_ram = need_ram > 0
            && rf.is_some_and(|n| {
                n.saturating_sub(req["ramReserve"].as_u64().unwrap_or(0)) < need_ram
            });
        let policy = req["policy"].as_str().unwrap_or(s(cfg, "policy"));
        if (m["low"] == true || low_ram) && policy != "force" {
            if policy == "queue" {
                return Ok(None);
            }
            bail!("VRAM_LOW")
        }
        let key = uid();
        pending.insert(
            key.clone(),
            Claim {
                gpu,
                vram,
                ram: need_ram,
                gpu_start,
                ram_start,
            },
        );
        Ok(Some(Reservation(self, key)))
    }
}
#[cfg(windows)]
pub fn free_ram(_: &App) -> Option<u64> {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut m = MEMORYSTATUSEX::default();
    m.dwLength = std::mem::size_of_val(&m) as u32;
    // The OS fills this fixed-size output structure synchronously.
    (unsafe { GlobalMemoryStatusEx(&mut m) } != 0).then_some(m.ullAvailPhys / 1048576)
}
#[cfg(not(windows))]
pub fn free_ram(a: &App) -> Option<u64> {
    a.system.lock().unwrap()["free"].as_u64()
}

// A v1 policy is a pure decision table. It never receives jobs or host handles.
const HOST_LIMIT: usize = 8;
fn propose(spec: &Value, view: &Value) -> Result<Value> {
    ensure!(
        spec["major"] == 1
            && spec.as_object().is_some_and(|m| m
                .keys()
                .all(|k| matches!(k.as_str(), "major" | "plan" | "busyPlan"))),
        "invalid_policy"
    );
    let plan = if view["active"] != 0 && spec.get("busyPlan").is_some() {
        &spec["busyPlan"]
    } else {
        &spec["plan"]
    };
    let limit = plan["concurrency"]
        .as_u64()
        .context("invalid_concurrency")?;
    let floor = plan["parallelRamMiB"].as_u64().context("invalid_ram")?;
    ensure!(
        plan.as_object().is_some_and(|m| m.len() == 2),
        "unsupported_field"
    );
    ensure!(
        (1..=HOST_LIMIT as u64).contains(&limit) && floor <= 65536,
        "outside_host_limits"
    );
    Ok(plan.clone())
}

pub fn bind(a: &App, r: &Value) -> Result<Value> {
    let _registry = a.plugins.instances.lock().unwrap();
    if r["action"] == "default" {
        if let Some(expected) = r.get("expected") {
            ensure!(
                a.get("settings", "scheduler-policy")?["subject"] == *expected,
                "策略已变化，请刷新"
            );
        }
        a.remove("settings", "scheduler-policy")?;
        return Ok(json!({"provider":"official-scheduler"}));
    }
    ensure!(
        r["action"] == "bind" && r["confirm"] == true,
        "需要确认策略"
    );
    let p = a.get("plugins", s(r, "id"))?;
    ensure!(
        plugins::available(a, &p) && access::trusted(&p) && p["digest"] == r["digest"],
        "插件未授权或摘要变化"
    );
    let file = package::decode(&p["files"]["scheduler.v1.json"])?;
    ensure!(file.len() <= 4096, "调度策略过大");
    let spec: Value = serde_json::from_slice(&file)?;
    ensure!(spec["major"] == 1, "不支持的调度协议");
    let row = json!({"id":"scheduler-policy","subject":services::identity(&p),"spec":spec});
    a.save("settings", &row)?;
    Ok(row)
}

pub fn overview(a: &App) -> Result<Value> {
    let _registry = a.plugins.instances.lock().unwrap();
    let active = *a.scheduler.active.lock().unwrap();
    let current = decide(a, active);
    let selected = a.get("settings", "scheduler-policy")?["subject"].clone();
    let effective_id = s(&current, "provider");
    let effective_identity = if effective_id == "official-scheduler" {
        publisher::builtin_identity()
    } else {
        a.get("plugins", effective_id)
            .ok()
            .filter(Value::is_object)
            .map(|p| publisher::plugin_identity(&p))
            .unwrap_or_else(|| publisher::native_identity(false))
    };
    let selected_identity = if selected.is_object() {
        a.get("plugins", s(&selected, "id"))
            .ok()
            .filter(Value::is_object)
            .map(|p| publisher::plugin_identity(&p))
            .unwrap_or_else(|| publisher::native_identity(false))
    } else {
        publisher::builtin_identity()
    };
    Ok(json!({
        "id": current["provider"],
        "fallback": current["fallbackReason"],
        "selected": selected,
        "selectedIdentity": selected_identity,
        "effective": {
            "id": effective_id,
            "official": effective_id == "official-scheduler",
            "identity": effective_identity
        },
        "identity": effective_identity
    }))
}
struct PolicySnapshot {
    ram: Option<u64>,
    requested: Option<Value>,
    spec: Option<Value>,
    fallback: Option<String>,
}
fn snapshot_policy(a: &App) -> PolicySnapshot {
    let ram = free_ram(a);
    let mut requested = None;
    let mut spec = None;
    let mut fallback = None;
    let res = (|| -> Result<()> {
        let row = a.get("settings", "scheduler-policy")?;
        if row.is_null() {
            return Ok(());
        }
        let snap = &row["subject"];
        requested = Some(snap["id"].clone());
        let p = a.get("plugins", s(snap, "id"))?;
        ensure!(
            services::matches(&p, snap) && plugins::available(a, &p) && access::trusted(&p),
            "provider_unavailable"
        );
        spec = Some(row["spec"].clone());
        Ok(())
    })();
    if let Err(e) = res {
        fallback = Some(e.to_string());
    }
    PolicySnapshot {
        ram,
        requested,
        spec,
        fallback,
    }
}
fn evaluate(snap: &PolicySnapshot, active: usize) -> Value {
    let view = json!({"active":active,"freeRamMiB":snap.ram});
    let mut d = json!({"view":view,"provider":"official-scheduler","limit":HOST_LIMIT});
    if let Some(ref req) = snap.requested {
        d["requested"] = req.clone();
    }
    if let Some(ref reason) = snap.fallback {
        d["fallbackReason"] = json!(reason);
    } else if let Some(ref spec) = snap.spec {
        match propose(spec, &view) {
            Ok(plan) => {
                let low = plan["parallelRamMiB"]
                    .as_u64()
                    .is_some_and(|floor| floor > 0 && snap.ram.is_none_or(|n| n < floor));
                d["limit"] = if low {
                    json!(1)
                } else {
                    plan["concurrency"].clone()
                };
                d["plan"] = plan;
                if let Some(ref req) = snap.requested {
                    d["provider"] = req.clone();
                }
            }
            Err(e) => {
                d["fallbackReason"] = json!(e.to_string());
            }
        }
    }
    // Unknown or critically low host memory cannot enable parallel execution.
    if snap.ram.is_none_or(|n| n < 512) {
        d["limit"] = json!(1);
        d["memoryGuard"] = json!(true);
    }
    d
}
fn decide(a: &App, active: usize) -> Value {
    let snap = snapshot_policy(a);
    evaluate(&snap, active)
}

pub struct Permit(App);
impl Drop for Permit {
    fn drop(&mut self) {
        *self.0.scheduler.active.lock().unwrap() -= 1;
    }
}
pub async fn admit(a: &App, j: &mut Value) -> Result<Permit> {
    let job_id = s(j, "id").to_owned();
    let cancel_handles = a.live.job_cancel_handles(&job_id);
    let mut waiting = false;
    loop {
        if a.live.is_job_cancelled(&job_id) || a.get("cancel", &job_id)?.is_object() {
            bail!("CANCELLED");
        }
        // Snapshot policy and memory outside the active-count critical section.
        let snap = snapshot_policy(a);
        let (decision, permit) = {
            let mut n = a.scheduler.active.lock().unwrap();
            let d = evaluate(&snap, *n);
            let permit = if *n < d["limit"].as_u64().unwrap_or(1) as usize {
                *n += 1;
                Some(Permit(a.clone()))
            } else {
                None
            };
            (d, permit)
        };
        if let Some(permit) = permit {
            ensure!(
                !a.live.is_job_cancelled(&job_id) && !a.get("cancel", &job_id)?.is_object(),
                "CANCELLED"
            );
            j["scheduling"] = decision;
            j["state"] = json!("queued");
            a.live.update_job_state(&job_id, "queued");
            return Ok(permit);
        }
        if !waiting {
            j["state"] = json!("waiting");
            j["scheduling"] = decision;
            a.save("jobs", j)?;
            waiting = true;
        }
        if let Some((ref flag, ref notify)) = cancel_handles {
            if flag.load(Ordering::Acquire) {
                bail!("CANCELLED");
            }
            let _ = tokio::time::timeout(Duration::from_millis(100), notify.notified()).await;
        } else {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn policy_is_advisory() {
        let view = json!({"active":1,"freeRamMiB":2000});
        let plan = json!({"concurrency":2,"parallelRamMiB":256});
        let mut spec = json!({"major":1,"plan":plan});
        assert_eq!(propose(&spec, &view).unwrap(), plan);
        for bad in [json!(0), json!(-1), json!(9), json!(2.5), json!("1")] {
            spec["busyPlan"] = plan.clone();
            spec["busyPlan"]["concurrency"] = bad;
            assert!(propose(&spec, &view).is_err());
        }
        spec["busyPlan"] = plan;
        spec["busyPlan"]["policy"] = json!("force");
        assert!(propose(&spec, &view).is_err());
        spec["busyPlan"] = json!({"concurrency":1,"parallelRamMiB":65537});
        assert!(propose(&spec, &view).is_err());
    }
    fn hw(free: u64) -> Value {
        json!({"devices":[{"free":free},{"free":12000}]})
    }
    #[test]
    fn admission_accounts_for_partial_allocations_and_gpus() {
        let sch = Scheduler::default();
        let cfg = json!({"reserve":0});
        let request = json!({"policy":"queue"});
        let claim = |n, req: &Value, free| {
            sch.reserve(&mut json!({"need":n}), req, &cfg, &hw(free), Some(12000))
                .unwrap()
        };
        let a = claim(8000, &request, 12000).unwrap();
        assert!(claim(5000, &request, 12000).is_none());
        assert!(claim(4000, &request, 7000).is_some());
        assert!(claim(8000, &json!({"gpu":1}), 12000).is_some());
        assert!(claim(8000, &json!({"policy":"force"}), 12000).is_some());
        drop(a);
        assert_eq!(sch.pending_for(0), 0);
        assert!(claim(8000, &request, 12000).is_some());
    }
    #[test]
    fn parallel_submissions_do_not_oversubscribe() {
        let sch = Scheduler::default();
        let sync = std::sync::Barrier::new(8);
        std::thread::scope(|scope| {
            let handles: Vec<_> = (0..8)
                .map(|_| {
                    scope.spawn(|| {
                        let lease = sch
                            .reserve(
                                &mut json!({"need":0,"needRam":7000}),
                                &json!({"policy":"queue"}),
                                &json!({}),
                                &hw(0),
                                Some(12000),
                            )
                            .unwrap();
                        sync.wait();
                        lease.is_some() as u32
                    })
                })
                .collect();
            assert_eq!(
                handles.into_iter().map(|h| h.join().unwrap()).sum::<u32>(),
                1
            );
        });
    }
}
