//! Windows write-boundary terminal sandbox (v0.4.2).
//!
//! Commands run under a WRITE_RESTRICTED token whose restricting SID list is
//! [logon SID, Everyone, workspace capability SID, private temp SID]. The
//! capability SIDs carry inheritable ACEs only on the selected workspace and
//! the private sandbox temp directory, so writes outside are really denied by
//! Windows. This is a PARTIAL boundary: reads are not confined and network is
//! NOT isolated (the output metadata says `network: not-isolated`); no claim
//! of AppContainer isolation is made.
#![cfg(windows)]

use anyhow::{bail, Context, Result};
use std::{
    collections::HashSet,
    ffi::{c_void, OsStr},
    fs::{self, OpenOptions},
    mem::{size_of, zeroed},
    os::windows::{
        ffi::OsStrExt,
        io::AsRawHandle,
    },
    path::{Path, PathBuf},
    ptr::{null, null_mut},
    sync::{Mutex, OnceLock},
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, GetLastError, LocalFree, SetHandleInformation, HANDLE_FLAG_INHERIT},
    Security::{
        CreateRestrictedToken, CreateWellKnownSid, GetTokenInformation, PSID, SID_AND_ATTRIBUTES,
        DISABLE_MAX_PRIVILEGE, SetTokenInformation, TokenDefaultDacl, TokenGroups, WinWorldSid, WRITE_RESTRICTED,
    },
    Security::{
        Authorization::{
            GetNamedSecurityInfoW, SetEntriesInAclW, SetNamedSecurityInfoW,
            EXPLICIT_ACCESS_W, GRANT_ACCESS, SE_FILE_OBJECT, TRUSTEE_IS_SID, TRUSTEE_IS_UNKNOWN,
        },
        DACL_SECURITY_INFORMATION, SUB_CONTAINERS_AND_OBJECTS_INHERIT,
    },
    System::{
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        Threading::{
            CreateProcessAsUserW, GetCurrentProcess, GetExitCodeProcess, OpenProcessToken, ResumeThread,
            TerminateProcess, CREATE_NO_WINDOW, CREATE_SUSPENDED, PROCESS_INFORMATION,
            STARTF_USESTDHANDLES, STARTUPINFOW,
        },
    },
};

fn wide(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
}

fn fnv64(s: &str) -> u64 {
    let mut h = 1469598103934665603u64;
    for b in s.as_bytes() { h ^= *b as u64; h = h.wrapping_mul(1099511628211); }
    h
}
fn derive_write_sid(path: &str, temp: bool) -> String {
    let h = fnv64(path);
    let a = ((h & 0x3fff_ffff) % ((1u64 << 30) - 1)) + 1;
    let b = (((h >> 32) & 0x3fff_ffff) % ((1u64 << 30) - 1)) + 1;
    if temp { format!("S-1-4-{a}-{b}-1") } else { format!("S-1-4-{a}-{b}") }
}

struct AppSid {
    ptr: PSID,
}
impl Drop for AppSid {
    fn drop(&mut self) {
        unsafe { LocalFree(self.ptr as _); }
    }
}

fn parse_sid(text: &str) -> Result<AppSid> {
    let wname = wide(text);
    let mut sid: PSID = null_mut();
    let ok = unsafe { windows_sys::Win32::Security::Authorization::ConvertStringSidToSidW(wname.as_ptr(), &mut sid) };
    if ok == 0 || sid.is_null() {
        bail!("ConvertStringSidToSidW({text}) 失败（{}）", unsafe { GetLastError() });
    }
    Ok(AppSid { ptr: sid })
}

static GRANTED: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
fn grant_key(sid: &str, dir: &Path) -> String { format!("{sid}|{}", dir.to_string_lossy().to_lowercase()) }

