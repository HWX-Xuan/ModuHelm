//! Signature v1 covers the entire interpreted package. No trust by display name.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use ed25519_dalek::{Signature, VerifyingKey};
use serde::de::{Deserialize, Deserializer, Error, MapAccess, SeqAccess, Visitor};

/// Built-in official ModuHelm Ed25519 publisher public key (SPKI PEM).
/// Derived verbatim from official publisher-public.pem.
pub const OFFICIAL_PUBLISHER_PEM: &str = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAuWtBDevLpewYQ9XK+CB26PCzBhZzCGtb7fS4A1QUe/8=\n-----END PUBLIC KEY-----";
pub const OFFICIAL_PUBLISHER_FINGERPRINT: &str =
    "8412fb73e40ef1a91397625e41f536351e6cb2b173bbc2adbd4088505ac8b3f0";

// ASN.1 DER SubjectPublicKeyInfo prefix for Ed25519 (OID 1.3.101.112).
const ED25519_SPKI_PREFIX: &[u8] = &[
    0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
];

pub fn official_verifying_key() -> Result<VerifyingKey> {
    let body: String = OFFICIAL_PUBLISHER_PEM
        .lines()
        .filter(|l| !l.starts_with("-----"))
        .map(str::trim)
        .collect();
    let der = STANDARD.decode(body)?;
    ensure!(
        der.len() == ED25519_SPKI_PREFIX.len() + 32 && der.starts_with(ED25519_SPKI_PREFIX),
        "内置官方 Ed25519 公钥格式无效"
    );
    let raw: [u8; 32] = der[ED25519_SPKI_PREFIX.len()..]
        .try_into()
        .map_err(|_| anyhow::anyhow!("内置官方 Ed25519 公钥长度无效"))?;
    let fp = package::sha(raw);
    ensure!(
        fp == OFFICIAL_PUBLISHER_FINGERPRINT,
        "内置官方 Ed25519 公钥指纹校验失败"
    );
    VerifyingKey::from_bytes(&raw).map_err(|_| anyhow::anyhow!("内置官方 Ed25519 公钥无效"))
}

pub fn builtin_identity() -> Value {
    json!({
        "trustOrigin": "builtin",
        "officialVerified": true,
        "signatureStatus": "not-applicable",
        "publisherFingerprint": Value::Null,
        "development": false
    })
}

pub fn native_identity(is_builtin: bool) -> Value {
    if is_builtin {
        builtin_identity()
    } else {
        json!({
            "trustOrigin": "third-party",
            "officialVerified": false,
            "signatureStatus": "unverified",
            "publisherFingerprint": Value::Null,
            "development": false
        })
    }
}

pub fn preview_identity(publisher: &Value, development: bool) -> Value {
    let status = s(publisher, "status");
    let fp = publisher["fingerprint"].as_str();
    let sig_status = match status {
        "verified" => "verified",
        "invalid" => "invalid",
        _ => "unverified",
    };
    let official_signed = !development
        && status == "verified"
        && fp.is_some_and(|f| f == OFFICIAL_PUBLISHER_FINGERPRINT)
        && official_verifying_key().is_ok();
    json!({
        "trustOrigin": if official_signed { "official-signed" } else { "third-party" },
        "officialVerified": official_signed,
        "signatureStatus": sig_status,
        "publisherFingerprint": if status == "verified" { fp.map(|x| json!(x)).unwrap_or(Value::Null) } else { Value::Null },
        "development": development
    })
}

pub fn plugin_identity(p: &Value) -> Value {
    let id = s(p, "id");
    let source = s(p, "source");
    if id.starts_with("mh-") && matches!(source, "builtin" | "official" | "experimental") {
        return json!({
            "trustOrigin": "builtin",
            "officialVerified": matches!(source, "builtin" | "official"),
            "signatureStatus": "not-applicable",
            "publisherFingerprint": Value::Null,
            "development": false
        });
    }
    preview_identity(&p["publisher"], source == "development")
}

