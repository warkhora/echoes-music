//! Saves a picture made in the app (Echoes Wrapped) where the user chooses.

use base64::{engine::general_purpose::STANDARD, Engine};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";

/// Opens the save dialog, then writes the PNG in `data` (base64). The path
/// only ever comes from the dialog. False when the user cancels.
#[tauri::command]
pub async fn save_picture(app: AppHandle, name: String, data: String) -> Result<bool, String> {
    let bytes = STANDARD.decode(data).ok().filter(|b| b.starts_with(PNG)).ok_or("That isn't a picture.")?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().set_file_name(name).add_filter("Picture", &["png"]).save_file(move |path| drop(tx.send(path)));
    let Some(path) = rx.await.ok().flatten() else { return Ok(false) };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| format!("Couldn't save the picture: {e}"))?;
    Ok(true)
}
