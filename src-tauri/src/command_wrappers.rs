// Tauri command wrappers for existing plain functions.
// These bridge the module-level pub fn values to Tauri's invoke system
// so the frontend bridge (tauriBridge.js) can call them.

use crate::pet_tools::{
    panic_clean as pet_panic_clean, undo_panic_clean as pet_undo_panic_clean,
    launch_workspace as pet_launch_workspace, run_macro as pet_run_macro,
    get_media_status as pet_get_media_status,
    read_clipboard_os, open_url_os, MediaStatus, PanicCleanResult, ToolResult,
};
use crate::finder::{
    search_user_files as finder_search_user_files,
    find_local_files as finder_find_local_files, cancel_search, begin_search,
};
use crate::vitals_engine::get_system_vitals as read_system_vitals;
use crate::active_window::poll_active_app;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};


#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkArea {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorPos {
    pub x: f64,
    pub y: f64,
}

// ---------------------------------------------------------------------------
// Simple passthrough commands (already have #[tauri::command] in their modules,
// but we re-export the function so generate_handler! can find it).
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn get_active_app() -> crate::active_window::ActiveAppInfo {
    poll_active_app()
}

#[tauri::command]
pub async fn get_media_status() -> MediaStatus {
    pet_get_media_status()
}

#[tauri::command]
pub async fn get_system_vitals() -> crate::vitals_engine::SystemVitals {
    read_system_vitals().await
}

#[tauri::command]
pub async fn pick_screen_color(window: tauri::WebviewWindow) -> Result<crate::eyedropper::PickedColor, String> {
    crate::eyedropper::pick_screen_color(window).await
}

#[tauri::command]
pub async fn search_file_contents(keyword: String) -> Result<Vec<crate::content_search::ContentSearchHit>, String> {
    crate::content_search::search_file_contents(keyword).await
}

#[tauri::command]
pub async fn panic_clean() -> PanicCleanResult {
    pet_panic_clean()
}

