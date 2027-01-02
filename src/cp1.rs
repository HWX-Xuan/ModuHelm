use super::*;

struct Home(PathBuf);
impl Home {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("mh-cp1-{}", uid())))
    }
    fn app(&self) -> App {
        Core::open(self.0.join("home"), "http://127.0.0.1:17846".into()).unwrap()
    }
}
impl Drop for Home {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[tokio::test]
async fn voice_snapshot_does_not_reenter_info() {
    let home = Home::new();
    let a = home.app();
    let slot = voice::get_or_create(
        &a,
        &json!({"id":"test","path":home.0}),
        "synth",
        "qwen3tts",
        &home.0,
        &home.0,
    )
    .unwrap();
    {
        let mut i = slot.info.lock().unwrap();
        i.pid = Some(123);
        i.state = "ready".into();
    }
    let (tx, rx) = std::sync::mpsc::channel();
    let app = a.clone();
    std::thread::spawn(move || {
        let _ = tx.send(voice::instance_rows(&app));
    });
    let rows = rx.recv_timeout(Duration::from_secs(2)).unwrap();
    assert_eq!(rows[0]["reusable"], true);
    slot.info.lock().unwrap().pid = None;
    voice::shutdown_all(&a).await;
}

#[tokio::test]
async fn terminal_save_failure_does_not_keep_core_busy() {
    let home = Home::new();
    let a = home.app();
    let mut job = json!({"id":"test","created":now(),"state":"running","input":{"kind":"load"}});
    a.save("jobs", &job).unwrap();
    a.db.lock().unwrap().execute_batch("CREATE TEMP TRIGGER reject_finish BEFORE UPDATE ON records WHEN NEW.bucket='jobs' BEGIN SELECT RAISE(FAIL,'test'); END;").unwrap();
    job["state"] = json!("done");
    job["result"] = json!({"ok":true});
    a.finish_job(job.clone()).await;
    assert!(!busy(&a));
    let pending = a.get("jobs", "test").unwrap();
    assert_eq!(pending["storageError"]["code"], "JOB_SAVE_PENDING");
    assert_eq!(pending["storageError"]["journaled"], true);
    assert_eq!(a.list("jobs").unwrap()[0], pending);
    assert!(engines::submit(a.clone(), json!({}), Some("test".into())).is_err());
    drop(a);
    let b = home.app();
    assert_eq!(b.get("jobs", "test").unwrap(), job);
    assert!(!busy(&b));
}

#[tokio::test]
async fn terminal_transient_failure_retries_only_storage() {
    let home = Home::new();
    let a = home.app();
    let mut job = json!({"id":"retry","created":now(),"state":"running"});
    a.save("jobs", &job).unwrap();
    a.db.lock()
        .unwrap()
        .execute_batch("PRAGMA query_only=ON")
        .unwrap();
    job["state"] = json!("cancelled");
    let restore = async {
        while a.pending_jobs.lock().unwrap().is_empty() {
            tokio::task::yield_now().await;
        }
        a.db.lock()
            .unwrap()
            .execute_batch("PRAGMA query_only=OFF")
            .unwrap();
    };
    tokio::time::timeout(Duration::from_secs(5), async {
        tokio::join!(a.finish_job(job.clone()), restore);
    })
    .await
    .unwrap();
    assert!(a.pending_jobs.lock().unwrap().is_empty());
    assert_eq!(a.get("jobs", "retry").unwrap(), job);
}

#[test]
fn gpu_and_decode_bounds() {
    for gpu in [json!(1), json!(-1), json!("0"), json!(0.5)] {
        assert!(check_voice_gpu(&json!({"gpu":gpu})).is_err());
    }
    assert!(check_voice_gpu(&json!({"gpu":0})).is_ok());
    assert!(pixels::check_dimensions(4096, 4096).is_ok());
    for (w, h) in [(0u32, 1u32), (16385, 1), (4096, 4097), (u32::MAX, u32::MAX)] {
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend(w.to_be_bytes());
        png.extend(h.to_be_bytes());
        assert!(pixels::check_png_header(&png).is_err());
        assert!(pixels::Pixels::decode(&png).is_err());
    }
}

#[tokio::test]
async fn model_tickets_are_single_use_and_private_roots_blocked() {
    let home = Home::new();
    let a = home.app();
    for target in [&a.root, &home.0, &a.root.join("token")] {
        assert!(models::check_private(&a, target).is_err());
    }
    a.save("models", &json!({"id":"bad","path":a.root,"source":"dir"}))
        .unwrap();
    assert!(models::delete_plan(&a, "bad").await.is_err());
    a.remove("models", "bad").unwrap();
    let p = home.0.join("fixture.bin");
    fs::write(&p, b"fixture").unwrap();
    a.save("models", &json!({"id":"test","path":p,"source":"file"}))
        .unwrap();
    let plan = models::delete_plan(&a, "test").await.unwrap();
    assert_eq!(plan["deletable"], true);
    assert_ne!(
        plan["confirmToken"],
        models::delete_plan(&a, "test").await.unwrap()["confirmToken"]
    );
    let mut req =
        json!({"id":"test","confirmToken":plan["confirmToken"],"confirmPath":"incorrect"});
    assert!(models::delete(&a, &req).await.is_err());
    req["confirmPath"] = plan["path"].clone();
    assert!(models::delete(&a, &req).await.is_err());
    assert_eq!(fs::read(p).unwrap(), b"fixture");
}

#[tokio::test]
async fn exec_pipes_and_timeout() {
    use std::process::Stdio;
    let command_for = |script: &str| {
        let mut cmd = command("powershell.exe");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", script])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        cmd
    };
    let data = vec![b'a'; 1024 * 1024];
    let mut duplex=command_for("[Console]::Out.Write(('x'*131072));[Console]::Error.Write(('e'*131072));[Console]::Out.Write([Console]::In.ReadToEnd().Length)");
    let out = exec_io(&mut duplex, &data, Duration::from_secs(8))
        .await
        .unwrap();
    assert!(out.status.success() && out.stdout.ends_with(b"1048576"));
    assert_eq!(out.stderr.len(), 131072);

    let home = Home::new();
    fs::create_dir_all(&home.0).unwrap();
    let pid = home.0.join("pid");
    let mut hung=command_for("$child=Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile -NonInteractive -Command Start-Sleep -Seconds 30' -PassThru; [IO.File]::WriteAllText($env:TEST_PID,[string]$child.Id);Start-Sleep -Seconds 30");
    hung.env("TEST_PID", &pid);
    let err = exec_io(&mut hung, &data, Duration::from_secs(3))
        .await
        .unwrap_err();
    assert!(err.to_string().contains("超过"));
    let pid = fs::read_to_string(pid).unwrap().parse().unwrap();
    tokio::time::timeout(Duration::from_secs(2), async {
        while !security::owner_dead(pid) {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("managed descendant still alive");
}

#[test]
fn multiple_voice_purposes_prefer_live_slots() {
    let rows = [
        json!({"state":"released","kind":"design"}),
        json!({"state":"ready","pid":123,"kind":"synth"}),
    ];
    assert_eq!(voice::primary(rows.iter()).unwrap()["pid"], 123);
    assert_eq!(voice::primary(rows.iter().rev()).unwrap()["pid"], 123);
}

#[test]
fn refuses_unrelated_home_before_writing() {
    let home = Home::new();
    fs::create_dir_all(&home.0).unwrap();
    fs::write(home.0.join("other.txt"), "unrelated").unwrap();
    assert!(Core::open(home.0.clone(), String::new()).is_err());
    assert!(!home.0.join("core.writer").exists());
}

#[test]
fn image_cleanup_keeps_the_parent_pinned() {
    let home = Home::new();
    let a = home.app();
    let parent = a.root.join("sandbox-tmp");
    let folder = format!("images-{}", uid());
    let dir = parent.join(&folder);
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("example.png"), b"fixture").unwrap();
    a.db.lock()
        .unwrap()
        .execute("INSERT INTO image_dirs VALUES('fixture',?1,0)", [&folder])
        .unwrap();
    images::clear(&a, Some("fixture")).unwrap();
    assert!(!dir.exists());
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("orphan.png"), b"fixture").unwrap();
    images::expire(&a).unwrap();
    assert!(!dir.exists());
}

// Run the irreversible exit path only in this test's private child process.
#[tokio::test]
async fn exit_watchdog_survives_a_stalled_runtime() {
    const CHILD: &str = "MH_TEST_EXIT_CHILD";
    if let Some(path) = std::env::var_os(CHILD) {
        let root = PathBuf::from(path);
        let app = Core::open(root.join("home"), "http://127.0.0.1:17846".into()).unwrap();
        let _watchdog = begin_exit(&app).await.expect("begin_exit armed watchdog");
        fs::write(root.join("armed"), b"").unwrap();
        std::thread::sleep(Duration::from_secs(20));
        panic!("watchdog did not fire");
    }
    let home = Home::new();
    let mut child = command(std::env::current_exe().unwrap());
    child
        .env(CHILD, &home.0)
        .args(["--exact", "cp1::exit_watchdog_survives_a_stalled_runtime"]);
    let start = Instant::now();
    let status = tokio::time::timeout(Duration::from_secs(14), child.status())
        .await
        .unwrap()
        .unwrap();
    assert!(home.0.join("armed").exists());
    assert_eq!(status.code(), Some(1));
    assert!(start.elapsed() >= Duration::from_secs(8));
}
