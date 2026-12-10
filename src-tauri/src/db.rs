use rusqlite::{params, Connection};
use serde::{
    de::{Error as DeError, Visitor},
    Deserialize, Deserializer, Serialize, Serializer,
};
use std::fmt;
use std::path::{Path, PathBuf};
use uuid::Uuid;

use crate::{crypto, totp};

/// Represents a custom account label
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Label {
    pub id: String,
    pub name: String,
    pub color: String,
    #[serde(default)]
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelPayload {
    pub name: String,
    pub color: String,
}

/// Represents a vault item as stored in the database
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultItem {
    pub id: String,
    pub title: String,
    pub account: Option<String>,
    pub encrypted_password: Option<Vec<u8>>,
    pub encrypted_totp_secret: Option<Vec<u8>>,
    pub label_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Lightweight view sent to the frontend (no sensitive fields)
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultItemBase {
    pub id: String,
    pub title: String,
    pub account: Option<String>,
    pub label_id: Option<String>,
    pub label_name: Option<String>,
    pub label_color: Option<String>,
    pub has_password: bool,
    pub has_totp: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub enum SecretField {
    Keep,
    Clear,
    Set(String),
}

impl Default for SecretField {
    fn default() -> Self {
        Self::Keep
    }
}

impl Serialize for SecretField {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        match self {
            SecretField::Keep | SecretField::Clear => serializer.serialize_none(),
            SecretField::Set(value) => serializer.serialize_some(value),
        }
    }
}

impl<'de> Deserialize<'de> for SecretField {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct SecretFieldVisitor;

        impl<'de> Visitor<'de> for SecretFieldVisitor {
            type Value = SecretField;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a string, null, or an omitted field")
            }

            fn visit_none<E>(self) -> Result<Self::Value, E>
            where
                E: DeError,
            {
                Ok(SecretField::Clear)
            }

            fn visit_unit<E>(self) -> Result<Self::Value, E>
            where
                E: DeError,
            {
                Ok(SecretField::Clear)
            }

            fn visit_some<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
            where
                D: Deserializer<'de>,
            {
                let value = String::deserialize(deserializer)?;
                Ok(SecretField::Set(value))
            }
        }

        deserializer.deserialize_option(SecretFieldVisitor)
    }
}

/// Payload for creating/updating an item from the frontend
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemPayload {
    pub title: String,
    pub account: Option<String>,
    #[serde(default)]
    pub password: SecretField,
    #[serde(default)]
    pub totp_secret: SecretField,
    pub label_id: Option<String>,
}

/// Get the database file path (legacy desktop helper)
#[allow(dead_code)]
pub fn get_db_path() -> PathBuf {
    let app_data = dirs::data_dir().expect("Failed to resolve app data directory");
    let magpie_dir = app_data.join("MagpieAuth");
    std::fs::create_dir_all(&magpie_dir).expect("Failed to create MagpieAuth data directory");
    magpie_dir.join("vault.db")
}

/// Initialize the database inside a resolved cross-platform data directory
pub fn init_db_at(data_dir: &Path) -> Result<Connection, rusqlite::Error> {
    let _ = std::fs::create_dir_all(data_dir);
    let db_path = data_dir.join("vault.db");
    let conn = Connection::open(&db_path)?;

    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS vault_items (
            id                    TEXT PRIMARY KEY NOT NULL,
            title                 TEXT NOT NULL,
            account               TEXT,
            encrypted_password    BLOB,
            encrypted_totp_secret BLOB,
            created_at            INTEGER NOT NULL,
            updated_at            INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS labels (
            id         TEXT PRIMARY KEY NOT NULL,
            name       TEXT NOT NULL,
            color      TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );",
    )?;

    // Safe migration: Add label_id to vault_items if it doesn't exist
    let _ = conn.execute("ALTER TABLE vault_items ADD COLUMN label_id TEXT", []);

    Ok(conn)
}

