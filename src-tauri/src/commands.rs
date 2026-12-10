use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::State;

use crate::{auth, crypto, db, import_export, security, totp};

/// Shared app state holding the database connection, IMK, session, and cross-platform data directory
pub struct AppState {
    pub db: Mutex<rusqlite::Connection>,
    pub imk: [u8; 32],
    pub session: security::SecuritySession,
    pub data_dir: PathBuf,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordResponse {
    pub success: bool,
    pub plaintext: Option<String>,
    pub error: Option<String>,
}

/// Platform capability metadata sent to frontend for OS-native UI adaptation
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    pub os: &'static str,
    pub is_mobile: bool,
    pub is_desktop: bool,
    pub supports_tray: bool,
    pub supports_global_shortcut: bool,
    pub supports_native_scanner: bool,
    pub supports_screen_security: bool,
}

#[tauri::command]
pub fn get_platform_info() -> PlatformInfo {
    #[cfg(windows)]
    const OS: &str = "windows";
    #[cfg(target_os = "macos")]
    const OS: &str = "macos";
    #[cfg(target_os = "android")]
    const OS: &str = "android";
    #[cfg(target_os = "ios")]
    const OS: &str = "ios";
    #[cfg(not(any(windows, target_os = "macos", target_os = "android", target_os = "ios")))]
    const OS: &str = "linux";

    let is_mobile = cfg!(any(target_os = "android", target_os = "ios"));
    let is_desktop = !is_mobile;

    PlatformInfo {
        os: OS,
        is_mobile,
        is_desktop,
        supports_tray: is_desktop,
        supports_global_shortcut: is_desktop,
        supports_native_scanner: cfg!(target_os = "android"),
        supports_screen_security: cfg!(target_os = "android"),
    }
}

/// Toggle Android FLAG_SECURE screen capture & recent-apps thumbnail protection
#[tauri::command]
pub fn set_screen_security(
    #[allow(unused_variables)] app: tauri::AppHandle,
    enabled: bool,
) -> Result<bool, String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_magpie_android::{MagpieAndroidExt, ScreenSecurityRequest};
        app.magpie_android()
            .set_screen_security(ScreenSecurityRequest { enabled })?;
    }
    Ok(enabled)
}

/// Move the Android app smoothly to the background (launcher) on double-back from root screen
#[tauri::command]
pub fn move_to_background(
    #[allow(unused_variables)] app: tauri::AppHandle,
) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_magpie_android::MagpieAndroidExt;
        app.magpie_android().move_to_background()?;
    }
    Ok(())
}

// ============================================================
// Vault CRUD Commands
// ============================================================

