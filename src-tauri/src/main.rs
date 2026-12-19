#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod active_window;
mod pet_tools;

use active_window::ActiveAppInfo;
use pet_tools::{FileMove, MediaStatus, PanicCleanResult, ToolResult};
use serde::Serialize;
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Emitter, LogicalPosition, LogicalSize, Manager, WebviewWindow,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkAreaMetrics {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale_factor: f64,
}

#[tauri::command]
fn set_click_through(window: WebviewWindow, ignore: bool) -> Result<(), String> {
    window
        .set_ignore_cursor_events(ignore)
        .map_err(|e| format!("Failed to update cursor pass-through: {}", e))
}

#[tauri::command]
fn get_active_app() -> ActiveAppInfo {
    active_window::poll_active_app()
}

#[tauri::command]
fn get_work_area(window: WebviewWindow) -> Result<WorkAreaMetrics, String> {
    let monitor = window
        .primary_monitor()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "No primary monitor detected".to_string())?;
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    Ok(WorkAreaMetrics {
        x: area.position.x as f64 / scale,
        y: area.position.y as f64 / scale,
        width: area.size.width as f64 / scale,
        height: area.size.height as f64 / scale,
        scale_factor: scale,
    })
}

#[tauri::command]
fn get_exe_filename() -> String {
    pet_tools::get_exe_filename()
}

#[tauri::command]
fn panic_clean() -> PanicCleanResult {
    pet_tools::panic_clean()
}

#[tauri::command]
fn undo_panic_clean(moves: Vec<FileMove>) -> ToolResult {
    pet_tools::undo_panic_clean(moves)
}

#[tauri::command]
fn get_media_status() -> MediaStatus {
    pet_tools::get_media_status()
}

#[tauri::command]
fn open_safe_url(url: String) -> Result<(), String> {
    pet_tools::open_url_os(&url)
}

#[tauri::command]
fn launch_workspace(mode: String) -> ToolResult {
    pet_tools::launch_workspace(&mode)
}

#[tauri::command]
fn run_safe_macro(macro_id: String) -> ToolResult {
    pet_tools::run_macro(&macro_id)
}

#[tauri::command]
fn read_clipboard_text() -> String {
    pet_tools::read_clipboard_os()
}

fn fit_window_to_work_area(window: &WebviewWindow) {
    if let Ok(Some(monitor)) = window.primary_monitor() {
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        let _ = window.set_position(LogicalPosition::new(
            area.position.x as f64 / scale,
            area.position.y as f64 / scale,
        ));
        let _ = window.set_size(LogicalSize::new(
            area.size.width as f64 / scale,
            area.size.height as f64 / scale,
        ));
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                fit_window_to_work_area(&win);
                let _ = win.set_ignore_cursor_events(true);
            }

            let pause_item = MenuItem::with_id(app, "pause", "Pause / Resume Pet", true, None::<&str>)?;
            let settings_item = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit DeskPet", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&pause_item, &settings_item, &quit_item])?;

            TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip("DeskPet")
                .on_menu_event(|app_handle, event| match event.id.as_ref() {
                    "pause" => {
                        let _ = app_handle.emit("tray:toggle-pause", ());
                    }
                    "settings" => {
                        let _ = app_handle.emit("tray:open-settings", ());
                    }
                    "quit" => {
                        app_handle.exit(0);
                    }
                    _ => {}
                })
                .build(app)?;

            deskpet::start_os_superpowers(app.handle().clone());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            set_click_through,
            get_active_app,
            get_work_area,
            get_exe_filename,
            panic_clean,
            undo_panic_clean,
            get_media_status,
            open_safe_url,
            launch_workspace,
            run_safe_macro,
            read_clipboard_text,
            deskpet::commands::search_user_files,
            deskpet::commands::open_local_path,
            deskpet::commands::reveal_local_path,
            deskpet::commands::get_default_projects_dir,
            deskpet::commands::open_in_vscode,
            deskpet::commands::stream_write_file,
            deskpet::commands::read_active_screen_text,
            deskpet::commands::open_text_in_editor,
            deskpet::commands::toggle_keep_awake,
            deskpet::commands::compress_image,
            deskpet::commands::check_call_active,
            deskpet::vitals_engine::get_system_vitals,
            deskpet::eyedropper::pick_screen_color,
            deskpet::content_search::search_file_contents
        ])
        .run(tauri::generate_context!())
        .expect("error while running DeskPet");
}
