use super::*;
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
