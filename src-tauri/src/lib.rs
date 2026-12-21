mod commands;
mod google_auth;
mod providers;

use providers::metadata::{self, MetadataService};
use providers::soloist::{config, SoloistService};
use tauri::{Manager, RunEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let service = SoloistService::new(app.handle().clone());
            let cfg = config::load(app.handle());
            if cfg.onboarding_done && cfg.auto_start {
                service.start();
            }
            app.manage(MetadataService::new(app.handle().clone()));
            app.manage(service);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            google_auth::google_sign_in,
            commands::soloist_get_setup,
            commands::soloist_save_setup,
            commands::soloist_remember_volume,
            commands::soloist_set_api_key,
            commands::soloist_clear_api_key,
            commands::soloist_check_exe,
            commands::soloist_start,
            commands::soloist_stop,
            commands::soloist_connection,
            commands::playback_snapshot,
            commands::playback_command,
            commands::soloist_open,
            metadata::metadata_playlists,
            metadata::metadata_playlist,
            metadata::metadata_album,
            metadata::metadata_artist,
            metadata::metadata_track,
            metadata::metadata_lyrics,
            metadata::metadata_profile_stats,
            metadata::metadata_settings,
            metadata::metadata_save_settings,
            metadata::metadata_monthly_listeners,
            metadata::spotify_web_status,
            metadata::spotify_web_set_client_id,
            metadata::spotify_web_use_builtin,
            metadata::spotify_web_sign_in,
            metadata::spotify_web_refresh_status,
            metadata::spotify_web_sign_out,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // Don't leave soloist.exe running after Echoes Music closes.
            if let RunEvent::Exit = event {
                if let Some(service) = app.try_state::<SoloistService>() {
                    service.shutdown();
                }
                if let Some(meta) = app.try_state::<MetadataService>() {
                    meta.flush();
                }
            }
        });
}
