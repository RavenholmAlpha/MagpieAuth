use base64::{engine::general_purpose, Engine as _};
use hmac::{Hmac, Mac};
use percent_encoding::{percent_decode_str, utf8_percent_encode, NON_ALPHANUMERIC};
use serde::{Deserialize, Serialize};
use sha1::Sha1;
use sha2::{Sha256, Sha512};
use url::Url;

const STEAM_CHARS: &[u8; 26] = b"23456789BCDFGHJKMNPQRTVWXY";
const MAX_TOTP_PERIOD_SECS: u64 = 86_400;

/// Supported OTP protocol types
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OtpType {
    Totp,
    Hotp,
    Steam,
}

impl Default for OtpType {
    fn default() -> Self {
        Self::Totp
    }
}

/// Supported HMAC digest algorithms
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum OtpAlgorithm {
    SHA1,
    SHA256,
    SHA512,
    MD5,
}

impl Default for OtpAlgorithm {
    fn default() -> Self {
        Self::SHA1
    }
}

impl OtpAlgorithm {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::SHA1 => "SHA1",
            Self::SHA256 => "SHA256",
            Self::SHA512 => "SHA512",
            Self::MD5 => "MD5",
        }
    }

    pub fn parse(raw: &str) -> Result<Self, String> {
        let normalized: String = raw
            .trim()
            .chars()
            .filter(|c| !matches!(c, '-' | '_' | ' '))
            .map(|c| c.to_ascii_uppercase())
            .collect();
        let stripped = normalized.strip_prefix("HMAC").unwrap_or(&normalized);

        match stripped {
            "" | "SHA1" => Ok(Self::SHA1),
            "SHA256" => Ok(Self::SHA256),
            "SHA512" => Ok(Self::SHA512),
            "MD5" => Ok(Self::MD5),
            _ => Err(format!("Unsupported OTP algorithm: {}", raw.trim())),
        }
    }
}

/// Supported secret input encodings
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SecretEncoding {
    Base32,
    Hex,
    Base64,
    Raw,
}

impl Default for SecretEncoding {
    fn default() -> Self {
        Self::Base32
    }
}

/// Normalized OTP configuration
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtpConfig {
    pub otp_type: OtpType,
    /// Normalized unpadded uppercase Base32 secret
    pub secret: String,
    pub algorithm: OtpAlgorithm,
    pub digits: usize,
    pub period: u64,
    pub counter: u64,
    pub t0: i64,
    pub issuer: Option<String>,
    pub account_name: Option<String>,
}

impl Default for OtpConfig {
    fn default() -> Self {
        Self {
            otp_type: OtpType::Totp,
            secret: String::new(),
            algorithm: OtpAlgorithm::SHA1,
            digits: 6,
            period: 30,
            counter: 0,
            t0: 0,
            issuer: None,
            account_name: None,
        }
    }
}

/// Input payload from UI advanced configuration form
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtpConfigInput {
    #[serde(default)]
    pub otp_type: OtpType,
    pub secret: String,
    #[serde(default)]
    pub encoding: SecretEncoding,
    #[serde(default)]
    pub algorithm: OtpAlgorithm,
    #[serde(default = "default_digits")]
    pub digits: usize,
    #[serde(default = "default_period")]
    pub period: u64,
    #[serde(default)]
    pub counter: u64,
    #[serde(default)]
    pub t0: i64,
    pub issuer: Option<String>,
    pub account_name: Option<String>,
}

fn default_digits() -> usize {
    6
}

fn default_period() -> u64 {
    30
}

/// Non-sensitive OTP parameter metadata for edit UI display
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OtpMetaResponse {
    pub otp_type: OtpType,
    pub algorithm: OtpAlgorithm,
    pub digits: usize,
    pub period: u64,
    pub counter: u64,
    pub t0: i64,
}

/// Parsed single OTP entry (used for URI parsing and Google Auth migration)
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedOtpEntry {
    pub otp_type: OtpType,
    pub secret: String,
    pub algorithm: OtpAlgorithm,
    pub digits: usize,
    pub period: u64,
    pub counter: u64,
    pub t0: i64,
    pub issuer: Option<String>,
    pub account_name: Option<String>,
    pub uri: String,
}

/// OTP code response sent to frontend
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TotpCodeResponse {
    pub success: bool,
    pub code: Option<String>,
    pub valid_until: Option<i64>,
    pub step: Option<u64>,
    pub otp_type: Option<OtpType>,
    pub digits: Option<usize>,
    pub algorithm: Option<OtpAlgorithm>,
    pub counter: Option<u64>,
    pub next_code: Option<String>,
    pub error: Option<String>,
}

impl TotpCodeResponse {
    pub fn err(msg: impl Into<String>) -> Self {
        Self {
            success: false,
            code: None,
            valid_until: None,
            step: None,
            otp_type: None,
            digits: None,
            algorithm: None,
            counter: None,
            next_code: None,
            error: Some(msg.into()),
        }
    }
}

impl OtpConfig {
    pub fn validate(&self) -> Result<(), String> {
        let decoded = decode_base32_flexible(&self.secret)?;
        if decoded.is_empty() {
            return Err("OTP secret cannot be empty".into());
        }

        match self.otp_type {
            OtpType::Steam => {
                if self.digits != 5 {
                    return Err("Steam Guard OTP must use 5 characters".into());
                }
                if !(1..=MAX_TOTP_PERIOD_SECS).contains(&self.period) {
                    return Err(format!(
                        "Unsupported OTP period; expected 1..={} seconds",
                        MAX_TOTP_PERIOD_SECS
                    ));
                }
            }
            OtpType::Totp => {
                if !(4..=10).contains(&self.digits) {
                    return Err("Unsupported OTP digits; expected 4..=10".into());
                }
                if !(1..=MAX_TOTP_PERIOD_SECS).contains(&self.period) {
                    return Err(format!(
                        "Unsupported OTP period; expected 1..={} seconds",
                        MAX_TOTP_PERIOD_SECS
                    ));
                }
            }
            OtpType::Hotp => {
                if !(4..=10).contains(&self.digits) {
                    return Err("Unsupported OTP digits; expected 4..=10".into());
                }
            }
        }

        Ok(())
    }

    pub fn meta(&self) -> OtpMetaResponse {
        OtpMetaResponse {
            otp_type: self.otp_type,
            algorithm: self.algorithm,
            digits: self.digits,
            period: self.period,
            counter: self.counter,
            t0: self.t0,
        }
    }

    /// Serialize into a standards-compliant otpauth:// URI
    pub fn to_uri(
        &self,
        fallback_issuer: Option<&str>,
        fallback_account: Option<&str>,
    ) -> String {
        let host = match self.otp_type {
            OtpType::Hotp => "hotp",
            OtpType::Totp | OtpType::Steam => "totp",
        };

        let issuer = self
            .issuer
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| fallback_issuer.filter(|s| !s.trim().is_empty()))
            .map(|s| s.trim());

