//! Immutable local blobs. Only management actions can dereference a host-owned ID.
use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use sha2::{Digest, Sha256};
use std::io::{Read, Seek, SeekFrom, Write};

pub struct Pending {
    id: String,
    path: PathBuf,
    file: Option<fs::File>,
    hash: Sha256,
    bytes: u64,
}
impl Drop for Pending {
    fn drop(&mut self) {
        if self.file.take().is_some() {
            let _ = fs::remove_file(&self.path);
        }
    }
}
impl Pending {
    pub fn new(a: &App) -> Result<Self> {
        let id = uid();
        let path = a.root.join("artifacts").join(&id);
        let file = Some(fs::File::create_new(&path)?);
        Ok(Self {
            id,
            path,
            file,
            hash: Sha256::new(),
            bytes: 0,
        })
    }
    pub fn push(&mut self, b: &[u8]) -> Result<()> {
        self.bytes += b.len() as u64;
        ensure!(self.bytes <= 2 * 1024 * 1024 * 1024, "产物超过 2 GiB");
        self.file.as_mut().unwrap().write_all(b)?;
        self.hash.update(b);
        Ok(())
    }
    pub fn commit(mut self, a: &App, mime: &str, revision: &str) -> Result<Value> {
        self.file.as_ref().unwrap().sync_all()?;
        let meta = json!({"artifactId":self.id,"contentType":mime,"revision":revision,"bytes":self.bytes,
         "sha256":harness::digest_hex(self.hash.clone().finalize()),"owner":"local-manager","retention":"manual"});
        a.save("artifacts", &json!({"id":self.id,"meta":meta}))?;
        self.file.take();
        Ok(meta)
    }
}
pub fn put(a: &App, mime: &str, revision: &str, data: &[u8]) -> Result<Value> {
    let mut f = Pending::new(a)?;
    f.push(data)?;
    f.commit(a, mime, revision)
}
pub(super) fn locate(a: &App, r: &Value) -> Result<(PathBuf, Value)> {
    let id = s(r, "artifactId");
    ensure!(valid(id) && id.len() == 32, "无效产物");
    let m = a.get("artifacts", id)?["meta"].clone();
    ensure!(
        m["owner"] == "local-manager" && m["artifactId"] == id,
        "产物不可用"
    );
    if let Some(rev) = r.get("revision") {
        ensure!(rev == &m["revision"], "产物修订已变化")
    }
    Ok((a.root.join("artifacts").join(id), m))
}
pub fn snapshot(a: &App, r: &Value) -> Result<String> {
    let (p, m) = locate(a, r)?;
    ensure!(
        m["contentType"] == "text/plain" && m["bytes"].as_u64().unwrap_or(u64::MAX) <= 1048576,
        "需要小型文本快照"
    );
    let text = fs::read_to_string(p)?;
    ensure!(m["sha256"] == package::sha(&text), "原文摘要变化");
    Ok(text)
}
pub fn action(a: &App, op: &str, r: &Value) -> Result<Value> {
    let (p, mut m) = locate(a, r)?;
    if op == "delete" {
        if p.try_exists()? {
            fs::remove_file(p)?;
        }
        a.remove("artifacts", s(r, "artifactId"))?;
        return Ok(json!({"removed":true}));
    }
    let offset = r["offset"].as_u64().unwrap_or(0);
    let n = r["length"].as_u64().unwrap_or(4096);
    ensure!(
        n <= 1048576 && offset <= m["bytes"].as_u64().unwrap_or(0),
        "读取范围无效"
    );
    let mut f = fs::File::open(p)?;
    f.seek(SeekFrom::Start(offset))?;
    let mut bytes = vec![];
    f.take(n).read_to_end(&mut bytes)?;
    m["offset"] = json!(offset);
    m["base64"] = json!(STANDARD.encode(&bytes));
    Ok(m)
}
