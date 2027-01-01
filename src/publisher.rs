//! Signature v1 covers the entire interpreted package. No trust by display name.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use ed25519_dalek::{Signature, VerifyingKey};
use serde::de::{Deserialize, Deserializer, Error, MapAccess, SeqAccess, Visitor};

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
            out.push(b'd');
            out.extend(if x == 0.0 { 0f64 } else { x }.to_be_bytes())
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
        &parse(br#"{"a":[0.25,false,null],"z":12.0}"#).unwrap(),
        &mut right,
    )
    .unwrap();
    assert_eq!(left, right);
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
        ("-0.0", 0.0f64),
        ("1e-1", 0.1),
        ("5e-324", f64::from_bits(1)),
        ("9007199254740991", 9007199254740991.),
        ("-9007199254740991", -9007199254740991.),
    ] {
        let mut out = vec![];
        canonical(&parse(raw.as_bytes()).unwrap(), &mut out).unwrap();
        assert_eq!(out, [&b"d"[..], &x.to_be_bytes()].concat())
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
