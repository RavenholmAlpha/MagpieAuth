use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

use crate::totp::{
    encode_base32_unpadded, is_migration_uri, normalize_base32_secret, normalize_secret_to_base32,
    parse_otp_uri_config, parse_otpauth_migration_uri, parse_stored_secret, OtpAlgorithm,
    OtpConfig, OtpType, SecretEncoding,
};

/// Unified imported entry normalized from external authenticator/password manager exports
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedEntry {
    pub title: String,
    pub account: Option<String>,
    pub password: Option<String>,
    pub otp_uri: Option<String>,
    pub label_name: Option<String>,
}

/// Summary returned to frontend after batch import
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub format: String,
    pub imported: u32,
    pub skipped_duplicates: u32,
    pub failed: u32,
    pub errors: Vec<String>,
}

/// Parse result for an external file
#[derive(Debug, Clone)]
pub struct ParsedImportBatch {
    pub format: String,
    pub entries: Vec<ImportedEntry>,
    pub errors: Vec<String>,
}

/// Parse a single pasted JSON object (Aegis entry, 2FAS service, Steam .maFile, or generic JSON)
pub fn parse_single_json_otp(raw: &str) -> Result<OtpConfig, String> {
    let trimmed = raw.trim().trim_start_matches('\u{feff}');
    if !trimmed.starts_with('{') || !trimmed.ends_with('}') {
        return Err("Not a JSON object".into());
    }

    let val: Value = serde_json::from_str(trimmed).map_err(|e| format!("Invalid JSON: {}", e))?;
    parse_otp_from_json_object(&val)
}

/// Auto-detect and parse external authenticator/password manager export content
pub fn parse_external_import_content(
    content: &str,
    file_hint: Option<&str>,
) -> Result<ParsedImportBatch, String> {
    let cleaned = content.trim_start_matches('\u{feff}').trim();
    if cleaned.is_empty() {
        return Err("Import file is empty".into());
    }

    // 1. JSON formats (Aegis, 2FAS, Bitwarden, FreeOTP+, Steam .maFile, Raivo, generic)
    if cleaned.starts_with('{') || cleaned.starts_with('[') {
        if let Ok(json_val) = serde_json::from_str::<Value>(cleaned) {
            return parse_json_export(&json_val);
        }
    }

    // 2. Known CSV header detection BEFORE URI scan (Android SAF content:// URIs often omit .csv,
    //    and Bitwarden/KeePassXC CSV rows can contain otpauth:// lines inside multiline notes)
    let is_csv_hint = file_hint
        .map(|h| h.to_ascii_lowercase().ends_with(".csv"))
        .unwrap_or(false);

    if is_csv_hint || looks_like_known_csv_header(cleaned) {
        return parse_csv_export(cleaned);
    }

    // 3. URI list (otpauth://, steam://, otpauth-migration://)
    let has_uri_lines = cleaned.lines().any(|line| {
        let l = line.trim().to_ascii_lowercase();
        l.starts_with("otpauth://")
            || l.starts_with("steam://")
            || l.starts_with("otpauth-migration://")
    });

    if has_uri_lines {
        return parse_uri_list(cleaned);
    }

    // 4. Generic CSV fallback
    if looks_like_csv(cleaned) {
        return parse_csv_export(cleaned);
    }

    Err(
        "Unrecognized import format. Supported formats: .magpie, otpauth:// URI list (.txt), Google Authenticator migration URI, Aegis JSON, 2FAS (.2fas), Bitwarden (JSON/CSV), KeePassXC/1Password CSV, FreeOTP+, Raivo, Steam .maFile."
            .into(),
    )
}

// ============================================================
// URI List & Migration List Parser
// ============================================================

fn parse_uri_list(content: &str) -> Result<ParsedImportBatch, String> {
    let mut entries = Vec::new();
    let mut errors = Vec::new();
    let mut saw_migration = false;
    let mut saw_standard = false;

    for (idx, raw_line) in content.lines().enumerate() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }

        if is_migration_uri(line) {
            saw_migration = true;
            match parse_otpauth_migration_uri(line) {
                Ok(parsed_list) => {
                    for item in parsed_list {
                        let title = item
                            .issuer
                            .clone()
                            .or_else(|| item.account_name.clone())
                            .unwrap_or_else(|| "Imported Account".to_string());
                        entries.push(ImportedEntry {
                            title,
                            account: item.account_name,
                            password: None,
                            otp_uri: Some(item.uri),
                            label_name: None,
                        });
                    }
                }
                Err(e) => errors.push(format!("Line {}: {}", idx + 1, e)),
            }
        } else {
            saw_standard = true;
            match parse_otp_uri_config(line) {
                Ok(cfg) => {
                    let title = cfg
                        .issuer
                        .clone()
                        .or_else(|| cfg.account_name.clone())
                        .unwrap_or_else(|| "Imported Account".to_string());
                    let account = cfg.account_name.clone();
                    let uri = cfg.to_uri(Some(&title), account.as_deref());
                    entries.push(ImportedEntry {
                        title,
                        account,
                        password: None,
                        otp_uri: Some(uri),
                        label_name: None,
                    });
                }
                Err(e) => errors.push(format!("Line {}: {}", idx + 1, e)),
            }
        }
    }

    if entries.is_empty() {
        return Err(errors
            .first()
            .cloned()
            .unwrap_or_else(|| "No valid OTP URIs found".into()));
    }

    let format = if saw_migration && !saw_standard {
        "Google Authenticator Migration".to_string()
    } else {
        "OTP URI List".to_string()
    };

    Ok(ParsedImportBatch {
        format,
        entries,
        errors,
    })
}

