//! Windows implementation. Replace these bindings per target, not in API handlers.
use super::*;
pub(crate) use crate::{
    local as files, managed as process, native as notifications, security as credentials,
    security as ipc, wsandbox as sandbox,
};
pub fn has_window() -> bool {
    viewer::main_window().is_some()
}
pub fn monitor(rt: &tokio::runtime::Runtime, a: &App) {
    rt.spawn(hardware::monitor(a.clone()));
    rt.spawn(desktop::monitor_system(a.clone()));
}
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionHost {
    id: &'static str,
    os: &'static str,
    remote: bool,
}
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    id: &'static str,
    host_id: &'static str,
    roots: Vec<String>,
}
pub const HOST: &str = "local";
pub const WORKSPACE: &str = "default";
#[derive(Debug, PartialEq)]
pub struct Resource<'a> {
    pub kind: &'a str,
    pub id: &'a str,
}
impl<'a> Resource<'a> {
    pub fn parse(raw: &'a str) -> Option<Self> {
        let (kind, id) = raw.strip_prefix("mh://local/default/")?.split_once('/')?;
        (matches!(
            kind,
            "root" | "plugin" | "job" | "run" | "session" | "provider" | "widget" | "adapter"
        ) && !id.is_empty()
            && id.len() <= 128
            && !id.starts_with('.')
            && !id.ends_with('.')
            && !id.contains("..")
            && id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c)))
        .then_some(Self { kind, id })
    }
}
pub fn reference(kind: &str, id: &str) -> String {
    format!("mh://{HOST}/{WORKSPACE}/{kind}/{id}")
}
fn capabilities(a: &App) -> Value {
    let host = ExecutionHost {
        id: HOST,
        os: std::env::consts::OS,
        remote: false,
    };
    let workspace = Workspace {
        id: WORKSPACE,
        host_id: HOST,
        roots: vec![reference("root", "managed")],
    };
    let display = viewer::display_pid(a).is_some();
    json!({"host":host,"workspace":workspace,"files":"local","credentials":"host-only","ipc":"named-pipe","process":"job-object","sandbox":{"token":"write-restricted-low","appContainer":false,"networkIsolated":false,"readIsolated":false},"notifications":display,"clipboard":if display {"file-drop"}else{"unavailable"},"picker":display,"windows":display,"attached":display && !has_window(),"hardware":["system","gpu"],"remoteDevices":false,"concurrentTools":true,"extensions":{"schemaVersion":1,"packageVersions":[1,2],"safeMode":a.plugins.safe,"ui":["panel","web"],"desktopWidgets":has_window()&&!a.plugins.safe,"transports":["jsonrpc-stdio","mcp-stdio"]}})
}
#[test]
fn opaque_references() {
    assert_eq!(Resource::parse(&reference("run", "r_1")).unwrap().id, "r_1");
    for v in [
        "mh://remote/default/job/x",
        "mh://local/default/job/..",
        "mh://local/default/job/a/b",
        "mh://local/default/job/%2f",
        "file:///c:/",
    ] {
        assert!(Resource::parse(v).is_none());
    }
}

pub fn discovery(a: &App) -> Value {
    let agent: Value = serde_json::from_str(include_str!("../SDK/schema/actions.v1.json"))
        .expect("embedded action catalog");
    let mut info = json!({"platform":platform::capabilities(a),"appVersion":env!("CARGO_PKG_VERSION"),"agent":agent,"version":3,"jobs":["chat","benchmark","load","synth","asr","design","reference","audio","timeline"],"policies":["queue","force","ask"],"api":["POST /api/clients","GET /api/identity","GET /api/resources/{kind}/{id}","GET /api/events","GET/POST /api/plugins","POST /api/bridge","POST /api/plugin-dev/create","POST /api/plugin-dev/preview","POST /api/plugin-dev/package","GET /api/state","GET/POST /api/providers","GET /api/capabilities","GET /api/hardware","GET /api/engines","POST /api/engines","POST /api/engines/forget","POST /api/engines/discover","GET /api/sdk","GET /api/sdk/schema.json","GET/POST /api/context/versions","POST /api/context/policy","POST /api/context/plan","POST /api/context/summarize","GET /api/instances","POST /api/instances","GET /api/params/schema","POST /api/params/validate","GET /api/adapters","POST /api/adapters","GET /api/status","GET /api/timeline","POST /api/timeline","POST /api/metadata","POST /api/window","POST /api/attachments","POST /api/local-file","POST /api/notify","POST /api/settings","POST /api/models","POST /api/models/order","POST /api/models/recycle","POST /api/models/delete-plan","POST /api/models/delete","POST /api/forget","POST /api/reveal","POST /api/unload","GET /api/jobs","POST /api/jobs","GET /api/jobs/{id}","GET /api/jobs/{id}/log","POST /api/jobs/{id}/cancel","POST /api/jobs/{id}/retry","GET /api/voices/{id}","GET /api/files/{id}/{name}","POST /api/folder/{id}","POST /api/picker","POST /api/ready","POST /api/show","GET /api/exit/status","POST /api/exit","GET /v1/models","POST /v1/chat/completions"]});
    info["agent"]["capabilityActions"] =
        serde_json::from_str(include_str!("../SDK/schema/capability-actions.v1.json")).unwrap();
    let routes = info["agent"]["actions"]
        .as_array()
        .unwrap()
        .iter()
        .chain(
            info["agent"]["capabilityActions"]
                .as_array()
                .unwrap()
                .iter(),
        )
        .flat_map(|x| [x.get("endpoint"), x.get("messageEndpoint")])
        .flatten()
        .cloned()
        .collect::<Vec<_>>();
    let api = info["api"].as_array_mut().unwrap();
    for route in routes {
        if !api.contains(&route) {
            api.push(route)
        }
    }
    info
}