fn fold_confusable(ch: char) -> Option<&'static str> {
    let code = ch as u32;
    // Mathematical Alphanumeric Symbols (bold/italic/sans/mono/etc. Latin & digits)
    if let Some(mapped) = match code {
        0x1D400..=0x1D419
        | 0x1D434..=0x1D44D
        | 0x1D468..=0x1D481
        | 0x1D49C..=0x1D4B5
        | 0x1D4D0..=0x1D4E9
        | 0x1D504..=0x1D51D
        | 0x1D538..=0x1D551
        | 0x1D56C..=0x1D585
        | 0x1D5A0..=0x1D5B9
        | 0x1D5D4..=0x1D5ED
        | 0x1D608..=0x1D621
        | 0x1D63C..=0x1D655
        | 0x1D670..=0x1D689 => {
            let base = match code {
                0x1D400..=0x1D419 => 0x1D400,
                0x1D434..=0x1D44D => 0x1D434,
                0x1D468..=0x1D481 => 0x1D468,
                0x1D49C..=0x1D4B5 => 0x1D49C,
                0x1D4D0..=0x1D4E9 => 0x1D4D0,
                0x1D504..=0x1D51D => 0x1D504,
                0x1D538..=0x1D551 => 0x1D538,
                0x1D56C..=0x1D585 => 0x1D56C,
                0x1D5A0..=0x1D5B9 => 0x1D5A0,
                0x1D5D4..=0x1D5ED => 0x1D5D4,
                0x1D608..=0x1D621 => 0x1D608,
                0x1D63C..=0x1D655 => 0x1D63C,
                _ => 0x1D670,
            };
            const LOWER: [&str; 26] = [
                "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p",
                "q", "r", "s", "t", "u", "v", "w", "x", "y", "z",
            ];
            Some(LOWER[(code - base) as usize])
        }
        0x1D41A..=0x1D433
        | 0x1D44E..=0x1D467
        | 0x1D482..=0x1D49B
        | 0x1D4B6..=0x1D4CF
        | 0x1D4EA..=0x1D503
        | 0x1D51E..=0x1D537
        | 0x1D552..=0x1D56B
        | 0x1D586..=0x1D59F
        | 0x1D5BA..=0x1D5D3
        | 0x1D5EE..=0x1D607
        | 0x1D622..=0x1D63B
        | 0x1D656..=0x1D66F
        | 0x1D68A..=0x1D6A3 => {
            let base = match code {
                0x1D41A..=0x1D433 => 0x1D41A,
                0x1D44E..=0x1D467 => 0x1D44E,
                0x1D482..=0x1D49B => 0x1D482,
                0x1D4B6..=0x1D4CF => 0x1D4B6,
                0x1D4EA..=0x1D503 => 0x1D4EA,
                0x1D51E..=0x1D537 => 0x1D51E,
                0x1D552..=0x1D56B => 0x1D552,
                0x1D586..=0x1D59F => 0x1D586,
                0x1D5BA..=0x1D5D3 => 0x1D5BA,
                0x1D5EE..=0x1D607 => 0x1D5EE,
                0x1D622..=0x1D63B => 0x1D622,
                0x1D656..=0x1D66F => 0x1D656,
                _ => 0x1D68A,
            };
            const LOWER: [&str; 26] = [
                "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p",
                "q", "r", "s", "t", "u", "v", "w", "x", "y", "z",
            ];
            Some(LOWER[(code - base) as usize])
        }
        _ => None,
    } {
        return Some(mapped);
    }
    match ch {
        // Ligatures & Latin compatibility forms
        '\u{FB00}' => Some("ff"),
        '\u{FB01}' => Some("fi"),
        '\u{FB02}' => Some("fl"),
        '\u{FB03}' => Some("ffi"),
        '\u{FB04}' => Some("ffl"),
        '\u{FB05}' | '\u{FB06}' => Some("st"),
        'ſ' => Some("s"),
        'ı' => Some("i"),
        'ȷ' => Some("j"),
        'á' | 'à' | 'â' | 'ä' | 'ã' | 'å' | 'ā' => Some("a"),
        'é' | 'è' | 'ê' | 'ë' | 'ē' => Some("e"),
        'í' | 'ì' | 'î' | 'ï' | 'ī' => Some("i"),
        'ó' | 'ò' | 'ô' | 'ö' | 'õ' | 'ō' => Some("o"),
        'ú' | 'ù' | 'û' | 'ü' | 'ū' => Some("u"),
        'ç' | 'ć' | 'č' => Some("c"),
        'ñ' | 'ń' => Some("n"),
        'ý' | 'ÿ' => Some("y"),
        // Roman numerals (U+2160..=U+217F)
        'Ⅰ' | 'ⅰ' => Some("i"),
        'Ⅱ' | 'ⅱ' => Some("ii"),
        'Ⅲ' | 'ⅲ' => Some("iii"),
        'Ⅳ' | 'ⅳ' => Some("iv"),
        'Ⅴ' | 'ⅴ' => Some("v"),
        'Ⅵ' | 'ⅵ' => Some("vi"),
        'Ⅶ' | 'ⅶ' => Some("vii"),
        'Ⅷ' | 'ⅷ' => Some("viii"),
        'Ⅸ' | 'ⅸ' => Some("ix"),
        'Ⅹ' | 'ⅹ' => Some("x"),
        'Ⅺ' | 'ⅺ' => Some("xi"),
        'Ⅻ' | 'ⅻ' => Some("xii"),
        'Ⅼ' | 'ⅼ' => Some("l"),
        'Ⅽ' | 'ⅽ' => Some("c"),
        'Ⅾ' | 'ⅾ' => Some("d"),
        'Ⅿ' | 'ⅿ' => Some("m"),
        // Cyrillic homoglyphs (after lowercase)
        'а' => Some("a"),
        'в' => Some("b"),
        'с' => Some("c"),
        'е' | 'ё' => Some("e"),
        'ѕ' => Some("s"),
        'і' | 'ї' => Some("i"),
        'ј' => Some("j"),
        'к' => Some("k"),
        'м' => Some("m"),
        'н' => Some("h"),
        'о' => Some("o"),
        'р' => Some("p"),
        'т' => Some("t"),
        'у' => Some("y"),
        'х' => Some("x"),
        'ԁ' => Some("d"),
        'ԝ' => Some("w"),
        'ѵ' => Some("v"),
        // Greek homoglyphs (after lowercase)
        'α' => Some("a"),
        'β' => Some("b"),
        'δ' => Some("d"),
        'ε' => Some("e"),
        'η' => Some("n"),
        'ι' => Some("i"),
        'κ' => Some("k"),
        'μ' => Some("u"),
        'ν' => Some("v"),
        'ο' => Some("o"),
        'ρ' => Some("p"),
        'ς' | 'σ' => Some("s"),
        'τ' => Some("t"),
        'υ' => Some("u"),
        'χ' => Some("x"),
        _ => None,
    }
}

