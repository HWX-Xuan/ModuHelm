//! OpenAI-compatible cloud connections. Only explicit requests can contact a provider.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine as _};

#[cfg(windows)]
fn protect(bytes: &[u8], seal: bool) -> Result<Vec<u8>> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::*};
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len().try_into()?,
        pbData: bytes.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };
    // DPAPI owns the output until LocalFree. No machine scope or interactive prompts.
    unsafe {
        let ok = if seal {
            CryptProtectData(
                &input,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        ensure!(
            ok != 0 && !output.pbData.is_null(),
            "Windows 凭据保护失败，请在当前账号下重新填写密钥"
        );
        let data = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData.cast());
        Ok(data)
    }
}

#[cfg(not(windows))]
fn protect(_: &[u8], _: bool) -> Result<Vec<u8>> {
    bail!("当前平台尚未实现安全凭据存储")
}

// Read static Windows settings only. Do not initiate PAC/WPAD discovery.
#[cfg(windows)]
fn system_proxy() -> (String, String) {
    use windows_sys::Win32::{Foundation::GlobalFree, Networking::WinHttp::*};
    let mut cfg = WINHTTP_CURRENT_USER_IE_PROXY_CONFIG::default();
    unsafe {
        if WinHttpGetIEProxyConfigForCurrentUser(&mut cfg) == 0 {
            return Default::default();
        }
        let take = |p: *mut u16| {
            if p.is_null() {
                return String::new();
            }
            let mut n = 0;
            while *p.add(n) != 0 {
                n += 1
            }
            let text = String::from_utf16_lossy(std::slice::from_raw_parts(p, n));
            GlobalFree(p.cast());
            text
        };
        take(cfg.lpszAutoConfigUrl);
        (take(cfg.lpszProxy), take(cfg.lpszProxyBypass))
    }
}
fn proxy_for<'a>(host: &str, settings: &'a str, bypass: &str) -> Option<&'a str> {
    for rule in bypass.split(';').map(str::trim).filter(|s| !s.is_empty()) {
        let rule = rule.to_ascii_lowercase();
        if rule == host
            || (rule == "<local>" && !host.contains('.'))
            || rule
                .split_once('*')
                .is_some_and(|(start, end)| host.starts_with(start) && host.ends_with(end))
        {
            return None;
        }
    }
    let items = settings.split(';').map(str::trim);
    items
        .clone()
        .filter_map(|part| part.split_once('='))
        .find(|(k, _)| k.eq_ignore_ascii_case("https"))
        .map(|(_, v)| v.trim())
        .or_else(|| {
            items
                .into_iter()
                .find(|p| !p.is_empty() && !p.contains('='))
        })
}

fn client(a: &App, base: &str) -> Result<reqwest::Client> {
    let url = reqwest::Url::parse(base)?;
    let host = url.host_str().context("缺少主机名")?;
    if matches!(host, "127.0.0.1" | "localhost" | "[::1]") {
        return Ok(a.http.clone());
    }
    ensure!(url.scheme() == "https", "云端必须使用 HTTPS");
    Ok(https_builder(host)?.build()?)
}
pub fn has_system_proxy(host: &str) -> bool {
    #[cfg(windows)]
    {
        let (settings, bypass) = system_proxy();
        proxy_for(host, &settings, &bypass).is_some()
    }
    #[cfg(not(windows))]
    {
        let _ = host;
        false
    }
}
pub fn https_builder(host: &str) -> Result<reqwest::ClientBuilder> {
    let mut builder = reqwest::Client::builder()
        .no_proxy()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15));
    #[cfg(windows)]
    {
        let (settings, bypass) = system_proxy();
        if let Some(p) = proxy_for(host, &settings, &bypass) {
            let endpoint = if p.contains("://") {
                p.to_string()
            } else {
                format!("http://{p}")
            };
            builder = builder.proxy(
                reqwest::Proxy::https(endpoint)
                    .map_err(|_| anyhow::anyhow!("系统 HTTPS 代理地址无效"))?,
            );
        }
    }
    Ok(builder)
}
#[test]
fn select_proxy() {
    assert_eq!(
        proxy_for("remote.test", "http=a;https=b:443", "<local>"),
        Some("b:443")
    );
    assert_eq!(proxy_for("remote.test", "a:8080", "*.test"), None);
    assert_eq!(proxy_for("intranet", "a:8080", "<local>"), None);
    assert_eq!(proxy_for("remote.test", "a:8080", ""), Some("a:8080"));
}

