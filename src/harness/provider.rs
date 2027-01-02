//! Harness v1. The adapter controls the loop. Core owns approvals, jobs and evidence.
use super::*;
use std::process::Stdio;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
const OFFICIAL: &str = "official-harness";
fn official() -> Value {
    json!({"id":OFFICIAL,"major":1,"approvals":true,"cancel":true,"pauseResume":"review-required","trace":true,"toolProtocols":["openai-tools","plugin-rpc"]})
}
fn validate(d: &Value) -> Result<()> {
    package::keys(
        d,
        &[
            "id",
            "major",
            "approvals",
            "cancel",
            "pauseResume",
            "trace",
            "toolProtocols",
        ],
    )?;
    ensure!(
        package::id_ok(s(d, "id"))
            && d["id"] != OFFICIAL
            && publisher::check_reserved_id(s(d, "id")).is_ok()
            && d["major"] == 1
            && d["approvals"] == true
            && d["cancel"] == true
            && d["trace"] == true
            && d["pauseResume"] == "checkpoint"
            && d["toolProtocols"] == json!(["host-model-v1"]),
        "不兼容或冒用保留标识的 Harness 声明"
    );
    Ok(())
}
pub fn external(r: &Value) -> bool {
    r["provider"]["id"].is_string() && r["provider"]["id"] != OFFICIAL
}
fn current(a: &App, d: &Value) -> Result<Value> {
    let p = a.get("harness_providers", s(d, "id"))?;
    ensure!(
        !a.plugins.safe && p["enabled"] == true && p["provider"] == *d,
        "Harness 已停用或修订已变化，请重新绑定"
    );
    Ok(p)
}
pub fn binding(a: &App, sid: &str) -> Result<Value> {
    let row = a.get("harness_bindings", sid)?;
    let d = &row["provider"];
    if !d.is_object() || d["id"] == OFFICIAL {
        return Ok(official());
    }
    current(a, d)?;
    Ok(d.clone())
}
pub fn recovery(a: &App, r: &Value) -> &'static str {
    if !r["acknowledgedAt"].is_null() {
        return "unavailable";
    }
    match s(r, "state") {
        "paused" if external(r) => {
            if r["checkpoint"].is_string()
                && checked(a, r).is_ok()
                && binding(a, s(r, "session")).is_ok_and(|d| d == r["provider"])
            {
                "checkpoint"
            } else {
                "unavailable"
            }
        }
        "paused" => "checkpoint",
        "interrupted" if !external(r) => "review-required",
        _ => "unavailable",
    }
}
pub async fn manage(a: &App, q: &Value) -> Result<Value> {
    let _guard = run_lock().lock().await;
    let id = s(q, "id");
    let sid = s(q, "session");
    match s(q, "action") {
        "list" => {
            let mut off = official();
            off["identity"] = publisher::builtin_identity();
            let mut list = vec![off];
            if !a.plugins.safe {
                list.extend(
                    a.list("harness_providers")?
                        .into_iter()
                        .filter(|p| p["enabled"] == true)
                        .map(|p| {
                            let mut d = p["provider"].clone();
                            d["identity"] = publisher::native_identity(false);
                            d
                        }),
                )
            }
            let bound = a.get("harness_bindings", sid)?["provider"]["id"]
                .as_str()
                .unwrap_or(OFFICIAL)
                .to_owned();
            let bound_identity = publisher::native_identity(bound == OFFICIAL);
            Ok(
                json!({"nativeWarning":capabilities::NATIVE_WARNING,"providers":list,"bound":bound,"boundIdentity":bound_identity}),
            )
        }
        "register" => {
            ensure!(
                q["trustNative"] == true && !a.plugins.safe,
                "需要单独确认 trustNative，安全模式不可登记。{}",
                capabilities::NATIVE_WARNING
            );
            let mut d = q["provider"].clone();
            validate(&d)?;
            let exe = s(q, "executable");
            let script = s(q, "script");
            ensure!(
                Path::new(exe).is_absolute() && Path::new(script).is_absolute(),
                "需要绝对路径"
            );
            let key = s(&d, "id").to_owned();
            let old = a.get("harness_providers", &key)?;
            ensure!(
                !a.list("harness_runs")?
                    .iter()
                    .any(|r| r["provider"]["id"] == key && active_state(s(r, "state"))),
                "运行中不能替换执行器"
            );
            ensure!(
                !old.is_object() || q["previous"] == old["provider"]["generation"],
                "需确认旧代次"
            );
            d["generation"] = json!(uid());
            let p = json!({"id":key,"provider":d,"enabled":true,"executable":exe,"script":script,"exeHash":capabilities::digest(exe)?,"scriptHash":capabilities::digest(script)?});
            a.save("harness_providers", &p)?;
            Ok(d)
        }
        "disable" => {
            let mut p = a.get("harness_providers", id)?;
            ensure!(
                p.is_object() && p["provider"]["generation"] == q["generation"],
                "代次不匹配"
            );
            p["enabled"] = json!(false);
            a.save("harness_providers", &p)?;
            for mut run in a.list("harness_runs")? {
                if run["provider"] == p["provider"] && active_state(s(&run, "state")) {
                    run["cancelRequested"] = json!(true);
                    run["state"] = json!("cancelling");
                    push_event(&mut run, "provider_disabled", json!({}));
                    a.save("harness_runs", &run)?;
                }
            }
            Ok(json!({"disabled":true}))
        }
        "bind" => {
            ensure!(
                !sid.is_empty()
                    && !sid.starts_with("__")
                    && !a
                        .list("harness_runs")?
                        .iter()
                        .any(|r| r["session"] == sid && active_state(s(r, "state"))),
                "会话无效或运行中"
            );
            if let Some(expected) = q.get("expectedGeneration") {
                ensure!(
                    a.get("harness_bindings", sid)?["provider"]["generation"] == *expected,
                    "绑定已变化，请刷新"
                );
            }
            let d = if id == OFFICIAL {
                official()
            } else {
                let p = a.get("harness_providers", id)?;
                ensure!(
                    p["provider"]["generation"].is_string()
                        && p["provider"]["generation"] == q["generation"],
                    "代次不匹配"
                );
                current(a, &p["provider"])?;
                p["provider"].clone()
            };
            a.save("harness_bindings", &json!({"id":sid,"provider":d}))?;
            Ok(d)
        }
        _ => bail!("未知 Harness 操作"),
    }
}
pub(super) fn overview(a: &App) -> Result<Vec<Value>> {
    let bindings = a.list("harness_bindings")?;
    let mut rows = vec![];
    for p in a.list("harness_providers")? {
        let d = &p["provider"];
        let sessions = bindings
            .iter()
            .filter(|b| b["provider"] == *d)
            .map(|b| &b["id"])
            .collect::<Vec<_>>();
        if p["enabled"] == true || !sessions.is_empty() {
            rows.push(
                json!({"id":d["id"],"generation":d["generation"],"enabled":p["enabled"],
                "sessions":sessions,"active":checked(a,&p).is_ok(),"identity":publisher::native_identity(s(d,"id")==OFFICIAL)}),
            )
        }
    }
    for b in bindings.iter().filter(|b| external(b)) {
        let d = &b["provider"];
        if !rows.iter().any(|r| r["generation"] == d["generation"]) {
            let sessions = bindings
                .iter()
                .filter(|v| v["provider"] == *d)
                .map(|v| &v["id"])
                .collect::<Vec<_>>();
            rows.push(json!({"id":d["id"],"generation":d["generation"],"enabled":false,"active":false,"sessions":sessions,"identity":publisher::native_identity(s(d,"id")==OFFICIAL)}))
        }
    }
    Ok(rows)
}
fn checked(a: &App, run: &Value) -> Result<Value> {
    let p = current(a, &run["provider"])?;
    for (field, hash) in [("script", "scriptHash"), ("executable", "exeHash")] {
        ensure!(
            capabilities::digest(s(&p, field))? == p[hash],
            "Harness 文件已变更"
        )
    }
    Ok(p)
}
async fn exchange(a: &App, run: &Value, phase: &str) -> Result<Value> {
    let p = checked(a, run)?;
    let mut cmd = command(s(&p, "executable"));
    cmd.arg(s(&p, "script"))
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if let Ok(root) = std::env::var("SystemRoot") {
        cmd.env("SystemRoot", root);
    }
    let mut proc = crate::managed::Managed::start(&mut cmd, json!({}))?;
    let msg = json!({"major":1,"run":run["id"],"phase":phase,"prompt":run["prompt"],"text":run["modelText"],"checkpoint":run["checkpoint"]});
    let mut input = proc.child.stdin.take().unwrap();
    input.write_all(msg.to_string().as_bytes()).await?;
    drop(input);
    let mut bytes = vec![];
    proc.child
        .stdout
        .take()
        .unwrap()
        .take(65537)
        .read_to_end(&mut bytes)
        .await?;
    ensure!(
        bytes.len() <= 65536 && proc.child.wait().await?.success(),
        "Harness 协议输出无效"
    );
    let v: Value = serde_json::from_slice(&bytes)?;
    ensure!(
        v["major"] == 1 && v["run"] == run["id"],
        "Harness 回执不匹配"
    );
    Ok(v)
}
async fn drive(a: &App, id: &str, initial: &Value) -> Result<()> {
    let mut phase = if initial["checkpoint"].is_string() {
        "resume"
    } else {
        "start"
    };
    loop {
        let run = mutate(a, id, |r| {
            ensure!(r["cancelRequested"] != true, "已停止");
            r["state"] = json!("running");
            Ok(())
        })
        .await?;
        let v = tokio::time::timeout(Duration::from_secs(30), exchange(a, &run, phase)).await??;
        let op = s(&v, "action");
        mutate(a, id, |r| {
            push_event(r, "provider_action", json!({"phase":phase,"action":op}));
            Ok(())
        })
        .await?;
        match (phase, op) {
            ("start", "approve") => {
                let step = uid();
                mutate(a,id,|r|{add_step(r,json!({"type":"tool","id":step,"title":"允许本次模型调用","name":"plugin_harness_model","status":"running"}));Ok(())}).await?;
                let outcome = request_approval(
                    a,
                    id,
                    &step,
                    &step,
                    "plugin_harness_model",
                    &json!({"model":run["model"],"provider":run["provider"]["id"]}),
                    &format!("plugin:harness:{id}"),
                )
                .await?;
                let allowed = matches!(outcome, ApprovalOutcome::Allowed);
                mutate(a, id, |r| {
                    update_step(r, &step, |x| {
                        x["status"] = json!(if allowed { "done" } else { "denied" });
                        x["ended"] = json!(now())
                    });
                    Ok(())
                })
                .await?;
                ensure!(allowed, "本次调用未获批准");
                phase = "approved";
            }
            ("approved", "model") => {
                let job=mutate(a,id,|r|{
 ensure!(r["cancelRequested"]!=true,"已停止");current(a,&r["provider"])?;
 let mut request=json!({"kind":"chat","internal":true,"agentRun":id,"session":r["session"],
 "messages":r["messages"],"model":r["model"],"branchParent":r["conversation"]["parent"]});
 if r["maxOutput"].is_number(){request["max_tokens"]=r["maxOutput"].clone()}
 let j=engines::submit(a.clone(),request,None)?;
 r["activeJob"]=j["id"].clone();r["context"]=j["context"].clone();
 add_step(r,json!({"id":j["id"],"type":"model","jobId":j["id"],"model":j["input"]["model"],"turn":1,"status":"running"}));
 Ok(())}).await?;
                loop {
                    tokio::time::sleep(Duration::from_millis(55)).await;
                    let j = a.get("jobs", s(&job, "activeJob"))?;
                    if matches!(s(&j, "state"), "queued" | "running" | "waiting") {
                        continue;
                    }
                    if j["state"] == "cancelled" {
                        bail!("CANCELLED")
                    }
                    mutate(a, id, |r| {
                        update_step(r, s(&job, "activeJob"), |x| {
                            x["status"] = j["state"].clone();
                            x["ended"] = json!(now());
                            x["text"] = j["result"]["text"].clone();
                            x["usage"] = j["result"]["usage"].clone()
                        });
                        r["activeJob"] = Value::Null;
                        r["modelText"] = j["result"]["text"].clone();
                        Ok(())
                    })
                    .await?;
                    ensure!(j["state"] == "done", "模型作业未完成");
                    break;
                }
                phase = "result"
            }
            ("result", "pause") | ("result", "finish") | ("resume", "finish") => {
                mutate(a, id, |r| {
                    ensure!(r["cancelRequested"] != true, "已停止");
                    current(a, &r["provider"])?;
                    if op == "pause" {
                        ensure!(
                            v["checkpoint"]
                                .as_str()
                                .is_some_and(|x| !x.is_empty() && x.len() < 4096),
                            "缺少检查点"
                        );
                        r["checkpoint"] = v["checkpoint"].clone();
                        r["state"] = json!("paused");
                        push_event(r, "run_paused", json!({"reason":"provider_checkpoint"}))
                    } else {
                        let text = v["text"].as_str().context("缺少最终结果")?;
                        r["result"] = json!({"text":text});
                        r["state"] = json!("done");
                        r["ended"] = json!(now());
                        r["messages"]
                            .as_array_mut()
                            .unwrap()
                            .push(json!({"role":"assistant","content":text}));
                        r["checkpoint"] = Value::Null;
                        push_event(r, "run_done", json!({}))
                    }
                    Ok(())
                })
                .await?;
                return Ok(());
            }
            _ => bail!("不允许的 Harness 状态转移"),
        }
    }
}
pub async fn execute(a: &App, initial: &Value) -> Result<()> {
    let id = s(initial, "id");
    let result = tokio::select! {
    result=drive(a,id,initial)=>result,
    _=async{loop{tokio::time::sleep(Duration::from_millis(75)).await;if a.get("harness_runs",id).is_ok_and(|r|r["cancelRequested"]==true){break}}}=>Ok(())
    };
    result
}
#[test]
fn reserved_identity() {
    let mut d = official();
    assert!(validate(&d).is_err());
    d["id"] = json!("independent");
    d["pauseResume"] = json!("checkpoint");
    d["toolProtocols"] = json!(["host-model-v1"]);
    assert!(validate(&d).is_ok());
    d["major"] = json!(2);
    assert!(validate(&d).is_err())
}
