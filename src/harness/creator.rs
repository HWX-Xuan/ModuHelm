use super::*;
pub(super) const TOOLS: &[&str] = &[
    "plugin_get_schema",
    "plugin_validate",
    "plugin_install_preview",
    "plugin_install",
    "plugin_dev_reload",
    "plugin_get_errors",
    "plugin_get_logs",
];
pub(super) fn specs() -> Vec<Value> {
    let source = json!({"directory":{"type":"string"},"bundle":{"type":"object"},"develop":{"type":"boolean"}});
    let id = json!({"id":{"type":"string"}});
    vec![
        tool_spec(
            "plugin_get_schema",
            "Get plugin schemas or UI/Bridge reference",
            json!({"topic":{"enum":["ui-design","ui-basic","ui-recommended","ui-kit","slots","host-env","bridge"],"type":"string"}}),
            vec![],
        ),
        tool_spec(
            "plugin_validate",
            "Validate a directory or bundle and return all diagnostics",
            source.clone(),
            vec![],
        ),
        tool_spec(
            "plugin_install_preview",
            "Propose host-confirmed installation; develop binds a directory",
            source.clone(),
            vec![],
        ),
        tool_spec(
            "plugin_install",
            "Full permission: install directly, disabled by default",
            source,
            vec![],
        ),
        tool_spec(
            "plugin_dev_reload",
            "Preview changed development files for review in the plugin center",
            id.clone(),
            vec!["id"],
        ),
        tool_spec(
            "plugin_get_errors",
            "Recent redacted plugin errors",
            id.clone(),
            vec!["id"],
        ),
        tool_spec(
            "plugin_get_logs",
            "Recent redacted plugin logs",
            id,
            vec!["id"],
        ),
    ]
}
pub(super) fn execute(a: &App, run: &Value, name: &str, args: &Value) -> Result<Value> {
    match name {
        "plugin_get_schema" => return package::topic(args),
        "plugin_dev_reload" | "plugin_get_logs" | "plugin_get_errors" => {
            let action = match name {
                "plugin_dev_reload" => "reload",
                "plugin_get_errors" => "errors",
                _ => "logs",
            };
            return plugins::manage(a, &json!({"action":action,"id":args["id"]}));
        }
        _ => {}
    }
    let directory = args["directory"]
        .as_str()
        .map(|p| resolve_target(run, p))
        .transpose()?;
    let b = if let Some(dir) = &directory {
        ensure!(
            !path_within(Path::new(s(run, "dataRoot")), dir),
            "禁止从包含应用数据的目录打包"
        );
        package::directory(&dir.to_string_lossy())?.0
    } else {
        args["bundle"].clone()
    };
    let errors = package::diagnostics(&b);
    if name == "plugin_validate" || !errors.is_empty() {
        return Ok(json!({"ok":errors.is_empty(),"errors":errors}));
    }
    let preview = package::preview(a, &b)?;
    let mut request = json!({"action":"install","digest":preview["digest"]});
    if args["develop"] == true {
        ensure!(directory.is_some(), "develop requires directory");
        request["action"] = json!("develop");
        request["directory"] = json!(directory);
    } else {
        request["bundle"] = b
    }
    if name == "plugin_install" {
        ensure!(full_permission(run), "full only");
        return plugins::manage(a, &request);
    }
    plugins::propose(a, preview, request, run)
}