/// Normalize an identifier or display name before reserved-name comparison:
/// strip whitespace, control/invisible/BiDi format characters and combining marks,
/// fold fullwidth ASCII, ligatures, Roman numerals, long-s, and Cyrillic/Greek
/// homoglyphs, and lowercase.
pub fn normalize_reserved(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        let code = ch as u32;
        if ch.is_whitespace()
            || ch.is_control()
            || matches!(
                code,
                0x00AD
                    | 0x0300..=0x036F
                    | 0x061C
                    | 0x115F
                    | 0x1160
                    | 0x17B4
                    | 0x17B5
                    | 0x180E
                    | 0x1AB0..=0x1AFF
                    | 0x1DC0..=0x1DFF
                    | 0x200B..=0x200F
                    | 0x202A..=0x202E
                    | 0x2060..=0x206F
                    | 0x20D0..=0x20FF
                    | 0xFE00..=0xFE0F
                    | 0xFE20..=0xFE2F
                    | 0xFEFF
                    | 0xFFA0
                    | 0xE0100..=0xE01EF
            )
        {
            continue;
        }
        let folded = if (0xFF01..=0xFF5E).contains(&code) {
            char::from_u32(code - 0xFEE0).unwrap_or(ch)
        } else {
            ch
        };
        for lc in folded.to_lowercase() {
            if let Some(mapped) = fold_confusable(lc) {
                out.push_str(mapped);
            } else {
                out.push(lc);
            }
        }
    }
    out
}

