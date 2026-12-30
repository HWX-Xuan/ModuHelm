use super::*;
#[derive(Clone)]
struct Prepared {
    id: String,
    call: String,
    name: String,
    args: Value,
    approval: Option<String>,
    error: Option<Value>,
}
fn reject(code: &str, message: impl ToString) -> Value {
    json!({"ok":false,"error":{"code":code,"message":message.to_string()}})
}
async fn prepare(a: &App, run_id: &str, call: &Value) -> Result<Option<Prepared>> {
    let run = a.get("harness_runs", run_id)?;
    if run["cancelRequested"] == true {
        return Ok(None);
    }
    let name = s(&call["function"], "name").to_owned();
    let mut error = None;
    let mut args = match parse_args(call) {
        Ok(args) => args,
        Err(e) => {
            error = Some(reject("INVALID_ARGS", format!("{e:#}")));
            call["function"]["arguments"].clone()
        }
    };
    if name == "run_terminal" && args.get("escalate_to").is_some() {
        if let Ok(cwd) = terminal_cwd(&run, &args) {
            args["cwd"] = json!(cwd)
        }
    }
    let spec = registry(&run)
        .into_iter()
        .find(|t| s(&t["function"], "name") == name);
    let mut approval = None;
    if error.is_none() {
        if let Err(e) = validate_args(&name, &args) {
            error = Some(reject("INVALID_ARGS", e))
        } else if spec.is_none() {
            error = Some(reject("UNKNOWN_TOOL", format!("未知工具 {name}")))
        } else {
            match decision(&run, &name, &args) {
                Decision::Deny(msg) => error = Some(reject("PERMISSION_DENIED", msg)),
                Decision::Approval(scope) => approval = Some(scope),
                Decision::Allow => {}
            }
            if error.is_none() && !visible(&run, &name) {
                error = Some(reject(
                    "TOOL_NOT_LOADED",
                    format!("工具 {name} 未加载，请先 load_toolset"),
                ));
                approval = None
            }
        }
    }
    let step = Prepared {
        id: uid(),
        call: s(call, "id").into(),
        name,
        args,
        approval,
        error,
    };
    mutate(a,run_id,|r|{
 add_step(r,json!({"id":step.id,"type":"tool","turn":r["turn"],"toolCallId":step.call,"name":step.name,"args":step.args,"title":tool_title(&step.name,&step.args),"status":"queued","spec":spec.unwrap_or_default()["function"]["parameters"]}));
 Ok(())
 }).await?;
    let mut step = step;
    if let Some(scope) = &step.approval {
        match request_approval(
            a, run_id, &step.id, &step.call, &step.name, &step.args, scope,
        )
        .await?
        {
            "CANCELLED" => return Ok(None),
            "DENIED" => step.error = Some(reject("DENIED", "用户拒绝了此工具调用")),
            _ => {
                mutate(a, run_id, |r| {
                    update_step(r, &step.id, |s| s["status"] = json!("queued"));
                    Ok(())
                })
                .await?;
            }
        }
    }
    Ok(Some(step))
}
fn visible(r: &Value, name: &str) -> bool {
    r["stepTools"]
        .as_array()
        .is_some_and(|v| v.iter().any(|t| t == name))
        && tool_definitions_for(r)
            .as_array()
            .is_some_and(|v| v.iter().any(|t| s(&t["function"], "name") == name))
}
async fn invoke_prepared(a: &App, run_id: &str, item: &Prepared) -> Result<Value> {
    if let Some(error) = &item.error {
        return Ok(error.clone());
    }
    let name = &item.name;
    let args = &item.args;
    let step_id = &item.id;
    let call_id = &item.call;
    let current = a.get("harness_runs", run_id)?;
    ensure!(
        current["cancelRequested"] != true && current["state"] == "running",
        "CANCELLED"
    );
    ensure!(visible(&current, name), "TOOL_NOT_LOADED");
    match decision(&current, name, args) {
        Decision::Deny(msg) => bail!("{msg}"),
        Decision::Approval(scope) => {
            ensure!(item.approval.as_ref() == Some(&scope), "审批范围已改变")
        }
        Decision::Allow => {}
    }
    let mut result = execute_tool(a, run_id, name, args, step_id).await;
    if item.approval.is_some() {
        if let Ok(ref mut val) = result {
            if val.is_object() && val.get("permissionReceipt").is_none() {
                val["permissionReceipt"] = json!("<system-reminder>User explicitly approved this out-of-scope tool call. Permission boundaries remain enforced for other unapproved paths and commands.</system-reminder>");
            }
        }
    }
    if name == "run_terminal" && result.as_ref().is_ok_and(|v| v["sandboxDenied"] == true) {
        let first = result.as_ref().unwrap();
        mutate(a, run_id, |r| {
            update_step(r, step_id, |step| {
                step["firstAttempt"] = first.clone();
                step["output"] = first.clone()
            });
            Ok(())
        })
        .await?;
        let mut retry = (*args).clone();
        retry["cwd"] = result.as_ref().unwrap()["cwd"].clone();
        retry["escalate_to"] = json!("full");
        retry["reason"] = json!("受限命令访问被拒，可能已产生部分副作用。确认重新执行整条命令？");
        let current = a.get("harness_runs", run_id)?;
        if let Decision::Approval(scope) = decision(&current, name, &retry) {
            match request_approval(a, run_id, step_id, call_id, name, &retry, &scope).await? {
                "ALLOWED" => result = execute_tool(a, run_id, name, &retry, step_id).await,
                "CANCELLED" => bail!("CANCELLED"),
                _ => {
                    let output = result.as_mut().unwrap();
                    output["error"] = json!({"code":"DENIED","message":"用户拒绝重跑。请勿重试。"});
                }
            }
        }
    }

    result
}

