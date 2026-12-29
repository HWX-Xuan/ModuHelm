//! Read/write the Basalt engine's own config `max-context` field.
//! ModuHelm keeps the setting in the real Basalt config (not a shadow copy),
//! backs up the original once, and requires a reload like other load options.
use super::*;

fn norm(x: &str) -> String {
    x.replace('\\', "/").trim_end_matches('/').to_lowercase()
}

pub fn config_path(eng: &Value, m: &Value) -> Option<PathBuf> {
    let cmd = eng["manifest"]["command"].as_array()?;
    let exe = cmd.first()?.as_str()?;
    let stem = Path::new(exe).file_stem()?.to_string_lossy().to_lowercase();
    let mut config_arg: Option<&str> = None;
    let mut it = cmd.iter().skip(1).filter_map(Value::as_str);
    while let Some(arg) = it.next() {
        if arg == "--config" || arg == "-c" {
            config_arg = it.next();
            break;
        }
    }
    let raw = config_arg?;
    let is_basalt = stem.contains("basalt") || raw.to_lowercase().contains("basalt");
    if !is_basalt {
        return None;
    }
    let resolved = raw
        .replace("{model}", s(m, "path"))
        .replace("{model_id}", s(m, "id"))
        .replace("{port}", &m["port"].to_string());
    let mut path = PathBuf::from(resolved);
    if path.is_relative() {
        let base = eng["manifest"]["cwd"]
            .as_str()
            .filter(|x| !x.is_empty())
            .map(PathBuf::from)
            .or_else(|| Path::new(exe).parent().map(Path::to_path_buf))?;
        path = base.join(path);
    }
    Some(path)
}

fn index_of(doc: &Value, id: &str, model_path: &str) -> Option<usize> {
    let arr = doc["models"].as_array()?;
    arr.iter()
        .position(|e| e["alias"].as_str() == Some(id))
        .or_else(|| {
            arr.iter().position(|e| {
                e["model"]
                    .as_str()
                    .is_some_and(|p| norm(p) == norm(model_path))
            })
        })
}

fn read_doc(path: &Path) -> Result<Value> {
    let text = fs::read_to_string(path)
        .with_context(|| format!("无法读取 Basalt 配置：{}", path.display()))?;
    serde_json::from_str(&text)
        .with_context(|| format!("Basalt 配置不是有效 JSON：{}", path.display()))
}

/// Actual configured context window (tokens) for this model, read live from the
/// Basalt config. None means this engine is not Basalt or no entry matches.
pub fn context_for(eng: &Value, m: &Value) -> Option<u64> {
    let path = config_path(eng, m)?;
    let doc = read_doc(&path).ok()?;
    let idx = index_of(&doc, s(m, "id"), s(m, "path"))?;
    doc["models"][idx]["max-context"].as_u64()
}

/// Actual Basalt window for a stored model record (None for other engines).
pub fn configured_window(a: &App, m: &Value) -> Option<u64> {
    let eid = s(m, "engineId");
    if eid.is_empty() {
        return None;
    }
    let eng = a.engine(eid).ok()?;
    context_for(&eng, m)
}

/// Apply a requested `ctx` to the model's Basalt config entry. Returns None for
/// non-Basalt engines, otherwise metadata (changed=true when the file was
/// rewritten). Backup `basalt_config.json.moduhelm.bak` keeps the first original.
pub fn apply_context(eng: &Value, m: &Value, ctx: u64) -> Result<Option<Value>> {
    let Some(path) = config_path(eng, m) else {
        return Ok(None);
    };
    ensure!(
        (512..=262_144).contains(&ctx),
        "Basalt 上下文长度需在 512–262144 之间（支持 256K）"
    );
    let mut doc = read_doc(&path)?;
    let idx = index_of(&doc, s(m, "id"), s(m, "path"))
        .context("Basalt 配置中找不到该模型条目（alias 或模型路径）")?;
    let arr = doc["models"]
        .as_array_mut()
        .context("Basalt 配置缺少 models 数组")?;
    let previous = arr[idx]["max-context"].as_u64();
    let mut backup_path: Option<String> = None;
    let changed = previous != Some(ctx);
    if changed {
        let base = path
            .file_name()
            .and_then(|x| x.to_str())
            .unwrap_or("basalt_config.json");
        let backup = path.with_file_name(format!("{base}.moduhelm.bak"));
        if !backup.exists() {
            fs::copy(&path, &backup)
                .with_context(|| format!("无法备份 Basalt 配置到 {}", backup.display()))?;
        }
        backup_path = Some(backup.to_string_lossy().to_string());
        arr[idx]["max-context"] = json!(ctx);
        let tmp = path.with_file_name(format!("{base}.moduhelm.tmp"));
        fs::write(&tmp, format!("{}\n", serde_json::to_string_pretty(&doc)?))
            .with_context(|| format!("无法写 Basalt 临时配置：{}", tmp.display()))?;
        fs::rename(&tmp, &path)
            .with_context(|| format!("无法替换 Basalt 配置：{}", path.display()))?;
    }
    Ok(Some(json!({
        "path": path.to_string_lossy(), "previous": previous, "maxContext": ctx,
        "changed": changed, "requiresReload": true, "backup": backup_path
    })))
}
