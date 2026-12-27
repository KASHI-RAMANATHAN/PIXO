//! Native multi-monitor window management & OS full-screen detection (Phase 3).
//!
//! Design goals:
//! - Keep PIXO as a small, transparent, independent companion window (130x150 collapsed,
//!   420x540 expanded). Never create a full-screen transparent overlay.
//! - Operate strictly in physical desktop coordinates so mixed-DPI monitors and negative
//!   coordinates (monitors left/above primary) work reliably without teleporting.
//! - Allow free dragging across the entire virtual desktop union across all monitors.
//! - Detect exclusive and borderless full-screen foreground apps using OS state and
//!   window/monitor geometry ONLY (no hardcoded application list).
//! - Hide/restore without terminating background loops or stealing keyboard focus.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

pub const COLLAPSED_WIDTH: f64 = 130.0;
pub const COLLAPSED_HEIGHT: f64 = 150.0;
pub const EXPANDED_WIDTH: f64 = 420.0;
pub const EXPANDED_HEIGHT: f64 = 540.0;

const FULLSCREEN_POLL_MS: u64 = 600;
const FULLSCREEN_ENTER_STREAK: u8 = 2;
const FULLSCREEN_EXIT_STREAK: u8 = 2;
const FULLSCREEN_RECT_TOLERANCE_PX: i32 = 2;
const MIN_VISIBLE_OVERLAP_PX: i32 = 40;
const DRAG_CLICK_THRESHOLD_PX: f64 = 6.0;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RectI32 {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

impl RectI32 {
    pub fn right(&self) -> i32 {
        self.x.saturating_add(self.width)
    }
    pub fn bottom(&self) -> i32 {
        self.y.saturating_add(self.height)
    }
    pub fn contains(&self, px: i32, py: i32) -> bool {
        px >= self.x && px < self.right() && py >= self.y && py < self.bottom()
    }
    pub fn intersection_area(&self, other: &RectI32) -> i64 {
        let ix1 = self.x.max(other.x);
        let iy1 = self.y.max(other.y);
        let ix2 = self.right().min(other.right());
        let iy2 = self.bottom().min(other.bottom());
        if ix2 <= ix1 || iy2 <= iy1 {
            return 0;
        }
        (ix2 - ix1) as i64 * (iy2 - iy1) as i64
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorBounds {
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub work_x: i32,
    pub work_y: i32,
    pub work_width: i32,
    pub work_height: i32,
    pub scale_factor: f64,
    pub is_primary: bool,
}

impl MonitorBounds {
    pub fn full_rect(&self) -> RectI32 {
        RectI32 {
            x: self.x,
            y: self.y,
            width: self.width,
            height: self.height,
        }
    }

    pub fn work_rect(&self) -> RectI32 {
        RectI32 {
            x: self.work_x,
            y: self.work_y,
            width: self.work_width,
            height: self.work_height,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowOuterBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DragStateResult {
    pub active: bool,
    pub moved: bool,
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FullscreenStatus {
    pub active: bool,
    pub hidden_by_fullscreen: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PersistedWindowPos {
    x: i32,
    y: i32,
}

#[derive(Debug, Clone)]
struct ActiveDrag {
    offset_x: f64,
    offset_y: f64,
    start_cursor_x: f64,
    start_cursor_y: f64,
    moved: bool,
}

#[derive(Debug, Default)]
pub struct WindowManagerState {
    pub saved_collapsed_pos: Option<(i32, i32)>,
    pub saved_before_fullscreen_pos: Option<(i32, i32)>,
    pub is_expanded: bool,
    pub is_transitioning: bool,
    pub hidden_by_fullscreen: bool,
    pub fullscreen_enter_streak: u8,
    pub fullscreen_exit_streak: u8,
    pub last_monitor_signature: String,
    active_drag: Option<ActiveDrag>,
}

static STATE: OnceLock<Mutex<WindowManagerState>> = OnceLock::new();

pub fn state() -> &'static Mutex<WindowManagerState> {
    STATE.get_or_init(|| Mutex::new(WindowManagerState::default()))
}

// ---------------------------------------------------------------------------
// Pure geometry helpers (unit-testable on any platform)
// ---------------------------------------------------------------------------

pub fn monitor_signature(monitors: &[MonitorBounds]) -> String {
    monitors
        .iter()
        .map(|m| {
            format!(
                "{}:{},{},{}x{}@{:.3}|w:{},{},{}x{}|p:{}",
                m.name,
                m.x,
                m.y,
                m.width,
                m.height,
                m.scale_factor,
                m.work_x,
                m.work_y,
                m.work_width,
                m.work_height,
                if m.is_primary { 1 } else { 0 }
            )
        })
        .collect::<Vec<_>>()
        .join(";")
}

/// Computes the bounding box enclosing all monitors (handles negative coords).
pub fn virtual_desktop_union(monitors: &[MonitorBounds]) -> Option<RectI32> {
    let first = monitors.first()?;
    let mut min_x = first.x;
    let mut min_y = first.y;
    let mut max_x = first.x.saturating_add(first.width);
    let mut max_y = first.y.saturating_add(first.height);
    for m in monitors.iter().skip(1) {
        min_x = min_x.min(m.x);
        min_y = min_y.min(m.y);
        max_x = max_x.max(m.x.saturating_add(m.width));
        max_y = max_y.max(m.y.saturating_add(m.height));
    }
    Some(RectI32 {
        x: min_x,
        y: min_y,
        width: (max_x - min_x).max(0),
        height: (max_y - min_y).max(0),
    })
}

fn squared_distance_to_rect(px: i32, py: i32, r: &RectI32) -> i64 {
    let dx = if px < r.x {
        (r.x - px) as i64
    } else if px > r.right() {
        (px - r.right()) as i64
    } else {
        0
    };
    let dy = if py < r.y {
        (r.y - py) as i64
    } else if py > r.bottom() {
        (py - r.bottom()) as i64
    } else {
        0
    };
    dx * dx + dy * dy
}

/// Picks the monitor containing `(px, py)`, or the nearest monitor if outside all.
pub fn monitor_for_point(monitors: &[MonitorBounds], px: i32, py: i32) -> Option<&MonitorBounds> {
    if monitors.is_empty() {
        return None;
    }
    if let Some(found) = monitors.iter().find(|m| m.full_rect().contains(px, py)) {
        return Some(found);
    }
    monitors.iter().min_by_key(|m| squared_distance_to_rect(px, py, &m.full_rect()))
}

/// Returns true if a window positioned at `(x, y)` with size `(w, h)` has meaningful
/// visible overlap with at least one connected monitor's work area.
pub fn is_window_visible_on_monitors(
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    monitors: &[MonitorBounds],
) -> bool {
    if monitors.is_empty() || w <= 0 || h <= 0 {
        return false;
    }
    let win = RectI32 {
        x,
        y,
        width: w,
        height: h,
    };
    let min_w = MIN_VISIBLE_OVERLAP_PX.min(w);
    let min_h = MIN_VISIBLE_OVERLAP_PX.min(h);
    let min_area = (min_w as i64) * (min_h as i64);
    monitors.iter().any(|m| win.intersection_area(&m.work_rect()) >= min_area)
}

/// Clamps a dragged window position to the virtual desktop union while allowing it to
/// cross seamlessly between any monitors (including negative coords). If the clamped
/// spot falls inside a dead corner between monitors of different heights/widths, it
/// gently snaps onto the nearest monitor's full rect.
pub fn clamp_to_virtual_desktop(
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    monitors: &[MonitorBounds],
) -> (i32, i32) {
    if monitors.is_empty() {
        return (x, y);
    }
    let safe_w = w.max(1);
    let safe_h = h.max(1);
    let center_x = x.saturating_add(safe_w / 2);
    let center_y = y.saturating_add(safe_h / 2);

    // If the window already overlaps any monitor meaningfully, allow free placement!
    if is_window_visible_on_monitors(x, y, safe_w, safe_h, monitors) {
        return (x, y);
    }

    // Clamp to the nearest monitor so the pet can never vanish into an L-shaped dead zone.
    if let Some(m) = monitor_for_point(monitors, center_x, center_y) {
        let wr = m.work_rect();
        let max_x = wr.x.max(wr.right() - safe_w);
        let max_y = wr.y.max(wr.bottom() - safe_h);
        return (x.clamp(wr.x, max_x), y.clamp(wr.y, max_y));
    }
    (x, y)
}

/// Validates a saved/current window position. Preserves valid positions untouched;
/// rescues only invalid or off-screen positions back into the nearest valid monitor.
pub fn rescue_window_position(
    pos: Option<(i32, i32)>,
    w: i32,
    h: i32,
    monitors: &[MonitorBounds],
) -> Option<(i32, i32)> {
    if monitors.is_empty() {
        return pos;
    }
    let safe_w = w.max(1);
    let safe_h = h.max(1);
    if let Some((x, y)) = pos {
        if is_window_visible_on_monitors(x, y, safe_w, safe_h, monitors) {
            return Some((x, y));
        }
        return Some(clamp_to_virtual_desktop(x, y, safe_w, safe_h, monitors));
    }
    default_corner_position(safe_w, safe_h, monitors)
}

/// Default startup position: bottom-right of primary monitor's work area with margin.
pub fn default_corner_position(w: i32, h: i32, monitors: &[MonitorBounds]) -> Option<(i32, i32)> {
    let target = monitors.iter().find(|m| m.is_primary).or_else(|| monitors.first())?;
    let wr = target.work_rect();
    let margin_x = (24.0 * target.scale_factor).round() as i32;
    let margin_y = (8.0 * target.scale_factor).round() as i32;
    let x = (wr.right() - w - margin_x).max(wr.x);
    let y = (wr.bottom() - h - margin_y).max(wr.y);
    Some((x, y))
}

/// Computes the physical top-left position for the expanded 420x540 HUD anchored to the
/// collapsed pet's bottom-center on the monitor that currently contains the pet.
pub fn expand_from_pet_anchor(
    collapsed_pos: (i32, i32),
    collapsed_size: (i32, i32),
    expanded_logical: (f64, f64),
    monitors: &[MonitorBounds],
) -> Option<(i32, i32, u32, u32)> {
    let pet_cx = collapsed_pos.0.saturating_add(collapsed_size.0 / 2);
    let pet_cy = collapsed_pos.1.saturating_add(collapsed_size.1 / 2);
    let pet_bottom = collapsed_pos.1.saturating_add(collapsed_size.1);

    let m = monitor_for_point(monitors, pet_cx, pet_cy)?;
    let scale = m.scale_factor.max(0.5);
    let exp_w = (expanded_logical.0 * scale).round() as i32;
    let exp_h = (expanded_logical.1 * scale).round() as i32;

    let raw_x = pet_cx - exp_w / 2;
    let raw_y = pet_bottom - exp_h;

    let wr = m.work_rect();
    let max_x = wr.x.max(wr.right() - exp_w);
    let max_y = wr.y.max(wr.bottom() - exp_h);

    let clamped_x = raw_x.clamp(wr.x, max_x);
    let clamped_y = raw_y.clamp(wr.y, max_y);

    Some((clamped_x, clamped_y, exp_w.max(1) as u32, exp_h.max(1) as u32))
}

/// Pure geometry check: does a foreground window rect cover the entire monitor rect
/// (exclusive or borderless fullscreen) within `tolerance` physical pixels?
pub fn rect_covers_monitor(win_rect: &RectI32, monitor_rect: &RectI32, tolerance: i32) -> bool {
    if win_rect.width <= 0 || win_rect.height <= 0 || monitor_rect.width <= 0 || monitor_rect.height <= 0 {
        return false;
    }
    win_rect.x <= monitor_rect.x + tolerance
        && win_rect.y <= monitor_rect.y + tolerance
        && win_rect.right() >= monitor_rect.right() - tolerance
        && win_rect.bottom() >= monitor_rect.bottom() - tolerance
}

/// Returns true if a window class name belongs to the OS shell/desktop rather than a user app.
pub fn is_shell_window_class(class_name: &str) -> bool {
    matches!(
        class_name,
        "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "Progman"
            | "WorkerW"
            | "DV2ControlHost"
            | "MultitaskingViewFrame"
            | "NotifyIconOverflowWindow"
            | "TaskListThumbnailWnd"
    )
}

// ---------------------------------------------------------------------------
// Optional position persistence (~/.pixo/window_state.json)
// ---------------------------------------------------------------------------

fn window_state_file() -> Option<PathBuf> {
    let home = crate::user_home_dir()?;
    Some(home.join(".pixo").join("window_state.json"))
}

pub fn load_persisted_position() -> Option<(i32, i32)> {
    let path = window_state_file()?;
    let raw = fs::read_to_string(path).ok()?;
    let parsed: PersistedWindowPos = serde_json::from_str(&raw).ok()?;
    Some((parsed.x, parsed.y))
}

pub fn save_persisted_position(pos: (i32, i32)) {
    if let Some(path) = window_state_file() {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string(&PersistedWindowPos { x: pos.0, y: pos.1 }) {
            let _ = fs::write(path, json);
        }
    }
}

// ---------------------------------------------------------------------------
// Tauri monitor queries & focus-safe show/hide helpers
// ---------------------------------------------------------------------------

pub fn collect_monitors(window: &WebviewWindow) -> Vec<MonitorBounds> {
    let primary_name = window
        .primary_monitor()
        .ok()
        .flatten()
        .and_then(|m| m.name().cloned());
    let primary_pos = window
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| (m.position().x, m.position().y));

    let Ok(list) = window.available_monitors() else {
        return Vec::new();
    };

    list.into_iter()
        .enumerate()
        .map(|(idx, m)| {
            let name = m
                .name()
                .cloned()
                .unwrap_or_else(|| format!("monitor-{}", idx));
            let pos = m.position();
            let size = m.size();
            let wa = m.work_area();
            let is_primary = match (&primary_name, primary_pos) {
                (Some(pn), _) => m.name().map(|n| n == pn).unwrap_or(false),
                (None, Some((px, py))) => pos.x == px && pos.y == py,
                _ => idx == 0,
            };
            MonitorBounds {
                name,
                x: pos.x,
                y: pos.y,
                width: size.width as i32,
                height: size.height as i32,
                work_x: wa.position.x,
                work_y: wa.position.y,
                work_width: wa.size.width as i32,
                work_height: wa.size.height as i32,
                scale_factor: m.scale_factor().max(0.5),
                is_primary,
            }
        })
        .collect()
}

pub fn collapsed_physical_size_for(monitors: &[MonitorBounds], pos: (i32, i32)) -> (i32, i32) {
    let scale = monitor_for_point(monitors, pos.0, pos.1)
        .map(|m| m.scale_factor)
        .unwrap_or(1.0)
        .max(0.5);
    (
        (COLLAPSED_WIDTH * scale).round() as i32,
        (COLLAPSED_HEIGHT * scale).round() as i32,
    )
}

/// Shows the window WITHOUT stealing keyboard focus from the active application.
#[cfg(target_os = "windows")]
pub fn show_window_no_activate(window: &WebviewWindow) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, ShowWindow, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        SWP_SHOWWINDOW, SW_SHOWNOACTIVATE,
    };

    if let Ok(hwnd) = window.hwnd() {
        let raw = hwnd.0 as usize as HWND;
        if !raw.is_null() {
            unsafe {
                ShowWindow(raw, SW_SHOWNOACTIVATE);
                SetWindowPos(
                    raw,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
            }
            return;
        }
    }
    let _ = window.show();
    let _ = window.set_always_on_top(true);
}

#[cfg(not(target_os = "windows"))]
pub fn show_window_no_activate(window: &WebviewWindow) {
    let _ = window.show();
    let _ = window.set_always_on_top(true);
}

/// Sets the window's physical position without stealing focus.
fn set_physical_position_no_focus(window: &WebviewWindow, x: i32, y: i32) {
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

/// Initializes window size/position cleanly on startup without resetting valid saved coords.
pub fn initialize_window(window: &WebviewWindow) {
    let monitors = collect_monitors(window);
    let sig = monitor_signature(&monitors);
    let persisted = load_persisted_position();
    let (cw, ch) = persisted
        .map(|p| collapsed_physical_size_for(&monitors, p))
        .unwrap_or_else(|| {
            let scale = monitors
                .iter()
                .find(|m| m.is_primary)
                .or_else(|| monitors.first())
                .map(|m| m.scale_factor)
                .unwrap_or(1.0)
                .max(0.5);
            (
                (COLLAPSED_WIDTH * scale).round() as i32,
                (COLLAPSED_HEIGHT * scale).round() as i32,
            )
        });

    let target = rescue_window_position(persisted, cw, ch, &monitors);
    {
        let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
        st.is_transitioning = true;
        st.last_monitor_signature = sig;
        st.is_expanded = false;
        st.hidden_by_fullscreen = false;
        st.saved_collapsed_pos = target;
    }

    let _ = window.set_size(tauri::LogicalSize::new(COLLAPSED_WIDTH, COLLAPSED_HEIGHT));
    if let Some((x, y)) = target {
        set_physical_position_no_focus(window, x, y);
        save_persisted_position((x, y));
    }
    let _ = window.set_always_on_top(true);
    show_window_no_activate(window);

    let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
    st.is_transitioning = false;
}

/// Returns the monitor work area containing the pet window (falling back to primary).
pub fn get_current_work_area(window: &WebviewWindow) -> Result<crate::WorkAreaMetrics, String> {
    let monitors = collect_monitors(window);
    if monitors.is_empty() {
        return Err("No monitors detected".to_string());
    }
    let center = match (window.outer_position(), window.outer_size()) {
        (Ok(p), Ok(s)) => (
            p.x.saturating_add((s.width as i32) / 2),
            p.y.saturating_add((s.height as i32) / 2),
        ),
        _ => (0, 0),
    };
    let m = monitor_for_point(&monitors, center.0, center.1)
        .or_else(|| monitors.iter().find(|m| m.is_primary))
        .ok_or_else(|| "No monitor available".to_string())?;
    let scale = m.scale_factor.max(0.5);
    Ok(crate::WorkAreaMetrics {
        x: m.work_x as f64 / scale,
        y: m.work_y as f64 / scale,
        width: m.work_width as f64 / scale,
        height: m.work_height as f64 / scale,
        scale_factor: scale,
    })
}

/// Expands PIXO to 420x540 anchored upward from the pet's current bottom-center position
/// on whichever monitor currently holds PIXO. Preserves the collapsed position for restore.
pub fn expand_window_anchored(window: &WebviewWindow) -> Result<(), String> {
    let monitors = collect_monitors(window);
    if monitors.is_empty() {
        return Err("No monitors detected".to_string());
    }

    let (collapsed_pos, collapsed_size) = {
        let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
        if st.hidden_by_fullscreen {
            return Ok(());
        }
        let pos = if st.is_expanded {
            st.saved_collapsed_pos
                .or_else(|| window.outer_position().ok().map(|p| (p.x, p.y)))
                .unwrap_or((0, 0))
        } else {
            let live = window.outer_position().ok().map(|p| (p.x, p.y));
            let saved = live.or(st.saved_collapsed_pos).unwrap_or((0, 0));
            st.saved_collapsed_pos = Some(saved);
            saved
        };
        let sz = if st.is_expanded {
            collapsed_physical_size_for(&monitors, pos)
        } else {
            window
                .outer_size()
                .ok()
                .map(|s| (s.width as i32, s.height as i32))
                .unwrap_or_else(|| collapsed_physical_size_for(&monitors, pos))
        };
        st.is_transitioning = true;
        st.is_expanded = true;
        (pos, sz)
    };

    if let Some((ex, ey, ew, eh)) = expand_from_pet_anchor(
        collapsed_pos,
        collapsed_size,
        (EXPANDED_WIDTH, EXPANDED_HEIGHT),
        &monitors,
    ) {
        let _ = window.set_size(PhysicalSize::new(ew, eh));
        set_physical_position_no_focus(window, ex, ey);
    } else {
        let _ = window.set_size(tauri::LogicalSize::new(EXPANDED_WIDTH, EXPANDED_HEIGHT));
    }

    let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
    st.is_transitioning = false;
    Ok(())
}

/// Collapses PIXO back to 130x150 and restores its exact previous collapsed position
/// (re-clamped ONLY if the monitor was removed/resized or the position is now invalid).
pub fn collapse_window_restore(window: &WebviewWindow) -> Result<(), String> {
    let monitors = collect_monitors(window);

    let target_opt = {
        let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
        let current_live = window.outer_position().ok().map(|p| (p.x, p.y));
        let candidate = if st.is_expanded {
            st.saved_collapsed_pos.or(current_live)
        } else {
            current_live.or(st.saved_collapsed_pos)
        };
        let (cw, ch) = candidate
            .map(|p| collapsed_physical_size_for(&monitors, p))
            .unwrap_or((COLLAPSED_WIDTH as i32, COLLAPSED_HEIGHT as i32));
        let rescued = rescue_window_position(candidate, cw, ch, &monitors);
        st.is_transitioning = true;
        st.is_expanded = false;
        st.saved_collapsed_pos = rescued;
        rescued
    };

    let _ = window.set_size(tauri::LogicalSize::new(COLLAPSED_WIDTH, COLLAPSED_HEIGHT));
    if let Some((x, y)) = target_opt {
        set_physical_position_no_focus(window, x, y);
        save_persisted_position((x, y));
    }

    let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
    st.is_transitioning = false;
    Ok(())
}

/// Records a manual move event so blur, collapse, and fullscreen restore preserve position.
pub fn handle_window_moved(pos: PhysicalPosition<i32>) {
    let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
    if st.is_transitioning || st.hidden_by_fullscreen || st.is_expanded {
        return;
    }
    st.saved_collapsed_pos = Some((pos.x, pos.y));
}

/// Re-validates the window position after DPI/scale changes without resetting valid coords.
pub fn handle_scale_factor_changed(window: &WebviewWindow) {
    let monitors = collect_monitors(window);
    if monitors.is_empty() {
        return;
    }
    let needs_move = {
        let st = state().lock().unwrap_or_else(|e| e.into_inner());
        if st.is_transitioning || st.hidden_by_fullscreen || st.is_expanded {
            None
        } else {
            let live = window.outer_position().ok().map(|p| (p.x, p.y));
            let base = live.or(st.saved_collapsed_pos);
            let (cw, ch) = base
                .map(|p| collapsed_physical_size_for(&monitors, p))
                .unwrap_or((COLLAPSED_WIDTH as i32, COLLAPSED_HEIGHT as i32));
            let rescued = rescue_window_position(base, cw, ch, &monitors);
            if rescued != live {
                rescued
            } else {
                None
            }
        }
    };
    if let Some((x, y)) = needs_move {
        set_physical_position_no_focus(window, x, y);
        let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
        st.saved_collapsed_pos = Some((x, y));
    }
}

/// Moves PIXO directly to physical coordinates `(x, y)` clamped only to the virtual desktop.
/// Never steals keyboard focus.
pub fn move_window_physical(window: &WebviewWindow, x: i32, y: i32) -> Result<(i32, i32), String> {
    let monitors = collect_monitors(window);
    let (w, h) = window
        .outer_size()
        .map(|s| (s.width as i32, s.height as i32))
        .unwrap_or((COLLAPSED_WIDTH as i32, COLLAPSED_HEIGHT as i32));
    let (cx, cy) = clamp_to_virtual_desktop(x, y, w, h, &monitors);
    set_physical_position_no_focus(window, cx, cy);
    {
        let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
        if !st.is_expanded {
            st.saved_collapsed_pos = Some((cx, cy));
        }
    }
    Ok((cx, cy))
}

/// Starts a native cursor-tracked drag session using OS physical coordinates.
pub fn begin_drag(window: &WebviewWindow) -> Result<DragStateResult, String> {
    let cursor = window
        .cursor_position()
        .map_err(|e| format!("cursor_position failed: {}", e))?;
    let outer = window
        .outer_position()
        .map_err(|e| format!("outer_position failed: {}", e))?;

    let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
    st.active_drag = Some(ActiveDrag {
        offset_x: cursor.x - outer.x as f64,
        offset_y: cursor.y - outer.y as f64,
        start_cursor_x: cursor.x,
        start_cursor_y: cursor.y,
        moved: false,
    });
    Ok(DragStateResult {
        active: true,
        moved: false,
        x: outer.x,
        y: outer.y,
    })
}

/// Updates an active native drag session using live OS physical cursor coordinates.
pub fn update_drag(window: &WebviewWindow) -> Result<DragStateResult, String> {
    let cursor = window
        .cursor_position()
        .map_err(|e| format!("cursor_position failed: {}", e))?;

    let (target_x, target_y, moved) = {
        let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
        let Some(drag) = st.active_drag.as_mut() else {
            let outer = window.outer_position().unwrap_or(PhysicalPosition::new(0, 0));
            return Ok(DragStateResult {
                active: false,
                moved: false,
                x: outer.x,
                y: outer.y,
            });
        };
        let dist = ((cursor.x - drag.start_cursor_x).powi(2)
            + (cursor.y - drag.start_cursor_y).powi(2))
        .sqrt();
        if dist >= DRAG_CLICK_THRESHOLD_PX {
            drag.moved = true;
        }
        let tx = (cursor.x - drag.offset_x).round() as i32;
        let ty = (cursor.y - drag.offset_y).round() as i32;
        (tx, ty, drag.moved)
    };

    if !moved {
        let outer = window.outer_position().unwrap_or(PhysicalPosition::new(target_x, target_y));
        return Ok(DragStateResult {
            active: true,
            moved: false,
            x: outer.x,
            y: outer.y,
        });
    }

    let (cx, cy) = move_window_physical(window, target_x, target_y)?;
    Ok(DragStateResult {
        active: true,
        moved: true,
        x: cx,
        y: cy,
    })
}

/// Ends an active native drag session and persists the final collapsed position.
pub fn end_drag(window: &WebviewWindow) -> Result<DragStateResult, String> {
    let moved = {
        let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
        st.active_drag.take().map(|d| d.moved).unwrap_or(false)
    };
    let outer = window
        .outer_position()
        .map_err(|e| format!("outer_position failed: {}", e))?;
    if moved {
        let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
        if !st.is_expanded {
            st.saved_collapsed_pos = Some((outer.x, outer.y));
        }
        drop(st);
        save_persisted_position((outer.x, outer.y));
    }
    Ok(DragStateResult {
        active: false,
        moved,
        x: outer.x,
        y: outer.y,
    })
}

// ---------------------------------------------------------------------------
// Native OS full-screen detection (zero hardcoded application list)
// ---------------------------------------------------------------------------

#[cfg(target_os = "windows")]
fn detect_fullscreen_for_monitor(pet_monitor: Option<&MonitorBounds>) -> bool {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUERY_USER_NOTIFICATION_STATE,
        QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetForegroundWindow, GetWindowLongW, GetWindowRect,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible, IsZoomed, GWL_STYLE, WS_CAPTION,
        WS_THICKFRAME,
    };

    unsafe {
        // 1. OS notification state check (exclusive D3D fullscreen games / presentation mode).
        let mut state_val: QUERY_USER_NOTIFICATION_STATE = 0;
        if SHQueryUserNotificationState(&mut state_val) == 0
            && (state_val == QUNS_RUNNING_D3D_FULL_SCREEN
                || state_val == QUNS_PRESENTATION_MODE)
        {
            return true;
        }

        // 2. Geometric foreground window check (borderless fullscreen video, browsers, games).
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return false;
        }
        if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
            return false;
        }

        // Ignore PIXO's own window.
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == std::process::id() {
            return false;
        }

        // Ignore OS desktop / taskbar shell windows.
        let mut class_buf = [0u16; 128];
        let class_len = GetClassNameW(hwnd, class_buf.as_mut_ptr(), class_buf.len() as i32);
        if class_len > 0 {
            let class_name = OsString::from_wide(&class_buf[..class_len as usize])
                .to_string_lossy()
                .to_string();
            if is_shell_window_class(&class_name) {
                return false;
            }
        }

        // Normal titled/maximized windows (e.g. Chrome/VS Code/Explorer with an auto-hide taskbar)
        // have DWM resize borders extending past rcMonitor — do not treat them as fullscreen.
        let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
        let has_caption = (style & WS_CAPTION) == WS_CAPTION;
        if has_caption && ((style & WS_THICKFRAME) != 0 || IsZoomed(hwnd) != 0) {
            return false;
        }

        let mut win_rc = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if GetWindowRect(hwnd, &mut win_rc) == 0 {
            return false;
        }
        let win_rect = RectI32 {
            x: win_rc.left,
            y: win_rc.top,
            width: win_rc.right - win_rc.left,
            height: win_rc.bottom - win_rc.top,
        };

        // Check if foreground window covers the FULL monitor rect (rcMonitor, not rcWork).
        let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        if hmon.is_null() {
            return false;
        }
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            rcMonitor: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            rcWork: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            dwFlags: 0,
        };
        if GetMonitorInfoW(hmon, &mut mi) == 0 {
            return false;
        }
        let fg_mon = RectI32 {
            x: mi.rcMonitor.left,
            y: mi.rcMonitor.top,
            width: mi.rcMonitor.right - mi.rcMonitor.left,
            height: mi.rcMonitor.bottom - mi.rcMonitor.top,
        };

        if !rect_covers_monitor(&win_rect, &fg_mon, FULLSCREEN_RECT_TOLERANCE_PX) {
            return false;
        }

        // On multi-monitor setups, hide PIXO when the fullscreen app covers PIXO's monitor.
        if let Some(pm) = pet_monitor {
            return rect_covers_monitor(&win_rect, &pm.full_rect(), FULLSCREEN_RECT_TOLERANCE_PX);
        }

        true
    }
}

#[cfg(not(target_os = "windows"))]
fn detect_fullscreen_for_monitor(_pet_monitor: Option<&MonitorBounds>) -> bool {
    // Native exclusive/borderless fullscreen detection is implemented for Windows Win32.
    // Non-Windows platforms return false here so PIXO never falsely hides itself.
    false
}

// ---------------------------------------------------------------------------
// Background watcher: full-screen auto-hide/restore + monitor topology guard
// ---------------------------------------------------------------------------

pub fn start_window_watcher(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(FULLSCREEN_POLL_MS));
        let Some(win) = app.get_webview_window("main") else {
            continue;
        };

        let monitors = collect_monitors(&win);
        if monitors.is_empty() {
            continue;
        }

        // 1. Monitor topology / resolution / DPI change guard
        let sig = monitor_signature(&monitors);
        let topology_changed = {
            let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
            if st.last_monitor_signature != sig {
                st.last_monitor_signature = sig;
                true
            } else {
                false
            }
        };

        if topology_changed {
            let rescue_target = {
                let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
                let saved = st.saved_collapsed_pos;
                let (cw, ch) = saved
                    .map(|p| collapsed_physical_size_for(&monitors, p))
                    .unwrap_or((COLLAPSED_WIDTH as i32, COLLAPSED_HEIGHT as i32));
                let valid_saved = rescue_window_position(saved, cw, ch, &monitors);
                st.saved_collapsed_pos = valid_saved;
                if let Some(before_fs) = st.saved_before_fullscreen_pos {
                    st.saved_before_fullscreen_pos =
                        rescue_window_position(Some(before_fs), cw, ch, &monitors);
                }
                if !st.hidden_by_fullscreen && !st.is_expanded {
                    let live = win.outer_position().ok().map(|p| (p.x, p.y));
                    if valid_saved != live {
                        valid_saved
                    } else {
                        None
                    }
                } else {
                    None
                }
            };
            if let Some((rx, ry)) = rescue_target {
                set_physical_position_no_focus(&win, rx, ry);
            }
            let _ = app.emit("display-metrics-changed", ());
        }

        // 2. Full-screen detection with hysteresis to prevent flicker
        let pet_pos = {
            let st = state().lock().unwrap_or_else(|e| e.into_inner());
            if st.hidden_by_fullscreen {
                st.saved_before_fullscreen_pos.or(st.saved_collapsed_pos)
            } else if st.is_expanded {
                st.saved_collapsed_pos
            } else {
                win.outer_position()
                    .ok()
                    .map(|p| (p.x, p.y))
                    .or(st.saved_collapsed_pos)
            }
        };
        let pet_monitor = pet_pos.and_then(|(px, py)| monitor_for_point(&monitors, px, py));
        let is_fs = detect_fullscreen_for_monitor(pet_monitor);

        enum Transition {
            None,
            Hide,
            Restore(Option<(i32, i32)>),
        }

        let transition = {
            let mut st = state().lock().unwrap_or_else(|e| e.into_inner());
            if is_fs {
                st.fullscreen_exit_streak = 0;
                if !st.hidden_by_fullscreen {
                    st.fullscreen_enter_streak = st.fullscreen_enter_streak.saturating_add(1);
                    if st.fullscreen_enter_streak >= FULLSCREEN_ENTER_STREAK {
                        let save_pos = if st.is_expanded {
                            st.saved_collapsed_pos
                        } else {
                            win.outer_position()
                                .ok()
                                .map(|p| (p.x, p.y))
                                .or(st.saved_collapsed_pos)
                        };
                        st.saved_before_fullscreen_pos = save_pos;
                        st.saved_collapsed_pos = save_pos;
                        st.hidden_by_fullscreen = true;
                        st.fullscreen_enter_streak = 0;
                        Transition::Hide
                    } else {
                        Transition::None
                    }
                } else {
                    Transition::None
                }
            } else {
                st.fullscreen_enter_streak = 0;
                if st.hidden_by_fullscreen {
                    st.fullscreen_exit_streak = st.fullscreen_exit_streak.saturating_add(1);
                    if st.fullscreen_exit_streak >= FULLSCREEN_EXIT_STREAK {
                        let raw_restore = st.saved_before_fullscreen_pos.or(st.saved_collapsed_pos);
                        let (cw, ch) = raw_restore
                            .map(|p| collapsed_physical_size_for(&monitors, p))
                            .unwrap_or((COLLAPSED_WIDTH as i32, COLLAPSED_HEIGHT as i32));
                        let restore = rescue_window_position(raw_restore, cw, ch, &monitors);
                        st.saved_collapsed_pos = restore;
                        st.saved_before_fullscreen_pos = None;
                        st.hidden_by_fullscreen = false;
                        st.fullscreen_exit_streak = 0;
                        Transition::Restore(restore)
                    } else {
                        Transition::None
                    }
                } else {
                    Transition::None
                }
            }
        };

        match transition {
            Transition::Hide => {
                // Hide window ONLY — background threads and services keep running.
                let _ = win.hide();
                let _ = app.emit(
                    "pixo://fullscreen-changed",
                    FullscreenStatus {
                        active: true,
                        hidden_by_fullscreen: true,
                    },
                );
            }
            Transition::Restore(pos_opt) => {
                if let Some((rx, ry)) = pos_opt {
                    set_physical_position_no_focus(&win, rx, ry);
                }
                // Restore without stealing keyboard focus!
                show_window_no_activate(&win);
                let _ = app.emit(
                    "pixo://fullscreen-changed",
                    FullscreenStatus {
                        active: false,
                        hidden_by_fullscreen: false,
                    },
                );
            }
            Transition::None => {}
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mon(name: &str, x: i32, y: i32, w: i32, h: i32, taskbar_h: i32, scale: f64, primary: bool) -> MonitorBounds {
        MonitorBounds {
            name: name.to_string(),
            x,
            y,
            width: w,
            height: h,
            work_x: x,
            work_y: y,
            work_width: w,
            work_height: h - taskbar_h,
            scale_factor: scale,
            is_primary: primary,
        }
    }

    #[test]
    fn allows_free_movement_across_negative_and_positive_monitors() {
        let monitors = vec![
            mon("left", -1920, 0, 1920, 1080, 48, 1.0, false),
            mon("primary", 0, 0, 1920, 1080, 48, 1.0, true),
        ];
        // Placed on negative-coordinate secondary monitor
        assert_eq!(clamp_to_virtual_desktop(-800, 500, 130, 150, &monitors), (-800, 500));
        // Straddling the seam between monitors
        assert_eq!(clamp_to_virtual_desktop(-60, 500, 130, 150, &monitors), (-60, 500));
    }

    #[test]
    fn rescues_stranded_position_when_monitor_removed() {
        let remaining = vec![mon("primary", 0, 0, 1920, 1080, 48, 1.0, true)];
        let rescued = rescue_window_position(Some((2800, 400)), 130, 150, &remaining).unwrap();
        assert!(is_window_visible_on_monitors(rescued.0, rescued.1, 130, 150, &remaining));
        assert!(rescued.0 <= 1920 - 130);
    }

    #[test]
    fn preserves_valid_position_after_resolution_change() {
        let resized = vec![mon("primary", 0, 0, 1280, 720, 40, 1.0, true)];
        assert_eq!(rescue_window_position(Some((400, 300)), 130, 150, &resized), Some((400, 300)));
    }

    #[test]
    fn expands_anchored_to_pet_on_secondary_hidpi_monitor() {
        let monitors = vec![
            mon("primary", 0, 0, 1920, 1080, 48, 1.0, true),
            mon("hidpi", 1920, 0, 3840, 2160, 72, 2.0, false),
        ];
        let (ex, ey, ew, eh) = expand_from_pet_anchor((2400, 1800), (260, 300), (420.0, 540.0), &monitors).unwrap();
        assert_eq!(ew, 840);
        assert_eq!(eh, 1080);
        // Centered horizontally around 2400 + 130 = 2530
        assert_eq!(ex, 2530 - 420);
        // Bottom edge aligned to 1800 + 300 = 2100? Clamped to work_bottom 2088
        assert_eq!(ey, 2088 - 1080);
    }

    #[test]
    fn detects_fullscreen_rect_with_tolerance_and_ignores_maximized() {
        let full = RectI32 { x: 0, y: 0, width: 1920, height: 1080 };
        let borderless = RectI32 { x: 0, y: 0, width: 1920, height: 1080 };
        let near_borderless = RectI32 { x: 1, y: 1, width: 1918, height: 1078 };
        let maximized_with_taskbar = RectI32 { x: 0, y: 0, width: 1920, height: 1032 };
        assert!(rect_covers_monitor(&borderless, &full, 2));
        assert!(rect_covers_monitor(&near_borderless, &full, 2));
        assert!(!rect_covers_monitor(&maximized_with_taskbar, &full, 2));
    }

    #[test]
    fn excludes_shell_windows_from_fullscreen_detection() {
        assert!(is_shell_window_class("Shell_TrayWnd"));
        assert!(is_shell_window_class("Progman"));
        assert!(is_shell_window_class("WorkerW"));
        assert!(!is_shell_window_class("Chrome_WidgetWin_1"));
        assert!(!is_shell_window_class("UnrealWindow"));
    }
}