const RESERVED_HOST_IDS: &[&str] = &[
    "official-harness",
    "official-default",
    "official-folded",
    "official-scheduler",
    "official-workbench",
    "official-shell",
    "moduhelm",
    "moduhelm-core",
    "moduhelm-host",
    "mh-core",
    "mh-welcome",
    "mh-lab",
];

const RESERVED_BUILTIN_DISPLAY_NAMES: &[&str] = &[
    "官方内置",
    "内置插件",
    "内置组件",
    "officialbuiltin",
    "official-builtin",
    "moduhelm内置",
    "moduhelmbuiltin",
    "官方执行器",
    "官方调度器",
    "官方工作台",
    "官方上下文引擎",
    "官方harness",
    "officialharness",
    "officialscheduler",
    "officialdefault",
    "officialfolded",
    "officialworkbench",
    "officialshell",
];

const RESERVED_BUILTIN_SUBSTRINGS: &[&str] = &[
    "官方内置",
    "内置插件",
    "内置组件",
    "officialbuiltin",
    "moduhelm内置",
    "moduhelmbuiltin",
    "官方执行器",
    "官方调度器",
    "官方工作台",
    "官方上下文引擎",
    "官方harness",
    "officialharness",
    "officialscheduler",
    "officialworkbench",
    "officialshell",
];

const RESERVED_OFFICIAL_DISPLAY_NAMES: &[&str] = &[
    "moduhelm",
    "moduhelm官方",
    "moduhelm万象坞",
    "万象坞",
    "官方认证",
    "官方签名",
    "官方组件",
    "官方插件",
    "officialmoduhelm",
    "officialsigned",
    "official-signed",
    "moduhelmofficial",
];

const RESERVED_OFFICIAL_SUBSTRINGS: &[&str] = &[
    "moduhelm官方",
    "moduhelmofficial",
    "officialmoduhelm",
    "moduhelm万象坞",
    "官方认证",
    "官方签名",
    "officialsigned",
    "官方组件",
    "官方插件",
];

pub fn check_reserved_id(id: &str) -> Result<()> {
    let norm = normalize_reserved(id);
    ensure!(
        !norm.starts_with("official-")
            && !norm.starts_with("mh-")
            && !RESERVED_HOST_IDS.contains(&norm.as_str()),
        "RESERVED_IDENTITY: 禁止使用官方保留组件标识「{id}」"
    );
    Ok(())
}

pub fn check_reserved_display_name(name: &str, official_signed: bool) -> Result<()> {
    let norm = normalize_reserved(name);
    if norm.is_empty() {
        return Ok(());
    }
    let compact: String = norm
        .chars()
        .filter(|c| !matches!(c, '-' | '_' | '.' | '/' | ':' | '·' | '•' | '—' | '–'))
        .collect();
    ensure!(
        !RESERVED_BUILTIN_DISPLAY_NAMES.contains(&norm.as_str())
            && !RESERVED_BUILTIN_DISPLAY_NAMES.contains(&compact.as_str())
            && !RESERVED_BUILTIN_SUBSTRINGS
                .iter()
                .any(|pat| compact.contains(pat)),
        "RESERVED_IDENTITY: 禁止冒用官方内置显示名「{name}」"
    );
    if !official_signed {
        ensure!(
            !RESERVED_OFFICIAL_DISPLAY_NAMES.contains(&norm.as_str())
                && !RESERVED_OFFICIAL_DISPLAY_NAMES.contains(&compact.as_str())
                && !RESERVED_OFFICIAL_SUBSTRINGS
                    .iter()
                    .any(|pat| compact.contains(pat)),
            "RESERVED_IDENTITY: 非官方签名组件禁止冒用官方显示名「{name}」"
        );
    }
    Ok(())
}