pub(crate) fn address(req: &Value) -> Result<String> {
    let u = reqwest::Url::parse(s(req, "base").trim()).context("请填写完整的 API 基础地址")?;
    let local = matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    ensure!(
        (u.scheme() == "https" || local && u.scheme() == "http")
            && u.host_str().is_some()
            && u.username().is_empty()
            && u.password().is_none()
            && u.query().is_none()
            && u.fragment().is_none(),
        "API 地址需要 HTTPS，禁止包含凭据、查询或片段。仅回环服务允许 HTTP"
    );
    let base = u.as_str().trim_end_matches('/');
    ensure!(
        !base.ends_with("/chat/completions") && !base.ends_with("/models"),
        "请填写基础地址，不含 /chat/completions 或 /models"
    );
    Ok(base.to_owned())
}

fn key(p: &Value) -> Result<String> {
    let k = if p["useEnv"] == true {
        let var = catalog::env_name(p)?;
        std::env::var(var).with_context(|| format!("未检测到 {var}，请在设置中填写密钥"))?
    } else {
        String::from_utf8(protect(&STANDARD.decode(s(p, "secret"))?, false)?)
            .context("密钥解码失败")?
    };
    ensure!(
        !k.trim().is_empty() && k.bytes().all(|b| b.is_ascii_graphic()),
        "API 密钥格式无效"
    );
    Ok(k)
}
fn redacted(mut p: Value) -> Value {
    p["hasKey"] = json!(!s(&p, "secret").is_empty());
    p.as_object_mut().unwrap().remove("secret");
    p
}
pub(crate) fn label(v: &Value, k: &str) -> Result<String> {
    let t = s(v, k).trim();
    ensure!(
        !t.is_empty() && t.len() <= 240 && !t.chars().any(char::is_control),
        "名称或模型 ID 无效"
    );
    Ok(t.into())
}
pub(crate) fn optional_size(v: &Value, k: &str) -> Result<Option<u64>> {
    if v[k].is_null() {
        return Ok(None);
    }
    Ok(Some(
        v[k].as_u64()
            .filter(|x| (1..=100_000_000).contains(x))
            .context("上下文和最大输出应为正整数或留空")?,
    ))
}
fn status_error(status: StatusCode) -> String {
    let msg = match status.as_u16() {
        401 | 403 => "密钥无效或模型未授权",
        404 => "请核对基础地址、模型 ID 或服务是否提供模型列表",
        429 => "请求受限或配额不足，请检查服务配额",
        500..=599 => "上游服务暂时不可用",
        _ => "请求未被接受，请检查模型、参数和权限",
    };
    format!("云端 API HTTP {} · {msg}", status.as_u16())
}

