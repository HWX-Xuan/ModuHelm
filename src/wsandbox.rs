//! Windows write-boundary terminal sandbox (v0.4.2).
//!
//! Commands run under a WRITE_RESTRICTED token whose restricting SID list is
//! [logon SID, Everyone, workspace capability SID, private temp SID]. The
//! capability SIDs carry inheritable ACEs on authorized roots and
//! the private sandbox temp directory, so writes outside are really denied by
//! Windows. Low IL protects explicitly labelled secrets. Other reads and network are
//! NOT isolated (the output metadata says `network: not-isolated`); no claim
//! of AppContainer isolation is made.
#![cfg(windows)]

use anyhow::{bail, Context, Result};
use std::{
    ffi::{c_void, OsStr},
    fs::{self, OpenOptions},
    mem::{size_of, zeroed},
    os::windows::{ffi::OsStrExt, io::AsRawHandle},
    path::{Path, PathBuf},
    ptr::{null, null_mut},
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, GetLastError, LocalFree, SetHandleInformation, HANDLE_FLAG_INHERIT},
    Security::Authorization::{
        SetEntriesInAclW, EXPLICIT_ACCESS_W, GRANT_ACCESS, TRUSTEE_IS_SID, TRUSTEE_IS_UNKNOWN,
    },
    Security::{
        CreateRestrictedToken, CreateWellKnownSid, GetTokenInformation, SetTokenInformation,
        TokenDefaultDacl, TokenGroups, WinWorldSid, DISABLE_MAX_PRIVILEGE, PSID,
        SID_AND_ATTRIBUTES, WRITE_RESTRICTED,
    },
    System::{
        JobObjects::{
            CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
            TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        Threading::{
            CreateProcessAsUserW, CreateProcessW, GetCurrentProcess, GetExitCodeProcess,
            OpenProcessToken, ResumeThread, TerminateProcess, CREATE_NO_WINDOW, CREATE_SUSPENDED,
            PROCESS_INFORMATION, STARTF_USESTDHANDLES, STARTUPINFOW,
        },
    },
};

fn wide(s: &str) -> Vec<u16> {
    OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn fnv64(s: &str) -> u64 {
    let mut h = 1469598103934665603u64;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(1099511628211);
    }
    h
}
fn derive_write_sid(path: &str, temp: bool) -> String {
    let h = fnv64(path);
    let a = ((h & 0x3fff_ffff) % ((1u64 << 30) - 1)) + 1;
    let b = (((h >> 32) & 0x3fff_ffff) % ((1u64 << 30) - 1)) + 1;
    if temp {
        format!("S-1-4-{a}-{b}-1")
    } else {
        format!("S-1-4-{a}-{b}")
    }
}

struct AppSid {
    ptr: PSID,
}
impl Drop for AppSid {
    fn drop(&mut self) {
        unsafe {
            LocalFree(self.ptr as _);
        }
    }
}

fn parse_sid(text: &str) -> Result<AppSid> {
    let wname = wide(text);
    let mut sid: PSID = null_mut();
    let ok = unsafe {
        windows_sys::Win32::Security::Authorization::ConvertStringSidToSidW(
            wname.as_ptr(),
            &mut sid,
        )
    };
    if ok == 0 || sid.is_null() {
        bail!("ConvertStringSidToSidW({text}) 失败（{}）", unsafe {
            GetLastError()
        });
    }
    Ok(AppSid { ptr: sid })
}

/// Only application-owned directories receive write capabilities.
pub fn prepare(root: &Path) -> Result<()> {
    for (name, temp) in [("workspace", false), ("sandbox-tmp", true)] {
        let path = root.join(name);
        let cap = derive_write_sid(&path.to_string_lossy(), temp);
        crate::security::low_dir(&path, &cap).with_context(|| format!("初始化受限目录 {name}"))?;
    }
    Ok(())
}