pub fn check_reserved_plugin(manifest: &Value, official_signed: bool) -> Result<()> {
    check_reserved_id(s(manifest, "id"))?;
    check_reserved_display_name(s(manifest, "name"), official_signed)?;
    if let Some(title) = manifest["contributions"]["panel"]["title"].as_str() {
        check_reserved_display_name(title, official_signed)?;
    }
    Ok(())
}

pub fn check_reserved_component(id: &str, name: &str) -> Result<()> {
    check_reserved_id(id)?;
    check_reserved_display_name(name, false)?;
    Ok(())
}

// Reject duplicate properties before converting the request or feed to a Value.
struct Unique(Value);
impl<'de> Deserialize<'de> for Unique {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        struct JsonValue;
        impl<'de> Visitor<'de> for JsonValue {
            type Value = Unique;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("JSON")
            }
            fn visit_map<M: MapAccess<'de>>(
                self,
                mut m: M,
            ) -> std::result::Result<Unique, M::Error> {
                let mut out = serde_json::Map::new();
                while let Some(k) = m.next_key::<String>()? {
                    if out.contains_key(&k) {
                        return Err(M::Error::custom("duplicate JSON key"));
                    }
                    out.insert(k, m.next_value::<Unique>()?.0);
                }
                Ok(Unique(Value::Object(out)))
            }
            fn visit_seq<A: SeqAccess<'de>>(
                self,
                mut a: A,
            ) -> std::result::Result<Unique, A::Error> {
                let mut out = vec![];
                while let Some(v) = a.next_element::<Unique>()? {
                    out.push(v.0)
                }
                Ok(Unique(Value::Array(out)))
            }
            fn visit_bool<E>(self, v: bool) -> std::result::Result<Unique, E> {
                Ok(Unique(v.into()))
            }
            fn visit_unit<E>(self) -> std::result::Result<Unique, E> {
                Ok(Unique(Value::Null))
            }
            fn visit_str<E>(self, v: &str) -> std::result::Result<Unique, E> {
                Ok(Unique(v.into()))
            }
            fn visit_u64<E>(self, v: u64) -> std::result::Result<Unique, E> {
                Ok(Unique(v.into()))
            }
            fn visit_i64<E>(self, v: i64) -> std::result::Result<Unique, E> {
                Ok(Unique(v.into()))
            }
            fn visit_f64<E>(self, v: f64) -> std::result::Result<Unique, E> {
                Ok(Unique(v.into()))
            }
        }
        d.deserialize_any(JsonValue)
    }
}
pub fn parse(bytes: &[u8]) -> Result<Value> {
    Ok(serde_json::from_slice::<Unique>(bytes)?.0)
}

// The v2 manifest uses decimal triples, not SemVer prerelease ordering.
pub fn version(v: &Value) -> Result<[u128; 3]> {
    const MSG: &str =
        "INVALID_PLUGIN_VERSION: 版本必须为三段 ASCII 十进制数字，总长不超过 32，不支持预发布后缀";
    let text = v.as_str().context(MSG)?;
    ensure!(text.len() <= 32, MSG);
    let mut parts = text.split('.');
    let mut triple = [0; 3];
    for part in &mut triple {
        let n = parts.next().context(MSG)?;
        ensure!(!n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()), MSG);
        *part = n.parse().context(MSG)?;
    }
    ensure!(parts.next().is_none(), MSG);
    Ok(triple)
}