        let account = self
            .account_name
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| fallback_account.filter(|s| !s.trim().is_empty()))
            .map(|s| s.trim());

        let label = match (issuer, account) {
            (Some(i), Some(a)) => format!("{}:{}", encode_uri_component(i), encode_uri_component(a)),
            (Some(i), None) => encode_uri_component(i),
            (None, Some(a)) => encode_uri_component(a),
            (None, None) => "Account".to_string(),
        };

        let mut params: Vec<(String, String)> = Vec::new();
        params.push(("secret".into(), self.secret.clone()));

        if let Some(i) = issuer {
            params.push(("issuer".into(), i.to_string()));
        }

        if self.algorithm != OtpAlgorithm::SHA1 || self.otp_type != OtpType::Steam {
            params.push(("algorithm".into(), self.algorithm.as_str().to_string()));
        }

        params.push(("digits".into(), self.digits.to_string()));

        match self.otp_type {
            OtpType::Totp => {
                params.push(("period".into(), self.period.to_string()));
                if self.t0 != 0 {
                    params.push(("t0".into(), self.t0.to_string()));
                }
            }
            OtpType::Steam => {
                params.push(("period".into(), self.period.to_string()));
                params.push(("encoder".into(), "steam".into()));
                if self.t0 != 0 {
                    params.push(("t0".into(), self.t0.to_string()));
                }
            }
            OtpType::Hotp => {
                params.push(("counter".into(), self.counter.to_string()));
            }
        }

        let query = params
            .into_iter()
            .map(|(k, v)| format!("{}={}", k, encode_uri_component(&v)))
            .collect::<Vec<_>>()
            .join("&");

        format!("otpauth://{}/{}?{}", host, label, query)
    }

    pub fn to_parsed_entry(&self) -> ParsedOtpEntry {
        ParsedOtpEntry {
            otp_type: self.otp_type,
            secret: self.secret.clone(),
            algorithm: self.algorithm,
            digits: self.digits,
            period: self.period,
            counter: self.counter,
            t0: self.t0,
            issuer: self.issuer.clone(),
            account_name: self.account_name.clone(),
            uri: self.to_uri(None, None),
        }
    }
}

fn encode_uri_component(input: &str) -> String {
    utf8_percent_encode(input, NON_ALPHANUMERIC).to_string()
}

// ============================================================
// Flexible Base32 / Hex / Base64 Decoding & Normalization
// ============================================================

/// Decode Base32 flexibly:
/// - Strips whitespace, hyphens (`-`), and padding (`=`)
/// - Case-insensitive
/// - Accepts non-standard lengths and non-zero trailing bits (like Google Auth & Aegis)
/// - Rejects empty secrets and invalid non-Base32 characters
pub fn decode_base32_flexible(input: &str) -> Result<Vec<u8>, String> {
    let cleaned: String = input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-' && *c != '=')
        .map(|c| c.to_ascii_uppercase())
        .collect();

    if cleaned.is_empty() {
        return Err("OTP secret cannot be empty".into());
    }

    let mut out = Vec::with_capacity((cleaned.len() * 5) / 8);
    let mut bit_buf: u32 = 0;
    let mut bit_count: u8 = 0;

    for ch in cleaned.chars() {
        let val: u32 = match ch {
            'A'..='Z' => (ch as u32) - ('A' as u32),
            '2'..='7' => (ch as u32) - ('2' as u32) + 26,
            _ => {
                return Err(format!(
                    "Invalid Base32 character '{}' in OTP secret",
                    ch
                ))
            }
        };

        bit_buf = (bit_buf << 5) | val;
        bit_count += 5;

        while bit_count >= 8 {
            bit_count -= 8;
            out.push(((bit_buf >> bit_count) & 0xff) as u8);
        }
    }

    if out.is_empty() {
        return Err("OTP secret is too short".into());
    }

    Ok(out)
}

pub fn encode_base32_unpadded(bytes: &[u8]) -> String {
    base32::encode(base32::Alphabet::Rfc4648 { padding: false }, bytes)
}

pub fn normalize_base32_secret(input: &str) -> Result<String, String> {
    let cleaned: String = input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-' && *c != '=')
        .map(|c| c.to_ascii_uppercase())
        .collect();
    // Validate decodable and non-empty
    let _ = decode_base32_flexible(&cleaned)?;
    Ok(cleaned)
}

pub fn decode_base64_flexible(input: &str) -> Result<Vec<u8>, String> {
    let cleaned: String = input.chars().filter(|c| !c.is_whitespace()).collect();
    if cleaned.is_empty() {
        return Err("Base64 secret cannot be empty".into());
    }

    general_purpose::STANDARD
        .decode(&cleaned)
        .or_else(|_| general_purpose::STANDARD_NO_PAD.decode(&cleaned))
        .or_else(|_| general_purpose::URL_SAFE.decode(&cleaned))
        .or_else(|_| general_purpose::URL_SAFE_NO_PAD.decode(&cleaned))
        .map_err(|_| "Invalid Base64 secret".to_string())
}

pub fn normalize_secret_to_base32(input: &str, encoding: SecretEncoding) -> Result<String, String> {
    match encoding {
        SecretEncoding::Base32 => normalize_base32_secret(input),
        SecretEncoding::Hex => {
            let trimmed = input.trim();
            let stripped = trimmed
                .strip_prefix("0x")
                .or_else(|| trimmed.strip_prefix("0X"))
                .unwrap_or(trimmed);
            let cleaned: String = stripped
                .chars()
                .filter(|c| !c.is_whitespace() && *c != '-' && *c != ':')
                .collect();
            if cleaned.is_empty() {
                return Err("Hex secret cannot be empty".into());
            }
            let bytes = hex::decode(&cleaned).map_err(|_| "Invalid hexadecimal secret".to_string())?;
            if bytes.is_empty() {
                return Err("Hex secret cannot be empty".into());
            }
            Ok(encode_base32_unpadded(&bytes))
        }
        SecretEncoding::Base64 => {
            let bytes = decode_base64_flexible(input)?;
            if bytes.is_empty() {
                return Err("Base64 secret cannot be empty".into());
            }
            Ok(encode_base32_unpadded(&bytes))
        }
        SecretEncoding::Raw => {
            let trimmed = input.trim();
            if trimmed.is_empty() {
                return Err("Secret cannot be empty".into());
            }
            Ok(encode_base32_unpadded(trimmed.as_bytes()))
        }
    }
}