pub async fn handle(a: &App, post: bool, req: &Value) -> Result<Value> {
    if !post {
        let ids: Vec<_> = a
            .catalog
            .lock()
            .unwrap()
            .providers
            .iter()
            .map(|p| s(p, "id").to_owned())
            .collect();
        let providers = ids
            .iter()
            .map(|id| catalog::provider(a, id).map(redacted))
            .collect::<Result<Vec<_>>>()?;
        let state = a.catalog.lock().unwrap();
        return Ok(
            json!({"providers":providers,"catalog":catalog::directory(),"configError":state.error,"backupWarning":state.backup_warning}),
        );
    }
    if req["action"] == "open" {
        let path = a.root.join("cloud.json");
        security::secure_file(&path)?;
        command(
            PathBuf::from(std::env::var_os("SystemRoot").context("Windows 目录未知")?)
                .join("System32/notepad.exe"),
        )
        .arg(path)
        .kill_on_drop(false)
        .spawn()?;
        return Ok(json!({"ok":true}));
    }
    if req["action"] == "reload" {
        let _guard = a.operations.lock().await;
        for m in a.models()?.iter().filter(|m| m["cloud"] == true) {
            ensure!(
                !model_busy(a, s(m, "id"))? && !harness::model_active(a, s(m, "id"))?,
                "云端任务尚未结束"
            )
        }
        catalog::reload(a)?;
        return Ok(json!({"ok":true,"backupWarning":a.catalog.lock().unwrap().backup_warning}));
    }
    let id = s(req, "id");
    ensure!(
        valid(id)
            && id.len() <= 64
            && id.starts_with(|c: char| c.is_ascii_lowercase())
            && !id.bytes().any(|b| b.is_ascii_uppercase()),
        "提供商 ID 请用小写字母开头，仅含小写字母、数字和短横线"
    );
    let guard = a.operations.lock().await;
    let old = catalog::provider(a, id)?;
    let action = s(req, "action");
    let previous: Vec<_> = a
        .models()?
        .into_iter()
        .filter(|m| s(m, "providerId") == id && m["cloud"] == true)
        .collect();
    if action != "discover" {
        ensure!(
            req["revision"] == old["revision"],
            "提供商已变化或 ID 重复，请重新载入"
        );
        for m in &previous {
            ensure!(
                !model_busy(a, s(m, "id"))? && !harness::model_active(a, s(m, "id"))?,
                "该提供商仍有运行中的任务，请稍后再试"
            );
        }
    }
    if action == "delete" {
        ensure!(old.is_object(), "提供商不存在");
        catalog::change(a, id, None)?;
        return Ok(json!({"ok":true,"backupWarning":a.catalog.lock().unwrap().backup_warning}));
    }
    ensure!(matches!(action, "save" | "discover"), "未知的提供商操作");
    let base = address(req)?;
    let preset = req["preset"].as_str().unwrap_or("custom");
    ensure!(
        req["protocol"].as_str().unwrap_or("openai-completions") == "openai-completions",
        "尚未适配此协议"
    );
    let mut p = json!({"id":id,"base":base,"preset":preset,"protocol":"openai-completions","retry":req["retry"]==true,"revision":uid()});
    let k = s(req, "apiKey").trim();
    if !k.is_empty() {
        ensure!(
            k.len() <= 4096 && k.bytes().all(|b| b.is_ascii_graphic()),
            "API 密钥格式无效"
        );
        p["secret"] = json!(STANDARD.encode(protect(k.as_bytes(), true)?));
    } else if req["useEnv"] == true {
        catalog::env_name(&p)?;
        p["useEnv"] = json!(true);
    } else {
        ensure!(
            old.is_object() && old["base"] == base && old["secret"].is_string(),
            "请填写 API 密钥，变更地址时需重新输入"
        );
        p["secret"] = old["secret"].clone();
    }
    let api_key = key(&p)?;
    if action == "discover" {
        drop(guard);
        let r = client(a, &base)?
            .get(format!("{base}/models"))
            .bearer_auth(api_key)
            .timeout(Duration::from_secs(15))
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("无法读取模型列表，请检查网络或手动添加"))?;
        ensure!(r.status().is_success(), "{}", status_error(r.status()));
        let v: Value = r.json().await.context("模型列表格式无效，请手动添加")?;
        let mut names: Vec<_> = v["data"]
            .as_array()
            .context("未返回模型列表，请手动添加")?
            .iter()
            .filter_map(|m| label(m, "id").ok())
            .collect();
        names.sort();
        names.dedup();
        return Ok(json!({"models":names}));
    }
    p["name"] = json!(label(req, "name")?);
    p["models"] = req["models"].clone();
    catalog::change(a, id, Some(&p))?;
    let p = catalog::provider(a, id)?;
    let mut out = redacted(p);
    out["backupWarning"] = json!(a.catalog.lock().unwrap().backup_warning);
    Ok(out)
}

