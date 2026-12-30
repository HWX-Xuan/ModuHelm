use super::*;
pub fn validate(m: &Value, e: &mut package::Errors) {
    let c = &m["contributions"];
    let base = "$.manifest.contributions";
    for k in ["slots", "uiKit"] {
        if c.get(k).is_some() {
            e.check(
                m["schemaVersion"] == 2,
                &format!("{base}.{k}"),
                "schemaVersion 2",
                &m["schemaVersion"],
            )
        }
    }
    if c.get("uiKit").is_some() {
        e.check(
            c["web"].is_string(),
            &format!("{base}.uiKit"),
            "web required",
            c,
        )
    }
    let Some(rows) = c["slots"].as_array() else {
        return;
    };
    e.check(
        rows.len() <= 7,
        &format!("{base}.slots"),
        "at most 7 slots",
        &c["slots"],
    );
    let mut ids = std::collections::HashSet::new();
    let mut aliases = std::collections::HashSet::from(["plugins", "context", "compact", "jiqimao"]);
    for (i, row) in rows.iter().take(7).enumerate() {
        let loc = s(row, "location");
        let path = format!("{base}.slots[{i}]");
        e.check(
            ids.insert(s(row, "id")),
            &format!("{path}.id"),
            "unique id",
            &row["id"],
        );
        e.check(
            rows[..i].iter().filter(|x| s(x, "location") == loc).count()
                < if loc == "command" { 3 } else { 1 },
            &format!("{path}.location"),
            "one per location or three commands",
            &row["location"],
        );
        e.check(
            (c["panel"].is_object() || c["web"].is_string())
                && (row["action"] != "open-widget" || c["widget"] == true),
            &format!("{path}.action"),
            "matching UI contribution",
            row,
        );
        if row.get("replaces").is_some() {
            e.check(
                loc == "session-toolbar"
                    && row["action"] == "open-dock"
                    && row["binding"] != "follow",
                &format!("{path}.replaces"),
                "session-bound toolbar dock",
                row,
            )
        }
        if let Some(alias) = row["alias"].as_str() {
            e.check(
                loc == "command" && aliases.insert(alias),
                &format!("{path}.alias"),
                "unique non-reserved command",
                row,
            )
        }
        for key in ["title", "tooltip"] {
            e.check(!s(row,key).chars().any(|c|matches!(c,'\u{061c}'|'\u{200e}'|'\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')),&format!("{path}.{key}"),"plain text",&row[key]);
        }
    }
}
fn rows(p: &Value) -> Vec<Value> {
    let c = &p["manifest"]["contributions"];
    let mut slots = c["slots"].as_array().cloned().unwrap_or_default();
    if (c["web"].is_string() || c["panel"].is_object())
        && !slots.iter().any(|r| r["location"] == "new-menu")
    {
        slots.push(json!({"id":"_auto","title":p["manifest"]["name"],"location":"new-menu","action":"open-dock"}));
    }
    for row in &mut slots {
        if row["icon"].is_null() {
            row["icon"] = json!("Puzzle")
        }
        if row["binding"].is_null() {
            row["binding"] = json!(if row["location"] == "session-toolbar" {
                "session"
            } else {
                "follow"
            })
        }
    }
    slots
}
fn identity(p: &Value, row: &Value) -> Value {
    json!({"store":p["store"],"slotId":row["id"],"digest":p["digest"]})
}
pub fn manage(a: &App, r: &Value) -> Result<Value> {
    let mut prefs = a.get("plugin_ui", "slots")?;
    if prefs.is_null() {
        prefs = json!({"id":"slots","visibility":{},"provider":null});
    }
    let action = s(r, "action");
    if action != "slots.list" {
        let id = s(r, "id");
        let p = a.get("plugins", id)?;
        ensure!(p.is_object() && p["digest"] == r["digest"], "插件已变化");
        let store = s(&p, "store");
        let row = rows(&p)
            .into_iter()
            .find(|x| x["id"] == r["slotId"])
            .context("未知入口")?;
        match action {
            "slots.set" => {
                ensure!(r["visible"].is_boolean(), "visible required");
                prefs["visibility"][store][s(&row, "id")] = r["visible"].clone();
                if r["visible"] == false && prefs["provider"] == identity(&p, &row) {
                    prefs["provider"] = Value::Null
                }
            }
            "slots.takeover" => {
                ensure!(
                    row["replaces"] == "session.context" && r["enabled"].is_boolean(),
                    "不可接管"
                );
                let key = identity(&p, &row);
                if r["enabled"] == true {
                    ensure!(plugins::available(a, &p), "不可用");
                    prefs["provider"] = key;
                    prefs["visibility"][store][s(&row, "id")] = json!(true);
                } else if prefs["provider"] == key {
                    prefs["provider"] = Value::Null
                }
            }
            _ => bail!("未知入口操作"),
        }
        a.save("plugin_ui", &prefs)?;
        a.events.plugin(id, "slots");
    }
    let mut result = vec![];
    let mut provider = Value::Null;
    for p in a.list("plugins")? {
        for mut row in rows(&p) {
            let visible = prefs["visibility"][s(&p, "store")][s(&row, "id")] != false;
            let active = visible && plugins::available(a, &p);
            if active
                && prefs["provider"] == identity(&p, &row)
                && row["replaces"] == "session.context"
            {
                provider = json!({"pluginId":p["id"],"slotId":row["id"]});
            }
            row["pluginId"] = p["id"].clone();
            row["active"] = json!(active);
            row["visible"] = json!(visible);
            result.push(row)
        }
    }
    Ok(json!({"slots":result,"session.context":provider}))
}
