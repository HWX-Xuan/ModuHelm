use super::*;
pub(super) fn tool_spec(name: &str, desc: &str, props: Value, required: Vec<&str>) -> Value {
    let required: Vec<String> = required.into_iter().map(str::to_string).collect();
    json!({
        "type": "function",
        "function": {
            "name": name, "description": desc,
            "parameters": {"type": "object", "properties": props, "required": required}
        }
    })
}

// v0.4.3: keep the always-sent tool schema small. Read-only file inspection is
// the base; the remaining capabilities live in named toolsets and are added to
// the next model request only after the model (or the user) loads them. This
// changes request size, never the permission checks or the underlying tools.
pub(super) const BASE_TOOLS: &[&str] = &["list_dir", "search_files", "read_file"];
pub(super) fn toolset_info(id: &str) -> Option<(&'static str, &'static str, Vec<&'static str>)> {
    match id {
        "history" => Some(("历史会话", "按字面内容搜索历史会话", vec!["session_search"])),
        "creator" => Some((
            "插件开发",
            "校验、安装、重载和诊断",
            creator::TOOLS.to_vec(),
        )),
        "plugins" => Some(("插件工具", "已授权的进程外工具，full 免审批", vec![])),
        "write" => Some((
            "写入文件",
            "预览差异、写入或局部编辑授权工作区中的文本文件。",
            vec!["preview_write", "write_file", "edit_file"],
        )),
        "terminal" => Some((
            "终端",
            "在工作区内运行 PowerShell 命令。写入有工作区边界，读取和网络未隔离。",
            vec!["run_terminal"],
        )),
        "capabilities" => Some((
            "本机能力",
            "完全权限下发现和调用本机原生能力，读取结果",
            vec![
                "workbench",
                "capability_list",
                "capability_resolve",
                "capability_invoke",
                "capability_job",
                "capability_cancel",
                "capability_read",
            ],
        )),
        "moduhelm" => Some((
            "模型与任务",
            "只读查询 ModuHelm 的已登记模型、任务状态与在线实例。",
            vec!["list_models", "list_tasks", "list_instances"],
        )),
        "transcribe" => Some((
            "音频转写",
            "调用已登记的 ASR 模型，转写授权目录里的本地音视频文件。",
            vec!["transcribe_file"],
        )),
        _ => None,
    }
}
pub(super) fn toolset_names() -> Vec<&'static str> {
    vec![
        "write",
        "terminal",
        "moduhelm",
        "capabilities",
        "transcribe",
        "plugins",
        "creator",
        "history",
    ]
}
pub(super) fn toolset_allowed(run: &Value, id: &str) -> bool {
    if id == "plugins" {
        return (run["permission"]["mode"] == "directory"
            || run["permission"]["mode"] == "full"
            || (run["permission"]["mode"] == "custom"
                && run["permission"]["custom"]["external"] == true))
            && run["pluginTools"].as_object().is_some_and(|m| {
                m.keys().any(|k| {
                    run["allowedTools"]
                        .as_array()
                        .is_none_or(|list| list.iter().any(|v| v == k))
                })
            });
    }
    let Some((_, _, tools)) = toolset_info(id) else {
        return false;
    };
    if let Some(allowed) = run["allowedTools"].as_array() {
        if !tools
            .iter()
            .any(|t| allowed.iter().any(|x| x.as_str() == Some(*t)))
        {
            return false;
        }
    }
    let permission = &run["permission"];
    let mode = s(permission, "mode");
    let custom = &permission["custom"];
    match id {
        "capabilities" => mode == "full",
        "write" => {
            matches!(mode, "directory" | "full")
                || (mode == "custom" && custom["write"].as_bool().unwrap_or(false))
        }
        "terminal" => {
            matches!(mode, "directory" | "full")
                || (mode == "custom" && custom["terminal"].as_bool().unwrap_or(false))
        }
        "history" => {
            mode == "full"
                || mode == "directory"
                || mode == "custom" && custom["sessionSearch"] != "off"
        }
        "creator" | "moduhelm" => true,
        "transcribe" => {
            mode == "full" || (mode == "custom" && custom["models"].as_bool().unwrap_or(false))
        }
        _ => false,
    }
}
pub(super) fn loaded_toolsets(run: &Value) -> Vec<String> {
    run["loadedToolsets"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}
pub(super) fn toolset_catalog(run: &Value) -> Value {
    let loaded = loaded_toolsets(run);
    let loaded_set: std::collections::HashSet<&str> = loaded.iter().map(String::as_str).collect();
    Value::Array(
        toolset_names()
            .into_iter()
            .filter_map(|id| {
                let (label, description, tools) = toolset_info(id)?;
                let allowed = toolset_allowed(run, id);
                Some(json!({
                    "id": id, "label": label, "description": description, "tools": tools,
                    "allowed": allowed, "loaded": loaded_set.contains(id),
                    "available": allowed && !loaded_set.contains(id)
                }))
            })
            .collect(),
    )
}

pub(super) fn tool_specs() -> Vec<Value> {
    vec![tool_spec("session_search","Search literal history. Use scope=\"current\" for the current workspace (default; all for full), scope=\"all\" across workspaces, or scope=\"workspace\" with an explicit workspace path.",json!({"query":{"type":"string"},"scope":{"enum":["current","all","workspace"],"description":"current = current workspace, all = all workspaces, workspace = specific directory (requires workspace arg)"},"workspace":{"type":"string","description":"Required only when scope is workspace"},"limit":{"type":"integer","minimum":1,"maximum":100}}),vec!["query"]),
        tool_spec(
            "list_dir",
            "列出授权目录里的文件和子目录。只读。path 可以是相对首个授权目录的路径或绝对路径。",
            json!({"path":{"type":"string","description":"目录路径"},"recursive":{"type":"boolean"},"max_depth":{"type":"integer","minimum":1,"maximum":4,"description":"递归深度，默认 1"}}),
            vec!["path"],
        ),
        tool_spec(
            "search_files",
            "在授权目录里按文件名或文本内容搜索。返回文件路径和行号。只读。",
            json!({"path":{"type":"string","description":"搜索起点目录或文件"},"query":{"type":"string","description":"Literal text or regex pattern"},"regex":{"type":"boolean"},"context":{"type":"integer","minimum":0,"maximum":10},"mode":{"type":"string","enum":["name","content"],"description":"默认 content"},"max_results":{"type":"integer","minimum":1,"maximum":100}}),
            vec!["path", "query"],
        ),
        tool_spec("read_image","Inspect an image in an authorized folder. Crop in original pixels. Returns a visual part after tool results.",json!({"path":{"type":"string"},"region":{"type":"object","properties":{"x":{"type":"integer"},"y":{"type":"integer"},"width":{"type":"integer"},"height":{"type":"integer"}},"required":["x","y","width","height"]},"max_edge":{"type":"integer","minimum":64,"maximum":2048},"detail":{"type":"string","enum":["low","high","auto"]}}),vec!["path"]),
        tool_spec(
            "read_file",
            "读取授权目录内的文本文件，可按行号范围读取。只读。",
            json!({"path":{"type":"string"},"offset":{"type":"integer","minimum":1,"description":"起始行，默认 1"},"limit":{"type":"integer","minimum":1,"maximum":2000,"description":"最多返回行数，默认 400"}}),
            vec!["path"],
        ),
        tool_spec(
            "preview_write",
            "在真正写入前对比 old/new，返回差异预览；不创建、不修改任何文件。",
            json!({"path":{"type":"string"},"content":{"type":"string","description":"拟写入的完整新内容"}}),
            vec!["path", "content"],
        ),
        tool_spec(
            "load_toolset",
            "按需加载工具包；初始只发送基础只读工具。需要预览或写入文件、运行终端、查询模型/任务/实例或转写音视频时，先调用本工具并等结果，下一轮即可使用新工具。只加载当前权限和预设允许的工具包，权限边界不变；不要重复加载已加载的工具包。",
            json!({"name":{"type":"string","enum":["write","terminal","moduhelm","transcribe"],"description":"要加载的工具包名称"}}),
            vec!["name"],
        ),
        tool_spec("edit_file","Replace one exact, nonempty UTF-8 string in a file. Multiple matches require replace_all=true. Read and verify the result.",json!({"path":{"type":"string"},"old_string":{"type":"string"},"new_string":{"type":"string"},"replace_all":{"type":"boolean"}}),vec!["path","old_string","new_string"]),
        tool_spec(
            "write_file",
            "写入授权目录内的文本文件（必要时创建父目录）。返回变更说明；原路径若存在会被替换。先可用 preview_write 预览。",
            json!({"path":{"type":"string"},"content":{"type":"string"},"create_dirs":{"type":"boolean","description":"父目录不存在时创建，默认 false"}}),
            vec!["path", "content"],
        ),
tool_spec(
    "run_terminal",
    "在 Windows 上运行 PowerShell 命令。受管运行默认使用工作区写入沙箱（WRITE_RESTRICTED 令牌 + 能力 SID ACL）：仅限制写入，读取与网络未隔离。受限模式下 TEMP/TMP/USERPROFILE 指向会话隔离临时目录；若用户明确操作真实桌面或系统临时目录，请直接针对真实目标路径显式申请 escalate_to=full，无需反复探测重定向目录。系统提权服务不受此边界保证，禁止请求系统提权。默认不需要审批。请检查 exitCode 和 stderr，宿主不会自动升级。确有必要时显式传 escalate_to=full 和非空 reason 申请单次审批，执行前核对副作用。拒绝或取消后不要重试。",
    json!({"command":{"type":"string"},"cwd":{"type":"string","description":"工作目录，默认首个授权目录"},"timeout_ms":{"type":"integer","minimum":1000,"maximum":60000,"description":"默认 15000"},"escalate_to":{"type":"string","enum":["full"],"description":"申请一次完全权限执行，必须同时提供非空 reason"},"reason":{"type":"string","description":"申请升级的理由；不能为空"}}),
            vec!["command"],
        ),
        tool_spec("workbench","工作台语义操作，body 含 actions 和 display 或 receipt。仅用户允许时跟随。",json!({"body":{"type":"object"}}),vec!["body"]),
        tool_spec("capability_list","发现本机能力与绑定",json!({}),vec![]),
        tool_spec("capability_resolve","解析能力参数，body 包含 id、generation 和覆盖层",json!({"body":{"type":"object"}}),vec!["body"]),
        tool_spec("capability_invoke","执行本机能力，body 包含 id、generation、text、revision 和 requestOverride",json!({"body":{"type":"object"}}),vec!["body"]),
        tool_spec("capability_job","用作业 id 查询结果",json!({"body":{"type":"object"}}),vec!["body"]),
        tool_spec("capability_cancel","用作业 id 取消",json!({"body":{"type":"object"}}),vec!["body"]),
        tool_spec("capability_read","用 artifactId、offset、length 读取产物",json!({"body":{"type":"object"}}),vec!["body"]),
        tool_spec(
            "list_models",
            "查询 ModuHelm 已登记的模型及用途（原生只读工具，不加载模型）。",
            json!({}),
            vec![],
        ),
        tool_spec(
            "list_tasks",
            "查询 ModuHelm 现有任务的状态与进度（原生只读工具）。",
            json!({"state":{"type":"string"},"limit":{"type":"integer","minimum":1,"maximum":100}}),
            vec![],
        ),
        tool_spec(
            "list_instances",
            "查询 ModuHelm 当前在线实例和资源占用（原生只读工具）。",
            json!({}),
            vec![],
        ),
        tool_spec(
            "transcribe_file",
            "调用已登记的 ASR 模型转写授权目录里的本地音视频文件。使用现有任务、显存、取消与错误机制，不下载权重。",
            json!({"file":{"type":"string"},"model_id":{"type":"string","description":"可选，指定 ASR 模型"}}),
            vec!["file"],
        ),
    ]
}

pub(super) fn tool_definitions_for(run: &Value) -> Value {
    let allowed = run["allowedTools"].as_array();
    let loaded = loaded_toolsets(run);
    let mut names: Vec<String> = BASE_TOOLS.iter().map(|x| x.to_string()).collect();
    if run["vision"] == true {
        names.push("read_image".into());
    }
    for id in &loaded {
        if let Some((_, _, tools)) = toolset_info(id) {
            if toolset_allowed(run, id) {
                names.extend(tools.into_iter().map(str::to_string));
            }
        }
    }
    let remaining: Vec<String> = toolset_names()
        .into_iter()
        .filter(|id| toolset_allowed(run, id) && !loaded.iter().any(|x| x == id))
        .map(|x| x.to_string())
        .collect();
    if !remaining.is_empty() {
        names.push("load_toolset".into());
    }
    if loaded.iter().any(|id| id == "plugins") && toolset_allowed(run, "plugins") {
        names.extend(plugin_names(run));
    }
    let list: Vec<Value> = registry(run)
        .into_iter()
        .filter(|spec| {
            let name = s(&spec["function"], "name");
            (name!="plugin_install"||full_permission(run))&&names.iter().any(|x| x == name)
                && (allowed.is_none_or(|a| a.iter().any(|n| n.as_str() == Some(name)))
                    || name == "load_toolset")
        })
        .map(|mut spec| {
            if s(&spec["function"], "name") == "load_toolset" {
                let desc = if remaining.is_empty() {
                    "当前权限和预设允许的额外工具包均已加载；不要重复调用本工具。".to_string()
                } else {
                    format!("按需加载工具包。当前可加载：{}。调用后下一轮会把这些工具加入请求；权限边界不变。",
                        remaining.iter().filter_map(|id| toolset_info(id).map(|(label, _, _)| format!("{id}（{label}）"))).collect::<Vec<_>>().join("、"))
                };
                spec["function"]["description"] = json!(desc);
                spec["function"]["parameters"]["properties"]["name"]["enum"] = json!(remaining);
            }
            spec
        })
        .collect();
    Value::Array(list)
}

pub(super) async fn load_toolset_into_run(a: &App, run_id: &str, name: &str) -> Result<Value> {
    let run = a.get("harness_runs", run_id)?;
    let (label, _, tools) = toolset_info(name).context("未知工具包")?;
    ensure!(
        toolset_allowed(&run, name),
        "当前权限或预设不允许加载工具包 {name}"
    );
    mutate(a, run_id, |r| {
        let mut list = loaded_toolsets(r);
        if !list.iter().any(|x| x == name) {
            list.push(name.to_string());
            r["loadedToolsets"] = json!(list);
            push_event(r, "toolset_loaded", json!({"toolset": name}));
        }
        Ok(())
    })
    .await?;
    let tools = if name == "plugins" {
        json!(plugin_names(&run))
    } else {
        json!(tools)
    };
    Ok(json!({"ok":true,"toolset":name,"label":label,"tools":tools}))
}

pub(super) fn plugin_names(run: &Value) -> Vec<String> {
    run["pluginTools"]
        .as_object()
        .into_iter()
        .flat_map(|m| m.keys().cloned())
        .filter(|k| {
            run["allowedTools"]
                .as_array()
                .is_none_or(|l| l.iter().any(|v| v == k))
        })
        .collect()
}
pub(super) fn registry(run: &Value) -> Vec<Value> {
    let mut list = tool_specs();
    list.extend(creator::specs());
    for name in plugin_names(run) {
        list.push(tool_spec(
            &name,
            s(&run["pluginTools"][&name], "description"),
            json!({"text":{"type":"string"}}),
            vec![],
        ));
    }
    list
}
pub(super) fn execution_class(name: &str) -> &'static str {
    match name {
        "list_dir" | "search_files" | "read_file" | "read_image" | "list_models"
        | "list_instances" | "list_tasks" | "plugin_validate" | "session_search" => "read",
        n if n.starts_with("plugin_") || n == "run_terminal" => "serial-external",
        _ => "serial",
    }
}