// ============================================================
// JSON Exporters (Aegis, 2FAS, Bitwarden, FreeOTP+, Steam, Raivo)
// ============================================================

fn parse_json_export(val: &Value) -> Result<ParsedImportBatch, String> {
    if let Some(obj) = val.as_object() {
        // 1. Aegis Authenticator JSON
        if obj.contains_key("db") && obj.contains_key("header") {
            if obj.get("db").and_then(|v| v.as_str()).is_some() {
                return Err(
                    "Encrypted Aegis backup detected. Please export an unencrypted Aegis JSON file to import."
                        .into(),
                );
            }
            if let Some(db_entries) = obj
                .get("db")
                .and_then(|d| d.get("entries"))
                .and_then(|e| e.as_array())
            {
                return parse_aegis_entries(db_entries);
            }
        }

        // 2. 2FAS Auth JSON (.2fas)
        if obj.contains_key("servicesEncrypted")
            && obj
                .get("servicesEncrypted")
                .and_then(|v| v.as_str())
                .map(|s| !s.is_empty())
                .unwrap_or(false)
        {
            return Err(
                "Encrypted 2FAS backup detected. Please export an unencrypted .2fas file to import."
                    .into(),
            );
        }
        if let Some(services) = obj.get("services").and_then(|s| s.as_array()) {
            return parse_2fas_services(services);
        }

        // 3. Bitwarden / Vaultwarden JSON
        if obj
            .get("encrypted")
            .and_then(|v| v.as_bool())
            .unwrap_or(false)
        {
            return Err(
                "Encrypted Bitwarden export detected. Please export an unencrypted JSON or CSV file to import."
                    .into(),
            );
        }
        if let Some(items) = obj.get("items").and_then(|v| v.as_array()) {
            return parse_bitwarden_json(obj, items);
        }

        // 4. FreeOTP+ JSON
        if let Some(tokens) = obj.get("tokens").and_then(|v| v.as_array()) {
            return parse_freeotp_plus(tokens);
        }

        // 5. Steam Desktop Authenticator (.maFile)
        if obj.contains_key("shared_secret") {
            let cfg = parse_steam_mafile(obj)?;
            let account = cfg.account_name.clone();
            let title = cfg
                .issuer
                .clone()
                .unwrap_or_else(|| "Steam".to_string());
            let uri = cfg.to_uri(Some(&title), account.as_deref());
            return Ok(ParsedImportBatch {
                format: "Steam .maFile".into(),
                entries: vec![ImportedEntry {
                    title,
                    account,
                    password: None,
                    otp_uri: Some(uri),
                    label_name: None,
                }],
                errors: Vec::new(),
            });
        }

        // 6. Single generic OTP JSON object
        if let Ok(cfg) = parse_otp_from_json_object(val) {
            let title = cfg
                .issuer
                .clone()
                .or_else(|| cfg.account_name.clone())
                .unwrap_or_else(|| "Imported Account".to_string());
            let account = cfg.account_name.clone();
            let uri = cfg.to_uri(Some(&title), account.as_deref());
            return Ok(ParsedImportBatch {
                format: "Generic JSON".into(),
                entries: vec![ImportedEntry {
                    title,
                    account,
                    password: None,
                    otp_uri: Some(uri),
                    label_name: None,
                }],
                errors: Vec::new(),
            });
        }
    }

    // 7. Top-level array (Raivo OTP / Ente / generic JSON array)
    if let Some(arr) = val.as_array() {
        let mut entries = Vec::new();
        let mut errors = Vec::new();
        for (idx, item) in arr.iter().enumerate() {
            match parse_otp_from_json_object(item) {
                Ok(cfg) => {
                    let title = cfg
                        .issuer
                        .clone()
                        .or_else(|| cfg.account_name.clone())
                        .unwrap_or_else(|| format!("Account #{}", idx + 1));
                    let account = cfg.account_name.clone();
                    let uri = cfg.to_uri(Some(&title), account.as_deref());
                    let label_name = item
                        .get("group")
                        .or_else(|| item.get("folder"))
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                    entries.push(ImportedEntry {
                        title,
                        account,
                        password: None,
                        otp_uri: Some(uri),
                        label_name,
                    });
                }
                Err(e) => errors.push(format!("Entry #{}: {}", idx + 1, e)),
            }
        }
        if entries.is_empty() {
            return Err(errors
                .first()
                .cloned()
                .unwrap_or_else(|| "No valid OTP entries in JSON array".into()));
        }
        return Ok(ParsedImportBatch {
            format: "JSON Array (Raivo/Generic)".into(),
            entries,
            errors,
        });
    }

    Err("Unsupported JSON backup structure".into())
}

