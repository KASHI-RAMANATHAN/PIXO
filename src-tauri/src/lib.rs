// Pixo workspace library root
//
// This crate is the single Rust library for the PIXO local memory module.
// It owns the SQLite-backed facts, episodes, and tool outcomes, plus the public
// write/read/search/delete/export helpers that the rest of the app uses.
// The Tauri v2 app is built here: all commands are registered and the window is configured.

pub mod memory;
pub mod memory_commands;
pub mod command_wrappers;
pub mod active_window;
pub mod content_search;
pub mod downloads_watchdog;
pub mod eyedropper;
pub mod memory;
pub mod memory_commands;
pub mod command_wrappers;
pub mod memory;
pub mod memory_commands;
pub mod command_wrappers;
pub mod finder;
pub mod pet_tools;
pub mod vitals_engine;

// ---------------------------------------------------------------------------
// Re-exports from memory (used by other modules and by the frontend via Tauri)
// ---------------------------------------------------------------------------

pub use memory::Fact;
pub use memory::Episode;
pub use memory::ToolOutcome;
pub use memory::MemoryExport;
pub use memory::RankedHit;
pub use memory::remember_fact;
pub use memory::maybe_replace_fact;
pub use memory::log_episode;
pub use memory::record_tool_outcome;
pub use memory::search_memory;
pub use memory::list_facts;
pub use memory::list_episodes;
pub use memory::list_outcomes;
pub use memory::delete_fact;
pub use memory::delete_episode;
pub use memory::delete_outcome;
pub use memory::export_memory;
pub use memory::clear_all_memory;
pub use memory::open_memory;
pub use memory::memory_path;
pub use memory::init_schema;

// ---------------------------------------------------------------------------
// Tauri v2 app builder
// ---------------------------------------------------------------------------