fn grant_access(sid: &str, workspace: &Path) -> Result<()> {
    let key = grant_key(sid, workspace);
    let set = GRANTED.get_or_init(|| Mutex::new(HashSet::new()));
    if set.lock().unwrap().contains(&key) { return Ok(()); }
    // S-1-4 capability SIDs are not mapped accounts; icacls rejects them. Use
    // the Win32 ACL APIs (as DSH does) to merge one inheritable full-control
    // ACE for this exact capability SID into the existing DACL.
    let parsed = parse_sid(sid)?;
    let wpath = wide(&workspace.to_string_lossy());
    let mut old_acl: *mut windows_sys::Win32::Security::ACL = null_mut();
    let mut sd: windows_sys::Win32::Security::PSECURITY_DESCRIPTOR = null_mut();
    let rc = unsafe {
        GetNamedSecurityInfoW(
            wpath.as_ptr(), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION,
            null_mut(), null_mut(), &mut old_acl, null_mut(), &mut sd,
        )
    };
    if rc != 0 { bail!("GetNamedSecurityInfoW({}) 失败（{rc}）", workspace.display()); }
    let mut ea: EXPLICIT_ACCESS_W = unsafe { zeroed() };
    ea.grfAccessPermissions = 0x1F01FF; // FILE_ALL_ACCESS
    ea.grfAccessMode = GRANT_ACCESS;
    ea.grfInheritance = SUB_CONTAINERS_AND_OBJECTS_INHERIT;
    ea.Trustee.pMultipleTrustee = null_mut();
    ea.Trustee.MultipleTrusteeOperation = 0;
    ea.Trustee.TrusteeForm = TRUSTEE_IS_SID;
    ea.Trustee.TrusteeType = TRUSTEE_IS_UNKNOWN;
    ea.Trustee.ptstrName = parsed.ptr as *mut u16;
    let mut new_acl: *mut windows_sys::Win32::Security::ACL = null_mut();
    let rc = unsafe { SetEntriesInAclW(1, &ea, old_acl, &mut new_acl) };
    if rc != 0 {
        unsafe { LocalFree(sd as _); }
        bail!("SetEntriesInAclW({}) 失败（{rc}）", workspace.display());
    }
    let rc = unsafe {
        SetNamedSecurityInfoW(
            wpath.as_ptr(), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION,
            null_mut(), null_mut(), new_acl, null_mut(),
        )
    };
    unsafe { LocalFree(new_acl as _); LocalFree(sd as _); }
    if rc != 0 { bail!("SetNamedSecurityInfoW({}) 失败（{rc}）", workspace.display()); }
    set.lock().unwrap().insert(key);
    Ok(())
}

fn set_default_dacl_grant(token: windows_sys::Win32::Foundation::HANDLE, sid: PSID) -> Result<()> {
    // New objects created by the restricted token (CNG shared memory, pipes,
    // child processes) use the token's default DACL. Add the same restricting
    // SID there so pass-2 write checks succeed; creation outside granted trees
    // is still gated by the parent object's DACL.
    let mut needed = 0u32;
    unsafe { GetTokenInformation(token, TokenDefaultDacl, null_mut(), 0, &mut needed); }
    if needed == 0 { bail!("GetTokenInformation(TokenDefaultDacl size) 失败（{}）", unsafe { GetLastError() }); }
    let mut buf = vec![0u8; needed as usize];
    let ok = unsafe { GetTokenInformation(token, TokenDefaultDacl, buf.as_mut_ptr() as _, needed, &mut needed) };
    if ok == 0 { bail!("GetTokenInformation(TokenDefaultDacl) 失败（{}）", unsafe { GetLastError() }); }
    let old_acl = unsafe { *(buf.as_ptr() as *const *mut windows_sys::Win32::Security::ACL) };
    if old_acl.is_null() { bail!("受限令牌没有可扩展的 DefaultDacl"); }
    let mut ea: EXPLICIT_ACCESS_W = unsafe { zeroed() };
    ea.grfAccessPermissions = 0x1F01FF;
    ea.grfAccessMode = GRANT_ACCESS;
    ea.grfInheritance = 0;
    ea.Trustee.pMultipleTrustee = null_mut();
    ea.Trustee.MultipleTrusteeOperation = 0;
    ea.Trustee.TrusteeForm = TRUSTEE_IS_SID;
    ea.Trustee.TrusteeType = TRUSTEE_IS_UNKNOWN;
    ea.Trustee.ptstrName = sid as *mut u16;
    let mut new_acl: *mut windows_sys::Win32::Security::ACL = null_mut();
    let rc = unsafe { SetEntriesInAclW(1, &ea, old_acl, &mut new_acl) };
    if rc != 0 { bail!("SetEntriesInAclW(TokenDefaultDacl) 失败（{rc}）"); }
    let new_ptr = new_acl;
    let ok = unsafe { SetTokenInformation(token, TokenDefaultDacl, &new_ptr as *const _ as *const c_void, size_of::<*mut windows_sys::Win32::Security::ACL>() as u32) };
    let err = unsafe { GetLastError() };
    unsafe { LocalFree(new_acl as _); }
    if ok == 0 { bail!("SetTokenInformation(TokenDefaultDacl) 失败（{err}）"); }
    Ok(())
}