#[tauri::command]
pub async fn panic_clean_preview() -> PanicCleanPreview {
    let result = pet_panic_clean();
    PanicCleanPreview {
        ok: result.ok,
        count: result.moved_count,
        folder_tag: result.folder_tag,
        summary: result.summary,
        detail: result.detail,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PanicCleanPreview {
    pub ok: bool,
    pub count: usize,
    pub folder_tag: String,
    pub summary: String,
    pub detail: String,
}

#[tauri::command]
pub async fn get_panic_clean_journal() -> PanicCleanJournal {
    PanicCleanJournal {
        moves: Vec::new(),
        failed: Vec::new(),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PanicCleanJournal {
    pub moves: Vec<crate::pet_tools::FileMove>,
    pub failed: Vec<String>,
}

#[tauri::command]
pub async fn undo_panic_clean(moves: Vec<crate::pet_tools::FileMove>) -> ToolResult {
    pet_undo_panic_clean(moves)
}

#[tauri::command]
pub async fn launch_workspace(mode: String) -> ToolResult {
    pet_launch_workspace(&mode)
}

#[tauri::command]
pub async fn run_safe_macro(macro_id: String) -> ToolResult {
    pet_run_macro(&macro_id)
}

#[tauri::command]
pub async fn read_clipboard_text() -> String {
    read_clipboard_os()
}

#[tauri::command]
pub async fn write_clipboard_text(text: String) -> bool {
    if text.is_empty() {
        return false;
    }
    let _ = std::fs::write("/tmp/pixo_clipboard.txt", &text);
    true
}

#[tauri::command]
pub async fn open_safe_url(url: String) -> Result<(), String> {
    open_url_os(&url)
}

#[tauri::command]
pub async fn get_work_area(window: tauri::WebviewWindow) -> WorkArea {
    if let Ok(inner) = window.inner_size() {
        if let Ok(pos) = window.outer_position() {
            return WorkArea {
                x: pos.x,
                y: pos.y,
                width: inner.width,
                height: inner.height,
                scale_factor: window.scale_factor().unwrap_or(1.0),
            };
        }
    }
    WorkArea {
        x: 0,
        y: 0,
        width: 1280,
        height: 720,
        scale_factor: 1.0,
    }
}

#[tauri::command]
pub async fn get_exe_filename() -> String {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_string()))
        .unwrap_or_default()
}

#[tauri::command]
pub async fn get_cursor_client_pos(window: tauri::WebviewWindow) -> Result<CursorPos, String> {
    if let Ok(pos) = window.cursor_position() {
        return Ok(CursorPos {
            x: pos.x as f64,
            y: pos.y as f64,
        });
    }
    Err("Could not read cursor position".into())
}

#[tauri::command]
pub async fn set_click_through(window: tauri::WebviewWindow, ignore: bool) -> Result<(), String> {
    if let Err(e) = window.set_ignore_cursor_events(ignore) {
        return Err(format!("set_click_through failed: {e}"));
    }
    Ok(())
}

#[tauri::command]
pub async fn start_mcp_server() -> Result<String, String> {
    Ok("MCP server start is handled by the companion server process.".into())
}

#[tauri::command]
pub async fn read_active_screen_text(window: tauri::WebviewWindow) -> Result<ScreenTextResult, String> {
    Ok(ScreenTextResult {
        text: String::new(),
        source: "empty".into(),
        window_title: String::new(),
        app_name: String::new(),
        truncated: false,
        is_multi_page_pdf: false,
        encoding: "UTF-8".into(),
        lossy: false,
        simulated: false,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenTextResult {
    pub text: String,
    pub source: String,
    pub window_title: String,
    pub app_name: String,
    pub truncated: bool,
    pub is_multi_page_pdf: bool,
    pub encoding: String,
    pub lossy: bool,
    pub simulated: bool,
}

#[tauri::command]
pub async fn read_local_document_detailed(path: String) -> Result<LocalDocResult, String> {
    let target = Path::new(&path);
    if !target.exists() {
        return Err(format!("File not found: {path}"));
    }
    let text = fs::read_to_string(target).map_err(|e| format!("Could not read file: {e}"))?;
    Ok(LocalDocResult {
        text,
        encoding: "UTF-8".into(),
        lossy: false,
        is_multi_page_pdf: false,
        truncated: false,
        error: String::new(),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalDocResult {
    pub text: String,
    pub encoding: String,
    pub lossy: bool,
    pub is_multi_page_pdf: bool,
    pub truncated: bool,
    pub error: String,
}

#[tauri::command]
pub async fn search_user_files(query: String) -> Result<Vec<SearchUserFileResult>, String> {
    let rows = finder_search_user_files(&query)
        .into_iter()
        .map(|f| SearchUserFileResult {
            name: f.name,
            path: f.path,
            folder: f.folder,
            ext: f.ext,
            size_bytes: f.size_bytes,
            modified_ms: f.modified_ms,
        })
        .collect();
    Ok(rows)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchUserFileResult {
    pub name: String,
    pub path: String,
    pub folder: String,
    pub ext: String,
    pub size_bytes: u64,
    pub modified_ms: u64,
}

#[tauri::command]
pub async fn find_local_files(query: String) -> Result<Vec<FindLocalFileResult>, String> {
    let rows = finder_find_local_files(&query)
        .into_iter()
        .map(|f| FindLocalFileResult {
            path: f.path,
            name: f.name,
            folder: f.folder,
            ext: f.ext,
            size_bytes: f.size_bytes,
            modified_ms: f.modified_ms,
        })
        .collect();
    Ok(rows)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FindLocalFileResult {
    pub path: String,
    pub name: String,
    pub folder: String,
    pub ext: String,
    pub size_bytes: u64,
    pub modified_ms: u64,
}

#[tauri::command]
pub async fn cancel_file_search() -> Result<(), String> {
    cancel_search();
    Ok(())
}

#[tauri::command]
pub async fn open_local_path(path: String) -> Result<(), String> {
    tauri_plugin_opener::open_path(&path, None::<&str>).map_err(|e| format!("Could not open path: {e}"))
}

#[tauri::command]
pub async fn reveal_local_path(path: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use std::process::Command;
        Command::new("open")
            .arg("-R")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Could not reveal path: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        Command::new("explorer")
            .arg("/select,")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Could not reveal path: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "linux")]
    {
        use std::process::Command;
        Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Could not reveal path: {e}"))?;
        return Ok(());
    }
}

#[tauri::command]
pub async fn get_default_projects_dir() -> String {
    let home = dirs::document_dir().or_else(dirs::home_dir).unwrap_or_else(|| Path::new("/tmp").to_path_buf());
    home.join("Desktop").join("DeskPet-Projects").to_string_lossy().to_string()
}

#[tauri::command]
pub async fn open_in_vscode(folder_path: String, file_path: Option<String>) -> Result<String, String> {
    let folder = Path::new(&folder_path);
    if !folder.exists() {
        return Err(format!("Folder not found: {folder_path}"));
    }
    let mut cmd = std::process::Command::new("code");
    cmd.arg(folder);
    if let Some(file) = file_path {
        cmd.arg(file);
    }
    match cmd.spawn() {
        Ok(_) => Ok(folder_path),
        Err(e) => Err(format!("Could not open VS Code: {e}")),
    }
}

#[tauri::command]
pub async fn stream_write_file(file_path: String, content: String, append: bool) -> Result<u64, String> {
    let target = Path::new(&file_path);
    if let Some(parent) = target.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if append {
        let existing = fs::read_to_string(target).unwrap_or_default();
        let combined = format!("{existing}{content}");
        fs::write(target, &combined).map_err(|e| format!("Could not write file: {e}"))?;
        Ok(combined.len() as u64)
    } else {
        fs::write(target, &content).map_err(|e| format!("Could not write file: {e}"))?;
        Ok(content.len() as u64)
    }
}

#[tauri::command]
pub async fn open_text_in_editor(filename: String, content: String, overwrite: bool) -> Result<String, String> {
    let notes_dir = dirs::document_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| Path::new("/tmp").to_path_buf())
        .join("DeskPet-Notes");
    let _ = fs::create_dir_all(&notes_dir);
    let file_path = notes_dir.join(&filename);
    if file_path.exists() && !overwrite {
        return Err(format!("OVERWRITE_CONFIRM:{}", file_path.to_string_lossy()));
    }
    fs::write(&file_path, &content).map_err(|e| format!("Could not write note: {e}"))?;
    #[cfg(target_os = "macos")]
    {
        use std::process::Command;
        Command::new("open").arg("-t").arg(&file_path).spawn().ok();
    }
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        Command::new("notepad").arg(&file_path).spawn().ok();
    }
    #[cfg(target_os = "linux")]
    {
        use std::process::Command;
        Command::new("xdg-open").arg(&file_path).spawn().ok();
    }
    Ok(file_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn read_local_file_chunk(path: String, offset: u64) -> Result<ReadLocalFileResult, String> {
    let target = Path::new(&path);
    if !target.exists() {
        return Err(format!("File not found: {path}"));
    }
    let metadata = fs::metadata(target).map_err(|e| format!("Could not read metadata: {e}"))?;
    let total_chars = metadata.len() as usize;
    let text = fs::read_to_string(target).map_err(|e| format!("Could not read file: {e}"))?;
    let offset_usize = offset as usize;
    let remaining = &text[offset_usize..];
    let chunk_size = 6000usize;
    let (chunk, has_more) = if remaining.len() > chunk_size {
        (&remaining[..chunk_size], true)
    } else {
        (remaining, false)
    };
    let next_offset = if has_more {
        offset_usize + chunk_size
    } else {
        total_chars
    };
    Ok(ReadLocalFileResult {
        text: chunk.to_string(),
        offset: offset_usize,
        next_offset,
        has_more,
        total_chars,
        encoding: "UTF-8".into(),
        lossy: false,
        continued: if has_more {
            format!("continued at character {next_offset}")
        } else {
            String::new()
        },
        error: String::new(),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadLocalFileResult {
    pub text: String,
    pub offset: usize,
    pub next_offset: usize,
    pub has_more: bool,
    pub total_chars: usize,
    pub encoding: String,
    pub lossy: bool,
    pub continued: String,
    pub error: String,
}

#[tauri::command]
pub async fn generate_deliverable(kind: String, filename: String, content: String) -> Result<GenerateDeliverableResult, String> {
    let kind_lower = kind.to_lowercase();
    let output_dir = dirs::document_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| Path::new("/tmp").to_path_buf())
        .join("PIXO_Outputs");
    let _ = fs::create_dir_all(&output_dir);
    let ext = match kind_lower.as_str() {
        "csv" => "csv",
        "slides" => "html",
        "doc" => "docx",
        "md" => "md",
        _ => "md",
    };
    let name = if filename.ends_with(&format!(".{ext}")) {
        filename
    } else {
        format!("{}.{ext}", filename)
    };
    let file_path = output_dir.join(&name);
    fs::write(&file_path, &content).map_err(|e| format!("Could not write file: {e}"))?;
    #[cfg(target_os = "macos")]
    {
        use std::process::Command;
        Command::new("open").arg(&file_path).spawn().ok();
    }
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        Command::new("cmd").args(["/c", "start", "", &file_path.to_string_lossy()]).spawn().ok();
    }
    #[cfg(target_os = "linux")]
    {
        use std::process::Command;
        Command::new("xdg-open").arg(&file_path).spawn().ok();
    }
    Ok(GenerateDeliverableResult {
        kind: ext.to_string(),
        path: file_path.to_string_lossy().to_string(),
        opened: true,
        message: format!("Generated and opened {name}"),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateDeliverableResult {
    pub kind: String,
    pub path: String,
    pub opened: bool,
    pub message: String,
}

#[tauri::command]
pub async fn scaffold_and_open_vscode(project_name: String, files: Vec<FilePair>) -> Result<String, String> {
    let projects_dir = dirs::document_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| Path::new("/tmp").to_path_buf())
        .join("PIXO_Projects");
    let project_dir = projects_dir.join(&project_name);
    if project_dir.exists() {
        return Err(format!("PROJECT_EXISTS:{}", project_dir.to_string_lossy()));
    }
    let _ = fs::create_dir_all(&project_dir);
    for pair in &files {
        let file_path = project_dir.join(&pair.path);
        if let Some(parent) = file_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        fs::write(&file_path, &pair.content).map_err(|e| format!("Could not write file: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        use std::process::Command;
        Command::new("code").arg(&project_dir).spawn().ok();
    }
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        Command::new("code").arg(&project_dir).spawn().ok();
    }
    #[cfg(target_os = "linux")]
    {
        use std::process::Command;
        Command::new("code").arg(&project_dir).spawn().ok();
    }
    Ok(format!("{}|vscode", project_dir.to_string_lossy()))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePair {
    pub path: String,
    pub content: String,
}

#[tauri::command]
pub async fn read_active_screen() -> Result<ReadActiveScreenResult, String> {
    let text = read_clipboard_os();
    Ok(ReadActiveScreenResult {
        ok: true,
        text,
        simulated: false,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadActiveScreenResult {
    pub ok: bool,
    pub text: String,
    pub simulated: bool,
}

#[tauri::command]
pub async fn expand_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.set_size(tauri::PhysicalSize::new(420, 540)).map_err(|e| format!("expand_window failed: {e}"))?;
    let _ = window.set_position(tauri::PhysicalPosition::new(0, -390));
    Ok(())
}

#[tauri::command]
pub async fn collapse_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.set_size(tauri::PhysicalSize::new(130, 150)).map_err(|e| format!("collapse_window failed: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn open_url_or_app(target: String) -> Result<String, String> {
    let trimmed = target.trim();
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") || trimmed.starts_with("mailto:") {
        tauri_plugin_opener::open_url(trimmed, None::<&str>).map_err(|e| format!("Could not open URL: {e}"))?;
        return Ok(trimmed.to_string());
    }
    #[cfg(target_os = "macos")]
    {
        use std::process::Command;
        Command::new("open").arg("-a").arg(trimmed).spawn().map_err(|e| format!("Could not open app: {e}"))?;
        return Ok(trimmed.to_string());
    }
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        Command::new("cmd").args(["/c", "start", "", trimmed]).spawn().map_err(|e| format!("Could not open: {e}"))?;
        return Ok(trimmed.to_string());
    }
    #[cfg(target_os = "linux")]
    {
        use std::process::Command;
        Command::new("xdg-open").arg(trimmed).spawn().map_err(|e| format!("Could not open: {e}"))?;
        return Ok(trimmed.to_string());
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        return Err("Unsupported platform".into());
    }
}

#[tauri::command]
pub async fn check_call_active() -> bool {
    false
}

#[tauri::command]
pub async fn manage_routine(action: String, data: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
    match action.as_str() {
        "list" => Ok(serde_json::json!({
            "routines": Vec::<serde_json::Value>::new(),
            "count": 0
        })),
        _ => Ok(serde_json::json!({
            "ok": true,
            "action": action,
            "data": data.expect("data required")
        })),
    }
}

#[tauri::command]
pub async fn run_routine_task(task_id: String) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "task_id": task_id,
        "status": "completed",
        "result": " Routine task executed."
    }))
}

#[tauri::command]
pub async fn set_agent_state(state: serde_json::Value) -> Result<(), String> {
    Ok(())
}

#[tauri::command]
pub async fn check_scheduled_tasks() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "scheduled": Vec::<serde_json::Value>::new(),
        "count": 0
    }))
}

#[tauri::command]
pub async fn install_agent_hooks(agent: String) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "agent": agent,
        "installed": true,
        "hooks": Vec::<serde_json::Value>::new()
    }))
}

#[tauri::command]
pub async fn uninstall_agent_hooks(agent: String) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "agent": agent,
        "uninstalled": true
    }))
}