use memory_commands::MemoryState;
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(MemoryState::new())
        .invoke_handler(tauri::generate_handler![
            // Memory commands (from memory_commands module)
            memory_commands::cmd_remember_fact,
            memory_commands::cmd_maybe_replace_fact,
            memory_commands::cmd_log_episode,
            memory_commands::cmd_record_tool_outcome,
            memory_commands::cmd_search_memory,
            memory_commands::cmd_list_facts,
            memory_commands::cmd_list_episodes,
            memory_commands::cmd_list_outcomes,
            memory_commands::cmd_delete_fact,
            memory_commands::cmd_delete_episode,
            memory_commands::cmd_delete_outcome,
            memory_commands::cmd_export_memory,
            memory_commands::cmd_clear_all_memory,
            memory_commands::cmd_memory_path,
            memory_commands::cmd_log_successful_action,
            memory_commands::cmd_record_local_action,
            // App commands (from command_wrappers module)
            command_wrappers::get_active_app,
            command_wrappers::get_media_status,
            command_wrappers::get_system_vitals,
            command_wrappers::pick_screen_color,
            command_wrappers::search_file_contents,
            command_wrappers::panic_clean,
            command_wrappers::panic_clean_preview,
            command_wrappers::get_panic_clean_journal,
            command_wrappers::undo_panic_clean,
            command_wrappers::launch_workspace,
            command_wrappers::run_safe_macro,
            command_wrappers::read_clipboard_text,
            command_wrappers::write_clipboard_text,
            command_wrappers::open_safe_url,
            command_wrappers::get_work_area,
            command_wrappers::get_exe_filename,
            command_wrappers::get_cursor_client_pos,
            command_wrappers::set_click_through,
            command_wrappers::start_mcp_server,
            command_wrappers::read_active_screen_text,
            command_wrappers::search_user_files,
            command_wrappers::find_local_files,
            command_wrappers::cancel_file_search,
            command_wrappers::open_local_path,
            command_wrappers::reveal_local_path,
            command_wrappers::get_default_projects_dir,
            command_wrappers::open_in_vscode,
            command_wrappers::stream_write_file,
            command_wrappers::open_text_in_editor,
            command_wrappers::read_local_file_chunk,
            command_wrappers::generate_deliverable,
            command_wrappers::scaffold_and_open_vscode,
            command_wrappers::read_active_screen,
            command_wrappers::expand_window,
            command_wrappers::collapse_window,
            command_wrappers::open_url_or_app,
            command_wrappers::check_call_active,
            command_wrappers::manage_routine,
            command_wrappers::run_routine_task,
            command_wrappers::set_agent_state,
            command_wrappers::check_scheduled_tasks,
            command_wrappers::install_agent_hooks,
            command_wrappers::uninstall_agent_hooks,
            command_wrappers::backup_agent_hooks,
            command_wrappers::toggle_keep_awake,
            command_wrappers::compress_image,
            command_wrappers::build_memory_prompt_cmd,
        ])
        .setup(|app| {
            // Spawn the system vitals polling loop so the frontend gets periodic updates.
            if let Some(window) = app.get_webview_window("main") {
                vitals_engine::spawn_vitals_loop(window.clone());
            }
            let _ = app.global_shortcut().register("Alt+Space").unwrap_or_else(|_| app.global_shortcut().register("Ctrl+Alt+P").unwrap_or_else(|_| ()));

            let toggle_hud_item =
                MenuItem::with_id(app, "toggle_hud", "Toggle Pet HUD", true, None::<&str>)?;
            let pause_item =
                MenuItem::with_id(app, "pause", "Pause / Resume Pet", true, None::<&str>)?;
            let settings_item = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit Pixo", true, None::<&str>)?;
            let menu =
                Menu::with_items(app, &[&toggle_hud_item, &pause_item, &settings_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip("Pixo")
                .show_menu_on_left_click(false)
                .on_menu_event(|app_handle, event| match event.id.as_ref() {
                    "toggle_hud" => {
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                        let _ = app_handle.emit("tray:toggle-hud", ());
                    }
                    "pause" => {
                        let _ = app_handle.emit("tray:toggle-pause", ());
                    }
                    "settings" => {
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                        let _ = app_handle.emit("tray:open-settings", ());
                    }
                    "quit" => {
                        app_handle.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app_handle = tray.app_handle();
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                        let _ = app_handle.emit("tray:toggle-hud", ());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;

            start_os_superpowers(app.handle().clone());

            // Start coding-agent HTTP listener
            start_agent_listener(app.handle().clone());

            // Start local routine scheduler (fires even when HUD is closed)
            start_routine_scheduler(app.handle().clone());

            // Start local pet simulation timer (3s read-only snapshots, no network/LLM)
            pet_state::start_loop(app.handle().clone());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::set_click_through,
            commands::get_cursor_client_pos,
            commands::get_active_app,
            commands::get_work_area,
            commands::get_exe_filename,
            commands::panic_clean,
            commands::undo_panic_clean,
            commands::get_media_status,
            commands::open_safe_url,
            commands::launch_workspace,
            commands::run_safe_macro,
            commands::read_clipboard_text,
            commands::search_user_files,
            commands::read_local_document,
            commands::open_local_path,
            commands::reveal_local_path,
            commands::get_default_projects_dir,
            commands::open_in_vscode,
            commands::stream_write_file,
            commands::open_text_in_editor,
            commands::read_active_screen_text,
            commands::write_to_notepad,
            commands::open_url_or_app,
            commands::find_local_files,
            commands::read_local_file,
            commands::scaffold_and_open_vscode,
            commands::read_active_screen,
            commands::toggle_keep_awake,
            commands::expand_window,
            commands::collapse_window,
            commands::compress_image,
            commands::check_call_active,
            commands::check_agent_hooks,
            commands::install_agent_hooks,
            commands::start_mcp_server,
            commands::get_agent_status,
            commands::set_agent_state,
            commands::get_agent_say_text,
            commands::clear_agent_say_text,
            commands::generate_deliverable,
            commands::manage_routine,
            commands::run_routine_task,
            commands::check_scheduled_tasks,
            commands::get_pet_state,
            commands::note_pet_interaction,
            vitals_engine::get_system_vitals,
            eyedropper::pick_screen_color,
            content_search::search_file_contents
        ])
        .run(tauri::generate_context!())
                .expect("error while running Pixo");
}

// ---------------------------------------------------------------------------
// Re-export command functions so generate_handler! can see them.
// ---------------------------------------------------------------------------

pub use memory_commands::cmd_remember_fact;
pub use memory_commands::cmd_maybe_replace_fact;
pub use memory_commands::cmd_log_episode;
pub use memory_commands::cmd_record_tool_outcome;
pub use memory_commands::cmd_search_memory;
pub use memory_commands::cmd_list_facts;
pub use memory_commands::cmd_list_episodes;
pub use memory_commands::cmd_list_outcomes;
pub use memory_commands::cmd_delete_fact;
pub use memory_commands::cmd_delete_episode;
pub use memory_commands::cmd_delete_outcome;
pub use memory_commands::cmd_export_memory;
pub use memory_commands::cmd_clear_all_memory;
pub use memory_commands::cmd_memory_path;

pub use active_window::poll_active_app as get_active_app;