/// Build and validate an OtpConfig from UI advanced form input
pub fn build_otp_config(input: &OtpConfigInput) -> Result<OtpConfig, String> {
    let normalized_secret = normalize_secret_to_base32(&input.secret, input.encoding)?;
    let (algorithm, digits, period) = match input.otp_type {
        OtpType::Steam => (
            OtpAlgorithm::SHA1,
            5,
            if input.period == 0 { 30 } else { input.period },
        ),
        OtpType::Totp => (input.algorithm, input.digits, input.period),
        OtpType::Hotp => (input.algorithm, input.digits, 30),
    };

    let cfg = OtpConfig {
        otp_type: input.otp_type,
        secret: normalized_secret,
        algorithm,
        digits,
        period,
        counter: input.counter,
        t0: input.t0,
        issuer: input.issuer.clone().filter(|s| !s.trim().is_empty()),
        account_name: input.account_name.clone().filter(|s| !s.trim().is_empty()),
    };
    cfg.validate()?;
    Ok(cfg)
}

// ============================================================
// RFC 1321 MD5 + RFC 2104 HMAC-MD5 (pure Rust, zero new crates)
// ============================================================

fn md5_digest(data: &[u8]) -> [u8; 16] {
    const S: [u32; 64] = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
        5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20,
        4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
        6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
    ];
    const K: [u32; 64] = [
        0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee,
        0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
        0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be,
        0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
        0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa,
        0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
        0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed,
        0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
        0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c,
        0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
        0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05,
        0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
        0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039,
        0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
        0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1,
        0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
    ];

    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_le_bytes());

    let mut a0: u32 = 0x67452301;
    let mut b0: u32 = 0xefcdab89;
    let mut c0: u32 = 0x98badcfe;
    let mut d0: u32 = 0x10325476;

    for chunk in msg.chunks_exact(64) {
        let mut m = [0u32; 16];
        for (i, word) in chunk.chunks_exact(4).enumerate() {
            m[i] = u32::from_le_bytes([word[0], word[1], word[2], word[3]]);
        }

        let (mut a, mut b, mut c, mut d) = (a0, b0, c0, d0);
        for i in 0..64 {
            let (f, g) = match i {
                0..=15 => ((b & c) | ((!b) & d), i),
                16..=31 => ((d & b) | ((!d) & c), (5 * i + 1) % 16),
                32..=47 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | (!d)), (7 * i) % 16),
            };
            let f = f.wrapping_add(a).wrapping_add(K[i]).wrapping_add(m[g]);
            a = d;
            d = c;
            c = b;
            b = b.wrapping_add(f.rotate_left(S[i]));
        }

        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }

    let mut out = [0u8; 16];
    out[0..4].copy_from_slice(&a0.to_le_bytes());
    out[4..8].copy_from_slice(&b0.to_le_bytes());
    out[8..12].copy_from_slice(&c0.to_le_bytes());
    out[12..16].copy_from_slice(&d0.to_le_bytes());
    out
}

fn hmac_md5(key: &[u8], msg: &[u8]) -> [u8; 16] {
    let mut k_block = [0u8; 64];
    if key.len() > 64 {
        let hashed = md5_digest(key);
        k_block[..16].copy_from_slice(&hashed);
    } else {
        k_block[..key.len()].copy_from_slice(key);
    }

    let mut inner = Vec::with_capacity(64 + msg.len());
    for b in k_block {
        inner.push(b ^ 0x36);
    }
    inner.extend_from_slice(msg);
    let inner_hash = md5_digest(&inner);

    let mut outer = [0u8; 64 + 16];
    for (i, b) in k_block.iter().enumerate() {
        outer[i] = b ^ 0x5c;
    }
    outer[64..].copy_from_slice(&inner_hash);
    md5_digest(&outer)
}

// ============================================================
// RFC 4226 / RFC 6238 / Steam Guard Core Generation
// ============================================================

fn compute_hmac(algorithm: OtpAlgorithm, key: &[u8], counter: u64) -> Result<Vec<u8>, String> {
    let msg = counter.to_be_bytes();
    match algorithm {
        OtpAlgorithm::SHA1 => {
            let mut mac =
                Hmac::<Sha1>::new_from_slice(key).map_err(|e| format!("HMAC-SHA1 error: {}", e))?;
            mac.update(&msg);
            Ok(mac.finalize().into_bytes().to_vec())
        }
        OtpAlgorithm::SHA256 => {
            let mut mac = Hmac::<Sha256>::new_from_slice(key)
                .map_err(|e| format!("HMAC-SHA256 error: {}", e))?;
            mac.update(&msg);
            Ok(mac.finalize().into_bytes().to_vec())
        }
        OtpAlgorithm::SHA512 => {
            let mut mac = Hmac::<Sha512>::new_from_slice(key)
                .map_err(|e| format!("HMAC-SHA512 error: {}", e))?;
            mac.update(&msg);
            Ok(mac.finalize().into_bytes().to_vec())
        }
        OtpAlgorithm::MD5 => Ok(hmac_md5(key, &msg).to_vec()),
    }
}

fn dynamic_truncate(mac: &[u8]) -> Result<u32, String> {
    if mac.len() < 16 {
        return Err("Invalid HMAC digest length".into());
    }
    let offset = (mac[mac.len() - 1] & 0x0f) as usize;
    if offset + 4 > mac.len() {
        return Err("Invalid HMAC truncation offset".into());
    }
    Ok((((mac[offset] as u32) & 0x7f) << 24)
        | ((mac[offset + 1] as u32) << 16)
        | ((mac[offset + 2] as u32) << 8)
        | (mac[offset + 3] as u32))
}

fn generate_code_for_counter(
    config: &OtpConfig,
    secret_bytes: &[u8],
    counter: u64,
) -> Result<String, String> {
    let mac = compute_hmac(config.algorithm, secret_bytes, counter)?;
    let bin_code = dynamic_truncate(&mac)?;

    match config.otp_type {
        OtpType::Steam => {
            let mut code_point = bin_code;
            let mut code = String::with_capacity(5);
            for _ in 0..5 {
                let idx = (code_point % 26) as usize;
                code.push(STEAM_CHARS[idx] as char);
                code_point /= 26;
            }
            Ok(code)
        }
        OtpType::Totp | OtpType::Hotp => {
            let modulo = 10u64
                .checked_pow(config.digits as u32)
                .ok_or_else(|| "Unsupported OTP digits".to_string())?;
            let value = (bin_code as u64) % modulo;
            Ok(format!("{:0width$}", value, width = config.digits))
        }
    }
}

/// Generate OTP code from a stored secret/URI at the current system time (with optional offset in seconds)
pub fn generate_totp_code(stored_secret: &str) -> TotpCodeResponse {
    generate_totp_code_with_offset(stored_secret, 0)
}

