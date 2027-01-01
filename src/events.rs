//! Replay ring shared by all subscribers. Slow readers retain no private queue.
use super::*;
use axum::response::sse::{Event, KeepAlive, Sse};
use std::{collections::VecDeque, sync::Mutex};
use tokio::sync::watch;
const MAX: usize = 256;
struct Ring {
    seq: u64,
    items: VecDeque<Value>,
}
pub struct Bus {
    ring: Mutex<Ring>,
    wake: watch::Sender<()>,
}
impl Default for Bus {
    fn default() -> Self {
        Self {
            ring: Mutex::new(Ring {
                seq: now() * 1024,
                items: Default::default(),
            }),
            wake: watch::channel(()).0,
        }
    }
}
fn event(seq: u64, kind: &str, source: &str, session: &Value, run: &Value, data: Value) -> Value {
    json!({"schemaVersion":1,"id":seq.to_string(),"seq":seq,"timestamp":now(),"type":kind,"hostId":platform::HOST,"workspaceId":platform::WORKSPACE,"sessionId":session.as_str(),"runId":run.as_str(),"source":source,"data":data})
}
impl Bus {
    pub fn cursor(&self) -> u64 {
        self.ring.lock().unwrap().seq
    }
    pub fn subscribe_local(&self) -> watch::Receiver<()> {
        self.wake.subscribe()
    }
    pub fn record(&self, bucket: &str, v: &Value) {
        let (kind, session, run) = match bucket {
            "jobs" => ("job", &v["input"]["session"], &v["input"]["agentRun"]),
            "harness_runs" => ("run", &v["session"], &v["id"]),
            _ => return,
        };
        self.emit(
            &format!("{kind}.state"),
            &platform::reference(kind, s(v, "id")),
            session,
            run,
            json!({"state":v["state"]}),
        )
    }
    pub fn plugin(&self, id: &str, action: &str) {
        self.emit(
            "plugin.changed",
            &platform::reference("plugin", id),
            &Value::Null,
            &Value::Null,
            json!({"action":action}),
        )
    }
    pub(crate) fn emit(
        &self,
        kind: &str,
        source: &str,
        session: &Value,
        run: &Value,
        mut data: Value,
    ) {
        access::scrub(&mut data);
        let mut r = self.ring.lock().unwrap();
        if kind.ends_with(".state")
            && r.items
                .iter()
                .rev()
                .find(|e| e["source"] == source)
                .is_some_and(|e| {
                    e["data"] == data
                        && now().saturating_sub(e["timestamp"].as_u64().unwrap()) < 100
                })
        {
            return;
        }
        r.seq += 1;
        let e = event(r.seq, kind, source, session, run, data);
        if r.items.len() == MAX {
            r.items.pop_front();
        }
        r.items.push_back(e);
        drop(r);
        self.wake.send_replace(());
    }
    pub(crate) fn next(&self, pos: &mut u64, scopes: &[String]) -> Option<Value> {
        let r = self.ring.lock().unwrap();
        let floor = r.seq - r.items.len() as u64;
        if *pos < floor || *pos > r.seq {
            let prev = *pos;
            *pos = floor;
            return Some(event(
                floor,
                "stream.gap",
                "core",
                &Value::Null,
                &Value::Null,
                json!({"after":prev,"resync":true}),
            ));
        }
        let start = (*pos - floor) as usize;
        for e in r.items.iter().skip(start) {
            *pos += 1;
            if scopes.iter().any(|s| {
                s == "*"
                    || e["source"] == *s
                    || e["sessionId"]
                        .as_str()
                        .is_some_and(|id| *s == platform::reference("session", id))
            }) {
                return Some(e.clone());
            }
        }
        None
    }
}
pub fn subscribe(a: App, user: access::Principal, h: &HeaderMap, uri: &Uri) -> Response {
    let raw = h
        .get("last-event-id")
        .map(|v| v.to_str().unwrap_or(""))
        .or_else(|| {
            uri.query()?
                .split('&')
                .find_map(|v| v.strip_prefix("after="))
        });
    let pos = match raw.map(str::parse::<u64>).transpose() {
        Ok(v) => v.unwrap_or_else(|| a.events.ring.lock().unwrap().seq),
        Err(_) => return error(StatusCode::BAD_REQUEST, "BAD_CURSOR", "无效事件序号".into()),
    };
    let rx = a.events.wake.subscribe();
    let stream = futures_util::stream::unfold(
        (pos, rx, a, user),
        |(mut pos, mut rx, a, user)| async move {
            loop {
                let scopes = user.scopes(&a)?;
                if let Some(e) = a.events.next(&mut pos, &scopes) {
                    let msg = Event::default().id(pos.to_string()).data(e.to_string());
                    return Some((Ok::<_, std::convert::Infallible>(msg), (pos, rx, a, user)));
                }
                let _ = tokio::time::timeout(Duration::from_secs(2), rx.changed()).await;
            }
        },
    );
    let mut res = Sse::new(stream)
        .keep_alive(KeepAlive::new().interval(Duration::from_secs(10)))
        .into_response();
    res.headers_mut()
        .insert("cache-control", "no-store".parse().unwrap());
    res
}
#[test]
fn replay_filter_coalesce_gap() {
    let bus = Bus::default();
    let mut pos = bus.ring.lock().unwrap().seq;
    let j = json!({"id":"j","state":"running","input":{"session":"foo","secret":"hide"}});
    bus.record("jobs", &j);
    bus.record("jobs", &j);
    let scopes = [platform::reference("session", "foo")];
    let e = bus.next(&mut pos, &scopes).unwrap();
    assert!(!e.to_string().contains("hide"));
    assert!(bus.next(&mut pos, &scopes).is_none());
    bus.plugin("hidden", "install");
    assert!(bus.next(&mut pos, &scopes).is_none());
    for _ in 0..=MAX {
        bus.plugin("other", "reload")
    }
    assert_eq!(bus.next(&mut pos, &scopes).unwrap()["type"], "stream.gap");
}
