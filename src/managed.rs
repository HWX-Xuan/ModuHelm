//! Model and media processes own a Windows job, including their descendants.
use super::*;
use tokio::process::Child;
pub struct Managed {
    pub child: Child,
    pub options: Value,
    #[cfg(windows)]
    _job: std::os::windows::io::OwnedHandle,
}
impl Managed {
    pub fn start(cmd: &mut tokio::process::Command, options: Value) -> Result<Self> {
        let child = cmd
            .kill_on_drop(true)
            .spawn()
            .context("启动失败，请检查引擎路径")?;
        #[cfg(windows)]
        let job = {
            use std::os::windows::io::{FromRawHandle, OwnedHandle};
            use windows_sys::Win32::System::JobObjects::*;
            // The handle has one owner. Closing it on cancellation also reaps
            // the Python/FFmpeg and PowerShell subprocesses of this launch.
            unsafe {
                let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if h.is_null() {
                    return Err(std::io::Error::last_os_error().into());
                }
                let job = OwnedHandle::from_raw_handle(h);
                let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                if SetInformationJobObject(
                    h,
                    JobObjectExtendedLimitInformation,
                    (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                    std::mem::size_of_val(&limits) as u32,
                ) == 0
                    || AssignProcessToJobObject(h, child.raw_handle().context("引擎已退出")?) == 0
                {
                    return Err(std::io::Error::last_os_error()).context("无法监管推理进程");
                }
                job
            }
        };
        Ok(Self {
            child,
            options,
            #[cfg(windows)]
            _job: job,
        })
    }
}
