use super::*;
use tauri::{DragDropEvent, WebviewWindow, WindowEvent};

use std::ptr::{null, null_mut};
use windows_sys::Win32::{Foundation::HWND, UI::WindowsAndMessaging::*};

pub struct MessageWindow(pub HWND);
impl MessageWindow {
    pub fn new() -> Result<Self> {
        let h = unsafe {
            CreateWindowExW(
                0,
                windows_sys::w!("STATIC"),
                null(),
                0,
                0,
                0,
                0,
                0,
                HWND_MESSAGE,
                null_mut(),
                null_mut(),
                null(),
            )
        };
        ensure!(!h.is_null(), "无法创建 Windows 消息窗口");
        Ok(Self(h))
    }
}
impl Drop for MessageWindow {
    fn drop(&mut self) {
        unsafe {
            DestroyWindow(self.0);
        }
    }
}

fn dispatch(w: &WebviewWindow, base: &str, event: &str, detail: Value) -> Result<()> {
    w.eval(format!("if(window.top===window&&location.origin==={}&&location.pathname==='/')window.dispatchEvent(new CustomEvent({},{detail_code}));",json!(base),json!(event),detail_code=json!({"detail":detail})))?;
    Ok(())
}

fn drop_payload(event: &DragDropEvent, scale: f64) -> Option<Value> {
    let (phase, paths, pos) = match event {
        DragDropEvent::Enter { paths, position } => ("enter", paths.as_slice(), Some(position)),
        DragDropEvent::Drop { paths, position } => ("drop", paths.as_slice(), Some(position)),
        DragDropEvent::Over { position } => ("over", &[][..], Some(position)),
        DragDropEvent::Leave => ("leave", &[][..], None),
        _ => return None,
    };
    let paths: Vec<_> = paths.iter().filter_map(|p| p.to_str()).collect();
    Some(
        json!({"phase":phase,"paths":paths,"position":pos.map(|p|json!({"x":p.x,"y":p.y})),"scaleFactor":scale}),
    )
}