pub async fn send(a: &App, m: &Value, req: &Value, job: &mut Value) -> Result<reqwest::Response> {
    let p = catalog::provider(a, s(m, "providerId"))?;
    let base = address(&p)?;
    ensure!(p["base"] == m["base"], "提供商配置已变化，请重新选择");
    let credential = key(&p)?;
    let mut body = json!({"model":m["remote"]});
    for k in [
        "messages",
        "stream",
        "temperature",
        "top_p",
        "presence_penalty",
        "frequency_penalty",
        "max_tokens",
        "max_completion_tokens",
        "stop",
        "response_format",
        "tools",
        "tool_choice",
        "parallel_tool_calls",
        "reasoning_effort",
        "enable_thinking",
        "seed",
    ] {
        if !req[k].is_null() {
            body[k] = req[k].clone()
        }
    }
    ensure!(
        m["tools"] != false || body["tools"].is_null(),
        "该模型未启用工具调用，请调整云端模型能力"
    );
    ensure!(
        m["vision"] == true
            || !body["messages"]
                .as_array()
                .into_iter()
                .flatten()
                .any(|msg| msg["content"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|v| v["type"] == "image_url")),
        "该模型未启用图片输入，请检查模型能力"
    );
    ensure!(
        body["max_tokens"].is_null() || body["max_completion_tokens"].is_null(),
        "请只使用一个输出上限参数"
    );
    if let Some(max) = m["maxOutput"].as_u64() {
        ensure!(
            body["max_tokens"]
                .as_u64()
                .or(body["max_completion_tokens"].as_u64())
                .is_none_or(|v| v <= max),
            "请求超过配置的模型最大输出 {max}"
        );
    }
    if body["stream"] == true {
        body["stream_options"] = json!({"include_usage":true})
    }
    catalog::apply(m, req, &mut body)?;
    let mut retry = p["retry"] == true;
    job["modelRequested"] = json!(true);
    loop {
        let res = client(a, &base)?
            .post(format!("{base}/chat/completions"))
            .bearer_auth(&credential)
            .timeout(Duration::from_secs(900))
            .json(&body)
            .send()
            .await;
        if retry
            && (res.as_ref().is_err_and(|e| e.is_connect())
                || res.as_ref().is_ok_and(|r| r.status().as_u16() == 503))
        {
            retry = false;
            tokio::time::sleep(Duration::from_millis(650)).await;
            continue;
        }
        let r = res.map_err(|e| {
            anyhow::anyhow!(
                "云端 API {}，请检查地址和网络",
                if e.is_timeout() {
                    "请求超时"
                } else {
                    "连接失败"
                }
            )
        })?;
        if !r.status().is_success() {
            let status = r.status();
            if status.is_client_error() {
                let mut response = r;
                let mut body = Vec::new();
                while body.len() < 65536 {
                    let Ok(Some(part)) = response.chunk().await else {
                        break;
                    };
                    body.extend_from_slice(&part[..part.len().min(65536 - body.len())]);
                }
                let message = String::from_utf8_lossy(&body).to_lowercase();
                if [
                    "context_length_exceeded",
                    "context window",
                    "maximum context",
                    "context length",
                    "input length",
                    "超出上下文",
                ]
                .iter()
                .any(|k| message.contains(k))
                {
                    bail!("context length exceeded · 云端拒绝了超出上下文的请求")
                }
            }
            bail!("{}", status_error(status))
        }
        return Ok(r);
    }
}
/// Fixed, non-generative provider call. No plugin URL, headers or upstream body.
pub async fn credential_probe(a: &App, id: &str) -> Result<Value> {
    let p = catalog::provider(a, id)?;
    let base = address(&p)?;
    let res = client(a, &base)?
        .get(format!("{base}/models"))
        .bearer_auth(key(&p)?)
        .timeout(Duration::from_secs(10))
        .send()
        .await?;
    Ok(json!({"available":res.status().is_success()}))
}
