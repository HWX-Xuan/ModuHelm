use super::*;
use crate::managed::Managed;
use rusqlite::{params, Connection, OptionalExtension};
use std::sync::Mutex;

pub type App = Arc<Core>;
pub struct Core {
    pub root: PathBuf,
    pub token: String,
    pub management: String,
    pub catalog: Mutex<catalog::Snapshot>,
    pub base: String,
    pub http: reqwest::Client,
    pub(crate) db: Mutex<Connection>,
    pub children: tokio::sync::Mutex<HashMap<String, Managed>>,
    pub audio: tokio::sync::Mutex<()>,
    pub voice: Mutex<HashMap<String, Arc<voice::VoiceSlot>>>,
    pub scheduler: scheduler::Scheduler,
    pub gpu: Mutex<Value>,
    pub system: Mutex<Value>,
    pub window: Mutex<Option<tauri::WebviewWindow>>,
    pub show: std::sync::atomic::AtomicBool,
    pub ui_ready: std::sync::atomic::AtomicBool,
    pub operations: tokio::sync::Mutex<()>,
}
pub fn read(path: impl AsRef<Path>) -> Value {
    std::fs::read(path)
        .ok()
        .and_then(|s| serde_json::from_slice(&s).ok())
        .unwrap_or(Value::Null)
}
pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
}
pub fn uid() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}
pub fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
// Local discovery is read-only. Only the explicitly configured executable runs.
pub fn lm_backends() -> Vec<PathBuf> {
    let Some(home) = std::env::var_os("USERPROFILE") else {
        return vec![];
    };
    let root = PathBuf::from(home).join(".lmstudio/extensions/backends");
    let mut paths: Vec<_> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("llama.cpp-"))
        .map(|e| e.path().join("llama-server.exe"))
        .filter(|p| p.is_file())
        .collect();
    paths.sort_by_cached_key(|p| {
        let dir = p.parent().unwrap().file_name().unwrap().to_string_lossy();
        let ver = dir
            .rsplit('-')
            .next()
            .unwrap_or("")
            .split('.')
            .filter_map(|v| v.parse::<u32>().ok())
            .collect::<Vec<_>>();
        std::cmp::Reverse((ver, dir.contains("cuda")))
    });
    paths
}
pub fn command(exe: impl AsRef<std::ffi::OsStr>) -> tokio::process::Command {
    let mut c = tokio::process::Command::new(exe);
    #[cfg(windows)]
    c.creation_flags(0x08000000);
    c.kill_on_drop(true);
    c
}
impl Core {
    pub fn replace_catalog(
        &self,
        old: &[Value],
        providers: &[Value],
        models: &[Value],
    ) -> Result<()> {
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        tx.execute("DELETE FROM records WHERE bucket='cloud_providers'", [])?;
        for m in old {
            tx.execute(
                "DELETE FROM records WHERE bucket='models' AND id=?",
                [s(m, "id")],
            )?;
        }
        for provider in providers {
            tx.execute(
                "INSERT INTO records VALUES('cloud_providers',?,?)",
                params![s(provider, "id"), provider.to_string()],
            )?;
        }
        for m in models {
            tx.execute(
                "INSERT INTO records VALUES('models',?,?)",
                params![s(m, "id"), m.to_string()],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Attach a GUI process to an already-running core without touching jobs or migrations.
    /// The core keeps its children, scheduler and HTTP listener; this handle only serves
    /// window/tray lifecycle for the attaching frontend.
    pub fn attach(root: PathBuf, base: String) -> Result<App> {
        let token = std::fs::read_to_string(root.join("token"))?;
        let db = Connection::open(root.join("console.sqlite"))?;
        Ok(Arc::new(Core {
            db: Mutex::new(db),
            root,
            token,
            management: uid() + &uid(),
            catalog: Default::default(),
            base,
            http: reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(4))
                .build()?,
            children: Default::default(),
            audio: Default::default(),
            voice: Default::default(),
            scheduler: Default::default(),
            gpu: Mutex::new(Value::Null),
            system: Default::default(),
            window: Default::default(),
            show: Default::default(),
            ui_ready: Default::default(),
            operations: Default::default(),
        }))
    }
    pub fn open(root: PathBuf, base: String) -> Result<App> {
        security::setup(&root)?;
        wsandbox::prepare(&root)?;
        let existed = root.join("console.sqlite").exists();
        let db = Connection::open(root.join("console.sqlite"))?;
        db.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS records(bucket TEXT,id TEXT,value TEXT,PRIMARY KEY(bucket,id));")?;
        crate::images::init(&db)?;
        crate::conversations::init(&db)?;
        for file in ["console.sqlite", "console.sqlite-wal", "console.sqlite-shm"] {
            let path = root.join(file);
            if path.try_exists()? {
                security::secure_file(&path)?;
            }
        }
        let token = security::token(&root)?;
        ensure!(token.len() >= 32, "token 文件无效");
        let app = Arc::new(Core {
            db: Mutex::new(db),
            root,
            token,
            management: uid() + &uid(),
            catalog: Default::default(),
            base,
            http: reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(4))
                .build()?,
            children: Default::default(),
            audio: Default::default(),
            voice: Default::default(),
            scheduler: Default::default(),
            gpu: Mutex::new(Value::Null),
            system: Default::default(),
            window: Default::default(),
            show: Default::default(),
            ui_ready: Default::default(),
            operations: Default::default(),
        });
        for mut j in app.list("jobs")? {
            if matches!(s(&j, "state"), "queued" | "running" | "waiting") {
                j["state"] = json!("interrupted");
                app.save("jobs", &j)?;
            }
        }
        crate::images::expire(&app)?;
        app.migrate_legacy(existed)?;
        catalog::initialize(&app)?;
        crate::harness::recover(&app)?;
        Ok(app)
    }
    pub fn create_run(&self, run: &Value) -> Result<()> {
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let session = s(run, "session");
        let row: Option<String> = tx
            .query_row(
                "SELECT value FROM records WHERE bucket='harness_sessions' AND id=?",
                [session],
                |r| r.get(0),
            )
            .optional()?;
        let mut cfg: Value = match row {
            Some(v) => serde_json::from_str(&v)?,
            None => json!({"id":session,"grants":[]}),
        };
        let fixed = s(&cfg, "fixedMode");
        ensure!(
            fixed.is_empty() || fixed == s(run, "mode"),
            "会话模式已固定为 {fixed}，请新建会话或分支"
        );
        for k in ["permission", "mode", "model"] {
            cfg[k] = run[k].clone()
        }
        cfg["fixedMode"] = run["mode"].clone();
        cfg["updated"] = run["updated"].clone();
        let inserted = tx.execute(
            "INSERT INTO records VALUES('harness_runs',?,?) ON CONFLICT(bucket,id) DO NOTHING",
            params![s(run, "id"), run.to_string()],
        )?;
        crate::conversations::project(&tx, "harness_runs", run, false)?;
        ensure!(inserted == 1, "运行 ID 已存在，请使用新的 ID");
        tx.execute("INSERT INTO records VALUES('harness_sessions',?,?) ON CONFLICT(bucket,id) DO UPDATE SET value=excluded.value",params![session,cfg.to_string()])?;
        tx.commit()?;
        Ok(())
    }

    pub fn save_records(&self, records: &[(&str, &Value)]) -> Result<()> {
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        for (bucket, v) in records {
            crate::conversations::project(&tx, bucket, v, false)?;
            ensure!(!s(v, "id").is_empty(), "缺少 id");
            tx.execute("INSERT INTO records VALUES(?,?,?) ON CONFLICT(bucket,id) DO UPDATE SET value=excluded.value", params![bucket,s(v,"id"),v.to_string()])?;
        }
        tx.commit()?;
        Ok(())
    }
    pub fn revision(&self) -> u64 {
        self.db.lock().unwrap().total_changes()
    }
    pub fn get(&self, b: &str, id: &str) -> Result<Value> {
        let row: Option<String> = self
            .db
            .lock()
            .unwrap()
            .query_row(
                "SELECT value FROM records WHERE bucket=? AND id=?",
                params![b, id],
                |r| r.get(0),
            )
            .optional()?;
        Ok(serde_json::from_str(row.as_deref().unwrap_or("null"))?)
    }
    pub fn save(&self, b: &str, v: &Value) -> Result<()> {
        if matches!(b, "harness_runs" | "jobs") {
            return self.save_records(&[(b, v)]);
        }
        let reduced;
        let v = if b == "models" && v["cloud"] == true {
            reduced = catalog::index(v);
            &reduced
        } else {
            v
        };
        ensure!(!s(v, "id").is_empty(), "缺少 id");
        self.db.lock().unwrap().execute("INSERT INTO records VALUES(?,?,?) ON CONFLICT(bucket,id) DO UPDATE SET value=excluded.value",params![b,s(v,"id"),v.to_string()])?;
        Ok(())
    }
    pub fn remove(&self, b: &str, id: &str) -> Result<()> {
        self.db.lock().unwrap().execute(
            "DELETE FROM records WHERE bucket=? AND id=?",
            params![b, id],
        )?;
        Ok(())
    }
    pub fn active_jobs(&self) -> Result<Vec<Value>> {
        let db = self.db.lock().unwrap();
        let mut q = db.prepare("SELECT value FROM records WHERE bucket='jobs'
            AND json_extract(value, '$.state') IN ('queued','waiting','running') ORDER BY rowid DESC")?;
        let rows = q.query_map([], |r| r.get::<_, String>(0))?;
        rows.map(|r| Ok(serde_json::from_str(&r?)?)).collect()
    }
    pub fn list(&self, b: &str) -> Result<Vec<Value>> {
        let db = self.db.lock().unwrap();
        let mut q = db.prepare("SELECT value FROM records WHERE bucket=? ORDER BY rowid DESC")?;
        let rows = q.query_map([b], |r| r.get::<_, String>(0))?;
        rows.map(|r| Ok(serde_json::from_str(&r?)?)).collect()
    }
    pub fn config(&self) -> Value {
        // v0.2.3 has no machine-specific defaults. Models and engines are explicit records.
        let mut c = json!({"id":"paths","reserve":384,"policy":"ask","voicePolicy":"auto","voiceIdleMinutes":5,"voiceTimeoutSeconds":120});
        if let Ok(Value::Object(custom)) = self.get("settings", "paths") {
            c.as_object_mut().unwrap().extend(custom)
        }
        c
    }
    pub fn voices(&self) -> Result<Vec<Value>> {
        let mut list = self.list("voices")?;
        let root = PathBuf::from(s(&self.config(), "studio"));
        let data = read(root.join("app/data/state.json"));
        if let Some(voices) = data["voices"].as_array() {
            for v in voices {
                let mut v = v.clone();
                v["ref_wav"] = json!(root.join(s(&v, "ref_wav")));
                v["legacy"] = json!(true);
                list.push(v);
            }
        }
        Ok(list)
    }
    pub fn models(&self) -> Result<Vec<Value>> {
        let state = self.catalog.lock().unwrap();
        let mut list = self.list("models")?;
        catalog::expand(&mut list, &state.providers);
        list.sort_by_key(|m| m["order"].as_u64().unwrap_or(u64::MAX));
        Ok(list)
    }
    pub fn model(&self, id: &str) -> Result<Value> {
        self.models()?
            .into_iter()
            .find(|m| s(m, "id") == id)
            .context("找不到模型，请检查路径或重新登记")
    }
    pub fn engines(&self) -> Result<Vec<Value>> {
        let mut list = self.list("engines")?;
        list.sort_by_key(|e| e["order"].as_u64().unwrap_or(u64::MAX));
        for e in list.iter_mut() {
            e["available"] = json!(engines::engine_ok(e));
            if e["kind"].is_null() {
                e["kind"] = json!(engines::adapter_kind(s(e, "adapter")));
            }
        }
        Ok(list)
    }
    pub fn engine(&self, id: &str) -> Result<Value> {
        self.engines()?
            .into_iter()
            .find(|e| s(e, "id") == id)
            .context("找不到引擎，请在设置的引擎与路径中重新选择或添加")
    }
    // One-time migration from v0.2.2. The old build derived models from four
    // machine-specific default paths. v0.2.3 has no runtime defaults: only a
    // database that already carries old usage/settings gets explicit records,
    // and everything is written in one transaction with the completion marker.
    fn migrate_legacy(&self, existed: bool) -> Result<()> {
        if self.get("settings", "legacy-v023")?.is_object() {
            return Ok(());
        }
        if !existed {
            self.save(
                "settings",
                &json!({"id":"legacy-v023","done":true,"fresh":true,"at":now()}),
            )?;
            return Ok(());
        }
        let stored = self.get("settings", "paths").unwrap_or(Value::Null);
        let old_models = self.list("models")?;
        let has_usage = stored.as_object().is_some_and(|o| {
            o.iter()
                .any(|(k, v)| k != "id" && v.as_str().is_some_and(|x| !x.is_empty()))
        }) || !old_models.is_empty()
            || !self.list("jobs")?.is_empty()
            || !self.list("voices")?.is_empty()
            || !self.list("recent")?.is_empty()
            || !self.list("metadata")?.is_empty()
            || !self.list("desktop")?.is_empty();
        let mut writes: Vec<(&'static str, Value)> = vec![];
        if !has_usage {
            // An old but never-used database is still empty: do not invent models.
            self.save(
                "settings",
                &json!({"id":"legacy-v023","done":true,"empty":true,"at":now()}),
            )?;
            return Ok(());
        }
        // Recover only registered paths from the user’s own database.
        let mut old = json!({"studio":"","kintsugi":"","gguf":"","server":""});
        if let Value::Object(custom) = &stored {
            for (k, v) in custom {
                if k != "id" {
                    old[k] = v.clone();
                }
            }
        }
        let meta_for = |id: &str| self.get("metadata", id).unwrap_or(Value::Null);
        let alias = |id: &str| {
            meta_for(id)["alias"]
                .as_str()
                .map(str::trim)
                .filter(|x| !x.is_empty())
                .map(str::to_string)
        };
        let mut engines_out: Vec<Value> = vec![];
        let mut models_out: Vec<Value> = vec![];
        let gguf_path = s(&old, "gguf").to_string();
        let server = s(&old, "server").to_string();
        let has_llama = !server.is_empty() && Path::new(&server).is_file();
        let has_gguf = !gguf_path.is_empty() && Path::new(&gguf_path).is_file();
        if has_llama || has_gguf {
            engines_out.push(json!({"id":"legacy-llama","name":"llama.cpp · 本机引擎","adapter":"llama.cpp","kind":"chat","exe":server,"path":Path::new(&server).parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),"origin":"legacy","order":0,"at":now()}));
        }
        let k = PathBuf::from(s(&old, "kintsugi"));
        let kintsugi = !k.as_os_str().is_empty() && k.join("start-server.ps1").is_file();
        if kintsugi {
            engines_out.push(json!({"id":"legacy-kintsugi","name":"Kintsugi · EXL3 启动脚本","adapter":"kintsugi","kind":"chat","path":k,"exe":k.join("start-server.ps1"),"origin":"legacy","order":engines_out.len() as u64,"at":now()}));
        }
        let studio = PathBuf::from(s(&old, "studio"));
        let mut order = 0u64;
        if kintsugi {
            let name = alias("kintsugi").unwrap_or_else(|| {
                k.file_name()
                    .map(|x| x.to_string_lossy().to_string())
                    .unwrap_or_else(|| "未命名exl3模型".into())
            });
            models_out.push(json!({"id":"kintsugi","name":name,"kind":"chat","source":"dir","engineId":"legacy-kintsugi","caps":["对话"],"base":"http://127.0.0.1:8080/v1","need":11162,"ctx":262144,"origin":"legacy","custom":true,"order":order}));
            order += 1;
        }
        if has_gguf {
            let need = std::fs::metadata(&gguf_path)
                .map(|x| x.len() / 1048576)
                .unwrap_or(0)
                + 1024;
            let name = alias("qwen9").unwrap_or_else(|| {
                Path::new(&gguf_path)
                    .file_stem()
                    .map(|x| x.to_string_lossy().to_string())
                    .unwrap_or_else(|| "未命名GGUF模型".into())
            });
            models_out.push(json!({"id":"qwen9","name":name,"kind":"chat","source":"file","path":gguf_path,"engineId":if has_llama {"legacy-llama"} else {""},"caps":["对话"],"base":"http://127.0.0.1:18091/v1","port":18091,"need":need,"ctx":4096,"origin":"legacy","custom":true,"order":order}));
            order += 1;
        }
        for (id, default_dir, adapter, kind, dir, need, default_name) in [
            (
                "voxcpm2", "VoxCPM2", "voxcpm", "tts", "VoxCPM2", 5650, "VoxCPM2",
            ),
            (
                "qwen3tts",
                "Qwen3-TTS-12Hz-1.7B-Base",
                "qwen3tts",
                "tts",
                "Qwen3-TTS-12Hz-1.7B-Base",
                4250,
                "Qwen3 TTS",
            ),
            (
                "asr",
                "Qwen3-ASR-1.7B",
                "qwen3asr",
                "asr",
                "Qwen3-ASR-1.7B",
                4608,
                "Qwen3 ASR",
            ),
        ] {
            let dir_path = studio.join("models").join(dir);
            if !studio.as_os_str().is_empty() && dir_path.is_dir() {
                let eid = format!("legacy-{adapter}");
                let venv = if kind == "asr" {
                    ".venv-asr"
                } else {
                    ".venv-tts"
                };
                engines_out.push(json!({"id":eid,"name":format!("{default_name} · 本地语音环境"),"adapter":adapter,"kind":kind,"path":studio,"python":studio.join(venv).join("Scripts/python.exe"),"origin":"legacy","order":engines_out.len() as u64,"at":now()}));
                let name = alias(id).unwrap_or_else(|| {
                    if dir == default_dir {
                        default_name.to_string()
                    } else {
                        dir_path
                            .file_name()
                            .map(|x| x.to_string_lossy().to_string())
                            .unwrap_or_else(|| default_name.into())
                    }
                });
                let caps = if kind == "asr" {
                    json!(["转写", "字幕"])
                } else {
                    json!(["配音", "音色设计"])
                };
                models_out.push(json!({"id":id,"name":name,"kind":kind,"source":"dir","path":dir_path,"engineId":eid,"caps":caps,"need":need,"origin":"legacy","custom":true,"order":order}));
                order += 1;
            }
        }
        for (_, m) in writes.iter().enumerate() {
            let _ = m;
        }
        let mut existing_written = vec![];
        // Existing v0.2.2 records created through the API: give them a source and engine.
        let llama_engine = engines_out
            .iter()
            .find(|e| s(e, "adapter") == "llama.cpp")
            .map(|e| s(e, "id").to_string())
            .unwrap_or_default();
        for mut m in old_models {
            let id = s(&m, "id").to_string();
            if models_out.iter().any(|x| s(x, "id") == id) {
                continue;
            }
            if m["source"].is_null() {
                let http = m["base"].is_string() && m["remote"].is_string();
                m["source"] = json!(if http { "http" } else { "file" });
                if !http && m["engineId"].is_null() {
                    m["engineId"] = json!(llama_engine);
                }
            }
            m["origin"] = json!("legacy");
            m["custom"] = json!(true);
            m["order"] = json!(order);
            order += 1;
            existing_written.push(m);
        }
        models_out.extend(existing_written);
        let mut saved_studio = stored.clone();
        if studio.is_dir() {
            if !saved_studio.is_object() {
                saved_studio = json!({"id":"paths"});
            }
            if saved_studio.get("id").is_none() {
                saved_studio["id"] = json!("paths");
            }
            saved_studio["studio"] = json!(studio.to_string_lossy().to_string());
            writes.push(("settings", saved_studio));
        }
        for (i, mut e) in engines_out.into_iter().enumerate() {
            e["order"] = json!(i as u64);
            writes.push(("engines", e));
        }
        for m in models_out {
            writes.push(("models", m));
        }
        writes.push((
            "settings",
            json!({"id":"legacy-v023","done":true,"at":now()}),
        ));
        // All records plus the completion marker commit atomically: an interrupted
        // migration leaves the old database untouched and retries on the next start.
        let mut db = self.db.lock().unwrap();
        let tx = db.transaction()?;
        for (bucket, v) in &writes {
            tx.execute("INSERT INTO records VALUES(?,?,?) ON CONFLICT(bucket,id) DO UPDATE SET value=excluded.value", params![bucket, s(v, "id"), v.to_string()])?;
        }
        tx.commit()?;
        Ok(())
    }
    pub fn jobdir(&self, id: &str) -> PathBuf {
        self.root.join("jobs").join(id)
    }
}
pub async fn refresh_gpu(app: &App) {
    let sampled = now();
    let mut g = json!({"devices":[]});
    // Isolated deterministic scheduler tests can supply a JSON snapshot file. Never used
    // unless explicitly set in the test process environment.
    if let Ok(path) = std::env::var("MODUHELM_TEST_GPU_FILE") {
        if let Ok(text) = std::fs::read_to_string(path) {
            if let Ok(rows) = serde_json::from_str::<Value>(&text) {
                let devices = rows["devices"]
                    .as_array()
                    .cloned()
                    .unwrap_or_else(|| rows.as_array().cloned().unwrap_or_default());
                g = json!({"devices":devices,"sampled":sampled});
                let mut last = app.gpu.lock().unwrap();
                if last["sampled"].as_u64().unwrap_or(0) <= sampled {
                    *last = g;
                }
                return;
            }
        }
    }
    if let Ok(Ok(out)) = tokio::time::timeout(
        Duration::from_secs(4),
        command("nvidia-smi")
            .args([
                "--query-gpu=name,memory.total,memory.free,utilization.gpu,temperature.gpu,power.draw",
                "--format=csv,noheader,nounits",
            ])
            .output(),
    )
    .await
    {
        let txt = String::from_utf8_lossy(&out.stdout);
        let mut rows = vec![];
        for line in txt.lines() {
            let fields: Vec<_> = line.split(',').map(str::trim).collect();
            if fields.len() != 6 {
                continue;
            }
            let num = |i: usize| fields[i].parse::<u64>().ok();
            rows.push(
                json!({"name":fields[0],"total":num(1),"free":num(2),"usage":num(3),"temp":fields[4].parse::<f64>().ok(),"power":fields[5].parse::<f64>().ok()}),
            );
        }
        g = rows.first().cloned().unwrap_or_else(|| json!({}));
        g["devices"] = json!(rows);
    }
    g["sampled"] = json!(sampled);
    let mut last = app.gpu.lock().unwrap();
    if last["sampled"].as_u64().unwrap_or(0) <= sampled {
        *last = g;
    }
}
pub async fn monitor(app: App) {
    loop {
        refresh_gpu(&app).await;
        tokio::time::sleep(Duration::from_secs(3)).await;
    }
}
pub fn recommend(m: &mut Value, g: &Value, c: &Value) {
    let need = m["need"].as_u64().unwrap_or(0);
    let free = g["free"].as_u64();
    let budget = free
        .unwrap_or(0)
        .saturating_sub(c["reserve"].as_u64().unwrap_or(384));
    m["low"] = json!(free.is_some() && need > budget);
    if m["port"].is_number() {
        m["suggested"] = if free.is_none() {
            json!({"ctx":4096,"layers":"auto"})
        } else if budget < need {
            json!({"ctx":2048,"layers":"auto"})
        } else {
            json!({"ctx":if budget>need+2048 {8192}else{4096},"layers":"all"})
        };
    }
}