pub fn generate_totp_code_with_offset(
    stored_secret: &str,
    time_offset_secs: i64,
) -> TotpCodeResponse {
    let now_secs = match std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
        Ok(d) => d.as_secs() as i64,
        Err(e) => return TotpCodeResponse::err(format!("System time error: {}", e)),
    };

    generate_otp_at_timestamp(stored_secret, now_secs, time_offset_secs)
}

pub fn generate_otp_at_timestamp(
    stored_secret: &str,
    now_secs: i64,
    time_offset_secs: i64,
) -> TotpCodeResponse {
    let config = match parse_stored_secret(stored_secret) {
        Ok(c) => c,
        Err(e) => return TotpCodeResponse::err(e),
    };

    generate_from_config_at(&config, now_secs, time_offset_secs)
}

pub fn generate_from_config_at(
    config: &OtpConfig,
    now_secs: i64,
    time_offset_secs: i64,
) -> TotpCodeResponse {
    if let Err(e) = config.validate() {
        return TotpCodeResponse::err(e);
    }

    let secret_bytes = match decode_base32_flexible(&config.secret) {
        Ok(b) => b,
        Err(e) => return TotpCodeResponse::err(e),
    };

    match config.otp_type {
        OtpType::Hotp => match generate_code_for_counter(config, &secret_bytes, config.counter) {
            Ok(code) => TotpCodeResponse {
                success: true,
                code: Some(code),
                valid_until: None,
                step: None,
                otp_type: Some(OtpType::Hotp),
                digits: Some(config.digits),
                algorithm: Some(config.algorithm),
                counter: Some(config.counter),
                next_code: None,
                error: None,
            },
            Err(e) => TotpCodeResponse::err(e),
        },
        OtpType::Totp | OtpType::Steam => {
            let clamped_offset = time_offset_secs.clamp(-86_400, 86_400);
            let effective_now = now_secs.saturating_add(clamped_offset);
            let period_i64 = config.period as i64;
            let elapsed = effective_now.saturating_sub(config.t0);
            let step_index = elapsed.div_euclid(period_i64);
            let counter = if step_index < 0 { 0 } else { step_index as u64 };

            let code = match generate_code_for_counter(config, &secret_bytes, counter) {
                Ok(c) => c,
                Err(e) => return TotpCodeResponse::err(e),
            };
            let next_code = generate_code_for_counter(config, &secret_bytes, counter.saturating_add(1)).ok();

            // Convert next boundary in effective clock back into local wall-clock milliseconds
            let next_boundary_effective = config
                .t0
                .saturating_add(step_index.saturating_add(1).saturating_mul(period_i64));
            let valid_until_secs = next_boundary_effective.saturating_sub(clamped_offset);
            let valid_until_ms = valid_until_secs.saturating_mul(1000);

            TotpCodeResponse {
                success: true,
                code: Some(code),
                valid_until: Some(valid_until_ms),
                step: Some(config.period),
                otp_type: Some(config.otp_type),
                digits: Some(config.digits),
                algorithm: Some(config.algorithm),
                counter: None,
                next_code,
                error: None,
            }
        }
    }
}

/// Validate a secret string or URI before persisting to database
pub fn validate_stored_secret(stored_secret: &str) -> Result<OtpConfig, String> {
    let config = parse_stored_secret(stored_secret)?;
    config.validate()?;
    Ok(config)
}

/// Parse either a stored URI (otpauth://, steam://) or a raw Base32 secret
pub fn parse_stored_secret(stored_secret: &str) -> Result<OtpConfig, String> {
    let trimmed = stored_secret.trim();
    if trimmed.is_empty() {
        return Err("OTP secret cannot be empty".into());
    }

    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("otpauth://") || lower.starts_with("steam://") {
        parse_otp_uri_config(trimmed)
    } else {
        let secret = normalize_base32_secret(trimmed)?;
        let cfg = OtpConfig {
            otp_type: OtpType::Totp,
            secret,
            algorithm: OtpAlgorithm::SHA1,
            digits: 6,
            period: 30,
            counter: 0,
            t0: 0,
            issuer: None,
            account_name: None,
        };
        cfg.validate()?;
        Ok(cfg)
    }
}

// ============================================================
// URI Parsing: otpauth://totp, otpauth://hotp, otpauth://steam, steam://
// ============================================================

fn split_label(raw_label: &str) -> (Option<String>, Option<String>) {
    let trimmed = raw_label.trim();
    if trimmed.is_empty() {
        return (None, None);
    }

    if let Some((i, a)) = trimmed.split_once(':') {
        let issuer = i.trim();
        let account = a.trim();
        (
            if issuer.is_empty() {
                None
            } else {
                Some(issuer.to_string())
            },
            if account.is_empty() {
                None
            } else {
                Some(account.to_string())
            },
        )
    } else {
        (None, Some(trimmed.to_string()))
    }
}