fn lower(token: *mut c_void) -> Result<()> {
    use windows_sys::Win32::Security::{
        EqualSid, GetLengthSid, TokenIntegrityLevel, TOKEN_MANDATORY_LABEL,
    };
    let low = parse_sid("S-1-16-4096")?;
    let label = TOKEN_MANDATORY_LABEL {
        Label: SID_AND_ATTRIBUTES {
            Sid: low.ptr,
            Attributes: 0x20,
        },
    };
    unsafe {
        if SetTokenInformation(
            token,
            TokenIntegrityLevel,
            &label as *const _ as _,
            size_of::<TOKEN_MANDATORY_LABEL>() as u32 + GetLengthSid(low.ptr),
        ) == 0
        {
            bail!("无法降低进程完整性 {}", GetLastError())
        }
        let mut container = 0u32;
        let mut size = 0u32;
        if GetTokenInformation(
            token,
            windows_sys::Win32::Security::TokenIsAppContainer,
            (&mut container as *mut u32).cast(),
            4,
            &mut size,
        ) == 0
            || container != 0
        {
            bail!("无法确认受限进程的 AppContainer 状态")
        }
        let mut info = [0usize; 64];
        let mut n = 0;
        if GetTokenInformation(
            token,
            TokenIntegrityLevel,
            info.as_mut_ptr().cast(),
            std::mem::size_of_val(&info) as u32,
            &mut n,
        ) == 0
            || EqualSid(
                (*(info.as_ptr() as *const TOKEN_MANDATORY_LABEL)).Label.Sid,
                low.ptr,
            ) == 0
        {
            bail!("低完整性令牌复核失败")
        }
    }
    Ok(())
}

/// Host policy only. UI limits do not constrain the AppInfo service.
pub fn elevation_guard() -> &'static str {
    use windows_sys::Win32::System::Registry::*;
    fn policy(name: &str) -> Option<u32> {
        let mut value = 0u32;
        let mut size = 4;
        let ok = unsafe {
            RegGetValueW(
                HKEY_LOCAL_MACHINE,
                wide(r"SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System").as_ptr(),
                wide(name).as_ptr(),
                RRF_RT_REG_DWORD | RRF_SUBKEY_WOW6464KEY,
                null_mut(),
                (&mut value as *mut u32).cast(),
                &mut size,
            )
        };
        (ok == 0 && size == 4).then_some(value)
    }
    match (policy("EnableLUA"), policy("ConsentPromptBehaviorAdmin")) {
        (Some(0), _) => "os-uac-disabled",
        (Some(1), Some(0)) => "os-uac-silent",
        (Some(1), Some(1..=5)) => "os-uac-policy",
        _ => "unknown",
    }
}

fn environment(tmp: &Path) -> Vec<u16> {
    let mut block = Vec::new();
    for k in [
        "COMSPEC",
        "NUMBER_OF_PROCESSORS",
        "OS",
        "PATH",
        "PATHEXT",
        "PROCESSOR_ARCHITECTURE",
        "PROGRAMDATA",
        "PROGRAMFILES",
        "SYSTEMDRIVE",
        "SYSTEMROOT",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "WINDIR",
    ] {
        let v = if matches!(k, "TMP" | "TEMP" | "USERPROFILE") {
            tmp.as_os_str().to_owned()
        } else if let Some(v) = std::env::var_os(k) {
            v
        } else {
            continue;
        };
        block.extend(format!("{k}=").encode_utf16());
        block.extend(v.encode_wide());
        block.push(0);
    }
    block.push(0);
    block
}

struct Handles(Vec<usize>);
impl Drop for Handles {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::System::Threading::DeleteProcThreadAttributeList(
                self.0.as_mut_ptr().cast(),
            )
        }
    }
}
fn handles(list: &[*mut c_void; 3]) -> Result<Handles> {
    use windows_sys::Win32::System::Threading::*;
    unsafe {
        let mut len = 0;
        InitializeProcThreadAttributeList(null_mut(), 1, 0, &mut len);
        let mut buf = vec![0usize; len.div_ceil(size_of::<usize>())];
        if len == 0
            || InitializeProcThreadAttributeList(buf.as_mut_ptr().cast(), 1, 0, &mut len) == 0
        {
            bail!("句柄列表初始化失败")
        }
        let mut attr = Handles(buf);
        if UpdateProcThreadAttribute(
            attr.0.as_mut_ptr().cast(),
            0,
            PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize,
            list.as_ptr().cast(),
            std::mem::size_of_val(list),
            null_mut(),
            null(),
        ) == 0
        {
            bail!("句柄白名单失败")
        }
        Ok(attr)
    }
}