#[tauri::command]
pub fn get_vault_items(state: State<'_, Arc<AppState>>) -> Result<Vec<db::VaultItemBase>, String> {
    state.session.require_unlocked()?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::get_all_items(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn search_items(
    state: State<'_, Arc<AppState>>,
    query: String,
) -> Result<Vec<db::VaultItemBase>, String> {
    state.session.require_unlocked()?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::search_items(&conn, &query).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn add_item(state: State<'_, Arc<AppState>>, payload: db::ItemPayload) -> Result<String, String> {
    state.session.require_unlocked()?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::insert_item(&conn, &payload, &state.imk)
}

#[tauri::command]
pub fn update_item(
    state: State<'_, Arc<AppState>>,
    id: String,
    payload: db::ItemPayload,
) -> Result<(), String> {
    state.session.require_unlocked()?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::update_item(&conn, &id, &payload, &state.imk)
}

#[tauri::command]
pub fn delete_item(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    state.session.require_unlocked()?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::delete_item(&conn, &id)
}

// ============================================================
// Label CRUD Commands
// ============================================================

#[tauri::command]
pub fn get_labels(state: State<'_, Arc<AppState>>) -> Result<Vec<db::Label>, String> {
    state.session.require_unlocked()?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::get_all_labels(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn add_label(state: State<'_, Arc<AppState>>, payload: db::LabelPayload) -> Result<String, String> {
    state.session.require_unlocked()?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::insert_label(&conn, &payload)
}

#[tauri::command]
pub fn update_label(
    state: State<'_, Arc<AppState>>,
    id: String,
    payload: db::LabelPayload,
) -> Result<(), String> {
    state.session.require_unlocked()?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::update_label(&conn, &id, &payload)
}

#[tauri::command]
pub fn delete_label(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    state.session.require_unlocked()?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::delete_label(&conn, &id)
}

// ============================================================
// Sensitive Data Access (requires unlocked session)
// ============================================================

#[tauri::command]
pub fn get_password_plaintext(state: State<'_, Arc<AppState>>, id: String) -> PasswordResponse {
    if let Err(e) = state.session.require_unlocked() {
        return PasswordResponse {
            success: false,
            plaintext: None,
            error: Some(e),
        };
    }

    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(e) => {
            return PasswordResponse {
                success: false,
                plaintext: None,
                error: Some(e.to_string()),
            }
        }
    };

    match db::get_encrypted_password(&conn, &id) {
        Ok(Some(blob)) => match crypto::decrypt_field(&blob, &state.imk, id.as_bytes()) {
            Ok(plaintext) => PasswordResponse {
                success: true,
                plaintext: Some(String::from_utf8_lossy(&plaintext).to_string()),
                error: None,
            },
            Err(e) => PasswordResponse {
                success: false,
                plaintext: None,
                error: Some(e.to_string()),
            },
        },
        Ok(None) => PasswordResponse {
            success: false,
            plaintext: None,
            error: Some("No password stored for this item".into()),
        },
        Err(e) => PasswordResponse {
            success: false,
            plaintext: None,
            error: Some(e),
        },
    }
}

#[tauri::command]
pub fn get_totp_code(
    state: State<'_, Arc<AppState>>,
    id: String,
    time_offset_secs: Option<i64>,
) -> totp::TotpCodeResponse {
    if let Err(e) = state.session.require_unlocked() {
        return totp::TotpCodeResponse::err(e);
    }

    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(e) => return totp::TotpCodeResponse::err(e.to_string()),
    };

    match db::get_encrypted_totp_secret(&conn, &id) {
        Ok(Some(blob)) => match crypto::decrypt_field(&blob, &state.imk, id.as_bytes()) {
            Ok(secret_bytes) => {
                let secret_str = String::from_utf8_lossy(&secret_bytes).to_string();
                totp::generate_totp_code_with_offset(&secret_str, time_offset_secs.unwrap_or(0))
            }
            Err(e) => totp::TotpCodeResponse::err(e.to_string()),
        },
        Ok(None) => totp::TotpCodeResponse::err("No OTP secret stored for this item"),
        Err(e) => totp::TotpCodeResponse::err(e),
    }
}

/// Shared helper to advance or set an HOTP item's counter in DB and return the new OTP code
pub fn update_hotp_counter_internal(
    conn: &rusqlite::Connection,
    imk: &[u8; 32],
    id: &str,
    next_counter: Option<u64>,
) -> totp::TotpCodeResponse {
    let (title, account, blob_opt) = match db::get_item_otp_record(conn, id) {
        Ok(rec) => rec,
        Err(e) => return totp::TotpCodeResponse::err(e),
    };

    let Some(blob) = blob_opt else {
        return totp::TotpCodeResponse::err("No OTP secret stored for this item");
    };

    let secret_bytes = match crypto::decrypt_field(&blob, imk, id.as_bytes()) {
        Ok(b) => b,
        Err(e) => return totp::TotpCodeResponse::err(e.to_string()),
    };

    let secret_str = String::from_utf8_lossy(&secret_bytes).to_string();
    let mut cfg = match totp::parse_stored_secret(&secret_str) {
        Ok(c) => c,
        Err(e) => return totp::TotpCodeResponse::err(e),
    };

    if cfg.otp_type != totp::OtpType::Hotp {
        return totp::TotpCodeResponse::err("Item is not configured as HOTP");
    }

    cfg.counter = match next_counter {
        Some(c) => c,
        None => cfg.counter.saturating_add(1),
    };

    let updated_uri = cfg.to_uri(Some(&title), account.as_deref());
    if let Err(e) = db::update_encrypted_totp_secret(conn, id, &updated_uri, imk) {
        return totp::TotpCodeResponse::err(e);
    }

    totp::generate_totp_code(&updated_uri)
}

#[tauri::command]
pub fn increment_hotp_counter(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> totp::TotpCodeResponse {
    if let Err(e) = state.session.require_unlocked() {
        return totp::TotpCodeResponse::err(e);
    }

    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(e) => return totp::TotpCodeResponse::err(e.to_string()),
    };

    update_hotp_counter_internal(&conn, &state.imk, &id, None)
}

#[tauri::command]
pub fn set_hotp_counter(
    state: State<'_, Arc<AppState>>,
    id: String,
    counter: u64,
) -> totp::TotpCodeResponse {
    if let Err(e) = state.session.require_unlocked() {
        return totp::TotpCodeResponse::err(e);
    }

    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(e) => return totp::TotpCodeResponse::err(e.to_string()),
    };

    update_hotp_counter_internal(&conn, &state.imk, &id, Some(counter))
}

#[tauri::command]
pub fn get_item_otp_meta(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<totp::OtpMetaResponse, String> {
    state.session.require_unlocked()?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;

    let blob = db::get_encrypted_totp_secret(&conn, &id)?
        .ok_or_else(|| "No OTP secret stored for this item".to_string())?;
    let secret_bytes =
        crypto::decrypt_field(&blob, &state.imk, id.as_bytes()).map_err(|e| e.to_string())?;
    let secret_str = String::from_utf8_lossy(&secret_bytes).to_string();
    let cfg = totp::parse_stored_secret(&secret_str)?;
    Ok(cfg.meta())
}

#[tauri::command]
pub fn get_item_otpauth_uri(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<String, String> {
    state.session.require_unlocked()?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;

    let (title, account, blob_opt) = db::get_item_otp_record(&conn, &id)?;
    let blob = blob_opt.ok_or_else(|| "No OTP secret stored for this item".to_string())?;
    let secret_bytes =
        crypto::decrypt_field(&blob, &state.imk, id.as_bytes()).map_err(|e| e.to_string())?;
    let secret_str = String::from_utf8_lossy(&secret_bytes).to_string();
    let cfg = totp::parse_stored_secret(&secret_str)?;
    Ok(cfg.to_uri(Some(&title), account.as_deref()))
}

// ============================================================
// System Auth & Pattern Auth
// ============================================================

#[tauri::command]
pub async fn verify_system_auth(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: State<'_, Arc<AppState>>,
) -> Result<bool, String> {
    let verified = auth::verify_user(&app, window).await?;
    if verified {
        state.session.unlock();
    }
    Ok(verified)
}

#[tauri::command]
pub async fn check_system_auth_available(app: tauri::AppHandle) -> bool {
    auth::is_auth_available(&app).await
}

#[tauri::command]
pub fn set_pattern_lock(state: State<'_, Arc<AppState>>, pattern: String) -> Result<(), String> {
    if pattern.is_empty() {
        return Err("Pattern cannot be empty".into());
    }

    let has_existing_pattern = crypto::retrieve_pattern_in(&state.data_dir)
        .map_err(|e| e.to_string())?
        .is_some();
    let has_existing_items = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        db::has_any_items(&conn).map_err(|e| e.to_string())?
    };

    if has_existing_pattern || has_existing_items {
        state.session.require_unlocked()?;
    }

    let hash = crypto::hash_pattern(&pattern).map_err(|e| e.to_string())?;
    crypto::store_pattern_in(&state.data_dir, &hash).map_err(|e| e.to_string())?;
    state.session.unlock();
    Ok(())
}

#[tauri::command]
pub fn verify_pattern_lock(state: State<'_, Arc<AppState>>, pattern: String) -> Result<bool, String> {
    match crypto::retrieve_pattern_in(&state.data_dir) {
        Ok(Some(hash)) => verify_pattern_lock_with_hash(&state.session, &pattern, &hash),
        Ok(None) => Err("No pattern set".into()),
        Err(e) => Err(e.to_string()),
    }
}

fn verify_pattern_lock_with_hash(
    session: &security::SecuritySession,
    pattern: &str,
    stored_hash: &str,
) -> Result<bool, String> {
    if let Err(remaining_secs) = session.check_rate_limit() {
        return Err(format!(
            "Too many failed attempts. Try again in {} seconds.",
            remaining_secs
        ));
    }

    let verified = crypto::verify_pattern(pattern, stored_hash).map_err(|e| e.to_string())?;
    if verified {
        session.reset_failed_attempts();
        session.unlock();
    } else {
        session.record_failed_attempt();
    }

    Ok(verified)
}

#[tauri::command]
pub fn has_pattern_lock(state: State<'_, Arc<AppState>>) -> bool {
    crypto::retrieve_pattern_in(&state.data_dir)
        .map(|opt| opt.is_some())
        .unwrap_or(false)
}

/// Detect whether this installation already has existing vault items or a pattern lock on disk.
/// Prevents upgrades or WebView cache resets from getting stuck on SetupWizard.
#[tauri::command]
pub fn has_existing_vault(state: State<'_, Arc<AppState>>) -> bool {
    if crypto::retrieve_pattern_in(&state.data_dir)
        .map(|opt| opt.is_some())
        .unwrap_or(false)
    {
        return true;
    }
    if let Ok(conn) = state.db.lock() {
        if matches!(db::has_any_items(&conn), Ok(true)) {
            return true;
        }
    }
    false
}

// ============================================================
// OTP URI / Migration / Config Builders
// ============================================================

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtpauthParseResult {
    pub success: bool,
    pub secret: Option<String>,
    pub issuer: Option<String>,
    pub account_name: Option<String>,
    pub otp_type: Option<totp::OtpType>,
    pub algorithm: Option<totp::OtpAlgorithm>,
    pub digits: Option<usize>,
    pub period: Option<u64>,
    pub counter: Option<u64>,
    pub t0: Option<i64>,
    pub normalized_uri: Option<String>,
    pub migration_entries: Option<Vec<totp::ParsedOtpEntry>>,
    pub error: Option<String>,
}

impl OtpauthParseResult {
    fn from_config(cfg: totp::OtpConfig) -> Self {
        let normalized_uri = cfg.to_uri(None, None);
        Self {
            success: true,
            secret: Some(cfg.secret),
            issuer: cfg.issuer,
            account_name: cfg.account_name,
            otp_type: Some(cfg.otp_type),
            algorithm: Some(cfg.algorithm),
            digits: Some(cfg.digits),
            period: Some(cfg.period),
            counter: Some(cfg.counter),
            t0: Some(cfg.t0),
            normalized_uri: Some(normalized_uri),
            migration_entries: None,
            error: None,
        }
    }

    fn err(msg: impl Into<String>) -> Self {
        Self {
            success: false,
            secret: None,
            issuer: None,
            account_name: None,
            otp_type: None,
            algorithm: None,
            digits: None,
            period: None,
            counter: None,
            t0: None,
            normalized_uri: None,
            migration_entries: None,
            error: Some(msg.into()),
        }
    }
}

#[tauri::command]
pub fn parse_otpauth_uri(uri: String) -> OtpauthParseResult {
    let trimmed = uri.trim();
    if trimmed.is_empty() {
        return OtpauthParseResult::err("Empty OTP input");
    }

    if totp::is_migration_uri(trimmed) {
        return match totp::parse_otpauth_migration_uri(trimmed) {
            Ok(entries) => {
                let first = entries.first().cloned();
                OtpauthParseResult {
                    success: true,
                    secret: first.as_ref().map(|e| e.secret.clone()),
                    issuer: first.as_ref().and_then(|e| e.issuer.clone()),
                    account_name: first.as_ref().and_then(|e| e.account_name.clone()),
                    otp_type: first.as_ref().map(|e| e.otp_type),
                    algorithm: first.as_ref().map(|e| e.algorithm),
                    digits: first.as_ref().map(|e| e.digits),
                    period: first.as_ref().map(|e| e.period),
                    counter: first.as_ref().map(|e| e.counter),
                    t0: first.as_ref().map(|e| e.t0),
                    normalized_uri: first.as_ref().map(|e| e.uri.clone()),
                    migration_entries: Some(entries),
                    error: None,
                }
            }
            Err(e) => OtpauthParseResult::err(e),
        };
    }

    if trimmed.starts_with('{') && trimmed.ends_with('}') {
        return match import_export::parse_single_json_otp(trimmed) {
            Ok(cfg) => OtpauthParseResult::from_config(cfg),
            Err(e) => OtpauthParseResult::err(e),
        };
    }

    match totp::parse_otp_uri_config(trimmed) {
        Ok(cfg) => OtpauthParseResult::from_config(cfg),
        Err(e) => OtpauthParseResult::err(e),
    }
}

#[tauri::command]
pub fn build_otp_uri(config: totp::OtpConfigInput) -> Result<String, String> {
    let cfg = totp::build_otp_config(&config)?;
    Ok(cfg.to_uri(None, None))
}

#[tauri::command]
pub fn get_remaining_seconds() -> u64 {
    totp::get_remaining_seconds()
}

// ============================================================
// Export / Import (.magpie + Multi-format External Imports + URI Export)
// Includes both file-path commands (desktop) and content/bytes commands (Android SAF compatible)
// ============================================================

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportItem {
    #[serde(default)]
    id: String,
    title: String,
    #[serde(default)]
    account: Option<String>,
    #[serde(default)]
    password_plaintext: Option<String>,
    #[serde(default)]
    totp_secret_plaintext: Option<String>,
    #[serde(default)]
    label_id: Option<String>,
    #[serde(default)]
    created_at: i64,
    #[serde(default)]
    updated_at: i64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportData {
    #[serde(default = "default_export_version")]
    version: u32,
    #[serde(default)]
    exported_at: i64,
    #[serde(default)]
    items: Vec<ExportItem>,
    #[serde(default)]
    labels: Vec<db::Label>,
}

fn default_export_version() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationImportItem {
    pub title: String,
    pub account: Option<String>,
    pub otp_uri: String,
    pub label_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportTextResponse {
    pub content: String,
    pub count: u32,
}

async fn require_export_import_auth(
    app: &tauri::AppHandle,
    window: tauri::Window,
    state: &Arc<AppState>,
) -> Result<(), String> {
    state.session.require_unlocked()?;
    if auth::is_auth_available(app).await {
        match auth::verify_user(app, window).await {
            Ok(true) => Ok(()),
            Ok(false) => Err("Authentication denied".into()),
            Err(e) => Err(format!("Authentication error: {}", e)),
        }
    } else {
        // Device has no OS biometric/PIN configured; rely on already-verified Pattern Lock session
        Ok(())
    }
}

fn build_existing_dedup_sets(
    conn: &rusqlite::Connection,
    imk: &[u8; 32],
) -> (HashSet<String>, HashSet<(String, String, String)>) {
    let mut otp_keys: HashSet<String> = HashSet::new();
    let mut pw_keys: HashSet<(String, String, String)> = HashSet::new();

    if let Ok(existing_items) = db::get_all_full_items(conn) {
        for item in existing_items {
            if let Some(blob) = item.encrypted_totp_secret.as_ref() {
                if let Ok(bytes) = crypto::decrypt_field(blob, imk, item.id.as_bytes()) {
                    let s = String::from_utf8_lossy(&bytes);
                    if let Ok(cfg) = totp::parse_stored_secret(&s) {
                        otp_keys.insert(format!("{:?}:{}", cfg.otp_type, cfg.secret));
                    }
                }
            } else if let Some(blob) = item.encrypted_password.as_ref() {
                if let Ok(bytes) = crypto::decrypt_field(blob, imk, item.id.as_bytes()) {
                    let pw = String::from_utf8_lossy(&bytes).to_string();
                    pw_keys.insert((
                        item.title.trim().to_ascii_lowercase(),
                        item.account
                            .as_deref()
                            .unwrap_or("")
                            .trim()
                            .to_ascii_lowercase(),
                        pw,
                    ));
                }
            }
        }
    }

    (otp_keys, pw_keys)
}

fn persist_imported_entries(
    conn: &rusqlite::Connection,
    imk: &[u8; 32],
    format: String,
    entries: Vec<import_export::ImportedEntry>,
    initial_errors: Vec<String>,
    skip_duplicates: bool,
) -> import_export::ImportSummary {
    let (mut existing_otp_keys, mut existing_pw_keys) = if skip_duplicates {
        build_existing_dedup_sets(conn, imk)
    } else {
        (HashSet::new(), HashSet::new())
    };

    let mut imported = 0u32;
    let mut skipped_duplicates = 0u32;
    let mut errors = initial_errors;
    let mut failed = errors.len() as u32;

    for entry in entries {
        if skip_duplicates {
            if let Some(uri) = entry.otp_uri.as_deref() {
                if let Ok(cfg) = totp::parse_stored_secret(uri) {
                    let key = format!("{:?}:{}", cfg.otp_type, cfg.secret);
                    if existing_otp_keys.contains(&key) {
                        skipped_duplicates += 1;
                        continue;
                    }
                    existing_otp_keys.insert(key);
                }
            } else if let Some(pw) = entry.password.as_deref() {
                let key = (
                    entry.title.trim().to_ascii_lowercase(),
                    entry
                        .account
                        .as_deref()
                        .unwrap_or("")
                        .trim()
                        .to_ascii_lowercase(),
                    pw.to_string(),
                );
                if existing_pw_keys.contains(&key) {
                    skipped_duplicates += 1;
                    continue;
                }
                existing_pw_keys.insert(key);
            }
        }

        let label_id = entry
            .label_name
            .as_deref()
            .and_then(|name| db::find_or_create_label_by_name(conn, name).ok());

        let payload = db::ItemPayload {
            title: entry.title.clone(),
            account: entry.account.clone(),
            password: entry
                .password
                .clone()
                .map(db::SecretField::Set)
                .unwrap_or(db::SecretField::Clear),
            totp_secret: entry
                .otp_uri
                .clone()
                .map(db::SecretField::Set)
                .unwrap_or(db::SecretField::Clear),
            label_id,
        };

        match db::insert_item(conn, &payload, imk) {
            Ok(_) => imported += 1,
            Err(e) => {
                failed += 1;
                errors.push(format!("'{}': {}", entry.title, e));
            }
        }
    }

    import_export::ImportSummary {
        format,
        imported,
        skipped_duplicates,
        failed,
        errors,
    }
}

fn build_encrypted_magpie_bytes(state: &Arc<AppState>, password: &str) -> Result<Vec<u8>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let items = db::get_all_full_items(&conn).map_err(|e| e.to_string())?;
    let labels = db::get_all_labels(&conn).unwrap_or_default();

    if items.is_empty() && labels.is_empty() {
        return Err("Vault is empty — nothing to export".into());
    }

    let export_items: Vec<ExportItem> = items
        .iter()
        .map(|item| {
            let password_plaintext = item.encrypted_password.as_ref().and_then(|blob| {
                crypto::decrypt_field(blob, &state.imk, item.id.as_bytes())
                    .ok()
                    .map(|b| String::from_utf8_lossy(&b).to_string())
            });

            let totp_secret_plaintext = item.encrypted_totp_secret.as_ref().and_then(|blob| {
                crypto::decrypt_field(blob, &state.imk, item.id.as_bytes())
                    .ok()
                    .map(|b| String::from_utf8_lossy(&b).to_string())
            });

            ExportItem {
                id: item.id.clone(),
                title: item.title.clone(),
                account: item.account.clone(),
                password_plaintext,
                totp_secret_plaintext,
                label_id: item.label_id.clone(),
                created_at: item.created_at,
                updated_at: item.updated_at,
            }
        })
        .collect();

    let export_data = ExportData {
        version: 2,
        exported_at: chrono::Utc::now().timestamp_millis(),
        items: export_items,
        labels,
    };

    let json = serde_json::to_vec(&export_data).map_err(|e| e.to_string())?;
    crypto::encrypt_export(&json, password).map_err(|e| e.to_string())
}

fn import_magpie_bytes_into_conn(
    conn: &mut rusqlite::Connection,
    imk: &[u8; 32],
    file_bytes: &[u8],
    password: &str,
    skip_duplicates: bool,
) -> Result<import_export::ImportSummary, String> {
    let decrypted = crypto::decrypt_import(file_bytes, password).map_err(|e| e.to_string())?;
    let export_data: ExportData =
        serde_json::from_slice(&decrypted).map_err(|e| format!("Invalid backup format: {}", e))?;

    let tx = conn
        .transaction()
        .map_err(|e| format!("Failed to start import transaction: {}", e))?;

    let (mut existing_otp_keys, mut existing_pw_keys) = if skip_duplicates {
        build_existing_dedup_sets(&tx, imk)
    } else {
        (HashSet::new(), HashSet::new())
    };

    // Load existing labels so cross-device imports reuse matching IDs OR case-insensitive same-name labels
    let mut existing_label_ids: HashSet<String> = HashSet::new();
    let mut label_name_to_id: HashMap<String, String> = HashMap::new();
    if let Ok(existing_labels) = db::get_all_labels(&tx) {
        for lbl in existing_labels {
            existing_label_ids.insert(lbl.id.clone());
            label_name_to_id
                .entry(lbl.name.trim().to_ascii_lowercase())
                .or_insert(lbl.id);
        }
    }

    let mut label_id_map: HashMap<String, String> = HashMap::new();
    if export_data.version >= 2 || !export_data.labels.is_empty() {
        for label in &export_data.labels {
            let norm_name = label.name.trim().to_ascii_lowercase();
            if existing_label_ids.contains(&label.id) {
                label_id_map.insert(label.id.clone(), label.id.clone());
            } else if let Some(existing_id) = label_name_to_id.get(&norm_name) {
                label_id_map.insert(label.id.clone(), existing_id.clone());
            } else {
                let created_at = if label.created_at > 0 {
                    label.created_at
                } else {
                    chrono::Utc::now().timestamp_millis()
                };
                if tx
                    .execute(
                        "INSERT INTO labels (id, name, color, created_at) VALUES (?1, ?2, ?3, ?4)",
                        rusqlite::params![label.id, label.name, label.color, created_at],
                    )
                    .is_ok()
                {
                    existing_label_ids.insert(label.id.clone());
                    label_name_to_id
                        .entry(norm_name)
                        .or_insert_with(|| label.id.clone());
                    label_id_map.insert(label.id.clone(), label.id.clone());
                }
            }
        }
    }

    let mut imported = 0u32;
    let mut skipped_duplicates = 0u32;
    let mut failed = 0u32;
    let mut errors: Vec<String> = Vec::new();

    for item in &export_data.items {
        let cleaned_password = item
            .password_plaintext
            .as_ref()
            .filter(|s| !s.is_empty())
            .cloned();
        let cleaned_totp = item
            .totp_secret_plaintext
            .as_ref()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        if skip_duplicates {
            if let Some(ref secret_raw) = cleaned_totp {
                if let Ok(cfg) = totp::parse_stored_secret(secret_raw) {
                    let key = format!("{:?}:{}", cfg.otp_type, cfg.secret);
                    if existing_otp_keys.contains(&key) {
                        skipped_duplicates += 1;
                        continue;
                    }
                    existing_otp_keys.insert(key);
                }
            } else if let Some(ref pw) = cleaned_password {
                let key = (
                    item.title.trim().to_ascii_lowercase(),
                    item.account
                        .as_deref()
                        .unwrap_or("")
                        .trim()
                        .to_ascii_lowercase(),
                    pw.clone(),
                );
                if existing_pw_keys.contains(&key) {
                    skipped_duplicates += 1;
                    continue;
                }
                existing_pw_keys.insert(key);
            }
        }

        let resolved_label_id = item.label_id.as_ref().and_then(|old_id| {
            label_id_map
                .get(old_id)
                .cloned()
                .or_else(|| existing_label_ids.contains(old_id).then(|| old_id.clone()))
        });

        let payload = db::ItemPayload {
            title: item.title.clone(),
            account: item.account.clone(),
            password: cleaned_password
                .map(db::SecretField::Set)
                .unwrap_or(db::SecretField::Clear),
            totp_secret: cleaned_totp
                .map(db::SecretField::Set)
                .unwrap_or(db::SecretField::Clear),
            label_id: resolved_label_id,
        };
        match db::insert_item(&tx, &payload, imk) {
            Ok(_) => imported += 1,
            Err(e) => {
                failed += 1;
                errors.push(format!("'{}': {}", item.title, e));
            }
        }
    }

    tx.commit()
        .map_err(|e| format!("Failed to commit import transaction: {}", e))?;

    Ok(import_export::ImportSummary {
        format: "MagpieAuth Backup".into(),
        imported,
        skipped_duplicates,
        failed,
        errors,
    })
}

fn import_magpie_bytes_internal(
    state: &Arc<AppState>,
    file_bytes: &[u8],
    password: &str,
    skip_duplicates: bool,
) -> Result<import_export::ImportSummary, String> {
    let mut conn = state.db.lock().map_err(|e| e.to_string())?;
    import_magpie_bytes_into_conn(&mut conn, &state.imk, file_bytes, password, skip_duplicates)
}

fn build_otp_uris_text(state: &Arc<AppState>) -> Result<ExportTextResponse, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let items = db::get_all_full_items(&conn).map_err(|e| e.to_string())?;

    let mut lines = Vec::new();
    for item in &items {
        let Some(blob) = item.encrypted_totp_secret.as_ref() else {
            continue;
        };
        if let Ok(bytes) = crypto::decrypt_field(blob, &state.imk, item.id.as_bytes()) {
            let raw = String::from_utf8_lossy(&bytes);
            if let Ok(cfg) = totp::parse_stored_secret(&raw) {
                lines.push(cfg.to_uri(Some(&item.title), item.account.as_deref()));
            }
        }
    }

    if lines.is_empty() {
        return Err("No OTP items found to export".into());
    }

    let count = lines.len() as u32;
    Ok(ExportTextResponse {
        content: lines.join("\n"),
        count,
    })
}

#[tauri::command]
pub fn import_migration_entries(
    state: State<'_, Arc<AppState>>,
    entries: Vec<MigrationImportItem>,
    skip_duplicates: Option<bool>,
) -> Result<import_export::ImportSummary, String> {
    state.session.require_unlocked()?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let do_dedup = skip_duplicates.unwrap_or(true);

    let (mut existing_otp_keys, _) = if do_dedup {
        build_existing_dedup_sets(&conn, &state.imk)
    } else {
        (HashSet::new(), HashSet::new())
    };

    let mut imported = 0u32;
    let mut skipped_duplicates = 0u32;
    let mut failed = 0u32;
    let mut errors = Vec::new();

    for entry in entries {
        let cfg = match totp::parse_stored_secret(&entry.otp_uri) {
            Ok(c) => c,
            Err(e) => {
                failed += 1;
                errors.push(format!("'{}': {}", entry.title, e));
                continue;
            }
        };

        let key = format!("{:?}:{}", cfg.otp_type, cfg.secret);
        if do_dedup && existing_otp_keys.contains(&key) {
            skipped_duplicates += 1;
            continue;
        }
        existing_otp_keys.insert(key);

        let normalized_uri = cfg.to_uri(Some(&entry.title), entry.account.as_deref());
        let payload = db::ItemPayload {
            title: entry.title.clone(),
            account: entry.account.clone(),
            password: db::SecretField::Clear,
            totp_secret: db::SecretField::Set(normalized_uri),
            label_id: entry.label_id.clone(),
        };

        match db::insert_item(&conn, &payload, &state.imk) {
            Ok(_) => imported += 1,
            Err(e) => {
                failed += 1;
                errors.push(format!("'{}': {}", entry.title, e));
            }
        }
    }

    Ok(import_export::ImportSummary {
        format: "Google Authenticator Migration".into(),
        imported,
        skipped_duplicates,
        failed,
        errors,
    })
}

#[tauri::command]
pub async fn import_external_file(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: State<'_, Arc<AppState>>,
    file_path: String,
    skip_duplicates: Option<bool>,
) -> Result<import_export::ImportSummary, String> {
    require_export_import_auth(&app, window, &state).await?;
    let content = std::fs::read_to_string(&file_path)
        .map_err(|e| format!("Failed to read file as UTF-8 text: {}", e))?;
    let batch = import_export::parse_external_import_content(&content, Some(&file_path))?;

    let conn = state.db.lock().map_err(|e| e.to_string())?;
    Ok(persist_imported_entries(
        &conn,
        &state.imk,
        batch.format,
        batch.entries,
        batch.errors,
        skip_duplicates.unwrap_or(true),
    ))
}

/// Cross-platform text import (works with Android SAF content:// via plugin-fs)
#[tauri::command]
pub async fn import_external_text(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: State<'_, Arc<AppState>>,
    content: String,
    file_hint: Option<String>,
    skip_duplicates: Option<bool>,
) -> Result<import_export::ImportSummary, String> {
    require_export_import_auth(&app, window, &state).await?;
    let batch = import_export::parse_external_import_content(&content, file_hint.as_deref())?;

    let conn = state.db.lock().map_err(|e| e.to_string())?;
    Ok(persist_imported_entries(
        &conn,
        &state.imk,
        batch.format,
        batch.entries,
        batch.errors,
        skip_duplicates.unwrap_or(true),
    ))
}

#[tauri::command]
pub async fn export_otp_uris(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: State<'_, Arc<AppState>>,
    file_path: String,
) -> Result<u32, String> {
    require_export_import_auth(&app, window, &state).await?;
    let exported = build_otp_uris_text(&state)?;
    std::fs::write(&file_path, exported.content).map_err(|e| e.to_string())?;
    Ok(exported.count)
}

/// Cross-platform OTP URI text export (frontend writes via plugin-fs on Android)
#[tauri::command]
pub async fn export_otp_uris_text(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: State<'_, Arc<AppState>>,
) -> Result<ExportTextResponse, String> {
    require_export_import_auth(&app, window, &state).await?;
    build_otp_uris_text(&state)
}

#[tauri::command]
pub async fn export_vault(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: State<'_, Arc<AppState>>,
    password: String,
    file_path: String,
) -> Result<(), String> {
    require_export_import_auth(&app, window, &state).await?;
    let encrypted = build_encrypted_magpie_bytes(&state, &password)?;
    std::fs::write(&file_path, &encrypted).map_err(|e| e.to_string())?;
    Ok(())
}

/// Cross-platform encrypted .magpie export returning bytes for plugin-fs save
#[tauri::command]
pub async fn export_vault_bytes(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: State<'_, Arc<AppState>>,
    password: String,
) -> Result<Vec<u8>, String> {
    require_export_import_auth(&app, window, &state).await?;
    build_encrypted_magpie_bytes(&state, &password)
}

#[tauri::command]
pub async fn import_vault(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: State<'_, Arc<AppState>>,
    file_path: String,
    password: String,
    skip_duplicates: Option<bool>,
) -> Result<import_export::ImportSummary, String> {
    require_export_import_auth(&app, window, &state).await?;
    let file_bytes = std::fs::read(&file_path).map_err(|e| e.to_string())?;
    import_magpie_bytes_internal(&state, &file_bytes, &password, skip_duplicates.unwrap_or(true))
}

/// Cross-platform encrypted .magpie import from raw bytes read by plugin-fs
#[tauri::command]
pub async fn import_vault_bytes(
    app: tauri::AppHandle,
    window: tauri::Window,
    state: State<'_, Arc<AppState>>,
    file_bytes: Vec<u8>,
    password: String,
    skip_duplicates: Option<bool>,
) -> Result<import_export::ImportSummary, String> {
    require_export_import_auth(&app, window, &state).await?;
    import_magpie_bytes_internal(&state, &file_bytes, &password, skip_duplicates.unwrap_or(true))
}

// ============================================================
// Window Controls, Tray & Global Shortcuts (Desktop vs Mobile)
// ============================================================

#[tauri::command]
pub fn minimize_window(#[allow(unused_variables)] window: tauri::Window) {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    if let Err(e) = window.minimize() {
        eprintln!("Failed to minimize window: {}", e);
    }
}

#[tauri::command]
pub fn close_window(#[allow(unused_variables)] window: tauri::Window) {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    if let Err(e) = window.close() {
        eprintln!("Failed to close window: {}", e);
    }
}

#[tauri::command]
pub fn hide_window(#[allow(unused_variables)] window: tauri::Window) {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    if let Err(e) = window.hide() {
        eprintln!("Failed to hide window: {}", e);
    }
}

