mod auth;
mod commands;
pub mod crypto;
mod db;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod http_auth;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod http_server;
mod import_export;
mod security;
mod totp;

use commands::AppState;
use std::sync::{Arc, Mutex};
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder.plugin(tauri_plugin_global_shortcut::Builder::new().build());

    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(tauri_plugin_barcode_scanner::init())
        .plugin(tauri_plugin_magpie_android::init());

    builder
        .setup(|app| {
            // Resolve cross-platform app data dir (legacy %APPDATA%\MagpieAuth on Windows;
            // standard app_data_dir on macOS and Android sandbox)
            let data_dir = crypto::resolve_data_dir(app.handle())
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))?;

            // Initialize/retrieve platform-protected IMK (DPAPI / macOS Keychain / Android Keystore)
            let imk = crypto::retrieve_imk_for_app(app.handle(), &data_dir)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))?;

            // Open SQLite vault inside data_dir
            let conn = db::init_db_at(&data_dir)?;

            let state = Arc::new(AppState {
                db: Mutex::new(conn),
                imk,
                session: security::SecuritySession::default(),
                data_dir,
            });
            app.manage(Arc::clone(&state));

            // macOS native menu bar (essential so Cmd+C / Cmd+V / Cmd+A work in WKWebView)
            #[cfg(target_os = "macos")]
            {
                use tauri::menu::{MenuBuilder, SubmenuBuilder};

                let app_submenu = SubmenuBuilder::new(app, "MagpieAuth")
                    .about(None)
                    .separator()
                    .services()
                    .separator()
                    .hide()
                    .hide_others()
                    .show_all()
                    .separator()
                    .quit()
                    .build()?;

                let edit_submenu = SubmenuBuilder::new(app, "Edit")
                    .undo()
                    .redo()
                    .separator()
                    .cut()
                    .copy()
                    .paste()
                    .select_all()
                    .build()?;

                let window_submenu = SubmenuBuilder::new(app, "Window")
                    .minimize()
                    .close_window()
                    .build()?;

                let menu_bar = MenuBuilder::new(app)
                    .items(&[&app_submenu, &edit_submenu, &window_submenu])
                    .build()?;
                app.set_menu(menu_bar)?;
            }

            // Desktop-only system tray & local Chrome extension HTTP server
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                use tauri::menu::{MenuBuilder, MenuItemBuilder};

                let show_i = MenuItemBuilder::with_id("show", "显示主界面 (Show)").build(app)?;
                let lock_i = MenuItemBuilder::with_id("lock", "立刻锁定 (Lock)").build(app)?;
                let quit_i = MenuItemBuilder::with_id("quit", "退出 (Exit)").build(app)?;

                app.manage(lock_i.clone());

                let menu = MenuBuilder::new(app)
                    .items(&[&show_i, &lock_i, &quit_i])
                    .build()?;

                let mut tray_builder = tauri::tray::TrayIconBuilder::with_id("main")
                    .tooltip("MagpieAuth")
                    .menu(&menu)
                    .on_menu_event(move |app, event| match event.id.as_ref() {
                        "show" => {
                            commands::toggle_window_visibility(app.clone());
                        }
                        "lock" => {
                            use tauri::Emitter;
                            let _ = app.emit("tray-lock-request", ());
                        }
                        "quit" => {
                            app.exit(0);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let tauri::tray::TrayIconEvent::Click {
                            button: tauri::tray::MouseButton::Left,
                            button_state: tauri::tray::MouseButtonState::Up,
                            ..
                        } = event
                        {
                            if let Some(window) = tray.app_handle().get_webview_window("main") {
                                let _ = window.unminimize();
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                        }
                    });

                if let Some(icon) = app.default_window_icon() {
                    tray_builder = tray_builder.icon(icon.clone());
                }

                tray_builder.build(app)?;

                // Spawn the loopback HTTP API server for Chrome browser extension
                let http_state = Arc::clone(&state);
                tauri::async_runtime::spawn(http_server::start_http_server(http_state));
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_platform_info,
            commands::set_screen_security,
            commands::move_to_background,
            commands::get_vault_items,
            commands::search_items,
            commands::add_item,
            commands::update_item,
            commands::delete_item,
            commands::get_password_plaintext,
            commands::get_totp_code,
            commands::increment_hotp_counter,
            commands::set_hotp_counter,
            commands::get_item_otp_meta,
            commands::get_item_otpauth_uri,
            commands::verify_system_auth,
            commands::check_system_auth_available,
            commands::set_pattern_lock,
            commands::verify_pattern_lock,
            commands::has_pattern_lock,
            commands::has_existing_vault,
            commands::parse_otpauth_uri,
            commands::build_otp_uri,
            commands::import_migration_entries,
            commands::get_remaining_seconds,
            commands::export_vault,
            commands::export_vault_bytes,
            commands::import_vault,
            commands::import_vault_bytes,
            commands::export_otp_uris,
            commands::export_otp_uris_text,
            commands::import_external_file,
            commands::import_external_text,
            commands::minimize_window,
            commands::close_window,
            commands::hide_window,
            commands::exit_app,
            commands::toggle_window_visibility,
            commands::get_labels,
            commands::add_label,
            commands::update_label,
            commands::delete_label,
            commands::register_global_shortcut,
            commands::sync_lock_state,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
