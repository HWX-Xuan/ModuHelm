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
    for d in ["jobs", "direct-tmp"] {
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
pub fn pipe(port: u16) -> String {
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
pub fn inject(w: &tauri::WebviewWindow, base: &str) {
    if w.url()
        .ok()
        .is_none_or(|url| url.origin().ascii_serialization() != base || url.path() != "/")
    {
        return;
    }
    let Ok(port) = base.rsplit(':').next().unwrap_or("").parse() else {
        return;
    };
    use std::io::Read;
    let mut buf = [0u8; 64];
    if fs::File::open(pipe(port))
        .and_then(|mut f| f.read_exact(&mut buf))
        .is_ok()
    {
        let Ok(key) = std::str::from_utf8(&buf) else {
            return;
        };
        if key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit()) {
            let _=w.eval(format!("if(location.origin==='{base}'&&location.pathname==='/')window.__mhAuthorize?.('{key}')"));
        }
    }
}