fn parse_aegis_entries(db_entries: &[Value]) -> Result<ParsedImportBatch, String> {
    let mut entries = Vec::new();
    let mut errors = Vec::new();

    for (idx, entry) in db_entries.iter().enumerate() {
        match parse_aegis_single(entry) {
            Ok((cfg, group)) => {
                let title = cfg
                    .issuer
                    .clone()
                    .or_else(|| cfg.account_name.clone())
                    .unwrap_or_else(|| format!("Aegis Entry #{}", idx + 1));
                let account = cfg.account_name.clone();
                let uri = cfg.to_uri(Some(&title), account.as_deref());
                entries.push(ImportedEntry {
                    title,
                    account,
                    password: None,
                    otp_uri: Some(uri),
                    label_name: group,
                });
            }
            Err(e) => errors.push(format!("Aegis entry #{}: {}", idx + 1, e)),
        }
    }

    if entries.is_empty() {
        return Err(errors
            .first()
            .cloned()
            .unwrap_or_else(|| "No valid entries in Aegis export".into()));
    }

    Ok(ParsedImportBatch {
        format: "Aegis Authenticator".into(),
        entries,
        errors,
    })
}

fn parse_aegis_single(entry: &Value) -> Result<(OtpConfig, Option<String>), String> {
    let info = entry
        .get("info")
        .ok_or_else(|| "Missing 'info' object in Aegis entry".to_string())?;
    let raw_type = entry
        .get("type")
        .and_then(|v| v.as_str())
        .unwrap_or("totp")
        .to_ascii_lowercase();

    let otp_type = match raw_type.as_str() {
        "totp" => OtpType::Totp,
        "hotp" => OtpType::Hotp,
        "steam" => OtpType::Steam,
        other => return Err(format!("Unsupported Aegis OTP type '{}'", other)),
    };

    let raw_secret = info
        .get("secret")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing secret in Aegis entry".to_string())?;
    let secret = normalize_base32_secret(raw_secret)?;

    let algorithm = info
        .get("algo")
        .or_else(|| info.get("algorithm"))
        .and_then(|v| v.as_str())
        .map(OtpAlgorithm::parse)
        .transpose()?
        .unwrap_or(OtpAlgorithm::SHA1);

    let digits = info
        .get("digits")
        .and_then(|v| v.as_u64())
        .map(|d| d as usize)
        .unwrap_or(if otp_type == OtpType::Steam { 5 } else { 6 });

    let period = info.get("period").and_then(|v| v.as_u64()).unwrap_or(30);
    let counter = info.get("counter").and_then(|v| v.as_u64()).unwrap_or(0);

    let issuer = str_opt(entry.get("issuer"));
    let account_name = str_opt(entry.get("name"));
    let group = str_opt(entry.get("group")).or_else(|| {
        entry
            .get("groups")
            .and_then(|g| g.as_array())
            .and_then(|arr| arr.first())
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    });

    let cfg = OtpConfig {
        otp_type,
        secret,
        algorithm: if otp_type == OtpType::Steam {
            OtpAlgorithm::SHA1
        } else {
            algorithm
        },
        digits: if otp_type == OtpType::Steam { 5 } else { digits },
        period,
        counter,
        t0: 0,
        issuer,
        account_name,
    };
    cfg.validate()?;
    Ok((cfg, group))
}

fn parse_2fas_services(services: &[Value]) -> Result<ParsedImportBatch, String> {
    let mut entries = Vec::new();
    let mut errors = Vec::new();

    for (idx, service) in services.iter().enumerate() {
        match parse_2fas_single(service) {
            Ok(cfg) => {
                let title = str_opt(service.get("name"))
                    .or_else(|| cfg.issuer.clone())
                    .or_else(|| cfg.account_name.clone())
                    .unwrap_or_else(|| format!("2FAS Entry #{}", idx + 1));
                let account = cfg.account_name.clone();
                let uri = cfg.to_uri(Some(&title), account.as_deref());
                entries.push(ImportedEntry {
                    title,
                    account,
                    password: None,
                    otp_uri: Some(uri),
                    label_name: None,
                });
            }
            Err(e) => errors.push(format!("2FAS entry #{}: {}", idx + 1, e)),
        }
    }

    if entries.is_empty() {
        return Err(errors
            .first()
            .cloned()
            .unwrap_or_else(|| "No valid entries in 2FAS export".into()));
    }

    Ok(ParsedImportBatch {
        format: "2FAS Auth".into(),
        entries,
        errors,
    })
}

