use super::*;
use sha2::{Digest, Sha256};
use std::io::Read;
use std::process::Stdio;
use std::time::UNIX_EPOCH;

// Only use an explicit filename tag for third-party GGUFs. A container's
// generic file_type can be misleading for custom tensor encodings.
fn filename_quant(path: &Path) -> Option<String> {
    let stem = path.file_stem()?.to_str()?.to_ascii_uppercase();
    for tag in [
        "IQ1_S", "IQ1_M", "IQ2_XXS", "IQ2_XS", "IQ2_S", "IQ2_M", "IQ3_XXS", "IQ3_XS", "IQ3_S",
        "IQ3_M", "IQ4_XS", "IQ4_NL", "Q2_K", "Q3_K_S", "Q3_K_M", "Q3_K_L", "Q4_K_S", "Q4_K_M",
        "Q5_K_S", "Q5_K_M", "Q6_K", "Q8_0", "Q8_1", "Q4_0", "Q4_1", "Q5_0", "Q5_1", "BF16", "F16",
        "F32",
    ] {
        if stem.match_indices(tag).any(|(i, _)| {
            !stem[..i].ends_with(|c: char| c.is_ascii_alphanumeric())
                && !stem[i + tag.len()..].starts_with(|c: char| c.is_ascii_alphanumeric())
        }) {
            return Some(tag.into());
        }
    }
    None
}
pub fn describe(m: &mut Value) {
    let path = PathBuf::from(s(m, "path"));
    let tag = s(&m["metadata"], "quant").to_owned();
    let (q, source) = if !tag.is_empty() {
        (tag, "手动标注")
    } else if m["id"] == "kintsugi" {
        let model = path.join("models/Kintsugi-27B-12G.gguf");
        let mut doc = String::new();
        let _ =
            fs::File::open(path.join("使用说明.md")).map(|f| f.take(8192).read_to_string(&mut doc));
        if model.is_file()
            && doc.contains("2.47bit")
            && doc.contains("EXL3")
            && std::env::var_os("KINTSUGI_MODEL").is_none()
            && std::env::var_os("ESCHA_MODEL").is_none()
        {
            m["sizeMiB"] = json!(model.metadata().map(|x| x.len() / 1048576).ok());
            ("EXL3 · 2.47 bit".to_string(), "部署说明，未校验权重")
        } else {
            ("未知".into(), "请核对部署说明")
        }
    } else if let Some(tag) = filename_quant(&path) {
        (tag, "文件名推测")
    } else {
        ("未知".into(), "未提供量化信息")
    };
    m["quant"] = json!(q);
    m["quantSource"] = json!(source);
}