/// Get all vault items as base summaries (no sensitive data)
pub fn get_all_items(conn: &Connection) -> Result<Vec<VaultItemBase>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT v.id, v.title, v.account, v.encrypted_password IS NOT NULL, v.encrypted_totp_secret IS NOT NULL, v.created_at, v.updated_at, v.label_id, l.name, l.color
         FROM vault_items v
         LEFT JOIN labels l ON v.label_id = l.id
         ORDER BY v.updated_at DESC"
    )?;

    let items = stmt
        .query_map([], |row| {
            Ok(VaultItemBase {
                id: row.get(0)?,
                title: row.get(1)?,
                account: row.get(2)?,
                has_password: row.get(3)?,
                has_totp: row.get(4)?,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
                label_id: row.get(7)?,
                label_name: row.get(8)?,
                label_color: row.get(9)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(items)
}

/// Search items by title or account
pub fn search_items(conn: &Connection, query: &str) -> Result<Vec<VaultItemBase>, rusqlite::Error> {
    let pattern = format!("%{}%", query);
    let mut stmt = conn.prepare(
        "SELECT v.id, v.title, v.account, v.encrypted_password IS NOT NULL, v.encrypted_totp_secret IS NOT NULL, v.created_at, v.updated_at, v.label_id, l.name, l.color
         FROM vault_items v
         LEFT JOIN labels l ON v.label_id = l.id
         WHERE v.title LIKE ?1 OR v.account LIKE ?1 OR l.name LIKE ?1
         ORDER BY v.updated_at DESC"
    )?;

    let items = stmt
        .query_map(params![pattern], |row| {
            Ok(VaultItemBase {
                id: row.get(0)?,
                title: row.get(1)?,
                account: row.get(2)?,
                has_password: row.get(3)?,
                has_totp: row.get(4)?,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
                label_id: row.get(7)?,
                label_name: row.get(8)?,
                label_color: row.get(9)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(items)
}

pub fn has_any_items(conn: &Connection) -> Result<bool, rusqlite::Error> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM vault_items", [], |row| row.get(0))?;
    Ok(count > 0)
}

/// Insert a new vault item (encrypts sensitive fields with IMK)
pub fn insert_item(
    conn: &Connection,
    payload: &ItemPayload,
    imk: &[u8; 32],
) -> Result<String, String> {
    let id = Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp_millis();

    let encrypted_password = encrypt_secret_for_insert(&payload.password, imk, id.as_bytes())?;
    validate_totp_field(&payload.totp_secret)?;
    let encrypted_totp_secret =
        encrypt_secret_for_insert(&payload.totp_secret, imk, id.as_bytes())?;

    conn.execute(
        "INSERT INTO vault_items (id, title, account, encrypted_password, encrypted_totp_secret, label_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![id, payload.title, payload.account, encrypted_password, encrypted_totp_secret, payload.label_id, now, now],
    ).map_err(|e| e.to_string())?;

    Ok(id)
}

/// Update an existing vault item.
/// Omitted secret fields keep existing values. Null clears a stored secret.
pub fn update_item(
    conn: &Connection,
    id: &str,
    payload: &ItemPayload,
    imk: &[u8; 32],
) -> Result<(), String> {
    let now = chrono::Utc::now().timestamp_millis();

    let (existing_password, existing_totp): (Option<Vec<u8>>, Option<Vec<u8>>) = conn
        .query_row(
            "SELECT encrypted_password, encrypted_totp_secret FROM vault_items WHERE id = ?1",
            params![id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| e.to_string())?;

    let encrypted_password =
        resolve_secret_update(&payload.password, existing_password, imk, id.as_bytes())?;
    validate_totp_field(&payload.totp_secret)?;
    let encrypted_totp_secret =
        resolve_secret_update(&payload.totp_secret, existing_totp, imk, id.as_bytes())?;

    conn.execute(
        "UPDATE vault_items SET title = ?1, account = ?2, encrypted_password = ?3, encrypted_totp_secret = ?4, label_id = ?5, updated_at = ?6 WHERE id = ?7",
        params![payload.title, payload.account, encrypted_password, encrypted_totp_secret, payload.label_id, now, id],
    ).map_err(|e| e.to_string())?;

    Ok(())
}

fn encrypt_secret_for_insert(
    secret: &SecretField,
    imk: &[u8; 32],
    aad: &[u8],
) -> Result<Option<Vec<u8>>, String> {
    match secret {
        SecretField::Set(value) if !value.is_empty() => {
            crypto::encrypt_field(value.as_bytes(), imk, aad)
                .map(Some)
                .map_err(|e| e.to_string())
        }
        SecretField::Keep | SecretField::Clear | SecretField::Set(_) => Ok(None),
    }
}

fn resolve_secret_update(
    secret: &SecretField,
    existing: Option<Vec<u8>>,
    imk: &[u8; 32],
    aad: &[u8],
) -> Result<Option<Vec<u8>>, String> {
    match secret {
        SecretField::Keep => Ok(existing),
        SecretField::Clear => Ok(None),
        SecretField::Set(value) if value.is_empty() => Ok(None),
        SecretField::Set(value) => crypto::encrypt_field(value.as_bytes(), imk, aad)
            .map(Some)
            .map_err(|e| e.to_string()),
    }
}

fn validate_totp_field(secret: &SecretField) -> Result<(), String> {
    if let SecretField::Set(value) = secret {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            totp::validate_stored_secret(trimmed)?;
        }
    }
    Ok(())
}

/// Update only the encrypted TOTP secret for an item (e.g., after HOTP counter increment)
pub fn update_encrypted_totp_secret(
    conn: &Connection,
    id: &str,
    new_secret: &str,
    imk: &[u8; 32],
) -> Result<(), String> {
    totp::validate_stored_secret(new_secret)?;
    let encrypted = crypto::encrypt_field(new_secret.as_bytes(), imk, id.as_bytes())
        .map_err(|e| e.to_string())?;
    let now = chrono::Utc::now().timestamp_millis();
    conn.execute(
        "UPDATE vault_items SET encrypted_totp_secret = ?1, updated_at = ?2 WHERE id = ?3",
        params![encrypted, now, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Fetch title, account, and encrypted TOTP secret for a single item
pub fn get_item_otp_record(
    conn: &Connection,
    id: &str,
) -> Result<(String, Option<String>, Option<Vec<u8>>), String> {
    conn.query_row(
        "SELECT title, account, encrypted_totp_secret FROM vault_items WHERE id = ?1",
        params![id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )
    .map_err(|e| e.to_string())
}

/// Find an existing label by name (case-insensitive) or create one with a deterministic palette color
pub fn find_or_create_label_by_name(conn: &Connection, name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Label name cannot be empty".into());
    }

    if let Ok(existing_id) = conn.query_row(
        "SELECT id FROM labels WHERE LOWER(name) = LOWER(?1) LIMIT 1",
        params![trimmed],
        |row| row.get::<_, String>(0),
    ) {
        return Ok(existing_id);
    }

    const PALETTE: [&str; 8] = [
        "#3b82f6", "#10b981", "#8b5cf6", "#f59e0b", "#ef4444", "#06b6d4", "#ec4899", "#6366f1",
    ];
    let hash = trimmed
        .bytes()
        .fold(0usize, |acc, b| acc.wrapping_mul(31).wrapping_add(b as usize));
    let color = PALETTE[hash % PALETTE.len()].to_string();

    insert_label(
        conn,
        &LabelPayload {
            name: trimmed.to_string(),
            color,
        },
    )
}

/// Delete a vault item by ID
pub fn delete_item(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM vault_items WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Get encrypted password blob for a specific item
pub fn get_encrypted_password(conn: &Connection, id: &str) -> Result<Option<Vec<u8>>, String> {
    let result = conn
        .query_row(
            "SELECT encrypted_password FROM vault_items WHERE id = ?1",
            params![id],
            |row| row.get::<_, Option<Vec<u8>>>(0),
        )
        .map_err(|e| e.to_string())?;
    Ok(result)
}

/// Get encrypted TOTP secret blob for a specific item
pub fn get_encrypted_totp_secret(conn: &Connection, id: &str) -> Result<Option<Vec<u8>>, String> {
    let result = conn
        .query_row(
            "SELECT encrypted_totp_secret FROM vault_items WHERE id = ?1",
            params![id],
            |row| row.get::<_, Option<Vec<u8>>>(0),
        )
        .map_err(|e| e.to_string())?;
    Ok(result)
}

/// Get all full vault items (for export — already encrypted blobs)
pub fn get_all_full_items(conn: &Connection) -> Result<Vec<VaultItem>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT id, title, account, encrypted_password, encrypted_totp_secret, label_id, created_at, updated_at
         FROM vault_items ORDER BY created_at ASC"
    )?;

    let items = stmt
        .query_map([], |row| {
            Ok(VaultItem {
                id: row.get(0)?,
                title: row.get(1)?,
                account: row.get(2)?,
                encrypted_password: row.get(3)?,
                encrypted_totp_secret: row.get(4)?,
                label_id: row.get(5)?,
                created_at: row.get(6)?,
                updated_at: row.get(7)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(items)
}

// ============================================================
// Label CRUD
// ============================================================

pub fn get_all_labels(conn: &Connection) -> Result<Vec<Label>, rusqlite::Error> {
    let mut stmt =
        conn.prepare("SELECT id, name, color, created_at FROM labels ORDER BY name ASC")?;

    let labels = stmt
        .query_map([], |row| {
            Ok(Label {
                id: row.get(0)?,
                name: row.get(1)?,
                color: row.get(2)?,
                created_at: row.get(3)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(labels)
}

pub fn insert_label(conn: &Connection, payload: &LabelPayload) -> Result<String, String> {
    let id = Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp_millis();

    conn.execute(
        "INSERT INTO labels (id, name, color, created_at) VALUES (?1, ?2, ?3, ?4)",
        params![id, payload.name, payload.color, now],
    )
    .map_err(|e| e.to_string())?;

    Ok(id)
}

pub fn update_label(conn: &Connection, id: &str, payload: &LabelPayload) -> Result<(), String> {
    conn.execute(
        "UPDATE labels SET name = ?1, color = ?2 WHERE id = ?3",
        params![payload.name, payload.color, id],
    )
    .map_err(|e| e.to_string())?;

    Ok(())
}

pub fn delete_label(conn: &Connection, id: &str) -> Result<(), String> {
    // We should also clear the label_id from any vault items using this label
    conn.execute(
        "UPDATE vault_items SET label_id = NULL WHERE label_id = ?1",
        params![id],
    )
    .map_err(|e| e.to_string())?;

    conn.execute("DELETE FROM labels WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn test_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE vault_items (
                id                    TEXT PRIMARY KEY NOT NULL,
                title                 TEXT NOT NULL,
                account               TEXT,
                encrypted_password    BLOB,
                encrypted_totp_secret BLOB,
                created_at            INTEGER NOT NULL,
                updated_at            INTEGER NOT NULL,
                label_id              TEXT
            );
            CREATE TABLE labels (
                id         TEXT PRIMARY KEY NOT NULL,
                name       TEXT NOT NULL,
                color      TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );",
        )
        .unwrap();
        conn
    }
    #[test]
    fn update_item_keeps_secret_fields_when_payload_omits_them() {
        let conn = test_conn();
        let imk = *generate_test_key();
        let item_id = insert_item(
            &conn,
            &serde_json::from_value(json!({
                "title": "GitHub",
                "account": "alice",
                "password": "old-password",
                "totpSecret": "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
                "labelId": null
            }))
            .unwrap(),
            &imk,
        )
        .unwrap();

        let payload: ItemPayload = serde_json::from_value(json!({
            "title": "GitHub Updated",
            "account": "alice",
            "labelId": null
        }))
        .unwrap();
        update_item(&conn, &item_id, &payload, &imk).unwrap();

        assert!(get_encrypted_password(&conn, &item_id).unwrap().is_some());
        assert!(get_encrypted_totp_secret(&conn, &item_id)
            .unwrap()
            .is_some());
    }

    #[test]
    fn update_item_clears_secret_fields_when_payload_sets_null() {
        let conn = test_conn();
        let imk = *generate_test_key();
        let item_id = insert_item(
            &conn,
            &serde_json::from_value(json!({
                "title": "GitHub",
                "account": "alice",
                "password": "old-password",
                "totpSecret": "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
                "labelId": null
            }))
            .unwrap(),
            &imk,
        )
        .unwrap();

        let payload: ItemPayload = serde_json::from_value(json!({
            "title": "GitHub",
            "account": "alice",
            "password": null,
            "totpSecret": null,
            "labelId": null
        }))
        .unwrap();
        update_item(&conn, &item_id, &payload, &imk).unwrap();

        assert!(get_encrypted_password(&conn, &item_id).unwrap().is_none());
        assert!(get_encrypted_totp_secret(&conn, &item_id)
            .unwrap()
            .is_none());
    }

    fn generate_test_key() -> zeroize::Zeroizing<[u8; 32]> {
        crate::crypto::generate_imk()
    }
}