fn parse_2fas_single(service: &Value) -> Result<OtpConfig, String> {
    let otp = service.get("otp").unwrap_or(service);
    let raw_secret = str_opt(service.get("secret"))
        .or_else(|| str_opt(otp.get("secret")))
        .ok_or_else(|| "Missing secret in 2FAS entry".to_string())?;

    if let Some(link) = str_opt(otp.get("link")) {
        if let Ok(mut cfg) = parse_otp_uri_config(&link) {
            if cfg.issuer.is_none() {
                cfg.issuer = str_opt(otp.get("issuer")).or_else(|| str_opt(service.get("name")));
            }
            if cfg.account_name.is_none() {
                cfg.account_name = str_opt(otp.get("account")).or_else(|| str_opt(otp.get("label")));
            }
            return Ok(cfg);
        }
    }

    let token_type = otp
        .get("tokenType")
        .or_else(|| otp.get("type"))
        .and_then(|v| v.as_str())
        .unwrap_or("TOTP")
        .to_ascii_uppercase();

    let otp_type = match token_type.as_str() {
        "TOTP" => OtpType::Totp,
        "HOTP" => OtpType::Hotp,
        "STEAM" => OtpType::Steam,
        other => return Err(format!("Unsupported 2FAS tokenType '{}'", other)),
    };

    let algorithm = otp
        .get("algorithm")
        .and_then(|v| v.as_str())
        .map(OtpAlgorithm::parse)
        .transpose()?
        .unwrap_or(OtpAlgorithm::SHA1);

    let digits = otp
        .get("digits")
        .and_then(|v| v.as_u64())
        .map(|d| d as usize)
        .unwrap_or(if otp_type == OtpType::Steam { 5 } else { 6 });
    let period = otp.get("period").and_then(|v| v.as_u64()).unwrap_or(30);
    let counter = otp.get("counter").and_then(|v| v.as_u64()).unwrap_or(0);

    let secret = normalize_base32_secret(&raw_secret)?;
    let issuer = str_opt(otp.get("issuer")).or_else(|| str_opt(service.get("name")));
    let account_name = str_opt(otp.get("account")).or_else(|| str_opt(otp.get("label")));

    let cfg = OtpConfig {
        otp_type,
        secret,
        algorithm: if otp_type == OtpType::Steam {
            OtpAlgorithm::SHA1
        } else {
            algorithm
        },
        digits: if otp_type == OtpType::Steam { 5 } else { digits },
        period,
        counter,
        t0: 0,
        issuer,
        account_name,
    };
    cfg.validate()?;
    Ok(cfg)
}

fn parse_bitwarden_json(
    root: &serde_json::Map<String, Value>,
    items: &[Value],
) -> Result<ParsedImportBatch, String> {
    let mut folders: HashMap<String, String> = HashMap::new();
    if let Some(folder_arr) = root.get("folders").and_then(|v| v.as_array()) {
        for f in folder_arr {
            if let (Some(id), Some(name)) = (str_opt(f.get("id")), str_opt(f.get("name"))) {
                folders.insert(id, name);
            }
        }
    }

    let mut entries = Vec::new();
    let mut errors = Vec::new();

    for (idx, item) in items.iter().enumerate() {
        let Some(login) = item.get("login").and_then(|v| v.as_object()) else {
            continue; // skip secure notes / cards / identities
        };

        let title = str_opt(item.get("name")).unwrap_or_else(|| format!("Bitwarden Item #{}", idx + 1));
        let account = str_opt(login.get("username"));
        let password = str_opt(login.get("password"));
        let label_name = str_opt(item.get("folderId")).and_then(|fid| folders.get(&fid).cloned());

        let otp_uri = match str_opt(login.get("totp")) {
            Some(raw_totp) => match parse_stored_secret(&raw_totp) {
                Ok(cfg) => Some(cfg.to_uri(Some(&title), account.as_deref())),
                Err(e) => {
                    errors.push(format!("Item '{}': {}", title, e));
                    None
                }
            },
            None => None,
        };

        if password.is_none() && otp_uri.is_none() {
            continue;
        }

        entries.push(ImportedEntry {
            title,
            account,
            password,
            otp_uri,
            label_name,
        });
    }

    if entries.is_empty() {
        return Err(errors
            .first()
            .cloned()
            .unwrap_or_else(|| "No login/OTP entries found in Bitwarden JSON".into()));
    }

    Ok(ParsedImportBatch {
        format: "Bitwarden JSON".into(),
        entries,
        errors,
    })
}

fn parse_freeotp_plus(tokens: &[Value]) -> Result<ParsedImportBatch, String> {
    let mut entries = Vec::new();
    let mut errors = Vec::new();

    for (idx, token) in tokens.iter().enumerate() {
        let secret_res: Result<String, String> = if let Some(arr) = token.get("secret").and_then(|v| v.as_array()) {
            let bytes: Result<Vec<u8>, String> = arr
                .iter()
                .map(|n| {
                    n.as_i64()
                        .map(|v| (v as i8) as u8)
                        .ok_or_else(|| "Invalid byte in FreeOTP+ secret array".to_string())
                })
                .collect();
            bytes.and_then(|b| {
                if b.is_empty() {
                    Err("Empty secret in FreeOTP+ token".into())
                } else {
                    Ok(encode_base32_unpadded(&b))
                }
            })
        } else if let Some(s) = token.get("secret").and_then(|v| v.as_str()) {
            normalize_base32_secret(s)
        } else {
            Err("Missing secret in FreeOTP+ token".into())
        };

        let secret = match secret_res {
            Ok(s) => s,
            Err(e) => {
                errors.push(format!("FreeOTP+ token #{}: {}", idx + 1, e));
                continue;
            }
        };

        let otp_type = match token
            .get("type")
            .and_then(|v| v.as_str())
            .unwrap_or("TOTP")
            .to_ascii_uppercase()
            .as_str()
        {
            "HOTP" => OtpType::Hotp,
            "STEAM" => OtpType::Steam,
            _ => OtpType::Totp,
        };

        let algorithm = token
            .get("algo")
            .or_else(|| token.get("algorithm"))
            .and_then(|v| v.as_str())
            .map(OtpAlgorithm::parse)
            .transpose()
            .unwrap_or(Some(OtpAlgorithm::SHA1))
            .unwrap_or(OtpAlgorithm::SHA1);

        let digits = token
            .get("digits")
            .and_then(|v| v.as_u64())
            .map(|d| d as usize)
            .unwrap_or(6);
        let period = token.get("period").and_then(|v| v.as_u64()).unwrap_or(30);
        let counter = token.get("counter").and_then(|v| v.as_u64()).unwrap_or(0);

        let issuer = str_opt(token.get("issuerExt")).or_else(|| str_opt(token.get("issuerInt")));
        let account = str_opt(token.get("label"));
        let title = issuer
            .clone()
            .or_else(|| account.clone())
            .unwrap_or_else(|| format!("FreeOTP #{}", idx + 1));

        let cfg = OtpConfig {
            otp_type,
            secret,
            algorithm,
            digits,
            period,
            counter,
            t0: 0,
            issuer,
            account_name: account.clone(),
        };

        match cfg.validate() {
            Ok(()) => {
                let uri = cfg.to_uri(Some(&title), account.as_deref());
                entries.push(ImportedEntry {
                    title,
                    account,
                    password: None,
                    otp_uri: Some(uri),
                    label_name: None,
                });
            }
            Err(e) => errors.push(format!("FreeOTP+ token #{}: {}", idx + 1, e)),
        }
    }

    if entries.is_empty() {
        return Err(errors
            .first()
            .cloned()
            .unwrap_or_else(|| "No valid tokens in FreeOTP+ export".into()));
    }

    Ok(ParsedImportBatch {
        format: "FreeOTP+".into(),
        entries,
        errors,
    })
}

