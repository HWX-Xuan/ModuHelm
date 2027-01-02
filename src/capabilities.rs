//! Local v1 providers. Registration authorizes a native program, independently of plugin UI.
use super::*;
use std::process::Stdio;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub(crate) fn digest(path: &str) -> Result<String> {
    use sha2::{Digest, Sha256};
    let mut hash = Sha256::new();
    use std::io::Read;
    let mut f = fs::File::open(path)?;
    let mut chunk = vec![0u8; 65536];
    loop {
        let n = f.read(&mut chunk)?;
        if n == 0 {
            break;
        }
        hash.update(&chunk[..n]);
    }
    Ok(harness::digest_hex(hash.finalize()))
}
fn validate(d: &Value) -> Result<()> {
    let schema: Value = serde_json::from_str(include_str!("../SDK/schema/capability.v1.json"))?;
    let mut e = package::Errors::default();
    e.shape(&Value::Null, &schema, d, "$");
    ensure!(e.0.is_empty(), "能力描述无效 {}", json!(e.0));
    for k in ["contract", "provider", "operation"] {
        ensure!(
            !s(d, k).is_empty()
                && s(d, k)
                    .bytes()
                    .all(|x| x.is_ascii_alphanumeric() || b"._-".contains(&x)),
            "无效标识 {k}"
        );
    }
    for param in d["parameters"].as_array().context("参数必须为数组")? {
        let key = s(param, "key");
        ensure!(
            !key.is_empty() && !matches!(key, "__proto__" | "constructor" | "prototype"),
            "无效参数名称"
        );
        if let (Some(min), Some(max)) = (param["min"].as_f64(), param["max"].as_f64()) {
            ensure!(min <= max, "无效参数范围")
        }
        ensure!(
            param["type"] != "enum"
                || param["options"]
                    .as_array()
                    .is_some_and(|opts| !opts.is_empty() && opts.iter().all(Value::is_string)),
            "枚举需要字符串选项"
        );
    }
    ensure!(!s(&d["output"], "type").is_empty(), "输出类型缺失");
    Ok(())
}
fn resolve(p: &Value, r: &Value) -> Result<Value> {
    let d = &p["declaration"];
    let t = json!({"contractMajor":format!("{}@{}",s(d,"contract"),d["major"]),"provider":d["provider"],"operation":d["operation"],"model":p["model"]["id"]});
    params::resolve(
        &t,
        d["parameters"].as_array().context("参数声明缺失")?,
        &p["model"]["defaults"],
        r,
    )
}
pub const NATIVE_WARNING: &str = "无沙箱 · 等同本机用户权限（摘要仅防篡改，不拦截恶意行为）";
fn register(a: &App, r: &Value) -> Result<Value> {
    let d = &r["declaration"];
    validate(d)?;
    publisher::check_reserved_component(s(d, "provider"), s(d, "provider"))?;
    let engine = &r["engine"];
    ensure!(
        r["trustNative"] == true && !a.plugins.safe,
        "需要单独确认 trustNative，安全模式不可登记。{NATIVE_WARNING}"
    );
    ensure!(
        valid(s(engine, "id")) && !s(engine, "revision").is_empty(),
        "需要引擎 ID 和修订"
    );
    ensure!(
        r["model"].is_null() || valid(s(&r["model"], "id")),
        "模型 ID 无效"
    );
    let id = package::sha(
        json!([
            d["contract"],
            d["major"],
            d["operation"],
            d["provider"],
            r["model"]["id"]
        ])
        .to_string(),
    );
    let mut p = json!({"id":id,"declaration":d,"engine":engine,"model":r["model"],"pluginId":r["pluginId"],"enabled":true});
    for k in ["executable", "script"] {
        let path = s(engine, k);
        ensure!(Path::new(path).is_absolute(), "需要绝对路径 {k}");
        p["digests"][k] = json!(digest(path).ok());
    }
    if let Some(plugin) = r["pluginId"].as_str() {
        let row = a.get("plugins", plugin)?;
        ensure!(
            plugins::available(a, &row) && access::trusted(&row),
            "配套插件未启用或未信任"
        );
        p["pluginDigest"] = row["digest"].clone();
        p["epoch"] = row["epoch"].clone();
    }
    resolve(&p, &json!({}))?;
    p["revision"] = json!(package::sha(p.to_string()));
    let old = a.get("cap_providers", &id)?;
    if old["revision"] == p["revision"] && old["enabled"] == true {
        return view(a, &old);
    }
    ensure!(
        old.is_null() || r["previous"] == old["revision"],
        "重绑须指定 previous 旧修订"
    );
    p["generation"] = json!(uid());
    a.save("cap_providers", &p)?;
    view(a, &p)
}
fn view(a: &App, p: &Value) -> Result<Value> {
    ensure!(p.is_object(), "目标不存在");
    let mut missing = vec![];
    for k in ["executable", "script"] {
        if !p["digests"][k].is_string() || !Path::new(s(&p["engine"], k)).is_file() {
            missing.push(k);
        }
    }
    let mut allowed = p["enabled"] == true && !a.plugins.safe;
    let mut identity = publisher::native_identity(false);
    if let Some(id) = p["pluginId"].as_str() {
        let row = a.get("plugins", id)?;
        allowed &= plugins::available(a, &row)
            && access::trusted(&row)
            && services::matches(
                &row,
                &json!({"id":id,"digest":p["pluginDigest"],"epoch":p["epoch"]}),
            );
        if row.is_object() {
            identity = publisher::plugin_identity(&row);
        }
    }
    let verified = a.get("cap_verified", s(p, "generation"))?.is_object();
    Ok(
        json!({"id":p["id"],"revision":p["revision"],"generation":p["generation"],"model":p["model"],"engineId":p["engine"]["id"],
        "engineRevision":p["engine"]["revision"],"instance":null,"declaration":p["declaration"],"declared":true,"runnable":missing.is_empty(),"missing":missing,
        "nativeWarning":NATIVE_WARNING,"enabled":p["enabled"],"authorized":allowed,"verified":verified,"identity":identity,"view":if allowed {"declared"} else {"default"}}),
    )
}
fn checked(a: &App, r: &Value) -> Result<Value> {
    let p = a.get("cap_providers", s(r, "id"))?;
    let v = view(a, &p)?;
    ensure!(v["authorized"] == true, "提供者已停用或授权已变化");
    ensure!(v["runnable"] == true, "缺少依赖 {}", v["missing"]);
    ensure!(
        r["generation"] == p["generation"],
        "提供者已变更，请重新选择"
    );
    Ok(p)
}
pub fn registered(a: &App) -> Result<Vec<Value>> {
    a.list("cap_providers")?
        .iter()
        .map(|p| {
            let mut row = view(a, p)?;
            for k in ["executable", "script"] {
                let expected = &p["digests"][k];
                if expected.is_string()
                    && digest(s(&p["engine"], k)).ok().as_deref() != expected.as_str()
                {
                    row["runnable"] = json!(false);
                    row["verified"] = json!(false);
                    row["changed"] = json!(k);
                }
            }
            Ok(row)
        })
        .collect()
}
pub async fn action(a: &App, op: &str, r: &Value) -> Result<Value> {
    dispatch(a, op, r, None).await
}
pub(crate) async fn dispatch(a: &App, op: &str, r: &Value, chain: Option<&Value>) -> Result<Value> {
    match op {
        "list" => {
            let mut rows = registered(a)?;
            for i in runtime::list(a).await? {
                let Ok(m) = a.model(s(&i, "modelId")) else {
                    continue;
                };
                let t = runtime::parameter_target(&m);
                rows.push(json!({"legacy":true,"id":i["modelId"],"model":{"id":m["id"],"name":m["name"]},"engineId":i["engineId"],"instance":if i["stateless"]==true{Value::Null}else{i["id"].clone()},
                  "target":t,"declared":true,"runnable":i["ready"],"authorized":true,"verified":null}));
            }
            Ok(json!({"capabilities":rows}))
        }
        "register" | "disable" => {
            let _guard = a.operations.lock().await;
            if op == "register" {
                return register(a, r);
            }
            let mut p = a.get("cap_providers", s(r, "id"))?;
            ensure!(
                p.is_object() && p["generation"] == r["generation"],
                "提供者已变更"
            );
            p["enabled"] = json!(false);
            a.save("cap_providers", &p)?;
            view(a, &p)
        }
        "resolve" => resolve(&checked(a, r)?, r),
        "invoke" => {
            let _guard = a.operations.lock().await;
            ensure!(!a.scheduler.closing.load(Ordering::Acquire), "正在退出");
            if r["legacy"] == true {
                let m = a.model(s(r, "id"))?;
                let t = runtime::parameter_target(&m);
                ensure!(
                    t == r["target"] && r["request"].is_object(),
                    "旧模型绑定已变化"
                );
                let mut req = r["request"].clone();
                ensure!(
                    req.get("ownerSession").is_none(),
                    "ownerSession 仅限内部任务"
                );
                req["kind"] = t["operation"].clone();
                req["model"] = m["id"].clone();
                return submit(a.clone(), req, None);
            }
            let p = checked(a, r)?;
            let mut resolution = resolve(&p, r)?;
            for d in resolution["params"].as_array_mut().unwrap() {
                if !d["effective"].is_null() {
                    d["status"] = json!("submitted");
                }
            }
            let revision = s(r, "revision");
            ensure!(
                !revision.is_empty() || p["declaration"]["input"]["revisionRequired"] != true,
                "需要原文修订号"
            );
            let input = if r["artifactId"].is_string() {
                artifacts::snapshot(a, r)?;
                a.get("artifacts", s(r, "artifactId"))?["meta"].clone()
            } else {
                let text = r["text"].as_str().context("需要文本")?;
                ensure!(text.len() <= 1048576, "文本超过 1 MiB");
                artifacts::put(a, "text/plain", revision, text.as_bytes())?
            };
            let mut j = json!({"id":uid(),"created":now(),"state":"queued","binding":view(a,&p)?,"parameters":resolution,
              "input":{"kind":"capability","snapshot":input},"progress":{"stage":"排队","fraction":null}});
            if let Some(c) = chain {
                services::fresh(a, c)?;
                j["serviceChain"] = c.clone();
            }
            engines::schedule(a.clone(), j)
        }
        "job" if r["id"].is_null() => Ok(
            json!({"jobs":a.list("jobs")?.into_iter().filter(|j|j["binding"].is_object()).collect::<Vec<_>>()}),
        ),
        "job" | "cancel" => {
            let id = s(r, "id");
            let j = a.get("jobs", id)?;
            ensure!(j["binding"].is_object(), "作业不存在");
            if op == "cancel" {
                a.save("cancel", &json!({"id":id}))?;
            }
            Ok(j)
        }
        "read" | "delete" => artifacts::action(a, op, r),
        _ => bail!("未知能力动作"),
    }
}

