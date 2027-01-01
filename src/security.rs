//! Security boundary for the private application home. Never apply these ACLs
//! to an arbitrary tool cwd. Security changes and verification use the same handle.
use super::*;
use std::{
    io::Write,
    mem::{size_of, zeroed},
    os::windows::{
        ffi::OsStrExt,
        fs::OpenOptionsExt,
        io::{AsRawHandle, FromRawHandle},
    },
    ptr::null_mut,
};
use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
use windows_sys::Win32::{
    Foundation::{CloseHandle, LocalFree},
    Security::{Authorization::*, *},
    Storage::FileSystem::*,
    System::Threading::{GetCurrentProcess, OpenProcessToken},
};

struct Local(*mut std::ffi::c_void);
impl Drop for Local {
    fn drop(&mut self) {
        unsafe {
            LocalFree(self.0);
        }
    }
}
fn check(ok: i32) -> Result<()> {
    if ok == 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    Ok(())
}
fn user() -> Result<String> {
    unsafe {
        let mut token = null_mut();
        check(OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_QUERY,
            &mut token,
        ))?;
        let mut info = [0usize; 128];
        let mut n = 0;
        let r = GetTokenInformation(
            token,
            TokenUser,
            info.as_mut_ptr().cast(),
            std::mem::size_of_val(&info) as u32,
            &mut n,
        );
        let status = check(r);
        CloseHandle(token);
        status?;
        let mut p = null_mut();
        check(ConvertSidToStringSidW(
            (*(info.as_ptr() as *const TOKEN_USER)).User.Sid,
            &mut p,
        ))?;
        let _mem = Local(p.cast());
        let mut len = 0;
        while *p.add(len) != 0 {
            len += 1;
        }
        Ok(String::from_utf16(std::slice::from_raw_parts(p, len))?)
    }
}
fn descriptor(low: bool, dir: bool, cap: Option<&str>) -> Result<Local> {
    let inherit = if dir { "OICI" } else { "" };
    let extra = cap
        .map(|sid| format!("(A;{inherit};0x1301bf;;;{sid})"))
        .unwrap_or_default();
    // FILE_DELETE_CHILD must never propagate to files.
    let deny = if low && dir && cap.is_some() {
        "(D;CI;0x40;;;WD)"
    } else {
        ""
    };
    let label = if low { "NW;;;LW" } else { "NRNW;;;ME" };
    let s = format!(
        "D:P{deny}(A;{inherit};FA;;;SY)(A;{inherit};FA;;;{}){extra}S:(ML;{inherit};{label})\0",
        user()?
    );
    let mut sd = null_mut();
    unsafe {
        check(ConvertStringSecurityDescriptorToSecurityDescriptorW(
            s.encode_utf16().collect::<Vec<_>>().as_ptr(),
            1,
            &mut sd,
            null_mut(),
        ))?
    }
    Ok(Local(sd))
}
fn attributes(sd: &Local) -> SECURITY_ATTRIBUTES {
    SECURITY_ATTRIBUTES {
        nLength: size_of::<SECURITY_ATTRIBUTES>() as _,
        lpSecurityDescriptor: sd.0,
        bInheritHandle: 0,
    }
}
const INFO: u32 = DACL_SECURITY_INFORMATION | LABEL_SECURITY_INFORMATION;
unsafe fn describe(sd: PSECURITY_DESCRIPTOR) -> Result<String> {
    let mut p = null_mut();
    let mut n = 0;
    check(ConvertSecurityDescriptorToStringSecurityDescriptorW(
        sd, 1, INFO, &mut p, &mut n,
    ))?;
    let _mem = Local(p.cast());
    Ok(
        String::from_utf16(std::slice::from_raw_parts(p, n as usize))?
            .trim_end_matches('\0')
            .replace("D:PAI", "D:P"),
    )
}
fn protect(path: &Path, low: bool, dir: bool, cap: Option<&str>) -> Result<()> {
    let sd = descriptor(low, dir, cap)?;
    let f = fs::OpenOptions::new()
        .access_mode(READ_CONTROL | WRITE_DAC | WRITE_OWNER)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)?;
    unsafe {
        let h = f.as_raw_handle();
        let mut meta: BY_HANDLE_FILE_INFORMATION = zeroed();
        check(GetFileInformationByHandle(h, &mut meta))?;
        ensure!(
            meta.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT == 0
                && (meta.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0) == dir
                && (dir || meta.nNumberOfLinks == 1),
            "拒绝修改链接或类型变化的对象"
        );
        check(SetKernelObjectSecurity(
            h,
            INFO | PROTECTED_DACL_SECURITY_INFORMATION,
            sd.0,
        ))
        .context("设置应用数据权限")?;
        let mut n = 0;
        GetKernelObjectSecurity(h, INFO, null_mut(), 0, &mut n);
        ensure!(n > 0, "无法读取文件权限");
        let mut buf = vec![0usize; (n as usize).div_ceil(size_of::<usize>())];
        let actual = buf.as_mut_ptr().cast();
        check(GetKernelObjectSecurity(h, INFO, actual, n, &mut n))?;
        let a = describe(actual)?;
        let b = describe(sd.0)?;
        ensure!(a == b, "文件权限回读不匹配 {a} / {b}");
    }
    Ok(())
}
/// Pin the final directory against deletion/rename while starting an approved process.
pub fn pin_directory(path: &Path) -> Result<(fs::File, String)> {
    let f = fs::OpenOptions::new()
        .access_mode(FILE_READ_ATTRIBUTES)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)?;
    unsafe {
        let mut m: BY_HANDLE_FILE_INFORMATION = zeroed();
        check(GetFileInformationByHandle(f.as_raw_handle(), &mut m))?;
        ensure!(
            m.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT == 0
                && m.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0,
            "审批目录已变化"
        );
        Ok((
            f,
            format!(
                "{:08x}{:08x}{:08x}",
                m.dwVolumeSerialNumber, m.nFileIndexHigh, m.nFileIndexLow
            ),
        ))
    }
}
pub fn secure_file(p: &Path) -> Result<()> {
    protect(p, false, false, None).with_context(|| format!("保护文件 {}", p.display()))
}
pub fn private_dir(p: &Path) -> Result<()> {
    if !p.try_exists()? {
        let sd = descriptor(false, true, None)?;
        let w: Vec<_> = p.as_os_str().encode_wide().chain(Some(0)).collect();
        unsafe { check(CreateDirectoryW(w.as_ptr(), &attributes(&sd)))? }
    }
    protect(p, false, true, None).with_context(|| format!("保护目录 {}", p.display()))
}
pub fn low_dir(p: &Path, cap: &str) -> Result<()> {
    if !p.try_exists()? {
        fs::create_dir(p)?;
    }
    protect(p, true, true, Some(cap))?;
    for ent in fs::read_dir(p)? {
        let ent = ent?;
        let ty = ent.file_type()?;
        if ty.is_dir() {
            low_dir(&ent.path(), cap)?
        } else {
            protect(&ent.path(), true, false, Some(cap))?
        }
    }
    Ok(())
}
fn protect_existing(dir: &Path) -> Result<()> {
    for item in fs::read_dir(dir)? {
        let entry = item?;
        if entry.file_type()?.is_dir() {
            private_dir(&entry.path())?;
            protect_existing(&entry.path())?;
        } else {
            secure_file(&entry.path())?
        }
    }
    Ok(())
}
pub fn setup(root: &Path) -> Result<()> {
    let parent = root.parent().context("无效应用数据目录")?;
    ensure!(
        parent.parent().is_some() && !root.join(".git").exists(),
        "需要独立的应用数据目录"
    );
    fs::create_dir_all(parent)?;
    private_dir(root)?;
    for d in ["jobs", "direct-tmp", "artifacts"] {
        private_dir(&root.join(d))?;
        if !root.join("credential-v2").try_exists()? {
            protect_existing(&root.join(d))?;
        }
    }
    for file in [
        "token",
        "console.sqlite",
        "console.sqlite-wal",
        "console.sqlite-shm",
        "viewer-window.json",
        "cloud.json",
    ] {
        let p = root.join(file);
        if p.try_exists()? {
            secure_file(&p)?;
        }
    }
    Ok(())
}
pub fn token(root: &Path) -> Result<String> {
    let p = root.join("token");
    let marker = root.join("credential-v2");
    if !marker.try_exists()? || !p.try_exists()? {
        let temp = root.join(format!("token-{}", uid()));
        let sd = descriptor(false, false, None)?;
        let sa = attributes(&sd);
        let path: Vec<_> = temp.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut file = unsafe {
            let h = CreateFileW(
                path.as_ptr(),
                windows_sys::Win32::Foundation::GENERIC_WRITE,
                0,
                &sa,
                CREATE_NEW,
                FILE_ATTRIBUTE_NORMAL,
                null_mut(),
            );
            if h == windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE {
                return Err(std::io::Error::last_os_error().into());
            }
            fs::File::from_raw_handle(h)
        };
        file.write_all((uid() + &uid()).as_bytes())?;
        file.sync_all()?;
        drop(file);
        secure_file(&temp)?;
        fs::rename(temp, &p)?;
        if !marker.exists() {
            fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(marker)?;
        }
    }
    secure_file(&p)?;
    Ok(fs::read_to_string(p)?)
}
pub(crate) fn pipe(port: u16) -> String {
    format!(r"\\.\pipe\ModuHelm-admin-{port}")
}
fn server(port: u16, first: bool) -> Result<NamedPipeServer> {
    let sd = descriptor(false, false, None)?;
    let mut attr = attributes(&sd);
    Ok(unsafe {
        ServerOptions::new()
            .reject_remote_clients(true)
            .first_pipe_instance(first)
            .create_with_security_attributes_raw(pipe(port), &mut attr as *mut _ as _)?
    })
}
pub async fn listen(port: u16, key: String) -> Result<()> {
    use tokio::io::AsyncWriteExt;
    let mut current = server(port, true)?;
    tokio::spawn(async move {
        while current.connect().await.is_ok() {
            let Ok(next) = server(port, false) else { break };
            let mut client = std::mem::replace(&mut current, next);
            let _ = client.write_all(key.as_bytes()).await;
        }
    });
    Ok(())
}