pub struct SandboxOutput {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
    pub sandbox: &'static str,
    pub network: &'static str,
}

pub struct SandboxProcess {
    process: windows_sys::Win32::Foundation::HANDLE,
    job: windows_sys::Win32::Foundation::HANDLE,
    stdout_path: PathBuf,
    stderr_path: PathBuf,
    script_path: PathBuf,
    exited: Option<u32>,
}
unsafe impl Send for SandboxProcess {}

impl Drop for SandboxProcess {
    fn drop(&mut self) {
        if self.exited.is_none() {
            unsafe {
                TerminateJobObject(self.job, 1);
                CloseHandle(self.process);
                CloseHandle(self.job);
            }
        } else {
            unsafe { CloseHandle(self.process); CloseHandle(self.job); }
        }
        let _ = fs::remove_file(&self.script_path);
        let _ = fs::remove_file(&self.stdout_path);
        let _ = fs::remove_file(&self.stderr_path);
    }
}

impl SandboxProcess {
    pub fn poll_exit(&mut self) -> Option<u32> {
        if let Some(c) = self.exited { return Some(c); }
        let mut code = 0u32;
        let ok = unsafe { GetExitCodeProcess(self.process, &mut code) };
        if ok != 0 && code != 259 {
            self.exited = Some(code);
            return Some(code);
        }
        None
    }
    pub fn terminate(&mut self) {
        unsafe { TerminateJobObject(self.job, 1); }
    }
    pub fn collect(mut self, timed_out: bool, _cancelled: bool) -> SandboxOutput {
        if self.exited.is_none() {
            // Let the termination settle briefly; then read whatever was flushed.
            for _ in 0..30 {
                if self.poll_exit().is_some() { break; }
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
        }
        let exit = self.exited.unwrap_or(1) as i32;
        let stdout = fs::read(&self.stdout_path).map(|b| String::from_utf8_lossy(&b).to_string()).unwrap_or_default();
        let stderr = fs::read(&self.stderr_path).map(|b| String::from_utf8_lossy(&b).to_string()).unwrap_or_default();
        SandboxOutput {
            exit_code: exit, stdout, stderr, timed_out,
            sandbox: "restricted-token-write-acl", network: "not-isolated",
        }
    }
}

pub fn spawn(command_text: &str, cwd: &Path, root: &Path) -> Result<SandboxProcess> {
    if !cwd.is_dir() { bail!("工作目录不存在"); }
    let sandbox_tmp = root.join("sandbox-tmp");
    fs::create_dir_all(&sandbox_tmp).context("无法创建沙箱临时目录")?;
    let ws_sid_text = derive_write_sid(&cwd.to_string_lossy(), false);
    let tmp_sid_text = derive_write_sid(&sandbox_tmp.to_string_lossy(), true);
    let ws_sid = parse_sid(&ws_sid_text)?;
    let tmp_sid = parse_sid(&tmp_sid_text)?;
    grant_access(&ws_sid_text, cwd)?;
    grant_access(&tmp_sid_text, &sandbox_tmp)?;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let script_path = cwd.join(format!(".moduhelm-sandbox-{id}.ps1"));
    // CreateProcessW with a container startup sometimes leaves PowerShell's
    // provider location at C:\. Set it explicitly inside the script, and force
    // UTF-8 redirected output so Chinese paths/errors are not lossy ANSI text.
    let cwd_literal = cwd.to_string_lossy().replace('\'', "''");
    let tmp_literal = sandbox_tmp.to_string_lossy().replace('\'', "''");
    let preamble = format!(
        "try {{ [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) }} catch {{}}\n$env:TEMP = '{}'\n$env:TMP = $env:TEMP\nSet-Location -LiteralPath '{}'\n",
        tmp_literal, cwd_literal
    );
    fs::write(&script_path, format!("\u{feff}{}{}", preamble, command_text)).context("无法写沙箱脚本")?;
    let exe = std::env::var_os("WINDIR")
        .map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
        .join("System32").join("WindowsPowerShell").join("v1.0").join("powershell.exe");
    if !exe.is_file() { bail!("找不到 PowerShell：{}", exe.display()); }
    let temp = std::env::temp_dir();
    let stdout_path = temp.join(format!("moduhelm-sbx-{id}.out"));
    let stderr_path = temp.join(format!("moduhelm-sbx-{id}.err"));
    let stdout_f = OpenOptions::new().read(true).write(true).create_new(true).open(&stdout_path).context("无法创建沙箱 stdout")?;
    let stderr_f = OpenOptions::new().read(true).write(true).create_new(true).open(&stderr_path).context("无法创建沙箱 stderr")?;
    let stdin_f = OpenOptions::new().read(true).write(true).open("NUL").context("无法打开 NUL")?;
    for f in [&stdout_f, &stderr_f, &stdin_f] {
        unsafe { SetHandleInformation(f.as_raw_handle() as _, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT); }
    }
    // Quote the script path for PowerShell -File. Paths produced above live in
    // cwd and may contain spaces; Windows argv quoting uses \" escapes.
    let script_arg = script_path.to_string_lossy().replace('"', "\\\"");
    let cmdline = format!("\"{}\" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"{}\"", exe.display(), script_arg);
    let mut cmd_w = wide(&cmdline);
    let exe_w = wide(&exe.to_string_lossy());
    let cwd_w = wide(&cwd.to_string_lossy());

    // Create a WRITE_RESTRICTED copy of the caller's primary token. Reads stay
    // normal-user readable (so system binaries work); writes must additionally
    // match an ACE for this capability SID. Only the workspace and the dedicated
    // sandbox temp directory carry that ACE. No network capability is altered:
    // this is a write/ACL boundary, and the result reports network as not isolated.
    let mut primary_token = null_mut();
    let ok = unsafe { OpenProcessToken(GetCurrentProcess(), windows_sys::Win32::Security::TOKEN_ALL_ACCESS, &mut primary_token) };
    if ok == 0 { bail!("OpenProcessToken 失败（{}）", unsafe { GetLastError() }); }
    // DSH's proven WRITE_RESTRICTED list keeps the logon SID and Everyone SID
    // (early DLL init / CNG need them) plus the workspace capability SID.
    // Missing these two makes CreateRestrictedToken fail with 87 or PowerShell
    // die during startup.
    let mut need = 0u32;
    unsafe { GetTokenInformation(primary_token, TokenGroups, null_mut(), 0, &mut need); }
    if need == 0 { bail!("GetTokenInformation(TokenGroups size) 失败（{}）", unsafe { GetLastError() }); }
    let mut groups_buf = vec![0u64; (need as usize + 7) / 8];
    let ok = unsafe { GetTokenInformation(primary_token, TokenGroups, groups_buf.as_mut_ptr() as _, need, &mut need) };
    if ok == 0 { bail!("GetTokenInformation(TokenGroups) 失败（{}）", unsafe { GetLastError() }); }
    let group_count = unsafe { *(groups_buf.as_ptr() as *const u32) } as usize;
    let mut logon_ptr: PSID = null_mut();
    for idx in 0..group_count.min(256) {
        let base = groups_buf.as_ptr() as *const u8;
        let ptr = unsafe { *(base.add(8 + idx * 16) as *const *mut c_void) } as PSID;
        let attrs = unsafe { *(base.add(8 + idx * 16 + 8) as *const u32) };
        if attrs & 0xC000_0000 != 0 { logon_ptr = ptr; break; }
    }
    if logon_ptr.is_null() { bail!("当前进程令牌没有 logon SID，无法创建写入受限令牌"); }
    let mut world_buf = vec![0u64; 9];
    let mut world_size = 68u32;
    let ok = unsafe { CreateWellKnownSid(WinWorldSid, null_mut(), world_buf.as_mut_ptr() as _, &mut world_size) };
    if ok == 0 { bail!("CreateWellKnownSid(World) 失败（{}）", unsafe { GetLastError() }); }
    let restricted_sids = [
        SID_AND_ATTRIBUTES { Sid: logon_ptr, Attributes: 0 },
        SID_AND_ATTRIBUTES { Sid: world_buf.as_mut_ptr() as PSID, Attributes: 0 },
        SID_AND_ATTRIBUTES { Sid: ws_sid.ptr, Attributes: 0 },
        SID_AND_ATTRIBUTES { Sid: tmp_sid.ptr, Attributes: 0 },
    ];
    let mut restricted_token = null_mut();
    let ok = unsafe {
        CreateRestrictedToken(
            primary_token, WRITE_RESTRICTED | DISABLE_MAX_PRIVILEGE,
            0, null(), 0, null(), restricted_sids.len() as u32, restricted_sids.as_ptr(), &mut restricted_token,
        )
    };
    unsafe { CloseHandle(primary_token); }
    if ok == 0 { bail!("CreateRestrictedToken(WRITE_RESTRICTED) 失败（{}）", unsafe { GetLastError() }); }
    if let Err(e) = set_default_dacl_grant(restricted_token, tmp_sid.ptr) {
        unsafe { CloseHandle(restricted_token); }
        return Err(e);
    }

    let mut si: STARTUPINFOW = unsafe { zeroed() };
    si.cb = size_of::<STARTUPINFOW>() as u32;
    si.dwFlags = STARTF_USESTDHANDLES;
    si.hStdInput = stdin_f.as_raw_handle() as _;
    si.hStdOutput = stdout_f.as_raw_handle() as _;
    si.hStdError = stderr_f.as_raw_handle() as _;
    let mut pi: PROCESS_INFORMATION = unsafe { zeroed() };
    let flags = CREATE_NO_WINDOW | CREATE_SUSPENDED;
    let ok = unsafe {
        CreateProcessAsUserW(
            restricted_token, exe_w.as_ptr(), cmd_w.as_mut_ptr(), null(), null(), 1, flags, null(),
            cwd_w.as_ptr(), &si, &mut pi,
        )
    };
    unsafe { CloseHandle(restricted_token); }
    if ok == 0 {
        bail!("CreateProcessAsUserW(WRITE_RESTRICTED) 失败（{}）", unsafe { GetLastError() });
    }
    drop(stdout_f); drop(stderr_f); drop(stdin_f);
    let job = unsafe { CreateJobObjectW(null(), null()) };
    if job.is_null() {
        unsafe { TerminateProcess(pi.hProcess, 1); CloseHandle(pi.hThread); CloseHandle(pi.hProcess); }
        bail!("CreateJobObjectW 失败（{}）", unsafe { GetLastError() });
    }
    let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { zeroed() };
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    let ok = unsafe {
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits as *const _ as *const c_void, size_of_val(&limits) as u32)
    };
    if ok == 0 {
        unsafe { TerminateProcess(pi.hProcess, 1); CloseHandle(pi.hThread); CloseHandle(job); CloseHandle(pi.hProcess); }
        bail!("SetInformationJobObject 失败（{}）", unsafe { GetLastError() });
    }
    let ok = unsafe { AssignProcessToJobObject(job, pi.hProcess) };
    if ok == 0 {
        unsafe { TerminateProcess(pi.hProcess, 1); CloseHandle(pi.hThread); CloseHandle(job); CloseHandle(pi.hProcess); }
        bail!("AssignProcessToJobObject 失败（{}）", unsafe { GetLastError() });
    }
    unsafe { ResumeThread(pi.hThread); CloseHandle(pi.hThread); }
    Ok(SandboxProcess { process: pi.hProcess, job, stdout_path, stderr_path, script_path, exited: None })
}