fn parse_steam_mafile(obj: &serde_json::Map<String, Value>) -> Result<OtpConfig, String> {
    let shared_secret = str_opt(obj.get("shared_secret"))
        .ok_or_else(|| "Missing shared_secret in Steam .maFile".to_string())?;
    let secret = normalize_secret_to_base32(&shared_secret, SecretEncoding::Base64)?;
    let account_name = str_opt(obj.get("account_name")).or_else(|| {
        obj.get("Session")
            .and_then(|s| s.get("SteamID"))
            .map(|v| v.to_string().trim_matches('"').to_string())
    });

    let cfg = OtpConfig {
        otp_type: OtpType::Steam,
        secret,
        algorithm: OtpAlgorithm::SHA1,
        digits: 5,
        period: 30,
        counter: 0,
        t0: 0,
        issuer: Some("Steam".to_string()),
        account_name,
    };
    cfg.validate()?;
    Ok(cfg)
}

fn parse_otp_from_json_object(val: &Value) -> Result<OtpConfig, String> {
    let obj = val
        .as_object()
        .ok_or_else(|| "Expected JSON object".to_string())?;

    // Aegis nested shape: { type, name, issuer, info: { secret, algo, digits, period } }
    if obj.get("info").and_then(|v| v.as_object()).is_some() {
        return parse_aegis_single(val).map(|(cfg, _)| cfg);
    }

    // 2FAS nested shape: { name, secret, otp: { ... } }
    if obj.get("otp").and_then(|v| v.as_object()).is_some() {
        return parse_2fas_single(val);
    }

    // Steam .maFile shape
    if obj.contains_key("shared_secret") {
        return parse_steam_mafile(obj);
    }

    // Generic / Raivo flat object
    let raw_secret = str_opt(obj.get("secret"))
        .ok_or_else(|| "Missing 'secret' field in JSON object".to_string())?;
    let secret = normalize_base32_secret(&raw_secret)?;

    let raw_type = str_opt(obj.get("kind"))
        .or_else(|| str_opt(obj.get("type")))
        .or_else(|| str_opt(obj.get("otpType")))
        .unwrap_or_else(|| "totp".to_string())
        .to_ascii_lowercase();

    let otp_type = match raw_type.as_str() {
        "hotp" => OtpType::Hotp,
        "steam" => OtpType::Steam,
        _ => OtpType::Totp,
    };

    let algorithm = str_opt(obj.get("algorithm"))
        .or_else(|| str_opt(obj.get("algo")))
        .map(|s| OtpAlgorithm::parse(&s))
        .transpose()?
        .unwrap_or(OtpAlgorithm::SHA1);

    let digits = parse_u64_flexible(obj.get("digits"))
        .map(|d| d as usize)
        .unwrap_or(if otp_type == OtpType::Steam { 5 } else { 6 });
    let period = parse_u64_flexible(obj.get("period"))
        .or_else(|| parse_u64_flexible(obj.get("timer")))
        .unwrap_or(30);
    let counter = parse_u64_flexible(obj.get("counter")).unwrap_or(0);

    let issuer = str_opt(obj.get("issuer"));
    let account_name = str_opt(obj.get("account"))
        .or_else(|| str_opt(obj.get("label")))
        .or_else(|| str_opt(obj.get("name")));

    let cfg = OtpConfig {
        otp_type,
        secret,
        algorithm: if otp_type == OtpType::Steam {
            OtpAlgorithm::SHA1
        } else {
            algorithm
        },
        digits: if otp_type == OtpType::Steam { 5 } else { digits },
        period,
        counter,
        t0: 0,
        issuer,
        account_name,
    };
    cfg.validate()?;
    Ok(cfg)
}

