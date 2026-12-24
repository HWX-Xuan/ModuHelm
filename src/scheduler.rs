//! Admission is serialized only for sampling/checking/reserving, never for loading.
use super::*;
use std::sync::Mutex;
use tokio::sync::Mutex as AsyncMutex;

#[derive(Default)]
pub struct Scheduler {
    pub admission: AsyncMutex<()>,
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

#[cfg(test)]
mod tests {
    use super::*;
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