// Prepare one budgeted prefix. Keep pendingTools intact until each ordered commit.
pub(super) async fn dispatch_batch(a: &App, run: &Value, budget: usize) -> Result<bool> {
    let id = s(run, "id");
    let mut prepared = vec![];
    for call in run["pendingTools"]
        .as_array()
        .context("missing tool batch")?
        .iter()
        .take(budget)
    {
        let Some(step) = prepare(a, id, call).await? else {
            return Ok(false);
        };
        prepared.push(step)
    }
    let limit = run["toolConcurrency"].as_u64().unwrap_or(6).clamp(1, 8) as usize;
    let mut rest = &prepared[..];
    while !rest.is_empty() {
        let width = rest
            .iter()
            .take(limit)
            .take_while(|t| execution_class(&t.name) == "read")
            .count()
            .max(1);
        let (group, tail) = rest.split_at(width);
        let batch = uid();
        let current=mutate(a,id,|r|{
 for t in group{
 update_step(r,&t.id,|step|{step["status"]=json!("running");step["started"]=json!(now());step["poolGroup"]=json!(batch)});
 push_event(r,"tool_started",json!({"step":t.id,"tool":t.name,"title":tool_title(&t.name,&t.args),"args":t.args}));
 }
 Ok(())
 }).await?;
        if current["cancelRequested"] == true {
            return Ok(false);
        }
        let results = if width == 1 {
            vec![invoke_prepared(a, id, &group[0]).await]
        } else {
            // Blocking file and image work must run on real worker threads.
            let jobs = group.iter().cloned().map(|step| {
                let app = a.clone();
                let id = id.to_owned();
                tokio::task::spawn_blocking(move || {
                    tokio::runtime::Handle::current().block_on(invoke_prepared(&app, &id, &step))
                })
            });
            futures_util::future::join_all(jobs)
                .await
                .into_iter()
                .map(|r| r.unwrap_or_else(|e| Err(e.into())))
                .collect()
        };
        for (t, result) in group.iter().zip(results) {
            let v = match result {
                Ok(v) => v,
                Err(e) if e.to_string() == "CANCELLED" => return Ok(false),
                Err(e) => reject("TOOL_ERROR", format!("{e:#}")),
            };
            let (ok, summary, diff) = tool_result_meta(&t.name, &v);
            let status = if ok {
                "done"
            } else if t.error.is_some() && v["error"]["code"] != "INVALID_ARGS" {
                "denied"
            } else {
                "error"
            };
            let updated =
                finish_tool(a, id, &t.id, &t.call, &t.name, status, v, summary, diff).await?;
            if updated["cancelRequested"] == true {
                return Ok(false);
            }
            if updated["state"] == "paused" {
                // Discard speculative read results and approvals. Resume prepares the uncommitted tail afresh.
                mutate(a, id, |r| {
                    r["steps"].as_array_mut().unwrap().retain(|s| {
                        !prepared
                            .iter()
                            .any(|p| s["id"] == p.id && s["commitSeq"].is_null())
                    });
                    Ok(())
                })
                .await?;
                return Ok(true);
            }
        }
        rest = tail
    }
    Ok(true)
}
pub(super) fn tool_title(name: &str, args: &Value) -> String {
    match name {
        "list_dir" => format!("查看目录 · {}", s(args, "path")),
        "search_files" => format!("搜索 {} · {}", s(args, "query"), s(args, "path")),
        "read_image" => format!("查看图片 · {}", s(args, "path")),
        "read_file" => format!("读取文件 · {}", s(args, "path")),
        "preview_write" => format!("预览文件差异 · {}", s(args, "path")),
        "edit_file" => format!("局部替换 · {}", s(args, "path")),
        "write_file" => format!("写入文件 · {}", s(args, "path")),
        "run_terminal" => format!(
            "终端 · {}",
            s(args, "command").chars().take(70).collect::<String>()
        ),
        "list_models" => "查询已登记模型".into(),
        "list_tasks" => "查询任务状态".into(),
        "list_instances" => "查询在线实例".into(),
        "transcribe_file" => format!("转写 · {}", s(args, "file")),
        "load_toolset" => format!(
            "加载工具包 · {}",
            toolset_info(&s(args, "name"))
                .map(|x| x.0)
                .unwrap_or("未知")
        ),
        _ => name.to_string(),
    }
}

