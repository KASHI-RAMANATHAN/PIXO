use serde::Serialize;
use std::time::Duration;
use sysinfo::System;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemVitals {
    pub cpu_percent: f32,
    pub ram_percent: f32,
    pub battery_percent: Option<u8>,
    pub is_charging: bool,
    pub has_battery: bool,
    pub mood: String,
}

fn read_battery_status() -> (Option<u8>, bool, bool) {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
        let mut status = SYSTEM_POWER_STATUS {
            ACLineStatus: 255,
            BatteryFlag: 255,
            BatteryLifePercent: 255,
            SystemStatusFlag: 0,
            BatteryLifeTime: 0,
            BatteryFullLifeTime: 0,
        };
        let ok = unsafe { GetSystemPowerStatus(&mut status) };
        if ok != 0 {
            let no_battery = (status.BatteryFlag & 128) != 0 || status.BatteryLifePercent == 255;
            if no_battery {
                return (None, status.ACLineStatus == 1, false);
            }
            let pct = status.BatteryLifePercent.min(100);
            let charging = status.ACLineStatus == 1 || (status.BatteryFlag & 8) != 0;
            return (Some(pct), charging, true);
        }
        return (None, false, false);
    }

    #[cfg(target_os = "macos")]
    {
        use std::process::Command;
        if let Ok(out) = Command::new("pmset").args(["-g", "batt"]).output() {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                let charging = text.contains("AC Power")
                    || text.contains("; charging;")
                    || text.contains("; charged;");
                if let Some(idx) = text.find('%') {
                    let prefix = &text[..idx];
                    let digits: String = prefix
                        .chars()
                        .rev()
                        .take_while(|c| c.is_ascii_digit())
                        .collect::<String>()
                        .chars()
                        .rev()
                        .collect();
                    if let Ok(pct) = digits.parse::<u8>() {
                        return (Some(pct.min(100)), charging, true);
                    }
                }
                return (None, charging, false);
            }
        }
        return (None, false, false);
    }

    #[cfg(target_os = "linux")]
    {
        use std::fs;
        use std::path::Path;
        let root = Path::new("/sys/class/power_supply");
        if let Ok(entries) = fs::read_dir(root) {
            for entry in entries.flatten() {
                let p = entry.path();
                let name = p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_ascii_uppercase();
                if !name.starts_with("BAT") {
                    continue;
                }
                let cap_ok = fs::read_to_string(p.join("capacity"))
                    .ok()
                    .and_then(|s| s.trim().parse::<u8>().ok());
                let status_str = fs::read_to_string(p.join("status"))
                    .unwrap_or_default()
                    .trim()
                    .to_ascii_lowercase();
                let charging = status_str == "charging" || status_str == "full";
                if let Some(pct) = cap_ok {
                    return (Some(pct.min(100)), charging, true);
                }
            }
        }
        return (None, false, false);
    }
}

fn compute_mood(
    cpu_percent: f32,
    ram_percent: f32,
    battery_percent: Option<u8>,
    is_charging: bool,
    has_battery: bool,
    just_plugged_in: bool,
) -> String {
    if cpu_percent > 85.0 || ram_percent > 90.0 {
        return "sweat".to_string();
    }
    if has_battery {
        if let Some(pct) = battery_percent {
            if pct < 15 && !is_charging {
                return "yawn".to_string();
            }
        }
    }
    if just_plugged_in {
        return "charging".to_string();
    }
    "calm".to_string()
}

fn sample_vitals(sys: &mut System, prev_charging: Option<bool>) -> SystemVitals {
    sys.refresh_cpu_usage();
    sys.refresh_memory();

    let cpu_percent = (sys.global_cpu_usage() * 10.0).round() / 10.0;
    let total_mem = sys.total_memory();
    let used_mem = sys.used_memory();
    let ram_percent = if total_mem > 0 {
        (((used_mem as f64 / total_mem as f64) * 1000.0).round() / 10.0) as f32
    } else {
        0.0
    };

    let (battery_percent, is_charging, has_battery) = read_battery_status();
    let just_plugged_in = matches!(prev_charging, Some(false)) && is_charging;
    let mood = compute_mood(
        cpu_percent,
        ram_percent,
        battery_percent,
        is_charging,
        has_battery,
        just_plugged_in,
    );

    SystemVitals {
        cpu_percent,
        ram_percent,
        battery_percent,
        is_charging,
        has_battery,
        mood,
    }
}

/// Immediate single-shot system vitals read for commands.
#[tauri::command]
pub async fn get_system_vitals() -> SystemVitals {
    tauri::async_runtime::spawn_blocking(|| {
        let mut sys = System::new();
        sys.refresh_cpu_usage();
        std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
        sample_vitals(&mut sys, None)
    })
    .await
    .unwrap_or(SystemVitals {
        cpu_percent: 0.0,
        ram_percent: 0.0,
        battery_percent: None,
        is_charging: false,
        has_battery: false,
        mood: "calm".to_string(),
    })
}

/// Spawns a non-blocking background loop polling CPU, RAM, and battery every 10s
/// and emitting `"system-vitals"` events to the frontend.
pub fn spawn_vitals_loop(app: AppHandle) {
    let _ = std::thread::Builder::new()
        .name("deskpet-vitals".to_string())
        .spawn(move || {
            let mut sys = System::new();
            sys.refresh_cpu_usage();
            std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
            let mut prev_charging: Option<bool> = None;

            loop {
                let vitals = sample_vitals(&mut sys, prev_charging);
                prev_charging = Some(vitals.is_charging);
                let _ = app.emit("system-vitals", &vitals);
                std::thread::sleep(Duration::from_secs(10));
            }
        });
}