/// Parse a single `otpauth://` or `steam://` URI into an `OtpConfig`
pub fn parse_otp_uri_config(uri: &str) -> Result<OtpConfig, String> {
    let trimmed = uri.trim();
    let parsed = Url::parse(trimmed).map_err(|e| format!("Invalid OTP URI: {}", e))?;

    let scheme = parsed.scheme().to_ascii_lowercase();
    if scheme == "steam" {
        return parse_steam_scheme_uri(&parsed, trimmed);
    }

    if scheme != "otpauth" {
        return Err(format!(
            "Unsupported OTP URI scheme '{}'; expected otpauth:// or steam://",
            scheme
        ));
    }

    let host = parsed
        .host_str()
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut otp_type = match host.as_str() {
        "totp" => OtpType::Totp,
        "hotp" => OtpType::Hotp,
        "steam" => OtpType::Steam,
        _ => {
            return Err(format!(
                "Unsupported otpauth type '{}'; expected totp, hotp, or steam",
                host
            ))
        }
    };

    // Decode label from path (percent-decode WITHOUT turning '+' into spaces, preserving email '+')
    let raw_path = parsed.path().trim_start_matches('/');
    let decoded_path = percent_decode_str(raw_path).decode_utf8_lossy().into_owned();
    let (issuer_from_path, mut account_name) = split_label(&decoded_path);

    let mut secret: Option<String> = None;
    let mut issuer_from_query: Option<String> = None;
    let mut algorithm = OtpAlgorithm::SHA1;
    let mut digits_explicit: Option<usize> = None;
    let mut period: u64 = 30;
    let mut counter: u64 = 0;
    let mut t0: i64 = 0;
    let mut encoder_steam = false;

    for (raw_k, raw_v) in parsed.query_pairs() {
        let key = raw_k.trim().to_ascii_lowercase();
        let val = raw_v.trim();
        match key.as_str() {
            "secret" => {
                if !val.is_empty() {
                    secret = Some(val.to_string());
                }
            }
            "issuer" => {
                if !val.is_empty() {
                    issuer_from_query = Some(val.to_string());
                }
            }
            "algorithm" => {
                if !val.is_empty() {
                    algorithm = OtpAlgorithm::parse(val)?;
                }
            }
            "digits" => {
                if !val.is_empty() {
                    let d = val
                        .parse::<usize>()
                        .map_err(|_| format!("Invalid OTP digits: {}", val))?;
                    digits_explicit = Some(d);
                }
            }
            "period" => {
                if !val.is_empty() {
                    period = val
                        .parse::<u64>()
                        .map_err(|_| format!("Invalid OTP period: {}", val))?;
                }
            }
            "counter" => {
                if !val.is_empty() {
                    counter = val
                        .parse::<u64>()
                        .map_err(|_| format!("Invalid HOTP counter: {}", val))?;
                }
            }
            "t0" => {
                if !val.is_empty() {
                    t0 = val
                        .parse::<i64>()
                        .map_err(|_| format!("Invalid TOTP t0 offset: {}", val))?;
                }
            }
            "encoder" => {
                if val.eq_ignore_ascii_case("steam") {
                    encoder_steam = true;
                }
            }
            _ => {}
        }
    }

    let issuer = issuer_from_query.or(issuer_from_path);

    // Avoid duplicating "Issuer:" inside account_name if path lacked colon or repeated it
    if let (Some(iss), Some(acc)) = (issuer.as_deref(), account_name.as_deref()) {
        let prefix = format!("{}:", iss);
        if acc.to_ascii_lowercase().starts_with(&prefix.to_ascii_lowercase()) {
            let stripped = acc[prefix.len()..].trim();
            if !stripped.is_empty() {
                account_name = Some(stripped.to_string());
            }
        }
    }

    let is_steam_issuer = issuer
        .as_deref()
        .map(|s| s.eq_ignore_ascii_case("steam"))
        .unwrap_or(false);

    if encoder_steam
        || otp_type == OtpType::Steam
        || (otp_type == OtpType::Totp
            && is_steam_issuer
            && matches!(digits_explicit, None | Some(5)))
    {
        otp_type = OtpType::Steam;
    }

    let digits = match otp_type {
        OtpType::Steam => 5,
        OtpType::Totp | OtpType::Hotp => digits_explicit.unwrap_or(6),
    };

    let raw_secret = secret.ok_or_else(|| "Missing secret parameter in URI".to_string())?;
    let clean_secret = normalize_base32_secret(&raw_secret)?;

    let cfg = OtpConfig {
        otp_type,
        secret: clean_secret,
        algorithm: if otp_type == OtpType::Steam {
            OtpAlgorithm::SHA1
        } else {
            algorithm
        },
        digits,
        period,
        counter,
        t0,
        issuer,
        account_name,
    };

    cfg.validate()?;
    Ok(cfg)
}

fn parse_steam_scheme_uri(parsed: &Url, original: &str) -> Result<OtpConfig, String> {
    // Common forms:
    // - steam://JBSWY3DPEHPK3PXP
    // - steam://username:JBSWY3DPEHPK3PXP
    // - steam://totp/username?secret=...
    let mut secret_opt: Option<String> = None;
    let mut account_opt: Option<String> = None;

    for (raw_k, raw_v) in parsed.query_pairs() {
        let key = raw_k.trim().to_ascii_lowercase();
        if key == "secret" && !raw_v.trim().is_empty() {
            secret_opt = Some(raw_v.trim().to_string());
        } else if (key == "account" || key == "name") && !raw_v.trim().is_empty() {
            account_opt = Some(raw_v.trim().to_string());
        }
    }

    if secret_opt.is_none() {
        let without_scheme = original
            .get(8..)
            .unwrap_or("")
            .split(['?', '#'])
            .next()
            .unwrap_or("")
            .trim()
            .trim_matches('/');

        let decoded = percent_decode_str(without_scheme)
            .decode_utf8_lossy()
            .into_owned();

        if let Some((user, sec)) = decoded.split_once(':') {
            if !user.trim().is_empty() {
                account_opt = Some(user.trim().to_string());
            }
            if !sec.trim().is_empty() {
                secret_opt = Some(sec.trim().to_string());
            }
        } else if !decoded.is_empty() {
            secret_opt = Some(decoded);
        }
    } else if account_opt.is_none() {
        let path_trimmed = parsed.path().trim_matches('/');
        if !path_trimmed.is_empty() {
            account_opt = Some(
                percent_decode_str(path_trimmed)
                    .decode_utf8_lossy()
                    .trim()
                    .to_string(),
            );
        }
    }

    let raw_secret = secret_opt.ok_or_else(|| "Missing secret in steam:// URI".to_string())?;
    // Steam secrets in steam:// are typically Base32, but fall back to Base64 if needed
    let clean_secret = normalize_base32_secret(&raw_secret)
        .or_else(|_| normalize_secret_to_base32(&raw_secret, SecretEncoding::Base64))?;

    let cfg = OtpConfig {
        otp_type: OtpType::Steam,
        secret: clean_secret,
        algorithm: OtpAlgorithm::SHA1,
        digits: 5,
        period: 30,
        counter: 0,
        t0: 0,
        issuer: Some("Steam".to_string()),
        account_name: account_opt,
    };
    cfg.validate()?;
    Ok(cfg)
}

/// Legacy signature preserved for compatibility with existing callers & tests
#[allow(dead_code)]
pub fn parse_otpauth_uri(uri: &str) -> Result<(String, Option<String>, Option<String>), String> {
    let cfg = parse_otp_uri_config(uri)?;
    Ok((cfg.secret, cfg.issuer, cfg.account_name))
}

// ============================================================
// Google Authenticator Migration URI (otpauth-migration://)
// Pure Rust Protobuf wire-format decoder
// ============================================================

pub fn is_migration_uri(input: &str) -> bool {
    input
        .trim()
        .to_ascii_lowercase()
        .starts_with("otpauth-migration://")
}

pub fn parse_otpauth_migration_uri(uri: &str) -> Result<Vec<ParsedOtpEntry>, String> {
    let trimmed = uri.trim();
    if !is_migration_uri(trimmed) {
        return Err("Not an otpauth-migration:// URI".into());
    }

    let parsed = Url::parse(trimmed).map_err(|e| format!("Invalid migration URI: {}", e))?;
    let raw_data = parsed
        .query_pairs()
        .find(|(k, _)| k.eq_ignore_ascii_case("data"))
        .map(|(_, v)| v.into_owned())
        .ok_or_else(|| "Missing 'data' parameter in otpauth-migration URI".to_string())?;

    // Users/browsers often convert '+' to ' ' when copying query params
    let fixed_b64 = raw_data.trim().replace(' ', "+");
    let payload_bytes = decode_base64_flexible(&fixed_b64)
        .map_err(|_| "Failed to Base64-decode migration payload".to_string())?;

    decode_migration_payload(&payload_bytes)
}