pub fn clean_path(p: &Path) -> String {
    let t = p.to_string_lossy();
    t.strip_prefix(r"\\?\").unwrap_or(&t).to_string()
}
fn add_block(blocked: &mut Vec<Value>, code: &str, msg: String) {
    blocked.push(json!({"code":code,"message":msg}));
}
fn is_reparse(m: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        return m.file_attributes() & 0x400 != 0 || m.file_type().is_symlink();
    }
    #[cfg(not(windows))]
    {
        m.file_type().is_symlink()
    }
}
fn mtime_ms(m: &fs::Metadata) -> u64 {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
/// Snapshot of a dedicated model directory at registration. Deletion is only
/// allowed while the tree still matches this manifest; links/reparse points
/// and non-regular entries make the snapshot fail instead of being followed.
pub fn manifest(root: &Path) -> Result<Value> {
    let mut files: Vec<Value> = vec![];
    let mut dirs: Vec<String> = vec![];
    fn walk(root: &Path, dir: &Path, files: &mut Vec<Value>, dirs: &mut Vec<String>) -> Result<()> {
        ensure!(
            files.len() <= 5000,
            "目录文件过多，无法生成可确认的归属清单"
        );
        for entry in fs::read_dir(dir).with_context(|| format!("无法读取目录 {}", dir.display()))?
        {
            let entry = entry?;
            let p = entry.path();
            let meta = fs::symlink_metadata(&p)?;
            let rel = p.strip_prefix(root)?.to_string_lossy().replace('\\', "/");
            ensure!(!is_reparse(&meta), "包含链接或重解析点：{rel}");
            let ft = meta.file_type();
            if ft.is_dir() {
                dirs.push(rel.clone());
                walk(root, &p, files, dirs)?;
            } else if ft.is_file() {
                files.push(json!({"rel":rel,"size":meta.len(),"mtime":mtime_ms(&meta)}));
            } else {
                bail!("包含非普通文件：{rel}");
            }
        }
        Ok(())
    }
    walk(root, root, &mut files, &mut dirs)?;
    files.sort_by(|a, b| s(a, "rel").cmp(s(b, "rel")));
    dirs.sort();
    Ok(json!({"version":1,"files":files,"dirs":dirs}))
}
fn manifest_core(m: &Value) -> Vec<(String, u64, u64)> {
    m["files"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|f| {
            (
                s(f, "rel").to_string(),
                f["size"].as_u64().unwrap_or(0),
                f["mtime"].as_u64().unwrap_or(0),
            )
        })
        .collect()
}
pub fn check_private(a: &App, path: &Path) -> Result<()> {
    let lower = |p: &Path| -> Result<PathBuf> {
        let cp = p.canonicalize()?;
        Ok(PathBuf::from(
            cp.to_str().context("无效本地路径")?.to_lowercase(),
        ))
    };
    let home = lower(&a.root)?;
    let target = lower(path)?;
    ensure!(
        !target.starts_with(&home) && !home.starts_with(&target),
        "模型路径与应用私有目录重叠，请另选独立目录"
    );
    Ok(())
}

const TICKET_TTL: Duration = Duration::from_secs(120);
pub struct DeleteTicket {
    issued: Instant,
    model: String,
    digest: [u8; 32],
}

pub async fn delete_plan(a: &App, id: &str) -> Result<Value> {
    let (mut plan, digest) = inspect(a, id).await?;
    if plan["deletable"] == true {
        let mut tickets = a.delete_tickets.lock().unwrap();
        tickets.retain(|_, t| t.issued.elapsed() < TICKET_TTL);
        ensure!(tickets.len() < 256, "确认清单过多，请稍后重试");
        let token = uid();
        tickets.insert(
            token.clone(),
            DeleteTicket {
                issued: Instant::now(),
                model: id.into(),
                digest,
            },
        );
        plan["confirmToken"] = json!(token);
        plan["confirmExpiresAt"] = json!(now() + TICKET_TTL.as_millis() as u64);
    }
    Ok(plan)
}

fn unsafe_member(rel: &str) -> Option<&'static str> {
    let lower = rel.to_ascii_lowercase();
    let comps: Vec<&str> = lower.split('/').collect();
    if comps
        .iter()
        .any(|c| c.starts_with(".venv") || *c == "venv" || *c == "scripts")
    {
        return Some("包含 Python 虚拟环境（不得删除整套环境）");
    }
    if let Some(name) = comps.last() {
        if [
            "python.exe",
            "pythonw.exe",
            "llama-server.exe",
            "llama-cli.exe",
        ]
        .contains(name)
        {
            return Some("包含 Python 解释器或引擎可执行文件");
        }
    }
    None
}
/// Preflight shown to the user before any file operation. The confirm token
/// binds the exact canonical root and file manifest (path, size, mtime).
fn linked_component(p: &Path) -> bool {
    p.ancestors()
        .filter(|a| !a.as_os_str().is_empty())
        .any(|a| fs::symlink_metadata(a).is_ok_and(|m| is_reparse(&m)))
}
async fn inspect(a: &App, id: &str) -> Result<(Value, [u8; 32])> {
    let m = a.model(id)?;
    ensure!(m["cloud"] != true, "请在设置中管理云端模型");
    let source = s(&m, "source").to_string();
    let mut blocked: Vec<Value> = vec![];
    let mut shared: Vec<Value> = vec![];
    let mut skipped: Vec<Value> = vec![];
    let mut files: Vec<Value> = vec![];
    let mut file_core: Vec<(String, u64, u64)> = vec![];
    let mut root: Option<PathBuf> = None;
    if source == "http" || m.get("remote").is_some() {
        add_block(
            &mut blocked,
            "EXTERNAL",
            "外部服务只支持移除登记；不会删除外部程序、权重或配置".into(),
        );
    } else if s(&m, "path").is_empty() {
        add_block(
            &mut blocked,
            "UNKNOWN_OWNERSHIP",
            "此模型没有本机路径，无法确认可删除文件".into(),
        );
    } else if linked_component(Path::new(s(&m, "path"))) {
        add_block(
            &mut blocked,
            "REPARSE_POINT",
            "原始目标路径包含重解析点，拒绝处理".into(),
        );
    } else {
        match Path::new(s(&m, "path")).canonicalize() {
            Err(e) => add_block(
                &mut blocked,
                "MISSING",
                format!("路径不存在或无法访问：{e}"),
            ),
            Ok(p) => {
                let meta = fs::symlink_metadata(&p)?;
                check_private(a, &p)?;
                if is_reparse(&meta) {
                    skipped.push(json!({"path":clean_path(&p),"reason":"链接或重解析点不跟随"}));
                    add_block(
                        &mut blocked,
                        "REPARSE_POINT",
                        "目标包含链接或重解析点，拒绝处理".into(),
                    );
                }
                let is_dir = meta.is_dir();
                let want_dir = source == "dir" || is_dir;
                if source == "dir" && !is_dir {
                    add_block(
                        &mut blocked,
                        "PATH_CHANGED",
                        "登记的目录已变成其他类型；请重新登记并确认".into(),
                    );
                } else if want_dir {
                    root = Some(p.clone());
                    let stored = m.get("manifest").filter(|v| v["files"].is_array()).cloned();
                    match manifest(&p) {
                        Err(e) => {
                            skipped.push(json!({"path":clean_path(&p),"reason":format!("{e:#}")}));
                            add_block(
                                &mut blocked,
                                "REPARSE_POINT",
                                format!("无法安全生成目录清单：{e:#}"),
                            );
                        }
                        Ok(cur) => {
                            if stored.is_none() {
                                add_block(&mut blocked, "UNKNOWN_OWNERSHIP", "目录型模型缺少登记时的归属清单，只能移除登记；请重新登记后再确认删除".into());
                            }
                            if let Some(saved) = stored {
                                let old = manifest_core(&saved);
                                let now = manifest_core(&cur);
                                if old != now {
                                    let added: Vec<String> = now
                                        .iter()
                                        .filter(|x| !old.contains(x))
                                        .map(|x| x.0.clone())
                                        .collect();
                                    let gone: Vec<String> = old
                                        .iter()
                                        .filter(|x| !now.contains(x))
                                        .map(|x| x.0.clone())
                                        .collect();
                                    let mut detail = format!(
                                        "目录清单已变化：原 {} 个文件，现在 {} 个",
                                        old.len(),
                                        now.len()
                                    );
                                    if !added.is_empty() {
                                        detail.push_str(&format!(
                                            "；新增/修改：{}",
                                            added.join("、")
                                        ));
                                    }
                                    if !gone.is_empty() {
                                        detail
                                            .push_str(&format!("；缺失/修改：{}", gone.join("、")));
                                    }
                                    add_block(
                                        &mut blocked,
                                        "MANIFEST_CHANGED",
                                        format!("{detail}。请重新登记并核对后再删除"),
                                    );
                                }
                            }
                            for f in cur["files"].as_array().into_iter().flatten() {
                                let rel = s(f, "rel").to_string();
                                if let Some(reason) = unsafe_member(&rel) {
                                    skipped.push(json!({"path":rel,"reason":reason}));
                                    add_block(
                                        &mut blocked,
                                        "PROTECTED_CONTENT",
                                        format!("{rel}：{reason}"),
                                    );
                                }
                                let abs = p.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
                                let size = f["size"].as_u64().unwrap_or(0);
                                files.push(json!({"rel":rel,"path":clean_path(&abs),"size":size}));
                                file_core.push((
                                    s(f, "rel").to_string(),
                                    size,
                                    f["mtime"].as_u64().unwrap_or(0),
                                ));
                            }
                        }
                    }
                } else {
                    root = Some(p.clone());
                    file_core.push((
                        p.file_name()
                            .and_then(|v| v.to_str())
                            .unwrap_or("")
                            .to_string(),
                        meta.len(),
                        mtime_ms(&meta),
                    ));
                    files.push(json!({"rel":p.file_name().and_then(|v| v.to_str()).unwrap_or("").to_string(),"path":clean_path(&p),"size":meta.len()}));
                }
                // Shared references: other models' registered paths and engines' executable/python paths.
                for other in a.models()? {
                    if s(&other, "id") == id || s(&other, "path").is_empty() {
                        continue;
                    }
                    let Ok(op) = Path::new(s(&other, "path")).canonicalize() else {
                        continue;
                    };
                    let related = if want_dir {
                        op == p || op.starts_with(&p) || p.starts_with(&op)
                    } else {
                        op == p
                    };
                    if related {
                        shared.push(json!({"kind":"model","id":s(&other,"id"),"name":s(&other,"name"),"path":clean_path(&op),"reason":"另一个模型登记引用同一路径或位于该目录内/包含该目录"}));
                    }
                }
                for e in a.engines()? {
                    for k in ["exe", "path", "python"] {
                        let ep = s(&e, k);
                        if ep.is_empty() {
                            continue;
                        }
                        let Ok(cp) = Path::new(ep).canonicalize() else {
                            continue;
                        };
                        let related = cp == p || (want_dir && cp.starts_with(&p));
                        if related {
                            shared.push(json!({"kind":"engine","id":s(&e,"id"),"name":s(&e,"name"),"path":clean_path(&cp),"reason":format!("引擎的 {k} 位于待删除范围内或与其重合")}));
                        }
                    }
                }
                if !shared.is_empty() {
                    add_block(
                        &mut blocked,
                        "SHARED_REFERENCE",
                        format!(
                            "仍有 {} 处共享引用，先解除其他模型/引擎的引用后再删除",
                            shared.len()
                        ),
                    );
                }
                if files.is_empty()
                    && blocked.iter().all(|b| {
                        s(b, "code") != "UNKNOWN_OWNERSHIP" && s(b, "code") != "REPARSE_POINT"
                    })
                {
                    add_block(&mut blocked, "EMPTY", "没有可确认归属的文件可回收".into());
                }
                let busy = model_busy(a, id)?
                    || a.children.lock().await.contains_key(id)
                    || online(a, &m).await;
                if busy {
                    add_block(
                        &mut blocked,
                        "BUSY",
                        "模型仍有任务/流式请求或已加载实例，请先等待完成或卸载".into(),
                    );
                }
            }
        }
    }
    let total_bytes: u64 = files.iter().map(|f| f["size"].as_u64().unwrap_or(0)).sum();
    let deletable = blocked.is_empty() && !files.is_empty() && root.is_some();
    let digest = Sha256::digest(serde_json::to_vec(&(&m, &root, &file_core))?).into();
    Ok((
        json!({
            "modelId": id, "modelName": s(&m, "name"), "source": source,
            "path": root.as_ref().map(|p| clean_path(p)).unwrap_or_default(),
            "files": files, "fileCount": files.len(), "totalBytes": total_bytes,
            "sharedReferences": shared, "skipped": skipped, "blockedReasons": blocked,
            "deletable": deletable, "confirmToken": null,
            "hint": "删除会请求 Windows 回收站；若回收站不可用或文件过大，可能永久删除。请确认已有备份。"
        }),
        digest,
    ))
}
async fn recycle_one(p: &Path) -> bool {
    #[cfg(windows)]
    {
        let status = command("powershell.exe")
            .args([
                "-NoProfile", "-NonInteractive", "-Command",
                r#"$ErrorActionPreference='Stop'; try{Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:MODUHELM_FILE,'OnlyErrorDialogs','SendToRecycleBin','ThrowException'); exit 0}catch{Write-Error $_.Exception.Message; exit 1}"#,
            ])
            .env("MODUHELM_FILE", p)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .await;
        matches!(status, Ok(st) if st.success()) && !p.exists()
    }
    #[cfg(not(windows))]
    {
        let _ = p;
        false
    }
}
/// Recycle the files covered by a fresh plan. A failure returns partial results
/// without falling back to a permanent delete; directory manifests are updated
/// to the remaining files so a later retry can finish safely.
pub async fn delete(a: &App, req: &Value) -> Result<Value> {
    let id = s(req, "id");
    // Consume even if the follow-up inspection fails, before the first await.
    let ticket = a
        .delete_tickets
        .lock()
        .unwrap()
        .remove(s(req, "confirmToken"));
    let (plan, digest) = inspect(a, id).await?;
    if plan["deletable"] != true {
        let msg = plan["blockedReasons"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|b| s(b, "message").to_string())
            .collect::<Vec<_>>()
            .join("；");
        bail!(
            "无法删除：{}",
            if msg.is_empty() {
                "清单不满足安全条件".into()
            } else {
                msg
            }
        );
    }
    ensure!(
        ticket.is_some_and(|t| t.model == id
            && t.issued.elapsed() < TICKET_TTL
            && t.digest == digest),
        "确认清单已变化或确认信息不匹配，请重新查看清单后确认"
    );
    if let Some(cp) = req["confirmPath"].as_str() {
        ensure!(
            cp == s(&plan, "path"),
            "确认路径与当前清单不一致，请重新确认"
        );
    }
    // The plan shows a clean display path, while canonicalize() yields a verbatim (\\?\) path on
    // Windows. Compare normalized canonical paths so verified files are not rejected as missing.
    let root = Path::new(s(&plan, "path"))
        .canonicalize()
        .unwrap_or_else(|_| PathBuf::from(s(&plan, "path")));
    let mut deleted: Vec<Value> = vec![];
    let mut failed: Vec<Value> = vec![];
    for f in plan["files"].as_array().into_iter().flatten() {
        let p = PathBuf::from(s(f, "path"));
        let safe = match fs::symlink_metadata(&p) {
            Ok(meta) => {
                meta.file_type().is_file()
                    && !is_reparse(&meta)
                    && check_private(a, &p).is_ok()
                    && !linked_component(&p)
                    && p.canonicalize().ok().is_some_and(|c| c.starts_with(&root))
            }
            Err(_) => false,
        };
        if !safe {
            failed.push(
                json!({"path":clean_path(&p),"reason":"文件在确认后消失或不再是清单内的普通文件"}),
            );
            continue;
        }
        if recycle_one(&p).await {
            deleted.push(json!({"path":clean_path(&p),"size":f["size"]}));
        } else {
            failed.push(json!({"path":clean_path(&p),"reason":"回收站未接受该文件（可能被占用、只读或回收站不可用）；未尝试永久删除"}));
        }
    }
    if failed.is_empty() && root.is_dir() {
        check_private(a, &root)?;
        let mut dirs: Vec<String> = manifest(&root)
            .map(|m| {
                m["dirs"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        dirs.sort_by_key(|d| std::cmp::Reverse(d.matches('/').count()));
        for d in dirs {
            let p = root.join(d.replace('/', std::path::MAIN_SEPARATOR_STR));
            let _ = fs::remove_dir(p);
        }
        let _ = fs::remove_dir(&root);
    }
    if failed.is_empty() {
        a.remove("models", id)?;
        let _ = a.save("ignored", &json!({"id":format!("model:{}", clean_path(&root)),"kind":"model","path":clean_path(&root),"at":now()}));
        Ok(
            json!({"ok":true,"modelRemoved":true,"deleted":deleted,"failed":failed,"fileCount":plan["fileCount"],"totalBytes":plan["totalBytes"]}),
        )
    } else {
        if root.is_dir() {
            if let Ok(cur) = manifest(&root) {
                if let Ok(mut m) = a.model(id) {
                    m["manifest"] = cur;
                    let _ = a.save("models", &m);
                }
            }
        }
        Ok(
            json!({"ok":false,"modelRemoved":false,"deleted":deleted,"failed":failed,"fileCount":plan["fileCount"],"totalBytes":plan["totalBytes"]}),
        )
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explicit_tags_only() {
        assert_eq!(
            filename_quant(Path::new("中文-9B-Q6_K.gguf")).as_deref(),
            Some("Q6_K")
        );
        assert_eq!(
            filename_quant(Path::new("model-IQ4_XS.gguf")).as_deref(),
            Some("IQ4_XS")
        );
        assert_eq!(filename_quant(Path::new("27B-12G.gguf")), None);
    }
}