pub fn bridge(w: &WebviewWindow, base: String) {
    let win = w.clone();
    w.on_window_event(move |event| {
        if let WindowEvent::DragDrop(e) = event {
            if let Some(detail) = drop_payload(e, win.scale_factor().unwrap_or(1.0)) {
                let _ = dispatch(&win, &base, "moduhelm-drag-drop", detail);
            }
        }
    });
}
// Use the desktop shell, without requiring a packaged app or writing AppUserModelID registry keys.
// Each in-flight notification has its own callback window and immutable session binding.
use windows_sys::Win32::UI::Shell::*;
const CALLBACK: u32 = WM_APP + 19;
const ICON_ID: u32 = 1;
unsafe extern "system" fn notification_proc(
    hwnd: HWND,
    msg: u32,
    w: usize,
    l: isize,
    _: usize,
    _: usize,
) -> isize {
    // This window is always owned by a dedicated worker, never the Tauri event thread.
    match msg {
        CALLBACK if w == ICON_ID as usize => match l as u32 {
            NIN_BALLOONUSERCLICK => PostQuitMessage(1),
            NIN_BALLOONHIDE | NIN_BALLOONTIMEOUT => PostQuitMessage(0),
            _ => {}
        },
        WM_TIMER => PostQuitMessage(0),
        _ => return DefSubclassProc(hwnd, msg, w, l),
    }
    0
}
fn callback_window() -> Result<MessageWindow> {
    let owner = MessageWindow::new()?;
    unsafe {
        ensure!(
            SetWindowSubclass(owner.0, Some(notification_proc), 1, 0) != 0,
            "注册通知回调失败"
        );
        ensure!(
            SetTimer(owner.0, 1, 180_000, None) != 0,
            "通知计时器初始化失败"
        );
    }
    Ok(owner)
}
fn clicked() -> bool {
    let mut msg = MSG::default();
    unsafe {
        loop {
            match GetMessageW(&mut msg, null_mut(), 0, 0) {
                -1 => return false,
                0 => return msg.wParam == 1,
                _ => {
                    DispatchMessageW(&msg);
                }
            }
        }
    }
}
fn copy_utf16(out: &mut [u16], text: &str) {
    let mut end = 0;
    for c in text.chars() {
        if end + c.len_utf16() >= out.len() {
            break;
        }
        end += c.encode_utf16(&mut out[end..]).len();
    }
    out[end] = 0;
}
pub fn validate_notification(r: &Value) -> Result<()> {
    for (k, limit) in [("title", 512), ("summary", 4096), ("sessionId", 256)] {
        let text = s(r, k);
        ensure!(
            !text.trim().is_empty()
                && text.len() <= limit
                && !text.contains('\0')
                && (k != "sessionId" || !text.chars().any(char::is_control)),
            "通知字段 {k} 为空、过长或包含非法字符"
        );
    }
    Ok(())
}
struct Balloon(NOTIFYICONDATAW);
impl Drop for Balloon {
    fn drop(&mut self) {
        unsafe {
            Shell_NotifyIconW(NIM_DELETE, &self.0);
        }
    }
}
fn balloon(owner: &MessageWindow, r: &Value) -> Result<Balloon> {
    let mut data = NOTIFYICONDATAW {
        cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
        hWnd: owner.0,
        uID: ICON_ID,
        uFlags: NIF_MESSAGE | NIF_ICON | NIF_TIP,
        uCallbackMessage: CALLBACK,
        hIcon: unsafe { LoadIconW(null_mut(), IDI_APPLICATION) },
        ..Default::default()
    };
    copy_utf16(&mut data.szTip, "ModuHelm 万象坞");
    ensure!(
        unsafe { Shell_NotifyIconW(NIM_ADD, &data) } != 0,
        "Windows 通知区域不可用"
    );
    let mut icon = Balloon(data);
    icon.0.uFlags = NIF_INFO;
    icon.0.dwInfoFlags = NIIF_INFO;
    copy_utf16(&mut icon.0.szInfoTitle, s(r, "title"));
    copy_utf16(&mut icon.0.szInfo, s(r, "summary"));
    ensure!(
        unsafe { Shell_NotifyIconW(NIM_MODIFY, &icon.0) } != 0,
        "Windows 拒绝了通知"
    );
    Ok(icon)
}
pub async fn notify(a: &App, r: &Value) -> Result<Value> {
    validate_notification(r)?;
    let win = a
        .window
        .lock()
        .unwrap()
        .clone()
        .context("通知需要桌面窗口")?;
    let base = a.base.clone();
    let payload = json!({"sessionId":r["sessionId"]});
    let request = json!({"title":r["title"],"summary":r["summary"]});
    static LIMIT: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(8);
    let permit = LIMIT.try_acquire().context("等待中的通知过多")?;
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<()>>();
    std::thread::Builder::new()
        .name("notification".into())
        .spawn(move || {
            let _permit = permit;
            let owner = match callback_window() {
                Ok(o) => o,
                Err(e) => {
                    let _ = tx.send(Err(e));
                    return;
                }
            };
            let _icon = match balloon(&owner, &request) {
                Ok(i) => i,
                Err(e) => {
                    let _ = tx.send(Err(e));
                    return;
                }
            };
            if tx.send(Ok(())).is_ok() && clicked() {
                reveal_window(&win);
                let _ = dispatch(&win, &base, "moduhelm-notification-click", payload);
            }
        })?;
    rx.await.context("通知线程已退出")??;
    Ok(json!({"ok":true,"accepted":true,"sessionId":r["sessionId"]}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shell_click_and_dismiss_are_distinct() {
        for (event, expected) in [
            (NIN_BALLOONUSERCLICK, true),
            (NIN_BALLOONTIMEOUT, false),
            (NIN_BALLOONHIDE, false),
        ] {
            std::thread::spawn(move || {
                let owner = callback_window().unwrap();
                assert_ne!(
                    unsafe { PostMessageW(owner.0, CALLBACK, ICON_ID as usize, event as isize) },
                    0
                );
                assert_eq!(clicked(), expected);
            })
            .join()
            .unwrap();
        }
        let mut title = [0u16; 3];
        copy_utf16(&mut title, "中😀");
        assert_eq!(title, ['中' as u16, 0, 0]);
    }
    #[test]
    fn drop_contract() {
        let data = drop_payload(
            &DragDropEvent::Drop {
                paths: vec![r"C:\a.pdf".into(), r"D:\视频.mkv".into()],
                position: tauri::PhysicalPosition::new(11., 22.),
            },
            1.5,
        )
        .unwrap();
        assert_eq!(
            data,
            json!({"phase":"drop","paths":[r"C:\a.pdf",r"D:\视频.mkv"],"position":{"x":11.,"y":22.},"scaleFactor":1.5})
        );
        assert!(drop_payload(&DragDropEvent::Leave, 1.).unwrap()["position"].is_null());
    }
}