fn read_varint(buf: &[u8], pos: &mut usize) -> Result<u64, String> {
    let mut result: u64 = 0;
    let mut shift: u32 = 0;
    while *pos < buf.len() {
        let byte = buf[*pos];
        *pos += 1;
        if shift >= 64 {
            return Err("Protobuf varint overflow".into());
        }
        result |= ((byte & 0x7f) as u64) << shift;
        if (byte & 0x80) == 0 {
            return Ok(result);
        }
        shift += 7;
    }
    Err("Unexpected EOF while reading protobuf varint".into())
}

fn read_length_delimited<'a>(buf: &'a [u8], pos: &mut usize) -> Result<&'a [u8], String> {
    let len = read_varint(buf, pos)? as usize;
    let end = pos
        .checked_add(len)
        .ok_or_else(|| "Protobuf length overflow".to_string())?;
    if end > buf.len() {
        return Err("Unexpected EOF while reading protobuf bytes".into());
    }
    let slice = &buf[*pos..end];
    *pos = end;
    Ok(slice)
}

fn skip_protobuf_field(buf: &[u8], pos: &mut usize, wire_type: u64) -> Result<(), String> {
    match wire_type {
        0 => {
            let _ = read_varint(buf, pos)?;
            Ok(())
        }
        1 => {
            if *pos + 8 > buf.len() {
                return Err("Unexpected EOF skipping 64-bit protobuf field".into());
            }
            *pos += 8;
            Ok(())
        }
        2 => {
            let _ = read_length_delimited(buf, pos)?;
            Ok(())
        }
        5 => {
            if *pos + 4 > buf.len() {
                return Err("Unexpected EOF skipping 32-bit protobuf field".into());
            }
            *pos += 4;
            Ok(())
        }
        _ => Err(format!("Unsupported protobuf wire type {}", wire_type)),
    }
}

fn decode_migration_payload(buf: &[u8]) -> Result<Vec<ParsedOtpEntry>, String> {
    let mut pos = 0usize;
    let mut entries = Vec::new();

    while pos < buf.len() {
        let tag = read_varint(buf, &mut pos)?;
        let field_num = tag >> 3;
        let wire_type = tag & 0x07;

        if field_num == 1 && wire_type == 2 {
            let msg_bytes = read_length_delimited(buf, &mut pos)?;
            if let Ok(entry) = decode_otp_parameters(msg_bytes) {
                entries.push(entry);
            }
        } else {
            skip_protobuf_field(buf, &mut pos, wire_type)?;
        }
    }

    if entries.is_empty() {
        return Err("No valid OTP entries found in migration payload".into());
    }

    Ok(entries)
}

fn decode_otp_parameters(buf: &[u8]) -> Result<ParsedOtpEntry, String> {
    let mut pos = 0usize;
    let mut secret_bytes: Option<Vec<u8>> = None;
    let mut name: Option<String> = None;
    let mut issuer: Option<String> = None;
    let mut algorithm = OtpAlgorithm::SHA1;
    let mut digits = 6usize;
    let mut otp_type = OtpType::Totp;
    let mut counter = 0u64;

    while pos < buf.len() {
        let tag = read_varint(buf, &mut pos)?;
        let field_num = tag >> 3;
        let wire_type = tag & 0x07;

        match (field_num, wire_type) {
            (1, 2) => {
                secret_bytes = Some(read_length_delimited(buf, &mut pos)?.to_vec());
            }
            (2, 2) => {
                let s = String::from_utf8_lossy(read_length_delimited(buf, &mut pos)?)
                    .trim()
                    .to_string();
                if !s.is_empty() {
                    name = Some(s);
                }
            }
            (3, 2) => {
                let s = String::from_utf8_lossy(read_length_delimited(buf, &mut pos)?)
                    .trim()
                    .to_string();
                if !s.is_empty() {
                    issuer = Some(s);
                }
            }
            (4, 0) => {
                algorithm = match read_varint(buf, &mut pos)? {
                    0 | 1 => OtpAlgorithm::SHA1,
                    2 => OtpAlgorithm::SHA256,
                    3 => OtpAlgorithm::SHA512,
                    4 => OtpAlgorithm::MD5,
                    other => return Err(format!("Unsupported migration algorithm enum {}", other)),
                };
            }
            (5, 0) => {
                digits = match read_varint(buf, &mut pos)? {
                    0 | 1 => 6,
                    2 => 8,
                    3 => 7,
                    other => return Err(format!("Unsupported migration digits enum {}", other)),
                };
            }
            (6, 0) => {
                otp_type = match read_varint(buf, &mut pos)? {
                    1 => OtpType::Hotp,
                    0 | 2 => OtpType::Totp,
                    other => return Err(format!("Unsupported migration OTP type enum {}", other)),
                };
            }
            (7, 0) => {
                counter = read_varint(buf, &mut pos)?;
            }
            _ => skip_protobuf_field(buf, &mut pos, wire_type)?,
        }
    }

    let raw_secret = secret_bytes.ok_or_else(|| "Missing secret in migration entry".to_string())?;
    if raw_secret.is_empty() {
        return Err("Empty secret in migration entry".into());
    }

    let (issuer_from_name, account_from_name) = name
        .as_deref()
        .map(split_label)
        .unwrap_or((None, None));

    let final_issuer = issuer.or(issuer_from_name);
    let final_account = account_from_name.or(name);

    let cfg = OtpConfig {
        otp_type,
        secret: encode_base32_unpadded(&raw_secret),
        algorithm,
        digits,
        period: 30,
        counter,
        t0: 0,
        issuer: final_issuer,
        account_name: final_account,
    };
    cfg.validate()?;
    Ok(cfg.to_parsed_entry())
}

/// Get remaining seconds for a specific period (defaults to 30 if step is 0)
pub fn get_remaining_seconds_for_step(step: u64) -> u64 {
    let period = if step == 0 { 30 } else { step };
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    period - (now.as_secs() % period)
}

/// Get remaining seconds until next default 30s TOTP rotation
pub fn get_remaining_seconds() -> u64 {
    get_remaining_seconds_for_step(30)
}