// ============================================================
// RFC 4180 CSV Parser (Bitwarden, KeePassXC, 1Password, Generic)
// ============================================================

fn looks_like_csv(content: &str) -> bool {
    let first_line = content.lines().next().unwrap_or("");
    let comma_count = first_line.matches(',').count();
    comma_count >= 1
}

/// Detect known password-manager / authenticator CSV headers even when file_hint has no .csv suffix
/// (common on Android SAF content:// URIs) and even if notes contain otpauth:// lines.
fn looks_like_known_csv_header(content: &str) -> bool {
    let first_line = content.lines().next().unwrap_or("").trim();
    if first_line.is_empty() || !first_line.contains(',') {
        return false;
    }
    let lower = first_line.to_ascii_lowercase();
    if lower.starts_with("otpauth://")
        || lower.starts_with("steam://")
        || lower.starts_with("otpauth-migration://")
    {
        return false;
    }

    let cols: Vec<String> = first_line
        .split(',')
        .map(|c| c.trim().trim_matches('"').to_ascii_lowercase())
        .collect();
    let known = [
        "login_username",
        "login_password",
        "login_totp",
        "username",
        "password",
        "totp",
        "secret",
        "otp",
        "otpauth",
        "title",
        "name",
        "account",
        "issuer",
        "folder",
        "group",
        "url",
        "notes",
        "type",
    ];
    let matched = cols.iter().filter(|c| known.contains(&c.as_str())).count();
    matched >= 2
}

fn parse_csv_rows(content: &str) -> Vec<Vec<String>> {
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut current_row: Vec<String> = Vec::new();
    let mut current_field = String::new();
    let mut in_quotes = false;
    let mut chars = content.chars().peekable();

    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    current_field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                current_field.push(ch);
            }
        } else {
            match ch {
                '"' if current_field.is_empty() => {
                    in_quotes = true;
                }
                ',' => {
                    current_row.push(current_field.trim().to_string());
                    current_field.clear();
                }
                '\r' => {
                    if chars.peek() == Some(&'\n') {
                        chars.next();
                    }
                    current_row.push(current_field.trim().to_string());
                    current_field.clear();
                    if current_row.iter().any(|c| !c.is_empty()) {
                        rows.push(std::mem::take(&mut current_row));
                    } else {
                        current_row.clear();
                    }
                }
                '\n' => {
                    current_row.push(current_field.trim().to_string());
                    current_field.clear();
                    if current_row.iter().any(|c| !c.is_empty()) {
                        rows.push(std::mem::take(&mut current_row));
                    } else {
                        current_row.clear();
                    }
                }
                _ => current_field.push(ch),
            }
        }
    }

    if !current_field.is_empty() || !current_row.is_empty() {
        current_row.push(current_field.trim().to_string());
        if current_row.iter().any(|c| !c.is_empty()) {
            rows.push(current_row);
        }
    }

    rows
}

