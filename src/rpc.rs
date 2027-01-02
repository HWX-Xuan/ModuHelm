//! V1 uses one stateless stdio process per call. Only the manifest tool is callable.
use super::*;
use std::io::{BufRead, BufReader, Read, Write};
const VERSION: &str = "2025-06-18";
static SERIAL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
pub fn eligible(a: &App, p: &Value) -> bool {
    services::eligible(a, p) && p["manifest"]["contributions"]["tool"].is_object()
}
pub fn tool_name(id: &str) -> String {
    if id == "install" {
        "plugin_ext_install".to_owned()
    } else {
        format!("plugin_{id}")
    }
}
pub fn snapshot(a: &App) -> Result<Value> {
    let mut map = json!({});
    for p in a.list("plugins")?.iter().filter(|p| eligible(a, p)) {
        let id = s(p, "id");
        let tool = &p["manifest"]["contributions"]["tool"];
        let name = tool_name(id);
        map[name] = json!({"id":id,"description":tool["description"],"digest":p["digest"],"epoch":p["epoch"],"executionClass":"serial-external"});
    }
    Ok(map)
}
struct Peer<R, W> {
    output: R,
    input: W,
}
impl<R: BufRead, W: Write> Peer<R, W> {
    fn send(&mut self, v: Value) -> Result<()> {
        writeln!(self.input, "{v}")?;
        self.input.flush()?;
        Ok(())
    }
    fn request(&mut self, id: u32, method: &str, params: Value) -> Result<Value> {
        self.send(json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}))?;
        for _ in 0..16 {
            let mut buf = Vec::new();
            (&mut self.output).take(65537).read_until(b'\n', &mut buf)?;
            ensure!(
                buf.len() <= 65536 && buf.last() == Some(&b'\n'),
                "RPC 帧异常"
            );
            let mut msg: Value = serde_json::from_slice(&buf)?;
            ensure!(msg["jsonrpc"] == "2.0", "RPC 协议错误");
            if msg.get("id").is_none() && s(&msg, "method").starts_with("notifications/") {
                continue;
            }
            ensure!(
                msg["id"] == id
                    && msg.get("method").is_none()
                    && msg.get("error").is_none()
                    && msg.get("result").is_some(),
                "RPC 返回错误或 ID 不符"
            );
            return Ok(msg["result"].take());
        }
        bail!("通知过多")
    }
    fn call(&mut self, t: &Value, args: Value) -> Result<Value> {
        let name = s(t, "name");
        if t["protocol"] == "jsonrpc" {
            return self.request(1, name, args);
        }
        let init=self.request(1,"initialize",json!({"protocolVersion":VERSION,"capabilities":{},"clientInfo":{"name":"moduhelm","version":env!("CARGO_PKG_VERSION")}}))?;
        ensure!(
            init["protocolVersion"] == VERSION && init["capabilities"]["tools"].is_object(),
            "MCP 协商失败"
        );
        self.send(json!({"jsonrpc":"2.0","method":"notifications/initialized"}))?;
        let list = self.request(2, "tools/list", json!({}))?;
        ensure!(
            list["tools"].as_array().is_some_and(|l| l
                .iter()
                .any(|x| x["name"] == name && x["inputSchema"]["type"] == "object")),
            "未发现声明工具"
        );
        let result = self.request(3, "tools/call", json!({"name":name,"arguments":args}))?;
        ensure!(result["content"].is_array(), "MCP 结果无效");
        Ok(result)
    }
}
fn check(a: &App, snap: &Value) -> Result<Value> {
    let p = a.get("plugins", s(snap, "id"))?;
    ensure!(
        eligible(a, &p) && services::matches(&p, snap),
        "插件未授权或版本已变化"
    );
    Ok(p)
}
pub async fn call(a: &App, snap: &Value, mut args: Value, run: Option<&str>) -> Result<Value> {
    ensure!(
        args.is_object() && args.to_string().len() <= 32768,
        "工具参数无效"
    );
    access::scrub(&mut args);
    let _slot = SERIAL.lock().await;
    let trace = uid();
    services::audit(
        a,
        &trace,
        run.unwrap_or("manager"),
        s(snap, "id"),
        "tools.execute",
        0,
        snap,
        "requested",
    )?;
    let run_cancel = run.and_then(|id| a.live.run_cancel_handles(id));
    let cancelled = || -> Result<bool> {
        Ok(if let Some(id) = run {
            if let Some((ref flag, _)) = run_cancel {
                if flag.load(Ordering::Acquire) {
                    return Ok(true);
                }
                if let Some(snap) = a.live.run_snapshot(id) {
                    return Ok(snap.cancel_requested || snap.state != "running");
                }
            }
            let r = a.get("harness_runs", id)?;
            r["cancelRequested"] == true || r["state"] != "running"
        } else {
            false
        })
    };
    if cancelled()? {
        bail!("CANCELLED")
    }
    let (mut child, (input, output), tool) = {
        let _lock = a.plugins.instances.lock().unwrap();
        let p = check(a, snap)?;
        let (child, pipes) = platform::sandbox::stdio(s(&p["files"], "tool.ps1"), &a.root)?;
        (child, pipes, p["manifest"]["contributions"]["tool"].clone())
    };
    let mut worker = tokio::task::spawn_blocking(move || {
        Peer {
            input,
            output: BufReader::new(output),
        }
        .call(&tool, args)
    });
    let deadline = tokio::time::sleep(Duration::from_secs(12));
    tokio::pin!(deadline);
    let res = loop {
        tokio::select! {
            reply = &mut worker => break reply.ok().and_then(Result::ok),
            _ = &mut deadline => break None,
            _ = async {
                if let Some((ref flag, ref notify)) = run_cancel {
                    if !flag.load(Ordering::Acquire) {
                        notify.notified().await;
                    }
                } else {
                    std::future::pending::<()>().await;
                }
            } => {
                if cancelled()? { bail!("CANCELLED") }
            }
            _ = tokio::time::sleep(Duration::from_millis(75)) => {
                if cancelled()? { bail!("CANCELLED") }
                check(a, snap)?;
            }
        }
    };
    child.terminate();
    let id = s(snap, "id");
    let plock = a.plugins.lock_plugin(id);
    let _pguard = plock.lock().unwrap_or_else(|e| e.into_inner());
    let mut map = a.plugins.instances.lock().unwrap();
    let mut p = check(a, snap)?;
    if cancelled()? {
        bail!("CANCELLED")
    }
    if res.is_none() {
        plugins::log(a, id, "error", "RPC failed or timed out")
    }
    p["failures"] = json!(if res.is_none() {
        p["failures"].as_u64().unwrap_or(0) + 1
    } else {
        0
    });
    if res.is_none() && p["pendingActivation"] == true && p["previous"].is_object() {
        plugins::save(a, &updates::rollback(&p)?, "autoRollback", &mut map)?;
        bail!("新版本工具激活失败，已回滚")
    }
    if res.is_some() {
        if p["pendingActivation"] == true {
            p["updateState"] = json!("active");
        }
        p["pendingActivation"] = json!(false);
    }
    if p["failures"] == 3 {
        p["enabled"] = json!(false);
        plugins::invalidate(a, id, &mut map);
        a.events.plugin(id, "quarantine");
    }
    plugins::persist(a, &mut p)?;
    if p["enabled"] != true {
        plugins::track(a, &p)
    }
    let mut result = res.context("进程异常、协议无效或超时")?;
    access::scrub(&mut result);
    Ok(
        json!({"ok":result["isError"]!=true,"result":result,"executionClass":"serial-external","isolation":{"token":"write-restricted-low","appContainer":false,"networkIsolated":false,"readIsolated":false,"jobObject":true}}),
    )
}
#[test]
fn rejects_wrong_rpc_id_and_long_lines() {
    for data in [
        b"{\"jsonrpc\":\"2.0\",\"id\":8,\"result\":{}}\n".to_vec(),
        vec![32; 66000],
    ] {
        let mut p = Peer {
            input: Vec::new(),
            output: std::io::Cursor::new(data),
        };
        assert!(p.request(1, "test", json!({})).is_err())
    }
}
