use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveAppInfo {
    pub process_name: String,
    pub window_title: String,
    pub category: String,
}

fn classify_app(process_name: &str, window_title: &str) -> &'static str {
    let hay = format!("{} {}", process_name, window_title).to_lowercase();

    let coding_tokens = [
        "code", "vscode", "cursor", "zed", "intellij", "webstorm", "pycharm",
        "rustrover", "neovim", "nvim", "vim", "terminal", "iterm", "alacritty",
        "kitty", "warp", "powershell", "cmd.exe", "windowsterminal", "xcode",
    ];
    if coding_tokens.iter().any(|t| hay.contains(t)) {
        return "coding";
    }

    let design_tokens = [
        "figma", "sketch", "blender", "photoshop", "illustrator", "framer",
        "canva", "excalidraw", "affinity", "procreate", "inkscape",
    ];
    if design_tokens.iter().any(|t| hay.contains(t)) {
        return "design";
    }

    let music_tokens = [
        "spotify", "apple music", "music", "soundcloud", "vlc", "mpv",
        "netflix", "twitch", "youtube music", "tidal", "youtube",
    ];
    if music_tokens.iter().any(|t| hay.contains(t)) {
        return "listening";
    }

    "neutral"
}

fn make_info(process_name: String, window_title: String) -> ActiveAppInfo {
    let category = classify_app(&process_name, &window_title).to_string();
    ActiveAppInfo {
        process_name,
        window_title,
        category,
    }
}

/// Privacy-first foreground window polling: reads ONLY the active app name and title.
/// No screenshots, no clipboard sniffing, no keylogging.
#[cfg(target_os = "macos")]
pub fn poll_active_app() -> ActiveAppInfo {
    use std::process::Command;

    let script = r#"
tell application "System Events"
  set frontApp to first application process whose frontmost is true
  set appName to name of frontApp
  set winTitle to ""
  try
    set winTitle to name of front window of frontApp
  end try
  return appName & linefeed & winTitle
end tell
"#;

    if let Ok(output) = Command::new("osascript").arg("-e").arg(script).output() {
        if output.status.success() {
            let text = String::from_utf8_lossy(&output.stdout);
            let mut lines = text.lines();
            let app = lines.next().unwrap_or("").trim().to_string();
            let title = lines.next().unwrap_or("").trim().to_string();
            return make_info(app, title);
        }
    }

    make_info(String::new(), String::new())
}

#[cfg(target_os = "windows")]
pub fn poll_active_app() -> ActiveAppInfo {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
    };

    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return make_info(String::new(), String::new());
        }

        let mut title_buf = [0u16; 512];
        let title_len = GetWindowTextW(hwnd, title_buf.as_mut_ptr(), title_buf.len() as i32);
        let title = if title_len > 0 {
            OsString::from_wide(&title_buf[..title_len as usize])
                .to_string_lossy()
                .to_string()
        } else {
            String::new()
        };

        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        let mut process_name = String::new();
        if pid != 0 {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if !handle.is_null() {
                let mut path_buf = [0u16; 512];
                let mut path_len = path_buf.len() as u32;
                if QueryFullProcessImageNameW(handle, 0, path_buf.as_mut_ptr(), &mut path_len) != 0 {
                    let full = OsString::from_wide(&path_buf[..path_len as usize])
                        .to_string_lossy()
                        .to_string();
                    process_name = full
                        .rsplit(['\\', '/'])
                        .next()
                        .unwrap_or("")
                        .to_string();
                }
                CloseHandle(handle);
            }
        }

        make_info(process_name, title)
    }
}

#[cfg(target_os = "linux")]
pub fn poll_active_app() -> ActiveAppInfo {
    use std::process::Command;

    let title = Command::new("xdotool")
        .args(["getactivewindow", "getwindowname"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();

    let process_name = Command::new("xdotool")
        .args(["getactivewindow", "getwindowpid"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<u32>().ok())
        .and_then(|pid| std::fs::read_to_string(format!("/proc/{}/comm", pid)).ok())
        .map(|s| s.trim().to_string())
        .unwrap_or_default();

    make_info(process_name, title)
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
pub fn poll_active_app() -> ActiveAppInfo {
    make_info(String::new(), String::new())
}