fn normalize_header(h: &str) -> String {
    h.trim()
        .chars()
        .filter(|c| !matches!(c, ' ' | '_' | '-'))
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn find_col(headers: &[String], candidates: &[&str]) -> Option<usize> {
    for candidate in candidates {
        if let Some(pos) = headers.iter().position(|h| h == candidate) {
            return Some(pos);
        }
    }
    None
}

fn parse_csv_export(content: &str) -> Result<ParsedImportBatch, String> {
    let rows = parse_csv_rows(content);
    if rows.len() < 2 {
        return Err("CSV file has no data rows".into());
    }

    let headers: Vec<String> = rows[0].iter().map(|h| normalize_header(h)).collect();

    let title_col = find_col(
        &headers,
        &["name", "title", "service", "issuer", "website", "url", "loginuri"],
    );
    let account_col = find_col(
        &headers,
        &["loginusername", "username", "account", "email", "user"],
    );
    let password_col = find_col(&headers, &["loginpassword", "password", "pass"]);
    let otp_col = find_col(
        &headers,
        &[
            "logintotp",
            "totp",
            "otp",
            "otpauth",
            "otpuri",
            "totpsecret",
            "secret",
            "twofactor",
            "2fa",
            "onetimepassword",
            "timeotpsecretbase32",
        ],
    );
    let label_col = find_col(&headers, &["folder", "group", "category", "label", "tags"]);
    let digits_col = find_col(&headers, &["timeotplength", "digits"]);
    let period_col = find_col(&headers, &["timeotpperiod", "period"]);
    let algo_col = find_col(&headers, &["timeotpalgorithm", "algorithm"]);

    if title_col.is_none() && otp_col.is_none() && password_col.is_none() {
        return Err("CSV headers do not match known password/OTP export columns".into());
    }

    let mut entries = Vec::new();
    let mut errors = Vec::new();

    for (idx, row) in rows.iter().skip(1).enumerate() {
        let cell = |col: Option<usize>| -> Option<String> {
            col.and_then(|c| row.get(c))
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        };

        let title_raw = cell(title_col);
        let account = cell(account_col);
        let password = cell(password_col);
        let label_name = cell(label_col);

        let otp_uri = match cell(otp_col) {
            Some(raw_otp) => {
                let lower = raw_otp.to_ascii_lowercase();
                if lower.starts_with("otpauth://") || lower.starts_with("steam://") {
                    match parse_otp_uri_config(&raw_otp) {
                        Ok(cfg) => Some(cfg.to_uri(title_raw.as_deref(), account.as_deref())),
                        Err(e) => {
                            errors.push(format!("Row {}: {}", idx + 2, e));
                            None
                        }
                    }
                } else {
                    // Raw secret with optional split columns (e.g. KeePassXC TimeOtp-*)
                    let digits = cell(digits_col)
                        .and_then(|v| v.parse::<usize>().ok())
                        .unwrap_or(6);
                    let period = cell(period_col)
                        .and_then(|v| v.parse::<u64>().ok())
                        .unwrap_or(30);
                    let algorithm = cell(algo_col)
                        .and_then(|v| OtpAlgorithm::parse(&v).ok())
                        .unwrap_or(OtpAlgorithm::SHA1);
                    match normalize_base32_secret(&raw_otp) {
                        Ok(secret) => {
                            let cfg = OtpConfig {
                                otp_type: OtpType::Totp,
                                secret,
                                algorithm,
                                digits,
                                period,
                                counter: 0,
                                t0: 0,
                                issuer: title_raw.clone(),
                                account_name: account.clone(),
                            };
                            match cfg.validate() {
                                Ok(()) => Some(cfg.to_uri(title_raw.as_deref(), account.as_deref())),
                                Err(e) => {
                                    errors.push(format!("Row {}: {}", idx + 2, e));
                                    None
                                }
                            }
                        }
                        Err(e) => {
                            errors.push(format!("Row {}: {}", idx + 2, e));
                            None
                        }
                    }
                }
            }
            None => None,
        };

        if password.is_none() && otp_uri.is_none() {
            continue;
        }

        let title = title_raw
            .or_else(|| account.clone())
            .unwrap_or_else(|| format!("CSV Entry #{}", idx + 1));

        entries.push(ImportedEntry {
            title,
            account,
            password,
            otp_uri,
            label_name,
        });
    }

    if entries.is_empty() {
        return Err(errors
            .first()
            .cloned()
            .unwrap_or_else(|| "No valid password or OTP rows found in CSV".into()));
    }

    Ok(ParsedImportBatch {
        format: "CSV Export".into(),
        entries,
        errors,
    })
}

fn str_opt(val: Option<&Value>) -> Option<String> {
    val.and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn parse_u64_flexible(val: Option<&Value>) -> Option<u64> {
    let v = val?;
    v.as_u64()
        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
}

// ============================================================
// Unit Tests
// ============================================================

#[cfg(test)]
mod tests {
    use super::*;
    use crate::totp::{generate_otp_at_timestamp, parse_otp_uri_config};

    #[test]
    fn test_parse_aegis_export_totp_hotp_steam() {
        let aegis_json = r#"{
            "version": 1,
            "header": { "slots": null, "params": null },
            "db": {
                "version": 2,
                "entries": [
                    {
                        "type": "totp",
                        "name": "alice@github.com",
                        "issuer": "GitHub",
                        "group": "Dev",
                        "info": { "secret": "JBSWY3DPEHPK3PXP", "algo": "SHA256", "digits": 8, "period": 60 }
                    },
                    {
                        "type": "hotp",
                        "name": "vpn",
                        "issuer": "Corp",
                        "info": { "secret": "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", "algo": "SHA1", "digits": 6, "counter": 5 }
                    },
                    {
                        "type": "steam",
                        "name": "gaben",
                        "issuer": "Steam",
                        "info": { "secret": "JBSWY3DPEHPK3PXP", "algo": "SHA1", "digits": 5, "period": 30 }
                    }
                ]
            }
        }"#;

        let batch = parse_external_import_content(aegis_json, Some("aegis.json")).unwrap();
        assert_eq!(batch.format, "Aegis Authenticator");
        assert_eq!(batch.entries.len(), 3);
        assert_eq!(batch.entries[0].label_name.as_deref(), Some("Dev"));

        let c0 = parse_otp_uri_config(batch.entries[0].otp_uri.as_deref().unwrap()).unwrap();
        assert_eq!(c0.algorithm, OtpAlgorithm::SHA256);
        assert_eq!(c0.digits, 8);
        assert_eq!(c0.period, 60);

        let c1 = parse_otp_uri_config(batch.entries[1].otp_uri.as_deref().unwrap()).unwrap();
        assert_eq!(c1.otp_type, OtpType::Hotp);
        assert_eq!(c1.counter, 5);

        let c2 = parse_otp_uri_config(batch.entries[2].otp_uri.as_deref().unwrap()).unwrap();
        assert_eq!(c2.otp_type, OtpType::Steam);
        assert_eq!(c2.digits, 5);
    }

    #[test]
    fn test_parse_2fas_export() {
        let twofas_json = r#"{
            "schemaVersion": 4,
            "services": [
                {
                    "name": "Cloudflare",
                    "secret": "JBSWY3DPEHPK3PXP",
                    "otp": {
                        "tokenType": "TOTP",
                        "account": "ops@example.com",
                        "issuer": "Cloudflare",
                        "digits": 6,
                        "period": 30,
                        "algorithm": "SHA1"
                    }
                }
            ]
        }"#;

        let batch = parse_external_import_content(twofas_json, Some("backup.2fas")).unwrap();
        assert_eq!(batch.format, "2FAS Auth");
        assert_eq!(batch.entries.len(), 1);
        assert_eq!(batch.entries[0].title, "Cloudflare");
        assert_eq!(batch.entries[0].account.as_deref(), Some("ops@example.com"));
    }

    #[test]
    fn test_parse_bitwarden_json_and_csv() {
        let bw_json = r#"{
            "encrypted": false,
            "folders": [{ "id": "f1", "name": "Work" }],
            "items": [
                {
                    "type": 1,
                    "name": "AWS",
                    "folderId": "f1",
                    "login": {
                        "username": "admin@corp.io",
                        "password": "s3cr3t!",
                        "totp": "JBSW Y3DP EHPK 3PXP"
                    }
                }
            ]
        }"#;

        let batch = parse_external_import_content(bw_json, Some("bw.json")).unwrap();
        assert_eq!(batch.format, "Bitwarden JSON");
        assert_eq!(batch.entries.len(), 1);
        assert_eq!(batch.entries[0].password.as_deref(), Some("s3cr3t!"));
        assert_eq!(batch.entries[0].label_name.as_deref(), Some("Work"));
        assert!(batch.entries[0].otp_uri.is_some());

        let bw_csv = "folder,name,login_username,login_password,login_totp\nPersonal,\"GitHub, Inc.\",alice,pw123,\"otpauth://totp/GitHub:alice?secret=JBSWY3DPEHPK3PXP&digits=6\"\n";
        let csv_batch = parse_external_import_content(bw_csv, Some("bw.csv")).unwrap();
        assert_eq!(csv_batch.entries.len(), 1);
        assert_eq!(csv_batch.entries[0].title, "GitHub, Inc.");
        assert_eq!(csv_batch.entries[0].label_name.as_deref(), Some("Personal"));
    }

    #[test]
    fn test_parse_steam_mafile_and_freeotp_plus() {
        let mafile = r#"{
            "shared_secret": "MTIzNDU2Nzg5MDEyMzQ1Njc4OTA=",
            "account_name": "player_one"
        }"#;
        let batch = parse_external_import_content(mafile, Some("player.maFile")).unwrap();
        assert_eq!(batch.format, "Steam .maFile");
        assert_eq!(batch.entries.len(), 1);
        assert_eq!(batch.entries[0].account.as_deref(), Some("player_one"));
        let res = generate_otp_at_timestamp(batch.entries[0].otp_uri.as_deref().unwrap(), 59, 0);
        assert!(res.success);
        assert_eq!(res.otp_type, Some(OtpType::Steam));
        assert_eq!(res.code.unwrap().len(), 5);

        // FreeOTP+ with signed byte array secret
        let freeotp = r#"{
            "tokens": [
                {
                    "algo": "SHA1",
                    "digits": 6,
                    "issuerExt": "GitLab",
                    "label": "dev@gitlab.com",
                    "period": 30,
                    "secret": [72, 101, 108, 108, 111, 33, -34, -83, -66, -17],
                    "type": "TOTP"
                }
            ]
        }"#;
        let fbatch = parse_external_import_content(freeotp, Some("freeotp.json")).unwrap();
        assert_eq!(fbatch.format, "FreeOTP+");
        assert_eq!(fbatch.entries.len(), 1);
        assert_eq!(fbatch.entries[0].title, "GitLab");
    }

    #[test]
    fn test_parse_single_json_aegis_entry_for_paste() {
        let single_aegis = r#"{"type":"totp","name":"bob@test.com","issuer":"TestSvc","info":{"secret":"JBSWY3DPEHPK3PXP","algo":"SHA-512","digits":7,"period":45}}"#;
        let cfg = parse_single_json_otp(single_aegis).unwrap();
        assert_eq!(cfg.issuer.as_deref(), Some("TestSvc"));
        assert_eq!(cfg.account_name.as_deref(), Some("bob@test.com"));
        assert_eq!(cfg.algorithm, OtpAlgorithm::SHA512);
        assert_eq!(cfg.digits, 7);
        assert_eq!(cfg.period, 45);
    }

    #[test]
    fn test_parse_bitwarden_csv_without_extension_and_multiline_uri_note() {
        let bw_csv = "folder,name,notes,login_username,login_password,login_totp\nWork,CorpSSO,\"backup link:\notpauth://totp/Other:x?secret=JBSWY3DPEHPK3PXP\",alice@corp.io,MyStrongPass!,JBSWY3DPEHPK3PXP\n";
        // Simulate Android SAF content:// URI without a .csv suffix
        let batch = parse_external_import_content(
            bw_csv,
            Some("content://com.android.providers.downloads.documents/document/msf%3A1042"),
        )
        .unwrap();
        assert!(batch.format.contains("CSV"));
        assert_eq!(batch.entries.len(), 1);
        assert_eq!(batch.entries[0].title, "CorpSSO");
        assert_eq!(batch.entries[0].password.as_deref(), Some("MyStrongPass!"));
        assert_eq!(batch.entries[0].label_name.as_deref(), Some("Work"));
        assert!(batch.entries[0].otp_uri.is_some());
    }
}
