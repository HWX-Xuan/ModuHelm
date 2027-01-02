//! Portable assets contain only public identifiers, typed slots and policy enums.
use super::*;
fn public_id(v: &str) -> bool {
    package::id_ok(v)
        && !["token-", "key-", "github_pat_", "ghp_", "sk-"]
            .iter()
            .any(|p| v.starts_with(p))
}
fn contract_name(v: &str) -> bool {
    v.len() <= 128 && v.split('.').all(public_id)
}
fn project(a: &App, v: &Value, export: bool) -> Result<Value> {
    let mut needs = vec![];
    let kind = s(v, "kind");
    let mut asset = match kind {
        "layout" => {
            let p = s(v, "preset");
            ensure!(matches!(p, "dual" | "single"), "布局无效");
            json!({"preset":p})
        }
        "agent" => {
            let mode = s(v, "mode");
            let display = s(v, "display");
            ensure!(
                matches!(mode, "plan" | "review" | "execute")
                    && matches!(display, "observe" | "follow" | "background"),
                "行为无效"
            );
            needs.push(json!({"slot":"model","kind":"chat"}));
            json!({"mode":mode,"display":display})
        }
        "workflow" => {
            let src = v["steps"].as_array().context("需要步骤")?;
            ensure!((1..=32).contains(&src.len()), "步骤数无效");
            let mut steps = vec![];
            let mut ty = "text/plain".to_owned();
            for (i, x) in src.iter().enumerate() {
                let key = s(x, "service");
                let name = key.strip_suffix("@1").context("需要服务主版本 1")?;
                ensure!(contract_name(name), "契约 ID 无效");
                let pause = x["pause"].as_bool().context("需要明确确认点")?;
                let input = if i == 0 {
                    "source".to_owned()
                } else {
                    format!("out{i}")
                };
                steps.push(json!({"input":input,"output":format!("out{}",i+1),"service":key,"pause":pause}));
                if export {
                    let mut nodes = vec![];
                    services::expand(a, key, &mut vec![], &mut nodes, &mut ty, &mut String::new())?;
                    for node in nodes {
                        ensure!(
                            s(&node, "id").strip_suffix("@1").is_some_and(contract_name),
                            "服务标识不可导出"
                        );
                        let mut d = json!({"service":node["id"]});
                        if node["definition"]["operation"] != "capability" {
                            ensure!(public_id(s(&node["subject"], "id")), "非公开插件标识");
                            d["plugin"] = node["subject"]["id"].clone();
                        } else {
                            d["model"] = json!("capability-provider")
                        }
                        if !needs.contains(&d) {
                            needs.push(d)
                        }
                    }
                }
            }
            if !export {
                for d in v["requirements"].as_array().context("依赖无效")? {
                    let service = s(d, "service");
                    ensure!(
                        service.strip_suffix("@1").is_some_and(contract_name),
                        "依赖无效"
                    );
                    let item = if d["model"] == "capability-provider" {
                        json!({"service":service,"model":"capability-provider"})
                    } else {
                        ensure!(public_id(s(d, "plugin")), "插件无效");
                        json!({"service":service,"plugin":d["plugin"]})
                    };
                    needs.push(item);
                }
            }
            if v["fileInput"] == true {
                needs.push(json!({"slot":"source","kind":"path"}))
            }
            json!({"steps":steps,"fileInput":v["fileInput"]==true})
        }
        _ => bail!("未知资产类型"),
    };
    asset["version"] = json!(1);
    asset["kind"] = json!(kind);
    asset["requirements"] = json!(needs);
    Ok(asset)
}
pub fn action(a: &App, r: &Value) -> Result<Value> {
    let op = s(r, "action");
    if op == "list" {
        return Ok(json!(a.list("templates")?));
    }
    let v = &r["asset"];
    if op == "export" {
        return project(a, v, true);
    }
    ensure!(matches!(op, "import" | "preview"), "未知操作");
    let mut raw = v.clone();
    if v["fileInput"] == true {
        raw["requirements"]
            .as_array_mut()
            .context("缺少路径槽")?
            .pop();
    }
    ensure!(project(a, &raw, false)? == *v, "清单不符合可移植格式");
    let mut missing = vec![];
    let mut checks = vec![json!({"item":"asset","kind":v["kind"]})];
    let mut local = json!({});
    for d in v["requirements"].as_array().unwrap() {
        let mut item = d.clone();
        if let Some(slot) = d["slot"].as_str() {
            let id = s(&r["bindings"], slot);
            let ok = match slot {
                "model" => a
                    .models()?
                    .iter()
                    .any(|m| m["id"] == id && m["kind"] == "chat"),
                _ => {
                    id.as_bytes().get(1) == Some(&b':')
                        && Path::new(id).is_absolute()
                        && Path::new(id).is_file()
                }
            };
            if ok {
                local[slot] = json!(id);
                item["binding"] = json!(package::sha(id))
            } else {
                missing.push(d.clone())
            }
        } else {
            let node = a.get("service_links", s(d, "service"))?;
            if !node.is_object() || services::fresh(a, &json!({"nodes":[node]})).is_err() {
                missing.push(d.clone())
            } else {
                item["local"] = node["subject"]["id"].clone();
                item["generation"] = node["generation"].clone()
            }
        }
        checks.push(item);
    }
    if v["kind"] == "workflow" {
        match project(a, v, true) {
            Ok(actual) => {
                let keys = |x: &Value| {
                    x["requirements"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|i| (&i["service"], &i["model"]))
                        .map(|(k, m)| json!([k, m]))
                        .collect::<Vec<_>>()
                };
                ensure!(keys(v) == keys(&actual), "依赖图发生变化，请重新导出");
            }
            Err(e) => missing.push(json!({"dependency":e.to_string()})),
        }
    }
    let digest = package::sha(serde_json::to_vec(&json!([v, checks]))?);
    if op == "preview" {
        return Ok(json!({"digest":digest,"confirm":checks,"missing":missing}));
    }
    ensure!(
        missing.is_empty() && r["digest"] == digest && r["confirm"] == json!(checks),
        "请补齐依赖并逐项确认当前绑定"
    );
    let row = json!({"id":uid(),"asset":v});
    let binding = json!({"id":row["id"],"bindings":local});
    a.save_records(&[("template_bindings", &binding), ("templates", &row)])?;
    Ok(row)
}