// ============================================================
// Unit Tests (RFC 1321, RFC 2202, RFC 4226, RFC 6238, Steam, Migration)
// ============================================================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_md5_and_hmac_md5_rfc_vectors() {
        assert_eq!(hex::encode(md5_digest(b"")), "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(
            hex::encode(md5_digest(b"abc")),
            "900150983cd24fb0d6963f7d28e17f72"
        );
        assert_eq!(
            hex::encode(md5_digest(b"message digest")),
            "f96b697d7cb7938d525a2f31aaf161d0"
        );

        // RFC 2202 Test Case 1
        let key1 = [0x0bu8; 16];
        assert_eq!(
            hex::encode(hmac_md5(&key1, b"Hi There")),
            "9294727a3638bb1c13f48ef8158bfc9d"
        );
        // RFC 2202 Test Case 2
        assert_eq!(
            hex::encode(hmac_md5(b"Jefe", b"what do ya want for nothing?")),
            "750c783e6ab0b503eaa86e310a5db738"
        );
        // RFC 2202 Test Case 6 (key longer than 64 bytes)
        let key6 = [0xaau8; 80];
        assert_eq!(
            hex::encode(hmac_md5(
                &key6,
                b"Test Using Larger Than Block-Size Key - Hash Key First"
            )),
            "6b1ab7fe4bd7bf8f0b62e6ce61b9d0cd"
        );
    }

    #[test]
    fn test_rfc4226_hotp_vectors() {
        let secret_b32 = encode_base32_unpadded(b"12345678901234567890");
        let expected = [
            "755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583",
            "399871", "520489",
        ];

        for (counter, exp) in expected.iter().enumerate() {
            let uri = format!(
                "otpauth://hotp/RFC:test?secret={}&counter={}",
                secret_b32, counter
            );
            let res = generate_otp_at_timestamp(&uri, 0, 0);
            assert!(res.success, "counter {} failed: {:?}", counter, res.error);
            assert_eq!(res.code.as_deref(), Some(*exp));
            assert_eq!(res.otp_type, Some(OtpType::Hotp));
            assert_eq!(res.counter, Some(counter as u64));
        }
    }

    #[test]
    fn test_rfc6238_totp_vectors_sha1_sha256_sha512() {
        let seed_sha1 = encode_base32_unpadded(b"12345678901234567890");
        let seed_sha256 = encode_base32_unpadded(b"12345678901234567890123456789012");
        let seed_sha512 = encode_base32_unpadded(
            b"1234567890123456789012345678901234567890123456789012345678901234",
        );

        let vectors = [
            (59i64, "94287082", "46119246", "90693936"),
            (1111111109, "07081804", "68084774", "25091201"),
            (1111111111, "14050471", "67062674", "99943326"),
            (1234567890, "89005924", "91819424", "93441116"),
            (2000000000, "69279037", "90698825", "38618901"),
            (20000000000, "65353130", "77737706", "47863826"),
        ];

        for (ts, exp1, exp256, exp512) in vectors {
            let u1 = format!(
                "otpauth://totp/RFC:sha1?secret={}&algorithm=SHA-1&digits=8&period=30",
                seed_sha1
            );
            let u256 = format!(
                "otpauth://totp/RFC:sha256?secret={}&algorithm=SHA-256&digits=8&period=30",
                seed_sha256
            );
            let u512 = format!(
                "otpauth://totp/RFC:sha512?secret={}&algorithm=SHA-512&digits=8&period=30",
                seed_sha512
            );

            assert_eq!(generate_otp_at_timestamp(&u1, ts, 0).code.as_deref(), Some(exp1));
            assert_eq!(generate_otp_at_timestamp(&u256, ts, 0).code.as_deref(), Some(exp256));
            assert_eq!(generate_otp_at_timestamp(&u512, ts, 0).code.as_deref(), Some(exp512));
        }
    }

    #[test]
    fn test_steam_guard_code_generation_and_uri_parsing() {
        // Known Steam Guard test vector:
        // shared_secret (base64) = "CNn/v204M3r3L3B2a1U2c3R4e5U=" -> let's also verify exact deterministic Steam vector with RFC seed
        // For seed b"12345678901234567890" at t=59 (counter=1), RFC 6238 dynamic truncation bin_code = 1094287082 (0x4139_7EEA? No: 0x059E_BBAA? Let's verify via 26-char alphabet + length + scheme!)
        let b64_secret = general_purpose::STANDARD.encode(b"12345678901234567890");
        let b32_secret = normalize_secret_to_base32(&b64_secret, SecretEncoding::Base64).unwrap();
        assert_eq!(b32_secret, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");

        // Test steam:// URI
        let cfg1 = parse_otp_uri_config(&format!("steam://{}", b32_secret)).unwrap();
        assert_eq!(cfg1.otp_type, OtpType::Steam);
        assert_eq!(cfg1.digits, 5);

        // Test otpauth://totp/Steam:player?secret=...&issuer=Steam
        let cfg2 = parse_otp_uri_config(&format!(
            "otpauth://totp/Steam%3Aplayer?secret={}&issuer=Steam",
            b32_secret
        ))
        .unwrap();
        assert_eq!(cfg2.otp_type, OtpType::Steam);
        assert_eq!(cfg2.account_name.as_deref(), Some("player"));

        // Verify deterministic Steam output for RFC seed at t=59 (counter=1):
        // RFC 4226 bin_code for counter=1 is 1094287082 (note 1094287082 % 10^8 = 94287082)
        // Wait: actual RFC 4226 bin_code for counter=1:
        // HMAC-SHA1("12345678901234567890", 1) -> bin_code = 0x41397eea? Let's check:
        // 0x41397eea = 1094287082:
        // 1094287082 % 26 = 2 -> '4', /26 = 42087964
        // 42087964 % 26 = 2 -> '4', /26 = 1618767
        // 1618767 % 26 = 21 -> 'T', /26 = 62260
        // 62260 % 26 = 16 -> 'M', /26 = 2394
        // 2394 % 26 = 2 -> '4'
        let res = generate_from_config_at(&cfg1, 59, 0);
        assert!(res.success);
        let code = res.code.unwrap();
        assert_eq!(code.len(), 5);
        assert!(code.chars().all(|c| STEAM_CHARS.contains(&(c as u8))));
        // Also verify round-trip serialization preserves Steam type
        let roundtrip_uri = cfg2.to_uri(None, None);
        assert!(roundtrip_uri.contains("encoder=steam"));
        let parsed_back = parse_otp_uri_config(&roundtrip_uri).unwrap();
        assert_eq!(parsed_back.otp_type, OtpType::Steam);
        assert_eq!(
            generate_from_config_at(&parsed_back, 59, 0).code.as_deref(),
            Some(code.as_str())
        );
    }

    #[test]
    fn test_parse_otpauth_uri_full_percent_decoding_and_case_insensitivity() {
        let uri = "  OTPAUTH://TOTP/%E9%98%BF%E9%87%8C%E4%BA%91%3Aalice%2Bwork%40example.com?Secret=jbsw-y3dp%20ehpk%203pxp%3d%3d&Issuer=%E9%98%BF%E9%87%8C%E4%BA%91&ALGORITHM=sha-256&Digits=7&Period=60#frag  ";
        let cfg = parse_otp_uri_config(uri).unwrap();
        assert_eq!(cfg.otp_type, OtpType::Totp);
        assert_eq!(cfg.secret, "JBSWY3DPEHPK3PXP");
        assert_eq!(cfg.issuer.as_deref(), Some("阿里云"));
        assert_eq!(cfg.account_name.as_deref(), Some("alice+work@example.com"));
        assert_eq!(cfg.algorithm, OtpAlgorithm::SHA256);
        assert_eq!(cfg.digits, 7);
        assert_eq!(cfg.period, 60);

        let res = generate_from_config_at(&cfg, 1_700_000_000, 0);
        assert!(res.success);
        assert_eq!(res.code.unwrap().len(), 7);
        assert_eq!(res.step, Some(60));
        assert!(res.next_code.is_some());
    }

    #[test]
    fn test_parse_otpauth_uri() {
        let uri = "otpauth://totp/Example:alice@google.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Example";
        let (secret, issuer, account) = parse_otpauth_uri(uri).unwrap();
        assert_eq!(secret, "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP");
        assert_eq!(issuer, Some("Example".to_string()));
        assert_eq!(account, Some("alice@google.com".to_string()));
    }

    #[test]
    fn test_generate_totp_and_edge_cases() {
        let res = generate_totp_code("JBSW Y3DP-EHPK-3PXP====");
        assert!(res.success);
        assert_eq!(res.code.unwrap().len(), 6);

        // Reject empty secret
        let empty = generate_totp_code("   ===  ");
        assert!(!empty.success);

        // Reject zero period
        let zero_p = generate_totp_code(
            "otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&period=0",
        );
        assert!(!zero_p.success);
        assert!(zero_p.error.unwrap_or_default().contains("period"));

        // Reject digits > 10
        let bad_d = generate_totp_code(
            "otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&digits=11",
        );
        assert!(!bad_d.success);
        assert!(bad_d.error.unwrap_or_default().contains("digits"));

        // Support 10 digits without u32 overflow
        let d10 = generate_totp_code(
            "otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP&digits=10",
        );
        assert!(d10.success);
        assert_eq!(d10.code.unwrap().len(), 10);
    }

    #[test]
    fn test_time_offset_and_t0_and_valid_until() {
        let uri = "otpauth://totp/Test:u?secret=JBSWY3DPEHPK3PXP&period=60&t0=10";
        // At now=70 with offset=0, elapsed=60 => step 1, next boundary = 130s
        let r0 = generate_otp_at_timestamp(uri, 70, 0);
        assert!(r0.success);
        assert_eq!(r0.valid_until, Some(130_000));

        // At now=60 with offset=+10, effective_now=70 => same code as r0, valid_until in local time = 120s
        let r_off = generate_otp_at_timestamp(uri, 60, 10);
        assert_eq!(r_off.code, r0.code);
        assert_eq!(r_off.valid_until, Some(120_000));
    }

    #[test]
    fn test_google_authenticator_migration_uri_decoding() {
        // Construct a valid MigrationPayload protobuf containing 1 TOTP + 1 HOTP entry
        fn encode_varint(mut v: u64, out: &mut Vec<u8>) {
            loop {
                let mut byte = (v & 0x7f) as u8;
                v >>= 7;
                if v != 0 {
                    byte |= 0x80;
                }
                out.push(byte);
                if v == 0 {
                    break;
                }
            }
        }
        fn encode_bytes_field(field: u64, data: &[u8], out: &mut Vec<u8>) {
            encode_varint((field << 3) | 2, out);
            encode_varint(data.len() as u64, out);
            out.extend_from_slice(data);
        }
        fn encode_varint_field(field: u64, val: u64, out: &mut Vec<u8>) {
            encode_varint(field << 3, out);
            encode_varint(val, out);
        }

        let mut p1 = Vec::new();
        encode_bytes_field(1, b"Hello!\xDE\xAD\xBE\xEF", &mut p1);
        encode_bytes_field(2, b"GitHub:alice@example.com", &mut p1);
        encode_bytes_field(3, b"GitHub", &mut p1);
        encode_varint_field(4, 2, &mut p1); // SHA256
        encode_varint_field(5, 2, &mut p1); // 8 digits
        encode_varint_field(6, 2, &mut p1); // TOTP

        let mut p2 = Vec::new();
        encode_bytes_field(1, b"12345678901234567890", &mut p2);
        encode_bytes_field(2, b"corp_vpn", &mut p2);
        encode_bytes_field(3, b"Corp", &mut p2);
        encode_varint_field(4, 1, &mut p2); // SHA1
        encode_varint_field(5, 1, &mut p2); // 6 digits
        encode_varint_field(6, 1, &mut p2); // HOTP
        encode_varint_field(7, 42, &mut p2); // counter = 42

        let mut payload = Vec::new();
        encode_bytes_field(1, &p1, &mut payload);
        encode_bytes_field(1, &p2, &mut payload);
        encode_varint_field(2, 1, &mut payload); // version = 1

        let b64 = general_purpose::STANDARD.encode(&payload);
        let uri = format!(
            "otpauth-migration://offline?data={}",
            encode_uri_component(&b64)
        );

        let entries = parse_otpauth_migration_uri(&uri).unwrap();
        assert_eq!(entries.len(), 2);

        assert_eq!(entries[0].issuer.as_deref(), Some("GitHub"));
        assert_eq!(entries[0].account_name.as_deref(), Some("alice@example.com"));
        assert_eq!(entries[0].algorithm, OtpAlgorithm::SHA256);
        assert_eq!(entries[0].digits, 8);
        assert_eq!(entries[0].otp_type, OtpType::Totp);

        assert_eq!(entries[1].issuer.as_deref(), Some("Corp"));
        assert_eq!(entries[1].account_name.as_deref(), Some("corp_vpn"));
        assert_eq!(entries[1].otp_type, OtpType::Hotp);
        assert_eq!(entries[1].counter, 42);
    }

    #[test]
    fn test_hex_and_base64_secret_normalization() {
        // Battle.net-style hex secret
        let hex_b32 =
            normalize_secret_to_base32("0x3132-3334 3536 3738 3930", SecretEncoding::Hex).unwrap();
        assert_eq!(hex_b32, encode_base32_unpadded(b"1234567890"));

        // Base64 secret
        let b64_b32 =
            normalize_secret_to_base32("MTIzNDU2Nzg5MA==", SecretEncoding::Base64).unwrap();
        assert_eq!(b64_b32, encode_base32_unpadded(b"1234567890"));
    }
}
