//! Called under the instance lock. Settings survive updates, reload and rollback.
use super::*;
fn array(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn accepts(f: &Value, v: &Value) -> bool {
    match s(f, "type") {
        "boolean" => v.is_boolean(),
        "select" => v.is_string() && array(&f["options"]).contains(v),
        "number" | "slider" => v.as_f64().is_some_and(|n| {
            f["min"].as_f64().is_none_or(|m| n >= m) && f["max"].as_f64().is_none_or(|m| n <= m)
        }),
        "string" | "textarea" => v.as_str().is_some_and(|t| t.len() <= 8192),
        "color" => v.as_str().is_some_and(|t| {
            t.len() == 7 && t.starts_with('#') && t[1..].bytes().all(|b| b.is_ascii_hexdigit())
        }),
        _ => false,
    }
}
pub fn validate(schema: &Value, e: &mut package::Errors) {
    let mut keys = std::collections::HashSet::new();
    for (i, g) in array(&schema["groups"]).iter().enumerate() {
        let path = format!("$.manifest.settingsSchema.groups[{i}]");
        e.check(
            !s(g, "title").trim().is_empty(),
            &format!("{path}.title"),
            "nonempty title",
            &g["title"],
        );
        for (j, f) in array(&g["fields"]).iter().enumerate() {
            let path = format!("{path}.fields[{j}]");
            e.check(
                keys.insert(s(f, "key")) && keys.len() <= 128,
                &format!("{path}.key"),
                "unique key, max 128 fields",
                &f["key"],
            );
            e.check(
                !s(f, "title").trim().is_empty(),
                &format!("{path}.title"),
                "nonempty title",
                &f["title"],
            );
            if let (Some(min), Some(max)) = (f["min"].as_f64(), f["max"].as_f64()) {
                e.check(min <= max, &format!("{path}.max"), ">= min", &f["max"])
            }
            if f["type"] == "select" {
                let opts = array(&f["options"]);
                e.check(
                    !opts.is_empty()
                        && opts.iter().enumerate().all(|(i, v)| !opts[..i].contains(v)),
                    &format!("{path}.options"),
                    "unique nonempty string list",
                    &f["options"],
                )
            }
            e.check(
                accepts(f, &f["default"]),
                &format!("{path}.default"),
                &format!("{} within declared range/options", s(f, "type")),
                &f["default"],
            );
        }
    }
}
pub fn slot(r: &Value) -> Result<&str> {
    if r.get("instanceId").is_none() {
        return Ok("default");
    }
    let k = s(r, "instanceId");
    ensure!(valid(k) && k.len() <= 64, "invalid instanceId");
    Ok(k)
}
pub fn apply(a: &App, p: &Value, action: &str, slot: &str, r: &Value) -> Result<Value> {
    let id = s(p, "id");
    let schema = &p["manifest"]["settingsSchema"];
    let fields = array(&schema["groups"])
        .iter()
        .flat_map(|g| array(&g["fields"]))
        .map(|f| (s(f, "key"), f))
        .collect::<HashMap<_, _>>();
    let mut row = a.get("plugin_settings", s(p, "store"))?;
    row["id"] = p["store"].clone();
    let section = |f: &Value| {
        if f["scope"] == "instance" {
            format!("instance:{slot}")
        } else {
            "global".into()
        }
    };
    if action == "settings.set" {
        for (k, v) in r["values"].as_object().context("expected values object")? {
            let f = fields
                .get(k.as_str())
                .with_context(|| format!("unknown setting $.values.{k}"))?;
            ensure!(
                accepts(f, v),
                "$.values.{k} expected {} within range/options",
                s(f, "type")
            );
            row[section(f)][k] = v.clone();
        }
    } else if action == "settings.reset" {
        for (k, f) in &fields {
            if r.get("scope").is_none()
                || r["scope"]
                    == if f["scope"] == "instance" {
                        "instance"
                    } else {
                        "plugin"
                    }
            {
                if let Some(o) = row[section(f)].as_object_mut() {
                    o.remove(*k);
                }
            }
        }
    }
    let mut values = json!({});
    for (k, f) in fields {
        let v = &row[section(f)][k];
        values[k] = if accepts(f, v) { v } else { &f["default"] }.clone();
    }
    if action != "settings.get" {
        ensure!(row.to_string().len() <= 524288, "settings quota exceeded");
        let mut plugin = p.clone();
        plugin["revision"] = json!(uid());
        a.save_records(&[("plugin_settings", &row), ("plugins", &plugin)])?;
        a.events.emit(
            "plugin.settings.changed",
            &platform::reference("plugin", id),
            &Value::Null,
            &Value::Null,
            json!({"instanceId":slot,"action":action}),
        );
    }
    Ok(json!({"id":id,"instanceId":slot,"values":values}))
}
