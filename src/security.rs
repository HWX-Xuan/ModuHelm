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
    static SID: OnceLock<String> = OnceLock::new();
    if let Some(cached) = SID.get() {
        return Ok(cached.clone());
    }
    let resolved = unsafe {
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
        String::from_utf16(std::slice::from_raw_parts(p, len))?
    };
    let _ = SID.set(resolved.clone());
    Ok(resolved)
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
// Check before creating core.writer or replacing an inherited ACL. Recognize
// legacy databases and pre-v2 token/workspace migrations as well as fresh homes.
pub fn check_home(root: &Path) -> Result<()> {
    ensure!(
        root.parent().and_then(Path::parent).is_some() && !root.join(".git").try_exists()?,
        "需要独立的应用数据目录"
    );
    if !root.try_exists()? {
        return Ok(());
    }
    let _pin = pin_directory(root)?;
    let regular = |name: &str| {
        fs::symlink_metadata(root.join(name))
            .ok()
            .filter(|m| m.is_file() && m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0)
    };
    use std::os::windows::fs::MetadataExt;
    if regular("credential-v2").is_some() || regular("console.sqlite").is_some() {
        return Ok(());
    }
    let old_token = regular("token").is_some_and(|m| m.len() >= 32);
    for item in fs::read_dir(root)? {
        let item = item?;
        let name = item.file_name();
        let ty = item.file_type()?;
        let known = match name.to_str() {
            Some("token") => old_token,
            Some("startup.log" | "core.writer" | "cloud.json") => ty.is_file(),
            Some("jobs" | "artifacts" | "direct-tmp" | "sandbox-tmp") => {
                ty.is_dir() && (old_token || regular("core.writer").is_some())
            }
            Some("workspace" | "webview" | "plugins" | "voice") => ty.is_dir() && old_token,
            _ => false,
        };
        ensure!(
            known,
            "数据目录已有无关文件，请指定空目录或原有 ModuHelm 数据目录"
        );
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
// Only arm after successful CREATE_NEW. Declare before the file handle
// so unwinding closes the handle before removing the private temporary.
pub(crate) struct Temporary<'a>(pub &'a Path);
impl Drop for Temporary<'_> {
    fn drop(&mut self) {
        let _ = fs::remove_file(self.0);
    }
}
pub(crate) fn replace_bytes(temp: &Path, dest: &Path, data: &[u8]) -> Result<()> {
    let cleanup;
    let mut file = fs::File::create_new(temp)?;
    cleanup = Temporary(temp);
    file.write_all(data)?;
    file.sync_all()?;
    drop(file);
    fs::rename(temp, dest)?;
    std::mem::forget(cleanup);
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
        let cleanup;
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
        cleanup = Temporary(&temp);
        file.write_all((uid() + &uid()).as_bytes())?;
        file.sync_all()?;
        drop(file);
        secure_file(&temp)?;
        fs::rename(&temp, &p)?;
        std::mem::forget(cleanup);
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
struct SharedSd(Local);
unsafe impl Send for SharedSd {}
unsafe impl Sync for SharedSd {}

fn server_with_sd(port: u16, first: bool, sd: &SharedSd) -> Result<NamedPipeServer> {
    let mut attr = attributes(&sd.0);
    Ok(unsafe {
        ServerOptions::new()
            .reject_remote_clients(true)
            .first_pipe_instance(first)
            .create_with_security_attributes_raw(pipe(port), &mut attr as *mut _ as _)?
    })
}
pub async fn listen(port: u16, key: String) -> Result<()> {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::io::AsyncWriteExt;
    const INITIAL_POOL: usize = 4;
    const MAX_POOL: usize = 24;
    let sd = Arc::new(SharedSd(descriptor(false, false, None)?));
    let mut initial = Vec::with_capacity(INITIAL_POOL);
    initial.push(server_with_sd(port, true, &sd)?);
    for _ in 1..INITIAL_POOL {
        initial.push(server_with_sd(port, false, &sd)?);
    }
    let key = Arc::new(key);
    let total_workers = Arc::new(AtomicUsize::new(INITIAL_POOL));
    let idle_listeners = Arc::new(AtomicUsize::new(INITIAL_POOL));

    fn spawn_worker(
        mut current: NamedPipeServer,
        port: u16,
        key: Arc<String>,
        sd: Arc<SharedSd>,
        total_workers: Arc<AtomicUsize>,
        idle_listeners: Arc<AtomicUsize>,
    ) {
        tokio::spawn(async move {
            while current.connect().await.is_ok() {
                let Ok(next) = server_with_sd(port, false, &sd) else {
                    idle_listeners.fetch_sub(1, Ordering::AcqRel);
                    total_workers.fetch_sub(1, Ordering::AcqRel);
                    return;
                };
                let mut client = std::mem::replace(&mut current, next);
                let remaining_idle = idle_listeners
                    .fetch_sub(1, Ordering::AcqRel)
                    .saturating_sub(1);
                idle_listeners.fetch_add(1, Ordering::AcqRel);
                let key_out = key.clone();
                tokio::spawn(async move {
                    let _ = client.write_all(key_out.as_bytes()).await;
                });
                // Lazily scale up listening pipe pool on demand up to MAX_POOL.
                if remaining_idle < INITIAL_POOL && total_workers.load(Ordering::Acquire) < MAX_POOL
                {
                    while total_workers
                        .try_update(Ordering::AcqRel, Ordering::Acquire, |n| {
                            (n < MAX_POOL).then_some(n + 1)
                        })
                        .is_ok()
                    {
                        if let Ok(extra) = server_with_sd(port, false, &sd) {
                            idle_listeners.fetch_add(1, Ordering::AcqRel);
                            spawn_worker(
                                extra,
                                port,
                                key.clone(),
                                sd.clone(),
                                total_workers.clone(),
                                idle_listeners.clone(),
                            );
                        } else {
                            total_workers.fetch_sub(1, Ordering::AcqRel);
                            break;
                        }
                    }
                }
            }
            idle_listeners.fetch_sub(1, Ordering::AcqRel);
            total_workers.fetch_sub(1, Ordering::AcqRel);
        });
    }

    for current in initial {
        spawn_worker(
            current,
            port,
            key.clone(),
            sd.clone(),
            total_workers.clone(),
            idle_listeners.clone(),
        );
    }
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

/// Open a regular disk file with `FILE_FLAG_OPEN_REPARSE_POINT`, verify it is not a
/// directory/reparse-point/hardlink, and return the pinned `File` handle together with
/// its normalized final path from `GetFinalPathNameByHandleW` to eliminate resolve->reopen TOCTOU.
pub fn open_pinned_file(path: &Path) -> Result<(fs::File, PathBuf)> {
    use std::os::windows::ffi::OsStringExt;
    let file = fs::OpenOptions::new()
        .access_mode(FILE_GENERIC_READ)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
        .with_context(|| format!("无法打开文件：{}", path.display()))?;
    unsafe {
        let h = file.as_raw_handle();
        ensure!(GetFileType(h) == FILE_TYPE_DISK, "只允许读取普通磁盘文件");
        let mut info: BY_HANDLE_FILE_INFORMATION = zeroed();
        check(GetFileInformationByHandle(h, &mut info))?;
        ensure!(
            info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY == 0,
            "不是文件：{}",
            path.display()
        );
        ensure!(
            info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT == 0 && info.nNumberOfLinks == 1,
            "PRIVATE_PATH: 不支持符号链接、重解析点或多重硬链接文件"
        );
        let needed = GetFinalPathNameByHandleW(h, null_mut(), 0, FILE_NAME_NORMALIZED);
        ensure!(needed > 0, "无法解析文件最终路径");
        let mut buf = vec![0u16; needed as usize + 1];
        let written =
            GetFinalPathNameByHandleW(h, buf.as_mut_ptr(), buf.len() as u32, FILE_NAME_NORMALIZED);
        ensure!(
            written > 0 && (written as usize) < buf.len(),
            "无法读取文件最终路径"
        );
        let raw = std::ffi::OsString::from_wide(&buf[..written as usize]);
        let text = raw.to_string_lossy();
        let final_path = if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
            PathBuf::from(format!(r"\\{rest}"))
        } else if let Some(rest) = text.strip_prefix(r"\\?\") {
            PathBuf::from(rest)
        } else {
            PathBuf::from(raw)
        };
        Ok((file, final_path))
    }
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
                let tmp = self.journal.with_extension(format!("{}.tmp", uid()));
                replace_bytes(&tmp, &self.journal, &serde_json::to_vec(&record)?)?;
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