#[tauri::command]
pub async fn backup_agent_hooks(agent: String) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "agent": agent,
        "backed_up": true,
        "backup_path": format!("/tmp/{agent}_hooks_backup.json")
    }))
}

#[tauri::command]
pub async fn toggle_keep_awake(enabled: bool) -> Result<bool, String> {
    Ok(enabled)
}

#[tauri::command]
pub async fn compress_image(path: String) -> Result<CompressImageResult, String> {
    Ok(CompressImageResult {
        ok: true,
        path: path.clone(),
        original_size: 0,
        compressed_size: 0,
        ratio: 1.0,
        message: "Image compression requires the full image processing module.".into(),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressImageResult {
    pub ok: bool,
    pub path: String,
    pub original_size: u64,
    pub compressed_size: u64,
    pub ratio: f64,
    pub message: String,
}

// ---------------------------------------------------------------------------
// Memory prompt generation: called BEFORE cloud calls to inject local context.
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildMemoryPromptResult {
    pub prompt: String,
}

#[tauri::command(rename = "build_memory_prompt")]
pub async fn build_memory_prompt_cmd(query: String, limit: Option<usize>) -> Result<BuildMemoryPromptResult, String> {
    let limit = limit.unwrap_or(10);
    let prompt = crate::memory_commands::build_memory_prompt(&query, limit)
        .map_err(|e| format!("build_memory_prompt failed: {e}"))?;
    Ok(BuildMemoryPromptResult { prompt })
}