// All comparisons are on resolved local paths. Only the default workspace is
// eligible below the private home. Never propagate a label onto a broad root.
pub fn check_grant_root(dir: &Path, home: &Path) -> Result<()> {
    let clean = |p: &Path| -> Result<PathBuf> {
        let p = p.canonicalize()?;
        let s = p.to_str().context("目录路径编码无效")?;
        let s = s.strip_prefix(r"\\?\").unwrap_or(s);
        ensure!(s.as_bytes().get(1) == Some(&b':'), "仅支持本机卷工作区");
        Ok(PathBuf::from(s.to_lowercase()))
    };
    let d = clean(dir)?;
    let h = clean(home)?;
    ensure!(
        d.parent().is_some()
            && !h.starts_with(&d)
            && (!d.starts_with(&h) || d.starts_with(h.join("workspace"))),
        "禁止授权卷根、应用私有目录或其上级"
    );
    for key in [
        "USERPROFILE",
        "LOCALAPPDATA",
        "APPDATA",
        "SystemRoot",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "ProgramW6432",
        "ProgramData",
        "PUBLIC",
    ] {
        let Some(raw) = std::env::var_os(key) else {
            continue;
        };
        let path = PathBuf::from(raw);
        if !path.try_exists()? {
            continue;
        }
        let p = clean(&path)?;
        let system = matches!(
            key,
            "SystemRoot" | "ProgramFiles" | "ProgramFiles(x86)" | "ProgramW6432" | "ProgramData"
        );
        ensure!(
            !p.starts_with(&d) && !(system && d.starts_with(&p)),
            "禁止为系统目录、用户主目录或其上级授权"
        );
    }
    Ok(())
}

pub fn check_single_link(path: &Path) -> Result<()> {
    let f = fs::OpenOptions::new()
        .access_mode(FILE_READ_ATTRIBUTES)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)?;
    unsafe {
        let mut info: BY_HANDLE_FILE_INFORMATION = zeroed();
        check(GetFileInformationByHandle(f.as_raw_handle(), &mut info))?;
        ensure!(
            info.nNumberOfLinks == 1 && info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT == 0,
            "PRIVATE_PATH: 不支持多重硬链接或重解析文件"
        );
    }
    Ok(())
}