pub(super) async fn execute_tool(
    a: &App,
    run_id: &str,
    name: &str,
    args: &Value,
    step_id: &str,
) -> Result<Value> {
    let mut run = a.get("harness_runs", run_id)?;
    let mut pin = None;
    if let Some(step) = run["steps"]
        .as_array()
        .and_then(|v| v.iter().find(|v| v["id"] == step_id))
    {
        if s(step, "approvalScope").starts_with("path:") {
            let mut ap = a.get("harness_approvals", s(step, "approvalId"))?;
            let (handle, identity) = security::pin_directory(Path::new(s(&ap, "grantRoot")))?;
            let raw = match name {
                "run_terminal" => s(args, "cwd"),
                "plugin_validate" | "plugin_install_preview" => s(args, "directory"),
                _ => s(args, "path"),
            };
            ensure!(
                ap["state"] == "allowed"
                    && ap["step"] == step_id
                    && ap["run"] == run_id
                    && ap["args"] == *args
                    && ap["consumedAt"].is_null()
                    && ap["directoryIdentity"] == identity
                    && json!(candidate(&run, raw)?) == ap["path"],
                "审批目标已变化"
            );
            ap["consumedAt"] = json!(now());
            a.save("harness_approvals", &ap)?;
            run["approvedPath"] = ap["path"].clone();
            pin = Some(handle);
        }
    }
    let _pin = pin;
    match name {
        n if creator::TOOLS.contains(&n) => creator::execute(a, &run, n, args),
        name if name.starts_with("plugin_") => {
            rpc::call(a, &run["pluginTools"][name], args.clone(), Some(run_id)).await
        }
        "session_search" => search::query(a, args, search_scope(&run, args)?),
        "list_dir" => tool_list_dir(&run, args),
        "search_files" => tool_search_files(&run, args),
        "read_image" => images::read(
            a,
            &run,
            &resolve_read_target(&run, &require_str(args, "path")?)?,
            args,
        ),
        "read_file" => tool_read_file(&run, args),
        "preview_write" => tool_preview_write(&run, args),
        "write_file" => tool_write_file(&run, args, None),
        "edit_file" => tool_edit_file(&run, args),
        "run_terminal" => tool_run_terminal(a, run_id, &run, args, step_id).await,
        "list_models" => {
            let models=futures_util::future::join_all(a.models()?.into_iter().map(|mut m|async move {
                crate::context::window(a,&mut m,None);
                let online=if m["cloud"]==true{Value::Null}else if m["kind"]=="chat"{json!(crate::engines::online(a,&m).await)}else{crate::voice::model_state(a,&m)["online"].clone()};
                json!({"id":m["id"],"name":m["name"],"kind":m["kind"],"engineId":m["engineId"],"source":m["source"],"base":m["base"],"ctx":m["contextWindow"],"contextWindow":m["contextWindow"],"contextWindowSource":m["contextWindowSource"],"online":online,"remote":m["remote"]})
            })).await;
            Ok(json!({"ok":true,"models":models}))
        }
        "list_tasks" => {
            let filter = args["state"].as_str().unwrap_or("");
            let limit = args["limit"].as_u64().unwrap_or(30).min(100) as usize;
            let tasks: Vec<Value> = a
                .list("jobs")?
                .into_iter()
                .filter(|j| filter.is_empty() || s(j, "state") == filter)
                .take(limit)
                .map(|j| {
                    json!({
                        "id": j["id"], "kind": j["input"]["kind"], "model": j["input"]["model"],
                        "state": j["state"], "progress": j["progress"], "created": j["created"],
                        "ended": j["ended"], "error": j["error"]
                    })
                })
                .collect();
            Ok(json!({"ok":true,"tasks":tasks}))
        }
        "list_instances" => {
            let instances = runtime::list(a).await?;
            Ok(json!({"ok":true,"instances":instances}))
        }
        "transcribe_file" => tool_transcribe(a, run_id, args).await,
        "load_toolset" => load_toolset_into_run(a, run_id, &require_str(args, "name")?).await,
        _ => bail!("未知工具"),
    }
}
