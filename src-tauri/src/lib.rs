mod account;
mod commands;
mod google_auth;
mod providers;
mod share;
mod updater;
mod visualizer;

use providers::metadata::{self, MetadataService};
use providers::soloist::SoloistService;
use tauri::{Manager, RunEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updater::UpdateService::default())
        .setup(|app| {
            // Soloist starts once the frontend says which Echoes account is
            // signed in (account_activate): each account has its own pairing.
            app.manage(MetadataService::new(app.handle().clone()));
            app.manage(SoloistService::new(app.handle().clone()));
            tauri::async_runtime::spawn(MetadataService::prefetch_loop(app.handle().clone()));
            tauri::async_runtime::spawn(updater::run(app.handle().clone()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            google_auth::google_sign_in,
            commands::account_activate,
            commands::account_deactivate,
            commands::account_claim_legacy,
            commands::account_decline_legacy,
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
            metadata::metadata_listening,
            metadata::metadata_wrapped,
            metadata::metadata_wrapped_genres,
            metadata::metadata_artist_images,
            metadata::metadata_artist_and_you,
            metadata::spotify_web_top,
            metadata::spotify_web_saved,
            share::save_picture,
            metadata::metadata_picks,
            metadata::metadata_search,
            metadata::metadata_settings,
            metadata::metadata_save_settings,
            metadata::metadata_monthly_listeners,
            metadata::metadata_motion_cover,
            metadata::spotify_web_status,
            metadata::spotify_web_set_client_id,
            metadata::spotify_web_use_builtin,
            metadata::spotify_web_sign_in,
            metadata::spotify_web_refresh_status,
            metadata::spotify_web_sign_out,
            metadata::spotify_web_liked_contains,
            metadata::spotify_web_set_liked,
            metadata::spotify_web_playlist_add,
            metadata::spotify_web_playlist_remove,
            metadata::recommend::recommend_songs,
            visualizer::visualizer_start,
            visualizer::visualizer_stop,
            updater::updater_state,
            updater::updater_check,
            updater::updater_install,
            updater::updater_later,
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