// Serialize a read/merge/apply per host. The same root can be in use by several
// jobs. Keep the deny and the original mandatory label until the last release.
struct WorkspaceGrant {
    path: PathBuf,
    file: fs::File,
    sid: String,
    users: usize,
    original_label: Vec<Vec<u32>>,
    added_deny: bool,
    identity: String,
    journal: PathBuf,
}
static GRANTS: std::sync::Mutex<Vec<WorkspaceGrant>> = std::sync::Mutex::new(Vec::new());

unsafe fn copy_aces(acl: *const ACL) -> Result<Vec<Vec<u32>>> {
    if acl.is_null() {
        return Ok(Vec::new());
    }
    let mut entries = Vec::new();
    for i in 0..(*acl).AceCount {
        let mut ace = null_mut();
        check(GetAce(acl, i.into(), &mut ace))?;
        let len = (*ace.cast::<ACE_HEADER>()).AceSize as usize;
        ensure!(len >= 4 && len % 4 == 0, "无效的 ACE 长度");
        entries.push(std::slice::from_raw_parts(ace.cast::<u32>(), len / 4).to_vec());
    }
    Ok(entries)
}
fn pack_acl(entries: &[Vec<u32>], revision: u32) -> Result<Vec<u32>> {
    let n = size_of::<ACL>() + entries.iter().map(|a| a.len() * 4).sum::<usize>();
    ensure!(n <= u16::MAX as usize, "工作区 ACL 空间不足");
    let mut buf = vec![0u32; n / 4];
    unsafe {
        let acl = buf.as_mut_ptr().cast();
        check(InitializeAcl(acl, n as u32, revision))?;
        for entry in entries {
            check(AddAce(
                acl,
                revision,
                u32::MAX,
                entry.as_ptr().cast(),
                (entry.len() * 4) as u32,
            ))?;
        }
    }
    Ok(buf)
}
impl WorkspaceGrant {
    fn apply(&mut self, add: bool) -> Result<()> {
        // Reuse the private directory template's directory-only deny, capability
        // allow and mandatory label. Never copy its user/SYSTEM grants or flags.
        let template = descriptor(true, true, Some(&self.sid))?;
        unsafe {
            let h = self.file.as_raw_handle();
            let (mut dacl, mut label, mut sd) = (null_mut(), null_mut(), null_mut());
            let rc = GetSecurityInfo(
                h,
                SE_FILE_OBJECT,
                INFO,
                null_mut(),
                null_mut(),
                &mut dacl,
                &mut label,
                &mut sd,
            );
            ensure!(rc == 0, "读取工作区 ACL 与标签失败 {rc}");
            let _sd = Local(sd);
            ensure!(!dacl.is_null(), "不支持空 DACL");
            let mut entries = copy_aces(dacl)?;
            let (mut present, mut defaulted, mut d, mut l) = (0, 0, null_mut(), null_mut());
            check(GetSecurityDescriptorDacl(
                template.0,
                &mut present,
                &mut d,
                &mut defaulted,
            ))?;
            check(GetSecurityDescriptorSacl(
                template.0,
                &mut present,
                &mut l,
                &mut defaulted,
            ))?;
            let bits = copy_aces(d)?;
            ensure!(bits.len() == 4 && !l.is_null(), "工作区权限模板不完整");
            let (deny, allow) = (&bits[0], &bits[3]);
            let low = copy_aces(l)?;
            let current = copy_aces(label)?;
            let mut info = INFO;
            if add {
                self.original_label = current;
                self.added_deny = !entries.contains(deny);
                ensure!(!entries.contains(allow), "重复租约");
                let record = LeaseRecord {
                    path: self.path.clone(),
                    identity: self.identity.clone(),
                    pid: std::process::id(),
                    sid: self.sid.clone(),
                    original: describe(sd)?,
                    added_deny: self.added_deny,
                };
                let tmp = self.journal.with_extension("tmp");
                let mut f = fs::File::create_new(&tmp)?;
                f.write_all(&serde_json::to_vec(&record)?)?;
                f.sync_all()?;
                drop(f);
                fs::rename(tmp, &self.journal)?;
                if self.added_deny {
                    entries.insert(0, deny.clone())
                }
                let index = entries
                    .iter()
                    .position(|e| e[0] & 0x1000 != 0)
                    .unwrap_or(entries.len());
                entries.insert(index, allow.clone());
            } else {
                // Crash before apply or after cleanup. Leave independent changes alone.
                if !entries.contains(allow) {
                    return Ok(());
                }
                entries.retain(|e| e != allow);
                if self.added_deny {
                    if let Some(i) = entries.iter().position(|e| e == deny) {
                        entries.remove(i);
                    }
                }
                // Preserve an independent policy change made during the command.
                if current != low {
                    info = DACL_SECURITY_INFORMATION;
                }
            }
            let mut merged = pack_acl(&entries, (*dacl).AclRevision as u32)?;
            let mut labels = pack_acl(if add { &low } else { &self.original_label }, ACL_REVISION)?;
            let rc = SetSecurityInfo(
                h,
                SE_FILE_OBJECT,
                info,
                null_mut(),
                null_mut(),
                merged.as_mut_ptr().cast(),
                labels.as_mut_ptr().cast(),
            );
            ensure!(rc == 0, "写入工作区 ACL 与完整性标签失败 {rc}");
        }
        Ok(())
    }
}
pub struct WorkspaceLease(pub String);
impl WorkspaceLease {
    pub fn acquire(path: &Path, home: &Path, sid: String) -> Result<Self> {
        let mut grants = GRANTS
            .lock()
            .map_err(|_| anyhow::anyhow!("工作区 ACL 锁不可用"))?;
        check_grant_root(path, home)?;
        let key = path.canonicalize()?;
        if let Some(grant) = grants.iter_mut().find(|g| g.path == key) {
            grant.users += 1;
            return Ok(Self(grant.sid.clone()));
        }
        let (file, identity) = open_grant(path, home, &key)?;
        let dir = home.join("workspace-leases");
        if !dir.exists() {
            private_dir(&dir)?;
        }
        let journal = dir.join(format!("{}.json", uuid::Uuid::new_v4()));
        let mut grant = WorkspaceGrant {
            path: key,
            file,
            identity,
            journal,
            sid: sid.clone(),
            users: 1,
            original_label: vec![],
            added_deny: false,
        };
        grant.apply(true)?;
        grants.push(grant);
        Ok(Self(sid))
    }
}
fn open_grant(path: &Path, home: &Path, key: &Path) -> Result<(fs::File, String)> {
    check_grant_root(path, home)?;
    let (_pin, id) = pin_directory(path)?;
    let file = fs::OpenOptions::new()
        .access_mode(READ_CONTROL | WRITE_DAC | WRITE_OWNER)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)?;
    let mut meta: BY_HANDLE_FILE_INFORMATION = unsafe { zeroed() };
    unsafe {
        check(GetFileInformationByHandle(file.as_raw_handle(), &mut meta))?;
    }
    ensure!(
        path.canonicalize()? == key
            && meta.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT == 0
            && id
                == format!(
                    "{:08x}{:08x}{:08x}",
                    meta.dwVolumeSerialNumber, meta.nFileIndexHigh, meta.nFileIndexLow
                ),
        "工作区身份变化"
    );
    check_grant_root(path, home)?;
    Ok((file, id))
}
impl Drop for WorkspaceLease {
    fn drop(&mut self) {
        let mut grants = GRANTS.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(i) = grants.iter().position(|g| g.sid == self.0) {
            grants[i].users -= 1;
            if grants[i].users == 0 {
                let mut grant = grants.swap_remove(i);
                if let Err(e) = grant.revoke() {
                    eprintln!("工作区权限回收失败 {e}")
                }
            }
        }
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
struct LeaseRecord {
    path: PathBuf,
    identity: String,
    pid: u32,
    sid: String,
    original: String,
    added_deny: bool,
}
impl WorkspaceGrant {
    fn revoke(&mut self) -> Result<()> {
        self.apply(false)?;
        fs::remove_file(&self.journal)?;
        Ok(())
    }
}
pub(crate) fn owner_dead(pid: u32) -> bool {
    use windows_sys::Win32::{
        Foundation::{GetLastError, ERROR_INVALID_PARAMETER, WAIT_OBJECT_0},
        System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE},
    };
    unsafe {
        let h = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
        if h.is_null() {
            return GetLastError() == ERROR_INVALID_PARAMETER;
        }
        let dead = WaitForSingleObject(h, 0) == WAIT_OBJECT_0;
        CloseHandle(h);
        dead
    }
}
fn recover_one(home: &Path, journal: PathBuf) -> Result<()> {
    let record: LeaseRecord = serde_json::from_slice(&fs::read(&journal)?)?;
    if !owner_dead(record.pid) {
        return Ok(());
    }
    let (file, identity) = open_grant(&record.path, home, &record.path)?;
    ensure!(identity == record.identity, "租约目录已被替换");
    let original_label = unsafe {
        let mut sd = null_mut();
        check(ConvertStringSecurityDescriptorToSecurityDescriptorW(
            record
                .original
                .encode_utf16()
                .chain(Some(0))
                .collect::<Vec<_>>()
                .as_ptr(),
            1,
            &mut sd,
            null_mut(),
        ))?;
        let _sd = Local(sd);
        let (mut present, mut defaulted, mut label) = (0, 0, null_mut());
        check(GetSecurityDescriptorSacl(
            sd,
            &mut present,
            &mut label,
            &mut defaulted,
        ))?;
        copy_aces(label)?
    };
    WorkspaceGrant {
        file,
        identity,
        journal,
        path: record.path,
        sid: record.sid,
        original_label,
        added_deny: record.added_deny,
        users: 0,
    }
    .revoke()
}
pub fn recover_leases(home: &Path) {
    let Ok(entries) = fs::read_dir(home.join("workspace-leases")) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.extension().is_some_and(|x| x == "json") {
            if let Err(e) = recover_one(home, p) {
                eprintln!("无法回收工作区租约，保留日志供重试 {e}")
            }
        }
    }
}