#[tauri::command]
pub fn exit_app(app: tauri::AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub fn toggle_window_visibility(#[allow(unused_variables)] app: tauri::AppHandle) {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        use tauri::Manager;
        if let Some(window) = app.get_webview_window("main") {
            match window.is_visible() {
                Ok(false) => {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                Ok(true) => {
                    if let Ok(true) = window.is_minimized() {
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                    } else if let Ok(false) = window.is_focused() {
                        let _ = window.set_focus();
                    } else {
                        let _ = window.hide();
                    }
                }
                Err(_) => {}
            }
        }
    }
}

#[tauri::command]
pub fn register_global_shortcut(
    #[allow(unused_variables)] app: tauri::AppHandle,
    #[allow(unused_variables)] shortcut: String,
) -> Result<(), String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

        let _ = app.global_shortcut().unregister_all();

        if shortcut.is_empty() {
            return Ok(());
        }

        let parsed_shortcut = match shortcut.parse::<Shortcut>() {
            Ok(s) => s,
            Err(_) => {
                return Err(format!("Invalid shortcut format: {}", shortcut));
            }
        };

        app.global_shortcut()
            .on_shortcut(parsed_shortcut, move |app, _shortcut, event| {
                if event.state() == ShortcutState::Pressed {
                    toggle_window_visibility(app.clone());
                }
            })
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub fn sync_lock_state(
    lock_i: tauri::State<'_, tauri::menu::MenuItem<tauri::Wry>>,
    state: State<'_, Arc<AppState>>,
    is_locked: bool,
) {
    if is_locked {
        state.session.lock();
        let _ = lock_i.set_text("已锁定 (Locked)");
        let _ = lock_i.set_enabled(false);
    } else {
        let _ = lock_i.set_text("立刻锁定 (Lock)");
        let _ = lock_i.set_enabled(true);
    }
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
pub fn sync_lock_state(state: State<'_, Arc<AppState>>, is_locked: bool) {
    if is_locked {
        state.session.lock();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pattern_ipc_auth_locks_out_after_failed_attempts() {
        let session = security::SecuritySession::default();
        let stored_hash = crypto::hash_pattern("[0,1,2,3]").unwrap();

        for _ in 0..5 {
            let verified =
                verify_pattern_lock_with_hash(&session, "[4,5,6,7]", &stored_hash).unwrap();
            assert!(!verified);
        }

        let err = verify_pattern_lock_with_hash(&session, "[0,1,2,3]", &stored_hash).unwrap_err();

        assert!(err.contains("Too many failed attempts"));
        assert!(session.require_unlocked().is_err());
    }

    #[test]
    fn hotp_counter_increment_persists_in_db() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE vault_items (
                id TEXT PRIMARY KEY NOT NULL,
                title TEXT NOT NULL,
                account TEXT,
                encrypted_password BLOB,
                encrypted_totp_secret BLOB,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                label_id TEXT
            );
            CREATE TABLE labels (
                id TEXT PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                color TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );",
        )
        .unwrap();

        let imk = *crypto::generate_imk();
        let secret_b32 = totp::encode_base32_unpadded(b"12345678901234567890");
        let id = db::insert_item(
            &conn,
            &db::ItemPayload {
                title: "Corp VPN".into(),
                account: Some("alice".into()),
                password: db::SecretField::Clear,
                totp_secret: db::SecretField::Set(format!(
                    "otpauth://hotp/Corp:alice?secret={}&counter=0",
                    secret_b32
                )),
                label_id: None,
            },
            &imk,
        )
        .unwrap();

        let r1 = update_hotp_counter_internal(&conn, &imk, &id, None);
        assert!(r1.success);
        assert_eq!(r1.counter, Some(1));
        assert_eq!(r1.code.as_deref(), Some("287082"));

        let r2 = update_hotp_counter_internal(&conn, &imk, &id, Some(2));
        assert!(r2.success);
        assert_eq!(r2.counter, Some(2));
        assert_eq!(r2.code.as_deref(), Some("359152"));
    }

    #[test]
    fn external_import_deduplicates_identical_secrets() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE vault_items (
                id TEXT PRIMARY KEY NOT NULL,
                title TEXT NOT NULL,
                account TEXT,
                encrypted_password BLOB,
                encrypted_totp_secret BLOB,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                label_id TEXT
            );
            CREATE TABLE labels (
                id TEXT PRIMARY KEY NOT NULL,
                name TEXT NOT NULL,
                color TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );",
        )
        .unwrap();

        let imk = *crypto::generate_imk();
        let uri_list = "otpauth://totp/GitHub:alice?secret=JBSWY3DPEHPK3PXP\notpauth://totp/GitHub:alice?secret=JBSWY3DPEHPK3PXP\n";
        let batch =
            import_export::parse_external_import_content(uri_list, Some("list.txt")).unwrap();
        let summary =
            persist_imported_entries(&conn, &imk, batch.format, batch.entries, batch.errors, true);
        assert_eq!(summary.imported, 1);
        assert_eq!(summary.skipped_duplicates, 1);
    }

    #[test]
    fn legacy_v0_vault_db_migrates_and_reads_raw_base32_totp() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "magpieauth_legacy_upgrade_test_{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&tmp_dir).unwrap();
        let db_path = tmp_dir.join("vault.db");

        let imk = *crypto::generate_imk();
        let legacy_id = "legacy-item-001";
        let enc_pw = crypto::encrypt_field(b"old-s3cr3t!", &imk, legacy_id.as_bytes()).unwrap();
        let enc_totp =
            crypto::encrypt_field(b"jbsw y3dp ehpk 3pxp===", &imk, legacy_id.as_bytes()).unwrap();

        // Simulate ancient pre-label vault.db schema (no labels table, no label_id column)
        {
            let old_conn = rusqlite::Connection::open(&db_path).unwrap();
            old_conn
                .execute_batch(
                    "CREATE TABLE vault_items (
                        id                    TEXT PRIMARY KEY NOT NULL,
                        title                 TEXT NOT NULL,
                        account               TEXT,
                        encrypted_password    BLOB,
                        encrypted_totp_secret BLOB,
                        created_at            INTEGER NOT NULL,
                        updated_at            INTEGER NOT NULL
                    );",
                )
                .unwrap();
            old_conn
                .execute(
                    "INSERT INTO vault_items (id, title, account, encrypted_password, encrypted_totp_secret, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, 1700000000000, 1700000000000)",
                    rusqlite::params![legacy_id, "GitHub Legacy", "alice@example.com", enc_pw, enc_totp],
                )
                .unwrap();
        }

        // Open with current init_db_at (must migrate safely without touching existing rows)
        let conn = db::init_db_at(&tmp_dir).unwrap();
        assert!(db::has_any_items(&conn).unwrap());
        let items = db::get_all_items(&conn).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].title, "GitHub Legacy");
        assert!(items[0].has_password);
        assert!(items[0].has_totp);
        assert_eq!(items[0].label_id, None);

        // Verify password and legacy raw Base32 TOTP decrypt & generate cleanly
        let pw_blob = db::get_encrypted_password(&conn, legacy_id).unwrap().unwrap();
        let pw_plain = crypto::decrypt_field(&pw_blob, &imk, legacy_id.as_bytes()).unwrap();
        assert_eq!(pw_plain, b"old-s3cr3t!");

        let totp_blob = db::get_encrypted_totp_secret(&conn, legacy_id)
            .unwrap()
            .unwrap();
        let totp_plain =
            String::from_utf8(crypto::decrypt_field(&totp_blob, &imk, legacy_id.as_bytes()).unwrap())
                .unwrap();
        let code_res = totp::generate_totp_code(&totp_plain);
        assert!(code_res.success);
        assert_eq!(code_res.code.as_deref().map(str::len), Some(6));

        drop(conn);
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn legacy_v1_and_v2_magpie_backups_import_cleanly() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "magpieauth_backup_compat_test_{}",
            uuid::Uuid::new_v4()
        ));
        let mut conn = db::init_db_at(&tmp_dir).unwrap();
        let imk = *crypto::generate_imk();

        // Simulate legacy v1 .magpie JSON (no labels array, no labelId, whitespace totp on one row)
        let v1_json = br#"{
            "version": 1,
            "exportedAt": 1700000000000,
            "items": [
                {
                    "id": "v1-a",
                    "title": "Legacy V1 TOTP",
                    "account": "bob",
                    "passwordPlaintext": "pw123456",
                    "totpSecretPlaintext": "JBSWY3DPEHPK3PXP",
                    "createdAt": 1700000000000,
                    "updatedAt": 1700000000000
                },
                {
                    "id": "v1-b",
                    "title": "Legacy V1 Password Only",
                    "account": null,
                    "passwordPlaintext": "onlypw",
                    "totpSecretPlaintext": "   "
                }
            ]
        }"#;
        let encrypted_v1 = crypto::encrypt_export(v1_json, "backup-pass-123").unwrap();
        let imported_v1 = import_magpie_bytes_into_conn(
            &mut conn,
            &imk,
            &encrypted_v1,
            "backup-pass-123",
            true,
        )
        .unwrap();
        assert_eq!(imported_v1.imported, 2);
        assert_eq!(imported_v1.skipped_duplicates, 0);

        // Simulate v1.3.2 v2 .magpie JSON with labels & distinct otpauth URI
        let v2_json = br##"{
            "version": 2,
            "exportedAt": 1710000000000,
            "labels": [
                { "id": "lbl-work", "name": "Work", "color": "#3b82f6", "created_at": 1710000000000 }
            ],
            "items": [
                {
                    "id": "v2-a",
                    "title": "Cloudflare",
                    "account": "ops@corp.io",
                    "passwordPlaintext": null,
                    "totpSecretPlaintext": "otpauth://totp/Cloudflare:ops@corp.io?secret=GEZDGNBVGY3TQOJQ&issuer=Cloudflare",
                    "labelId": "lbl-work",
                    "createdAt": 1710000000000,
                    "updatedAt": 1710000000000
                }
            ]
        }"##;
        let encrypted_v2 = crypto::encrypt_export(v2_json, "backup-pass-456").unwrap();
        let imported_v2 = import_magpie_bytes_into_conn(
            &mut conn,
            &imk,
            &encrypted_v2,
            "backup-pass-456",
            true,
        )
        .unwrap();
        assert_eq!(imported_v2.imported, 1);
        assert_eq!(imported_v2.skipped_duplicates, 0);

        let all_items = db::get_all_items(&conn).unwrap();
        assert_eq!(all_items.len(), 3);
        let all_labels = db::get_all_labels(&conn).unwrap();
        assert_eq!(all_labels.len(), 1);
        assert_eq!(all_labels[0].name, "Work");

        drop(conn);
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn magpie_backup_deduplicates_items_and_merges_same_name_labels() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "magpieauth_dedup_merge_test_{}",
            uuid::Uuid::new_v4()
        ));
        let mut conn = db::init_db_at(&tmp_dir).unwrap();
        let imk = *crypto::generate_imk();

        // Pre-populate Device B with its own "work" label (different UUID!) and an existing item
        let local_label_id = db::insert_label(
            &conn,
            &db::LabelPayload {
                name: "Work".into(),
                color: "#10b981".into(),
            },
        )
        .unwrap();
        db::insert_item(
            &conn,
            &db::ItemPayload {
                title: "GitHub".into(),
                account: Some("dev@corp.io".into()),
                password: db::SecretField::Set("pw-existing".into()),
                totp_secret: db::SecretField::Set("JBSWY3DPEHPK3PXP".into()),
                label_id: Some(local_label_id.clone()),
            },
            &imk,
        )
        .unwrap();

        // Import backup from Device A containing:
        // - a "work" label with a DIFFERENT UUID (should merge into local_label_id!)
        // - duplicate GitHub item (same TOTP secret -> should be skipped!)
        // - new AWS item linked to Device A's "work" label (should remap to local_label_id!)
        let backup_json = br##"{
            "version": 2,
            "exportedAt": 1720000000000,
            "labels": [
                { "id": "device-a-work-uuid", "name": "work", "color": "#3b82f6", "created_at": 1720000000000 }
            ],
            "items": [
                {
                    "id": "a-1",
                    "title": "GitHub",
                    "account": "dev@corp.io",
                    "passwordPlaintext": "pw-existing",
                    "totpSecretPlaintext": "otpauth://totp/GitHub:dev@corp.io?secret=JBSWY3DPEHPK3PXP",
                    "labelId": "device-a-work-uuid"
                },
                {
                    "id": "a-2",
                    "title": "AWS Console",
                    "account": "root@corp.io",
                    "passwordPlaintext": "aws-pass",
                    "totpSecretPlaintext": null,
                    "labelId": "device-a-work-uuid"
                }
            ]
        }"##;
        let encrypted = crypto::encrypt_export(backup_json, "sync-pass-999").unwrap();

        let first_pass =
            import_magpie_bytes_into_conn(&mut conn, &imk, &encrypted, "sync-pass-999", true)
                .unwrap();
        assert_eq!(first_pass.imported, 1);
        assert_eq!(first_pass.skipped_duplicates, 1);

        // Re-importing the exact same backup must skip everything (0 duplicates created)
        let second_pass =
            import_magpie_bytes_into_conn(&mut conn, &imk, &encrypted, "sync-pass-999", true)
                .unwrap();
        assert_eq!(second_pass.imported, 0);
        assert_eq!(second_pass.skipped_duplicates, 2);

        // Labels must NOT be duplicated, and AWS Console must point to local_label_id
        let labels = db::get_all_labels(&conn).unwrap();
        assert_eq!(labels.len(), 1);
        assert_eq!(labels[0].id, local_label_id);

        let items = db::get_all_items(&conn).unwrap();
        assert_eq!(items.len(), 2);
        let aws = items.iter().find(|i| i.title == "AWS Console").unwrap();
        assert_eq!(aws.label_id.as_deref(), Some(local_label_id.as_str()));

        drop(conn);
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }
}