fn set_default_dacl_grant(token: windows_sys::Win32::Foundation::HANDLE, sid: PSID) -> Result<()> {
    // New objects created by the restricted token (CNG shared memory, pipes,
    // child processes) use the token's default DACL. Add the same restricting
    // SID there so pass-2 write checks succeed; creation outside granted trees
    // is still gated by the parent object's DACL.
    let mut needed = 0u32;
    unsafe {
        GetTokenInformation(token, TokenDefaultDacl, null_mut(), 0, &mut needed);
    }
    if needed == 0 {
        bail!(
            "GetTokenInformation(TokenDefaultDacl size) 失败（{}）",
            unsafe { GetLastError() }
        );
    }
    let mut buf = vec![0u8; needed as usize];
    let ok = unsafe {
        GetTokenInformation(
            token,
            TokenDefaultDacl,
            buf.as_mut_ptr() as _,
            needed,
            &mut needed,
        )
    };
    if ok == 0 {
        bail!("GetTokenInformation(TokenDefaultDacl) 失败（{}）", unsafe {
            GetLastError()
        });
    }
    let old_acl = unsafe { *(buf.as_ptr() as *const *mut windows_sys::Win32::Security::ACL) };
    if old_acl.is_null() {
        bail!("受限令牌没有可扩展的 DefaultDacl");
    }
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
    if rc != 0 {
        bail!("SetEntriesInAclW(TokenDefaultDacl) 失败（{rc}）");
    }
    let new_ptr = new_acl;
    let ok = unsafe {
        SetTokenInformation(
            token,
            TokenDefaultDacl,
            &new_ptr as *const _ as *const c_void,
            size_of::<*mut windows_sys::Win32::Security::ACL>() as u32,
        )
    };
    let err = unsafe { GetLastError() };
    unsafe {
        LocalFree(new_acl as _);
    }
    if ok == 0 {
        bail!("SetTokenInformation(TokenDefaultDacl) 失败（{err}）");
    }
    Ok(())
}

pub struct SandboxOutput {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
    pub denied: bool,
    pub sandbox: &'static str,
    pub network: &'static str,
}

pub struct SandboxProcess {
    process: windows_sys::Win32::Foundation::HANDLE,
    job: windows_sys::Win32::Foundation::HANDLE,
    stdout_path: PathBuf,
    stderr_path: PathBuf,
    _files: LaunchFiles,
    _roots: Vec<RootGrant>,
    marker: String,
    restricted: bool,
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
            unsafe {
                CloseHandle(self.process);
                CloseHandle(self.job);
            }
        }
    }
}

