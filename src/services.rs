//! Versioned, local data-only services. A declaration cannot request host resources.
use super::*;
pub fn identity(p: &Value) -> Value {
    json!({"id":p["id"],"digest":p["digest"],"epoch":p["epoch"]})
}
pub fn matches(p: &Value, snap: &Value) -> bool {
    ["id", "digest", "epoch"]
        .iter()
        .all(|k| p[*k].is_string() && p[*k] == snap[*k])
}
pub fn eligible(a: &App, p: &Value) -> bool {
    plugins::available(a, p) && access::trusted(p) && access::allowed(p, "tools.execute")
}
#[allow(clippy::too_many_arguments)]
pub fn audit(
    a: &App,
    trace: &str,
    caller: &str,
    id: &str,
    scope: &str,
    depth: usize,
    snap: &Value,
    state: &str,
) -> Result<()> {
    a.save("service_audit",&json!({"id":uid(),"traceId":trace,"caller":caller,"serviceId":id,"scope":scope,"depth":depth,
    "epoch":snap.get("epoch").unwrap_or(&snap["generation"]),"digest":snap.get("digest").unwrap_or(&snap["revision"]),"state":state,"at":now()}))
}
fn declaration(p: &Value) -> Result<Value> {
    let d: Value = serde_json::from_slice(&package::decode(&p["files"]["service.v1.json"])?)?;
    package::keys(
        &d,
        &[
            "contract",
            "major",
            "input",
            "output",
            "timeoutMs",
            "steps",
            "operation",
            "from",
            "to",
        ],
    )?;
    ensure!(
        d["major"] == 1 && package::id_ok(s(&d, "contract")),
        "不兼容的服务契约"
    );
    ensure!(
        d["timeoutMs"]
            .as_u64()
            .is_some_and(|v| (100..=60000).contains(&v)),
        "服务超时无效"
    );
    ensure!(
        matches!(s(&d, "input"), "text/plain" | "application/json")
            && matches!(s(&d, "output"), "text/plain" | "application/json"),
        "不支持的服务类型"
    );
    Ok(d)
}
fn contract(d: &Value) -> String {
    format!("{}@{}", s(d, "contract"), d["major"])
}
fn link(a: &App, id: &str) -> Result<Value> {
    let p = a.get("plugins", id)?;
    ensure!(
        eligible(a, &p),
        "插件 {id} 缺少信任、启用或 tools.execute 授权"
    );
    let d = declaration(&p)?;
    ensure!(
        matches!(
            s(&d, "operation"),
            "pass" | "replace" | "summary" | "pipeline"
        ),
        "禁止的服务操作"
    );
    Ok(json!({"id":contract(&d),"subject":identity(&p),"definition":d,"generation":uid()}))
}
pub(super) fn expand(
    a: &App,
    key: &str,
    stack: &mut Vec<String>,
    nodes: &mut Vec<Value>,
    ty: &mut String,
    schema: &mut String,
) -> Result<()> {
    ensure!(stack.len() < 8 && nodes.len() < 32, "调用深度或步骤数超限");
    ensure!(!stack.iter().any(|x| x == key), "循环依赖 {key}");
    let mut row = a.get("service_links", key)?;
    ensure!(row.is_object(), "缺少依赖 {key}");
    let d = row["definition"].clone();
    ensure!(s(&d, "input") == ty, "输入不兼容 {key}");
    row["depth"] = json!(stack.len());
    row["caller"] = json!(stack.last().map(String::as_str).unwrap_or("root"));
    nodes.push(row.clone());
    stack.push(key.into());
    match s(&d, "operation") {
        "pipeline" => {
            let steps = d["steps"].as_array().context("缺少 steps")?;
            ensure!(!steps.is_empty(), "空服务链");
            for step in steps {
                expand(
                    a,
                    step.as_str().context("需要契约主版本")?,
                    stack,
                    nodes,
                    ty,
                    schema,
                )?;
            }
        }
        "pass" | "replace" => {
            ensure!(*ty == "text/plain", "需要文本");
            schema.clear();
        }
        "capability" => {
            *ty = "application/json".into();
            let declared = d["outputSchema"]
                .as_str()
                .filter(|x| !x.is_empty())
                .map(str::to_owned)
                .or_else(|| {
                    a.get("cap_providers", s(&row["subject"], "id"))
                        .ok()
                        .and_then(|p| {
                            p["declaration"]["output"]["schema"]
                                .as_str()
                                .map(str::to_owned)
                        })
                })
                .unwrap_or_default();
            *schema = declared;
        }
        "summary" => {
            ensure!(*ty == "application/json", "需要 JSON");
            ensure!(
                *schema == "edits-v1.json",
                "summary 服务要求上游结构化输出契约为 edits-v1.json"
            );
            *ty = "text/plain".into();
            schema.clear();
        }
        _ => bail!("禁止的服务操作"),
    }
    ensure!(s(&d, "output") == ty, "输出不兼容 {key}");
    stack.pop();
    Ok(())
}
pub fn fresh(a: &App, chain: &Value) -> Result<()> {
    let nodes = chain["nodes"].as_array().context("缺少授权链")?;
    for node in nodes {
        ensure!(
            a.get("service_links", s(node, "id"))?["generation"] == node["generation"],
            "服务已变更"
        );
        let snap = &node["subject"];
        if node["definition"]["operation"] == "capability" {
            let p = a.get("cap_providers", s(snap, "id"))?;
            ensure!(
                p["generation"] == snap["generation"] && p["enabled"] == true && !a.plugins.safe,
                "能力不可用"
            );
        } else {
            let p = a.get("plugins", s(snap, "id"))?;
            ensure!(
                eligible(a, &p) && matches(&p, snap),
                "授权已失效 {}",
                node["id"]
            );
        }
    }
    Ok(())
}
fn plan(a: &App, caller: &Value) -> Result<Value> {
    let root = link(a, s(caller, "id"))?;
    let mut nodes = vec![];
    expand(
        a,
        s(&root, "id"),
        &mut vec![],
        &mut nodes,
        &mut "text/plain".to_owned(),
        &mut String::new(),
    )?;
    ensure!(nodes[0]["subject"] == *caller, "调用方身份已变化");
    let chain = json!({"traceId":uid(),"nodes":nodes});
    fresh(a, &chain)?;
    Ok(chain)
}
pub async fn invoke(a: &App, caller: &Value, text: &str) -> Result<Value> {
    ensure!(text.len() <= 65536, "输入超限");
    let chain = plan(a, caller)?;
    let trace = s(&chain, "traceId");
    let nodes = chain["nodes"].as_array().unwrap();
    let mut output = json!(text);
    let mut jobs = vec![];
    let started = Instant::now();
    let mut limits = vec![];
    for n in nodes {
        fresh(a, &chain)?;
        let d = &n["definition"];
        let depth = n["depth"].as_u64().unwrap() as usize;
        limits.truncate(depth);
        limits.push(started.elapsed() + Duration::from_millis(d["timeoutMs"].as_u64().unwrap()));
        let deadline = *limits.iter().min().unwrap();
        let sub = &n["subject"];
        let from = if depth == 0 {
            s(caller, "id")
        } else {
            s(n, "caller")
        };
        audit(
            a,
            trace,
            from,
            s(n, "id"),
            "local.text",
            depth,
            sub,
            "start",
        )?;
        match s(d, "operation") {
            "replace" => {
                let find = s(d, "from");
                let replacement = s(d, "to");
                ensure!(!find.is_empty() && replacement.len() <= 128, "替换参数无效");
                output = json!(output
                    .as_str()
                    .context("缺少文本")?
                    .replace(find, replacement));
            }
            "summary" => {
                output = json!(format!(
                    "建议 {} 项",
                    output["edits"].as_array().context("需要编辑集")?.len()
                ))
            }
            "capability" => {
                let req = json!({"id":sub["id"],"generation":sub["generation"],"revision":trace,"text":output});
                let j = capabilities::dispatch(a, "invoke", &req, Some(&chain)).await?;
                let id = s(&j, "id");
                jobs.push(id.to_string());
                loop {
                    if started.elapsed() > deadline || fresh(a, &chain).is_err() {
                        a.save("cancel", &json!({"id":id}))?;
                        bail!("服务超时或授权已撤回")
                    }
                    let job = a.get("jobs", id)?;
                    match s(&job, "state") {
                        "done" => {
                            output = job["result"]["output"].clone();
                            break;
                        }
                        "running" | "queued" | "waiting" => {
                            tokio::time::sleep(Duration::from_millis(35)).await
                        }
                        _ => bail!("服务作业未完成 {id}"),
                    }
                }
            }
            _ => {}
        }
        ensure!(
            started.elapsed() <= deadline && output.to_string().len() <= 1048576,
            "超时或输出过大"
        );
        fresh(a, &chain)?;
        audit(
            a,
            trace,
            from,
            s(n, "id"),
            "local.text",
            depth,
            sub,
            "accepted",
        )?;
    }
    Ok(json!({"traceId":trace,"output":output,"jobs":jobs}))
}
pub async fn manage(a: &App, r: &Value) -> Result<Value> {
    let id = s(r, "pluginId");
    match s(r, "action") {
        "bind" => {
            let row = if !id.is_empty() {
                link(a, id)?
            } else {
                let p = a.get("cap_providers", s(r, "id"))?;
                let d = &p["declaration"];
                ensure!(
                    p["enabled"] == true
                        && p["generation"] == r["generation"]
                        && p["pluginId"].is_null()
                        && d["output"]["type"] == "application/json"
                        && r["allowLocalProcessing"] == true,
                    "仅允许显式授权的本机结构化能力"
                );
                json!({"id":contract(d),"generation":uid(),"subject":{"id":p["id"],"generation":p["generation"]},
                    "definition":{"input":"text/plain","output":"application/json","outputSchema":d["output"]["schema"],"operation":"capability","timeoutMs":30000}})
            };
            a.save("service_links", &row)?;
            Ok(row)
        }
        "inspect" => {
            let p = a.get("plugins", id)?;
            Ok(match plan(a, &identity(&p)) {
                Ok(c) => json!({"enabled":true,"plan":c}),
                Err(e) => json!({"enabled":false,"reason":e.to_string()}),
            })
        }
        "invoke" => invoke(a, &identity(&a.get("plugins", id)?), s(r, "text")).await,
        "trace" => Ok(
            json!({"events":a.list("service_audit")?.into_iter().filter(|v|v["traceId"]==r["traceId"]).collect::<Vec<_>>()}),
        ),
        _ => bail!("未知服务动作"),
    }
}