pub async fn execute(a: &App, j: &mut Value) -> Result<Value> {
    let p = checked(a, &j["binding"])?;
    if let Some(chain) = j.get("serviceChain") {
        services::fresh(a, chain)?;
    } else {
        services::audit(
            a,
            s(j, "id"),
            "manager",
            s(&p, "id"),
            "capability",
            0,
            &p,
            "start",
        )?;
    }
    let e = &p["engine"];
    for k in ["executable", "script"] {
        ensure!(
            p["digests"][k] == digest(s(e, k))?,
            "运行文件变化，请重新登记 {k}"
        )
    }
    let input = &j["input"]["snapshot"];
    let payload = json!({"text":artifacts::snapshot(a,input)?,"revision":input["revision"],"model":p["model"],"operation":p["declaration"]["operation"],"parameters":j["parameters"]["values"]});
    j["state"] = json!("running");
    j["started"] = json!(now());
    j["progress"] = json!({"stage":"运行中","fraction":null});
    a.save("jobs", j)?;
    let d = &p["declaration"];
    let mime = s(&d["output"], "type");
    let structured = mime == "application/json";
    let mut cmd = command(s(e, "executable"));
    cmd.arg(s(e, "script"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    checked(a, &j["binding"])?;
    let mut proc = managed::Managed::start(&mut cmd, json!({}))?;
    let mut pending = artifacts::Pending::new(a)?;
    let mut buf = Vec::new();
    let task = async {
        let mut stdin = proc.child.stdin.take().unwrap();
        stdin.write_all(payload.to_string().as_bytes()).await?;
        drop(stdin);
        let mut stdout = proc.child.stdout.take().unwrap();
        let mut chunk = vec![0u8; 65536];
        loop {
            let n = stdout.read(&mut chunk).await?;
            if n == 0 {
                break;
            }
            if structured {
                ensure!(buf.len() + n <= 1048576, "结构化结果超过 1 MiB");
                buf.extend_from_slice(&chunk[..n]);
            } else {
                pending.push(&chunk[..n])?;
            }
        }
        ensure!(proc.child.wait().await?.success(), "提供者异常退出");
        Ok::<_, anyhow::Error>(())
    };
    let revoked = async {
        loop {
            tokio::time::sleep(Duration::from_millis(60)).await;
            if let Some(c) = j.get("serviceChain") {
                services::fresh(a, c)?;
            }
            checked(a, &j["binding"])?;
        }
        #[allow(unreachable_code)]
        Ok::<(), anyhow::Error>(())
    };
    tokio::select! {r=tokio::time::timeout(Duration::from_secs(300),task)=>r??,r=revoked=>r?}
    if let Some(c) = j.get("serviceChain") {
        services::fresh(a, c)?;
    }
    checked(a, &j["binding"])?;
    let mut output = Value::Null;
    if structured {
        let response: Value = serde_json::from_slice(&buf)?;
        output = response["output"].clone();
        ensure!(output.is_object() || output.is_array(), "需要结构化结果");
        if d["output"]["schema"] == "edits-v1.json" {
            ensure!(output["encoding"] == "utf-8", "需要 UTF-8 字节偏移");
            let text = s(&payload, "text");
            ensure!(
                output["sourceRevision"] == payload["revision"],
                "编辑集结构或原文修订错误"
            );
            for e in output["edits"].as_array().context("缺少编辑集")? {
                ensure!(
                    e["replacement"].is_string() && e["reason"].is_string(),
                    "缺少替换内容或原因"
                );
                let start = e["start"].as_u64().context("无效起点")? as usize;
                let end = e["end"].as_u64().context("无效终点")? as usize;
                ensure!(
                    text.get(start..end).is_some()
                        && e["confidence"]
                            .as_f64()
                            .is_some_and(|x| (0.0..=1.0).contains(&x)),
                    "无效 UTF-8 区间或置信度"
                );
            }
        }
        pending.push(&serde_json::to_vec(&output)?)?;
        for row in j["parameters"]["params"].as_array_mut().unwrap() {
            let key = s(row, "key");
            if !row["effective"].is_null() && response["accepted"][key] == row["effective"] {
                row["status"] = json!(if response["verified"][key] == row["effective"] {
                    "verified"
                } else {
                    "accepted"
                });
                row["receipt"] = json!("provider");
            }
        }
    }
    let artifact = pending.commit(a, mime, s(j, "id"))?;
    a.save("cap_verified", &json!({"id":p["generation"],"job":j["id"]}))?;
    Ok(json!({"artifact":artifact,"output":output}))
}
