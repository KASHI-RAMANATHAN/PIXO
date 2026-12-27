use serde::Serialize;
use tauri::WebviewWindow;
use xcap::Monitor;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedColor {
    pub hex: String,
    pub rgb: String,
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub x: i32,
    pub y: i32,
}

fn read_cursor_point(window: &WebviewWindow) -> Result<(i32, i32), String> {
    if let Ok(pos) = window.cursor_position() {
        return Ok((pos.x.round() as i32, pos.y.round() as i32));
    }

    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::POINT;
        use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;
        let mut pt = POINT { x: 0, y: 0 };
        let ok = unsafe { GetCursorPos(&mut pt) };
        if ok != 0 {
            return Ok((pt.x, pt.y));
        }
    }

    Err("Could not read current cursor coordinates.".to_string())
}

/// Samples the exact 1x1 pixel under the current cursor coordinates via `xcap`.
pub async fn pick_screen_color(window: WebviewWindow) -> Result<PickedColor, String> {
    let (cx, cy) = read_cursor_point(&window)?;

    tauri::async_runtime::spawn_blocking(move || {
        let monitor = Monitor::from_point(cx, cy)
            .map_err(|e| format!("Screen lookup failed at ({}, {}): {}", cx, cy, e))?;

        let mon_x = monitor.x().map_err(|e| format!("Screen x lookup failed: {e}"))?;
        let mon_y = monitor.y().map_err(|e| format!("Screen y lookup failed: {e}"))?;
        let mon_w = monitor
            .width()
            .map_err(|e| format!("Screen width lookup failed: {e}"))?
            .max(1);
        let mon_h = monitor
            .height()
            .map_err(|e| format!("Screen height lookup failed: {e}"))?
            .max(1);

        let image = monitor
            .capture_image()
            .map_err(|e| format!("Could not capture pixel (check screen recording permission): {}", e))?;

        let img_w = image.width();
        let img_h = image.height();
        if img_w == 0 || img_h == 0 {
            return Err("Captured monitor image was empty.".to_string());
        }

        let rel_x = (cx - mon_x).clamp(0, (mon_w - 1) as i32) as u32;
        let rel_y = (cy - mon_y).clamp(0, (mon_h - 1) as i32) as u32;

        let px = if img_w != mon_w {
            ((rel_x as f64 / mon_w as f64) * img_w as f64)
                .floor()
                .clamp(0.0, (img_w - 1) as f64) as u32
        } else {
            rel_x.min(img_w - 1)
        };
        let py = if img_h != mon_h {
            ((rel_y as f64 / mon_h as f64) * img_h as f64)
                .floor()
                .clamp(0.0, (img_h - 1) as f64) as u32
        } else {
            rel_y.min(img_h - 1)
        };

        let pixel = image.get_pixel(px, py).0;
        let (r, g, b) = (pixel[0], pixel[1], pixel[2]);
        Ok(PickedColor {
            hex: format!("#{:02X}{:02X}{:02X}", r, g, b),
            rgb: format!("rgb({}, {}, {})", r, g, b),
            r,
            g,
            b,
            x: cx,
            y: cy,
        })
    })
    .await
    .map_err(|e| format!("Eyedropper task failed: {}", e))?
}