#[test]
fn killed_owner() -> Result<()> {
    if let Some(base) = std::env::var_os("MH_LEASE_TEST") {
        let base = PathBuf::from(base);
        let _lease = WorkspaceLease::acquire(
            &base.join("work"),
            &base.join("home"),
            "S-1-5-21-1234-5678-9012-4567".into(),
        )?;
        fs::write(base.join("ready"), "")?;
        std::thread::sleep(Duration::from_secs(15));
        return Ok(());
    }
    assert!(!owner_dead(std::process::id()));
    let base = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let home = base.join("home");
    let work = base.join("work");
    fs::create_dir_all(&home)?;
    fs::create_dir(&work)?;
    let snapshot = || -> Result<_> {
        let (f, _) = open_grant(&work, &home, &work.canonicalize()?)?;
        unsafe {
            let mut sd = null_mut();
            ensure!(
                GetSecurityInfo(
                    f.as_raw_handle(),
                    SE_FILE_OBJECT,
                    INFO,
                    null_mut(),
                    null_mut(),
                    null_mut(),
                    null_mut(),
                    &mut sd
                ) == 0,
                "snapshot"
            );
            let _sd = Local(sd);
            let (mut present, mut defaulted, mut d, mut l) = (0, 0, null_mut(), null_mut());
            check(GetSecurityDescriptorDacl(
                sd,
                &mut present,
                &mut d,
                &mut defaulted,
            ))?;
            check(GetSecurityDescriptorSacl(
                sd,
                &mut present,
                &mut l,
                &mut defaulted,
            ))?;
            Ok((copy_aces(d)?, copy_aces(l)?))
        }
    };
    let before = snapshot()?;
    let mut child = std::process::Command::new(std::env::current_exe()?)
        .env("MH_LEASE_TEST", &base)
        .args(["killed_owner", "--nocapture"])
        .spawn()?;
    for _ in 0..200 {
        if base.join("ready").exists() || child.try_wait()?.is_some() {
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    recover_leases(&home);
    let during = snapshot()?;
    child.kill()?;
    child.wait()?;
    recover_leases(&home);
    assert_ne!(before, during);
    assert_eq!(before, snapshot()?);
    assert_eq!(fs::read_dir(home.join("workspace-leases"))?.count(), 0);
    fs::remove_dir_all(base)?;
    Ok(())
}