impl SandboxProcess {
    pub fn poll_exit(&mut self) -> Option<u32> {
        if let Some(c) = self.exited {
            return Some(c);
        }
        let mut code = 0u32;
        let ok = unsafe { GetExitCodeProcess(self.process, &mut code) };
        if ok != 0 && code != 259 {
            self.exited = Some(code);
            return Some(code);
        }
        None
    }
    pub fn terminate(&mut self) {
        unsafe {
            TerminateJobObject(self.job, 1);
        }
    }
    pub fn collect(mut self, timed_out: bool, _cancelled: bool) -> SandboxOutput {
        if self.exited.is_none() {
            // Let the termination settle briefly; then read whatever was flushed.
            for _ in 0..30 {
                if self.poll_exit().is_some() {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
        }
        let exit = self.exited.unwrap_or(1) as i32;
        let stdout = fs::read(&self.stdout_path)
            .map(|b| String::from_utf8_lossy(&b).to_string())
            .unwrap_or_default();
        let stderr = fs::read(&self.stderr_path)
            .map(|b| String::from_utf8_lossy(&b).to_string())
            .unwrap_or_default();
        let denied = self.restricted && stderr.lines().any(|line| line == self.marker);
        let stderr = stderr.replace(&self.marker, "");
        SandboxOutput {
            denied,
            exit_code: exit,
            stdout,
            stderr,
            timed_out,
            sandbox: if self.restricted {
                "restricted-token-write-acl"
            } else {
                "direct"
            },
            network: "not-isolated",
        }
    }
}

struct LaunchFiles(Vec<PathBuf>);
impl Drop for LaunchFiles {
    fn drop(&mut self) {
        for path in &self.0 {
            let _ = fs::remove_file(path);
        }
    }
}

// Structured diagnostic only. Code in the same interpreter can forge it.
fn script_body(command: &str, marker: &str) -> String {
    let wrapper = r#"
$Error.Clear()
try {
__COMMAND__
$mhOk=$?
} catch {
$mhOk=$false
[Console]::Error.WriteLine($_.ToString())
}
if (-not $mhOk) {
  $mhError=$Error[0]
  $mhCause=$mhError.Exception
  $mhDenied=($mhError.CategoryInfo.Category -eq 'PermissionDenied')
  while ($null -ne $mhCause) {
    if ($mhCause -is [System.UnauthorizedAccessException] -or $mhCause.HResult -eq -2147024891) { $mhDenied=$true }
    $mhCause=$mhCause.InnerException
  }
  if ($mhDenied) { [Console]::Error.WriteLine([Environment]::NewLine + '__MARKER__') }
  if ($LASTEXITCODE) {exit $LASTEXITCODE}
  exit 1
}
"#;
    wrapper
        .replace("__MARKER__", marker)
        .replace("__COMMAND__", command)
}

pub fn spawn(
    command_text: &str,
    cwd: &Path,
    root: &Path,
    restricted: bool,
    roots: &[PathBuf],
) -> Result<SandboxProcess> {
    launch(command_text, cwd, root, restricted, None, roots)
}
type Pipes = (std::io::PipeWriter, std::io::PipeReader);
pub fn stdio(script: &str, root: &Path) -> Result<(SandboxProcess, Pipes)> {
    use std::os::windows::io::OwnedHandle;
    let (cin, input) = std::io::pipe()?;
    let (output, cout) = std::io::pipe()?;
    let child = launch(
        script,
        &root.join("sandbox-tmp"),
        root,
        true,
        Some((
            fs::File::from(OwnedHandle::from(cin)),
            fs::File::from(OwnedHandle::from(cout)),
        )),
        &[],
    )?;
    Ok((child, (input, output)))
}
fn launch(
    command_text: &str,
    cwd: &Path,
    root: &Path,
    restricted: bool,
    pipes: Option<(fs::File, fs::File)>,
    roots: &[PathBuf],
) -> Result<SandboxProcess> {
    if !cwd.is_dir() {
        bail!("工作目录不存在");
    }
    let sandbox_tmp = root.join(if restricted {
        "sandbox-tmp"
    } else {
        "direct-tmp"
    });
    let _tmp_guard = crate::security::pin_directory(&sandbox_tmp)?;
    let _direct_guard = crate::security::pin_directory(&root.join("direct-tmp"))?;
    let own = root.join("workspace");
    let mut grants = Vec::new();
    let mut local = false;
    if restricted {
        let own_c = own.canonicalize()?;
        let root_c = root.canonicalize()?;
        for dir in roots {
            let Ok(dir_c) = dir.canonicalize() else {
                continue;
            };
            if dir_c == own_c {
                local = true;
                continue;
            }
            // Never grant write ACLs to ModuHelm's own data root or its ancestor directories
            // (e.g. C:\Users\<name>), and never fail launching a workspace terminal simply
            // because an extra read-only / system-protected root lacks WRITE_DAC.
            if dir_c == root_c || root_c.starts_with(&dir_c) {
                continue;
            }
            if let Ok(grant) = RootGrant::new(dir) {
                grants.push(grant);
            }
        }
    }
    let ws_sid_text = derive_write_sid(&own.to_string_lossy(), false);
    let tmp_sid_text = derive_write_sid(&sandbox_tmp.to_string_lossy(), true);
    let ws_sid = parse_sid(&ws_sid_text)?;
    let tmp_sid = parse_sid(&tmp_sid_text)?;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let script_path = sandbox_tmp.join(format!(".moduhelm-sandbox-{id}.ps1"));
    let marker = format!("MODUHELM:PERMISSION_DENIED:{id}");
    let mut files = LaunchFiles(vec![script_path.clone()]);
    if pipes.is_none() {
        // CreateProcessW with a container startup sometimes leaves PowerShell's
        // provider location at C:\. Set it explicitly inside the script, and force
        // UTF-8 redirected output so Chinese paths/errors are not lossy ANSI text.
        let cwd_literal = cwd.to_string_lossy().replace('\'', "''");
        let tmp_literal = sandbox_tmp.to_string_lossy().replace('\'', "''");
        let preamble = format!(
        "try {{ [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) }} catch {{}}\n$env:TEMP = '{}'\n$env:TMP = $env:TEMP\nSet-Location -LiteralPath '{}'\n",
        tmp_literal, cwd_literal
    );
        use std::io::Write;
        let mut script = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&script_path)?;
        write!(
            script,
            "\u{feff}{}{}",
            preamble,
            script_body(command_text, &marker)
        )
        .context("无法写沙箱脚本")?;
        drop(script);
    }
    let exe = std::env::var_os("WINDIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
        .join("System32")
        .join("WindowsPowerShell")
        .join("v1.0")
        .join("powershell.exe");
    if !exe.is_file() {
        bail!("找不到 PowerShell：{}", exe.display());
    }
    let temp = root.join("direct-tmp");
    let stdout_path = temp.join(format!("moduhelm-sbx-{id}.out"));
    let stderr_path = temp.join(format!("moduhelm-sbx-{id}.err"));
    files.0.extend([stdout_path.clone(), stderr_path.clone()]);
    let (stdin_f, stdout_f, stderr_f, cmdline) = if let Some((input, output)) = pipes {
        use base64::Engine;
        let code = base64::engine::general_purpose::STANDARD.encode(
            command_text
                .encode_utf16()
                .flat_map(u16::to_le_bytes)
                .collect::<Vec<_>>(),
        );
        let line = format!(
            "\"{}\" -NoLogo -NoProfile -NonInteractive -EncodedCommand {}",
            exe.display(),
            code
        );
        if line.len() > 32000 {
            bail!("工具入口过长")
        }
        (
            input,
            output,
            OpenOptions::new().write(true).open("NUL")?,
            line,
        )
    } else {
        let stdout_f = OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .open(&stdout_path)
            .context("无法创建沙箱 stdout")?;
        let stderr_f = OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .open(&stderr_path)
            .context("无法创建沙箱 stderr")?;
        let stdin_f = OpenOptions::new()
            .read(true)
            .write(true)
            .open("NUL")
            .context("无法打开 NUL")?;
        // Quote the script path for PowerShell -File. Paths produced above live in
        // cwd and may contain spaces; Windows argv quoting uses \" escapes.
        let script_arg = script_path.to_string_lossy().replace('"', "\\\"");
        let cmdline = format!(
            "\"{}\" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"{}\"",
            exe.display(),
            script_arg
        );
        (stdin_f, stdout_f, stderr_f, cmdline)
    };
    for f in [&stdout_f, &stderr_f, &stdin_f] {
        unsafe {
            SetHandleInformation(
                f.as_raw_handle() as _,
                HANDLE_FLAG_INHERIT,
                HANDLE_FLAG_INHERIT,
            );
        }
    }
    let mut cmd_w = wide(&cmdline);
    let exe_w = wide(&exe.to_string_lossy());
    let cwd_w = wide(&cwd.to_string_lossy());

    use windows_sys::Win32::System::Threading::{
        CREATE_UNICODE_ENVIRONMENT, EXTENDED_STARTUPINFO_PRESENT, STARTUPINFOEXW,
    };
    let stdio = [
        stdin_f.as_raw_handle(),
        stdout_f.as_raw_handle(),
        stderr_f.as_raw_handle(),
    ];
    let mut allow = handles(&stdio)?;
    let env = environment(&sandbox_tmp);
    let restricted_token = if restricted {
        // Create a WRITE_RESTRICTED copy of the caller's primary token. Reads stay
        // normal-user readable (so system binaries work); writes must additionally
        // match an ACE for this capability SID. Only the workspace and the dedicated
        // sandbox temp directory carry that ACE. No network capability is altered:
        // this is a write/ACL boundary, and the result reports network as not isolated.
        let mut primary_token = null_mut();
        let ok = unsafe {
            OpenProcessToken(
                GetCurrentProcess(),
                windows_sys::Win32::Security::TOKEN_ALL_ACCESS,
                &mut primary_token,
            )
        };
        if ok == 0 {
            bail!("OpenProcessToken 失败（{}）", unsafe { GetLastError() });
        }
        // DSH's proven WRITE_RESTRICTED list keeps the logon SID and Everyone SID
        // (early DLL init / CNG need them) plus the workspace capability SID.
        // Missing these two makes CreateRestrictedToken fail with 87 or PowerShell
        // die during startup.
        let mut need = 0u32;
        unsafe {
            GetTokenInformation(primary_token, TokenGroups, null_mut(), 0, &mut need);
        }
        if need == 0 {
            bail!("GetTokenInformation(TokenGroups size) 失败（{}）", unsafe {
                GetLastError()
            });
        }
        let mut groups_buf = vec![0u64; (need as usize + 7) / 8];
        let ok = unsafe {
            GetTokenInformation(
                primary_token,
                TokenGroups,
                groups_buf.as_mut_ptr() as _,
                need,
                &mut need,
            )
        };
        if ok == 0 {
            bail!("GetTokenInformation(TokenGroups) 失败（{}）", unsafe {
                GetLastError()
            });
        }
        let group_count = unsafe { *(groups_buf.as_ptr() as *const u32) } as usize;
        let mut logon_ptr: PSID = null_mut();
        for idx in 0..group_count.min(256) {
            let base = groups_buf.as_ptr() as *const u8;
            let ptr = unsafe { *(base.add(8 + idx * 16) as *const *mut c_void) } as PSID;
            let attrs = unsafe { *(base.add(8 + idx * 16 + 8) as *const u32) };
            if attrs & 0xC000_0000 != 0 {
                logon_ptr = ptr;
                break;
            }
        }
        if logon_ptr.is_null() {
            bail!("当前进程令牌没有 logon SID，无法创建写入受限令牌");
        }
        let mut world_buf = vec![0u64; 9];
        let mut world_size = 68u32;
        let ok = unsafe {
            CreateWellKnownSid(
                WinWorldSid,
                null_mut(),
                world_buf.as_mut_ptr() as _,
                &mut world_size,
            )
        };
        if ok == 0 {
            bail!("CreateWellKnownSid(World) 失败（{}）", unsafe {
                GetLastError()
            });
        }
        let mut restricted_sids = vec![
            SID_AND_ATTRIBUTES {
                Sid: logon_ptr,
                Attributes: 0,
            },
            SID_AND_ATTRIBUTES {
                Sid: world_buf.as_mut_ptr() as PSID,
                Attributes: 0,
            },
            SID_AND_ATTRIBUTES {
                Sid: if local { ws_sid.ptr } else { tmp_sid.ptr },
                Attributes: 0,
            },
            SID_AND_ATTRIBUTES {
                Sid: tmp_sid.ptr,
                Attributes: 0,
            },
        ];
        restricted_sids.extend(grants.iter().map(|g| SID_AND_ATTRIBUTES {
            Sid: g.sid.ptr,
            Attributes: 0,
        }));
        let mut restricted_token = null_mut();
        let ok = unsafe {
            CreateRestrictedToken(
                primary_token,
                WRITE_RESTRICTED | DISABLE_MAX_PRIVILEGE,
                0,
                null(),
                0,
                null(),
                restricted_sids.len() as u32,
                restricted_sids.as_ptr(),
                &mut restricted_token,
            )
        };
        unsafe {
            CloseHandle(primary_token);
        }
        if ok == 0 {
            bail!(
                "CreateRestrictedToken(WRITE_RESTRICTED) 失败（{}）",
                unsafe { GetLastError() }
            );
        }
        if let Err(e) = lower(restricted_token)
            .and_then(|_| set_default_dacl_grant(restricted_token, tmp_sid.ptr))
        {
            unsafe {
                CloseHandle(restricted_token);
            }
            return Err(e);
        }

        restricted_token
    } else {
        null_mut()
    };
    let mut extended: STARTUPINFOEXW = unsafe { zeroed() };
    extended.lpAttributeList = allow.0.as_mut_ptr().cast();
    let si: &mut STARTUPINFOW = &mut extended.StartupInfo;
    si.cb = size_of::<STARTUPINFOEXW>() as u32;
    si.dwFlags = STARTF_USESTDHANDLES;
    si.hStdInput = stdin_f.as_raw_handle() as _;
    si.hStdOutput = stdout_f.as_raw_handle() as _;
    si.hStdError = stderr_f.as_raw_handle() as _;
    let mut pi: PROCESS_INFORMATION = unsafe { zeroed() };
    let flags = CREATE_NO_WINDOW | CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT;
    let ok = unsafe {
        if restricted {
            CreateProcessAsUserW(
                restricted_token,
                exe_w.as_ptr(),
                cmd_w.as_mut_ptr(),
                null(),
                null(),
                1,
                flags | CREATE_UNICODE_ENVIRONMENT,
                env.as_ptr().cast(),
                cwd_w.as_ptr(),
                si,
                &mut pi,
            )
        } else {
            CreateProcessW(
                exe_w.as_ptr(),
                cmd_w.as_mut_ptr(),
                null(),
                null(),
                1,
                flags,
                null(),
                cwd_w.as_ptr(),
                si,
                &mut pi,
            )
        }
    };
    let err = unsafe { GetLastError() };
    if restricted {
        unsafe {
            CloseHandle(restricted_token);
        }
    }
    if ok == 0 {
        bail!("启动 PowerShell 失败（{err}）");
    }
    drop(stdout_f);
    drop(stderr_f);
    drop(stdin_f);
    let job = unsafe { CreateJobObjectW(null(), null()) };
    if job.is_null() {
        unsafe {
            TerminateProcess(pi.hProcess, 1);
            CloseHandle(pi.hThread);
            CloseHandle(pi.hProcess);
        }
        bail!("CreateJobObjectW 失败（{}）", unsafe { GetLastError() });
    }
    let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { zeroed() };
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    let ok = unsafe {
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &limits as *const _ as *const c_void,
            size_of_val(&limits) as u32,
        )
    };
    if ok == 0 {
        unsafe {
            TerminateProcess(pi.hProcess, 1);
            CloseHandle(pi.hThread);
            CloseHandle(job);
            CloseHandle(pi.hProcess);
        }
        bail!("SetInformationJobObject 失败（{}）", unsafe {
            GetLastError()
        });
    }
    // Apply before resuming. Direct / approved processes keep normal UI access.
    let ok = unsafe {
        use windows_sys::Win32::System::JobObjects::*;
        let ui = JOBOBJECT_BASIC_UI_RESTRICTIONS {
            UIRestrictionsClass: JOB_OBJECT_UILIMIT_DESKTOP
                | JOB_OBJECT_UILIMIT_HANDLES
                | JOB_OBJECT_UILIMIT_READCLIPBOARD
                | JOB_OBJECT_UILIMIT_WRITECLIPBOARD
                | JOB_OBJECT_UILIMIT_EXITWINDOWS
                | JOB_OBJECT_UILIMIT_DISPLAYSETTINGS
                | JOB_OBJECT_UILIMIT_SYSTEMPARAMETERS,
        };
        if restricted
            && SetInformationJobObject(
                job,
                JobObjectBasicUIRestrictions,
                (&ui as *const JOBOBJECT_BASIC_UI_RESTRICTIONS).cast(),
                size_of_val(&ui) as u32,
            ) == 0
        {
            0
        } else {
            AssignProcessToJobObject(job, pi.hProcess)
        }
    };
    if ok == 0 {
        let err = unsafe { GetLastError() };
        unsafe {
            TerminateProcess(pi.hProcess, 1);
            CloseHandle(pi.hThread);
            CloseHandle(job);
            CloseHandle(pi.hProcess);
        }
        bail!("设置或加入终端作业失败（{err}）");
    }
    unsafe {
        if ResumeThread(pi.hThread) == u32::MAX {
            TerminateJobObject(job, 1);
            CloseHandle(pi.hThread);
            CloseHandle(pi.hProcess);
            CloseHandle(job);
            bail!("恢复终端进程失败");
        }
        CloseHandle(pi.hThread);
    }
    Ok(SandboxProcess {
        process: pi.hProcess,
        job,
        stdout_path,
        stderr_path,
        _files: files,
        _roots: grants,
        marker,
        restricted,
        exited: None,
    })
}

// Never replace a user's DACL or lower a project's mandatory integrity label.
// Each process gets fresh SIDs. Revoke just those ACEs, even during unwind.
struct RootGrant {
    file: fs::File,
    sid: AppSid,
}
impl RootGrant {
    fn new(path: &Path) -> Result<Self> {
        use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
        use windows_sys::Win32::Storage::FileSystem::*;
        if path.parent().is_none() {
            bail!("不支持为卷根添加沙箱权限")
        }
        let file = OpenOptions::new()
            .access_mode(READ_CONTROL | WRITE_DAC)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)?;
        let m = file.metadata()?;
        if !m.is_dir() || m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            bail!("工作区目录身份变化")
        }
        let sid = parse_sid(&derive_write_sid(&uuid::Uuid::new_v4().to_string(), false))?;
        let grant = Self { file, sid };
        grant.change(true)?;
        Ok(grant)
    }
    fn change(&self, add: bool) -> Result<()> {
        use windows_sys::Win32::Security::{
            Authorization::{GetSecurityInfo, SetSecurityInfo, REVOKE_ACCESS, SE_FILE_OBJECT},
            DACL_SECURITY_INFORMATION, SUB_CONTAINERS_AND_OBJECTS_INHERIT,
        };
        static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = LOCK.lock().unwrap();
        unsafe {
            let h = self.file.as_raw_handle();
            let mut sd = null_mut();
            let mut acl = null_mut();
            let rc = GetSecurityInfo(
                h,
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION,
                null_mut(),
                null_mut(),
                &mut acl,
                null_mut(),
                &mut sd,
            );
            if rc != 0 {
                bail!("读取工作区权限失败 {rc}")
            }
            if acl.is_null() {
                LocalFree(sd);
                bail!("不支持空 DACL")
            }
            let mut entry: EXPLICIT_ACCESS_W = zeroed();
            entry.grfAccessPermissions = 0x1301bf;
            entry.grfAccessMode = if add { GRANT_ACCESS } else { REVOKE_ACCESS };
            entry.grfInheritance = SUB_CONTAINERS_AND_OBJECTS_INHERIT;
            entry.Trustee.TrusteeForm = TRUSTEE_IS_SID;
            entry.Trustee.TrusteeType = TRUSTEE_IS_UNKNOWN;
            entry.Trustee.ptstrName = self.sid.ptr.cast();
            let mut new_acl = null_mut();
            let rc = SetEntriesInAclW(1, &entry, acl, &mut new_acl);
            LocalFree(sd);
            if rc != 0 {
                bail!("合并能力权限失败 {rc}")
            }
            let rc = SetSecurityInfo(
                h,
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION,
                null_mut(),
                null_mut(),
                new_acl,
                null_mut(),
            );
            LocalFree(new_acl.cast());
            if rc != 0 {
                bail!("写入能力权限失败 {rc}")
            }
        }
        Ok(())
    }
}
impl Drop for RootGrant {
    fn drop(&mut self) {
        if let Err(e) = self.change(false) {
            eprintln!("revoke sandbox capability: {e}")
        }
    }
}