fn count(out: &mut Vec<u8>, len: usize) {
    out.extend((len as u32).to_be_bytes())
}
fn string(out: &mut Vec<u8>, s: &str) {
    out.push(b's');
    count(out, s.len());
    out.extend(s.as_bytes())
}
fn canonical(v: &Value, out: &mut Vec<u8>) -> Result<()> {
    match v {
        Value::Null => out.push(b'n'),
        Value::Bool(x) => out.push(if *x { b't' } else { b'f' }),
        Value::Number(n) => {
            const MAX: u64 = 9_007_199_254_740_991;
            const RANGE: &str =
                "SIGNATURE_NUMBER_RANGE: expected finite binary64, |x| <= 9007199254740991";
            // Check exact integer inputs before any lossy conversion.
            if let Some(i) = n.as_u64() {
                ensure!(i <= MAX, RANGE)
            } else if let Some(i) = n.as_i64() {
                ensure!(i.unsigned_abs() <= MAX, RANGE)
            }
            let x = n.as_f64().context(RANGE)?;
            ensure!(x.is_finite() && x.abs() <= MAX as f64, RANGE);
            // Preserve v1 bytes for JSON.stringify output (integers and
            // fractional values). An explicitly floating integral value is
            // distinct in serde_json and in the package digest, including -0.0.
            out.push(if n.is_f64() && x.fract() == 0.0 {
                b'r'
            } else {
                b'd'
            });
            out.extend(x.to_be_bytes())
        }
        Value::String(s) => string(out, s),
        Value::Array(arr) => {
            out.push(b'a');
            count(out, arr.len());
            for v in arr {
                canonical(v, out)?
            }
        }
        Value::Object(obj) => {
            out.push(b'o');
            count(out, obj.len());
            let mut keys = obj.keys().collect::<Vec<_>>();
            keys.sort_unstable();
            for k in keys {
                string(out, k);
                canonical(&obj[k], out)?
            }
        }
    }
    Ok(())
}
fn payload(b: &Value, fp: &str) -> Result<Vec<u8>> {
    let mut files = vec![];
    for (name, v) in b["files"].as_object().context("missing files")? {
        let bytes = package::decode(v)?;
        files.push((
            name,
            json!([
                name,
                if v.is_string() { "utf8" } else { "base64" },
                bytes.len(),
                package::sha(bytes)
            ]),
        ));
    }
    files.sort_unstable_by_key(|(name, _)| *name);
    let table = files.into_iter().map(|(_, row)| row).collect::<Vec<_>>();
    let mut out = b"ModuHelm/plugin/Ed25519/v1\0".to_vec();
    canonical(&json!([fp, b["manifest"], table]), &mut out)?;
    Ok(out)
}
pub fn verify(b: &Value) -> Result<Value> {
    let Some(sig) = b.get("signature") else {
        return Ok(json!({"status":"unsigned"}));
    };
    package::keys(sig, &["format", "publicKey", "value"])?;
    ensure!(
        sig["format"] == "ed25519-v1",
        "unsupported signature format"
    );
    let raw = STANDARD.decode(s(sig, "publicKey"))?;
    let key = VerifyingKey::from_bytes(raw.as_slice().try_into()?)
        .map_err(|_| anyhow::anyhow!("Ed25519 公钥无效"))?;
    let fp = package::sha(raw);
    let signature = Signature::from_slice(&STANDARD.decode(s(sig, "value"))?)
        .map_err(|_| anyhow::anyhow!("签名长度无效"))?;
    key.verify_strict(&payload(b, &fp)?, &signature)
        .map_err(|_| anyhow::anyhow!("Ed25519 签名无效"))?;
    Ok(json!({"status":"verified","fingerprint":fp}))
}
// A stored identity is only meaningful for the exact snapshot we verified.
pub fn check_record(p: &Value) -> Result<()> {
    if p["publisher"]["status"] != "verified" && p["signature"].is_null() {
        ensure!(!p["publisherPin"].is_string(), "unsigned publisher pin");
        return Ok(());
    }
    let b = json!({"manifest":p["manifest"],"files":p["files"],"signature":p["signature"]});
    ensure!(
        p["id"] == b["manifest"]["id"]
            && p["digest"] == package::validate(&b)?
            && p["publisher"] == verify(&b)?,
        "stored signature mismatch"
    );
    Ok(())
}
pub fn pinned(p: &Value) -> bool {
    p["publisherPin"].is_string() && p["publisherPin"] == p["publisher"]["fingerprint"]
}
pub fn change(p: &mut Value, r: &Value) -> Result<()> {
    ensure!(
        r["digest"] == p["digest"] && p["publisher"]["status"] == "verified",
        "必须重新核验签名"
    );
    if r["trusted"] == false {
        p["publisherPin"] = Value::Null
    } else {
        ensure!(
            r["trusted"] == true
                && r["confirm"] == true
                && r["fingerprint"] == p["publisher"]["fingerprint"],
            "请独立核对完整公钥指纹"
        );
        p["publisherPin"] = r["fingerprint"].clone();
    }
    Ok(())
}
#[test]
fn canonical_object_order() {
    let mut left = Vec::new();
    let mut right = Vec::new();
    canonical(
        &parse(br#"{"z":12,"a":[0.25,false,null]}"#).unwrap(),
        &mut left,
    )
    .unwrap();
    canonical(
        &parse(br#"{"a":[0.25,false,null],"z":12}"#).unwrap(),
        &mut right,
    )
    .unwrap();
    assert_eq!(left, right);
    let encode = |n: Value| {
        let mut out = vec![];
        canonical(&n, &mut out).unwrap();
        out
    };
    assert_ne!(encode(json!(1)), encode(json!(1.0)));
    assert_ne!(encode(json!(0.0)), encode(json!(-0.0)));
    assert!(canonical(&json!(9007199254740992u64), &mut Vec::new()).is_err());
}
#[test]
fn version_contract() {
    assert_eq!(version(&json!("01.000.2")).unwrap(), [1, 0, 2]);
    assert!(version(&json!("1.10.0")).unwrap() > version(&json!("1.9.99")).unwrap());
    for raw in [
        "1.0.0-beta.1",
        "1.0.0+build",
        "+1.2.3",
        "1.2",
        "1..2",
        "1.2.3.4",
        "１.0.0",
        "1.2.3\n",
        "10000000000000000000000000000.1.0",
    ] {
        let mut b = package::template("test", "Demo");
        b["manifest"]["version"] = json!(raw);
        assert!(version(&b["manifest"]["version"]).is_err());
        assert!(package::diagnostics(&b)
            .iter()
            .any(|e| e["code"] == "INVALID_PLUGIN_VERSION"));
    }
}
#[test]
fn number_contract() {
    for (raw, x) in [
        ("-0.0", -0.0f64),
        ("1e-1", 0.1),
        ("5e-324", f64::from_bits(1)),
        ("9007199254740991", 9007199254740991.),
        ("-9007199254740991", -9007199254740991.),
    ] {
        let mut out = vec![];
        canonical(&parse(raw.as_bytes()).unwrap(), &mut out).unwrap();
        let tag = if raw == "-0.0" { b"r" } else { b"d" };
        assert_eq!(out, [&tag[..], &x.to_be_bytes()].concat())
    }
    for raw in [
        "9007199254740992",
        "-9007199254740992",
        "18446744073709551615",
        "1e16",
    ] {
        assert!(canonical(&parse(raw.as_bytes()).unwrap(), &mut vec![]).is_err());
    }
    for raw in ["NaN", "Infinity", "1e400"] {
        assert!(parse(raw.as_bytes()).is_err())
    }
}
#[test]
fn signed_fields() {
    use ed25519_dalek::{Signer, SigningKey};
    assert!(parse(br#"{"a":{"key":1,"key":2}}"#).is_err());
    let key = SigningKey::from_bytes(&[7; 32]);
    let raw = key.verifying_key().to_bytes();
    let mut b = package::template("test", "Demo");
    b["files"]["a.md"] = json!("text");
    let sig = key.sign(&payload(&b, &package::sha(raw)).unwrap());
    b["signature"] = json!({"format":"ed25519-v1","publicKey":STANDARD.encode(raw),"value":STANDARD.encode(sig.to_bytes())});
    assert!(package::validate(&b).is_ok());
    for (path, v) in [
        ("/manifest/version", json!("1.0.1")),
        ("/manifest/permissions", json!(["data.read"])),
        ("/files/a.md", json!("other")),
        ("/signature/value", json!("broken")),
    ] {
        let mut c = b.clone();
        *c.pointer_mut(path).unwrap() = v;
        assert!(package::validate(&c).is_err());
    }
    b["signature"]["publisher"] = json!("fake");
    assert!(package::validate(&b).is_err())
}
#[test]
fn official_key_and_reserved_spoofing() {
    let vk = official_verifying_key().unwrap();
    assert_eq!(package::sha(vk.to_bytes()), OFFICIAL_PUBLISHER_FINGERPRINT);
    let builtin = builtin_identity();
    assert_eq!(builtin["trustOrigin"], "builtin");
    assert_eq!(builtin["officialVerified"], true);
    assert_eq!(builtin["signatureStatus"], "not-applicable");
    assert_eq!(builtin["publisherFingerprint"], Value::Null);
    assert_eq!(builtin["development"], false);

    let off = preview_identity(
        &json!({"status":"verified","fingerprint":OFFICIAL_PUBLISHER_FINGERPRINT}),
        false,
    );
    assert_eq!(off["trustOrigin"], "official-signed");
    assert_eq!(off["officialVerified"], true);
    assert_eq!(off["signatureStatus"], "verified");
    assert_eq!(off["publisherFingerprint"], OFFICIAL_PUBLISHER_FINGERPRINT);
    assert_eq!(off["development"], false);

    let dev_off = preview_identity(
        &json!({"status":"verified","fingerprint":OFFICIAL_PUBLISHER_FINGERPRINT}),
        true,
    );
    assert_eq!(dev_off["trustOrigin"], "third-party");
    assert_eq!(dev_off["officialVerified"], false);
    assert_eq!(dev_off["development"], true);

    for bad_id in ["official-harness", "official-fake", "mh-fake", "ModuHelm"] {
        assert!(check_reserved_id(bad_id).is_err(), "{bad_id}");
    }
    for bad_name in [
        "ModuHelm",
        "ＭｏｄｕＨｅｌｍ",
        "官方\u{200b}内置",
        " 官 方 签 名 ",
        "Official Harness",
        "万象坞",
        // RedTeam H-06 homoglyph / combining / ligature / Roman numeral / substring bypasses
        "оfficialbuiltin",         // Cyrillic о
        "offiсialbuiltin",         // Cyrillic с
        "οfficialbuiltin",         // Greek ο
        "moδuhelm官方",            // Greek δ
        "official\u{0301}builtin", // Combining acute accent
        "oﬃcialbuiltin",           // ffi ligature U+FB03
        "offiⅽialbuiltin",         // Roman numeral ⅽ
        "officialbuiltⅰn",         // Roman numeral ⅰ
        "官方内置助手",            // Substring reserved builtin
        "official-builtin-pro",    // Hyphenated reserved builtin
        "官方认证插件",            // Reserved official pattern
        "内置插件Pro",             // Reserved builtin pattern
        "officialſigned",          // Long-s
    ] {
        assert!(
            check_reserved_display_name(bad_name, false).is_err(),
            "{bad_name}"
        );
    }
    // Even official-signed external plugins cannot impersonate builtin display names.
    assert!(check_reserved_display_name("官方内置", true).is_err());
    assert!(check_reserved_display_name("оfficialbuiltin", true).is_err());
    assert!(check_reserved_display_name("我的工具", false).is_ok());
}
