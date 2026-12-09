// ============================================================
// MagpieAuth TypeScript Types
// Mirrors the Rust data structures for Tauri IPC
// ============================================================

export type OtpType = "totp" | "hotp" | "steam";
export type OtpAlgorithm = "SHA1" | "SHA256" | "SHA512" | "MD5";
export type SecretEncoding = "base32" | "hex" | "base64" | "raw";
export type PlatformOS = "windows" | "macos" | "android" | "ios" | "linux";

export interface PlatformInfo {
  os: PlatformOS;
  isMobile: boolean;
  isDesktop: boolean;
  supportsTray: boolean;
  supportsGlobalShortcut: boolean;
  supportsNativeScanner: boolean;
  supportsScreenSecurity: boolean;
}

export interface ExportTextResponse {
  content: string;
  count: number;
}

export interface Label {
  id: string;
  name: string;
  color: string;
  createdAt: number;
}

export interface LabelPayload {
  name: string;
  color: string;
}

export interface VaultItemBase {
  id: string;
  title: string;
  account: string | null;
  labelId: string | null;
  labelName: string | null;
  labelColor: string | null;
  hasPassword: boolean;
  hasTotp: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PasswordResponse {
  success: boolean;
  plaintext?: string;
  error?: string;
}

export interface TotpCodeResponse {
  success: boolean;
  code: string | null;
  validUntil: number | null;
  step: number | null;
  otpType?: OtpType | null;
  digits?: number | null;
  algorithm?: OtpAlgorithm | null;
  counter?: number | null;
  nextCode?: string | null;
  error: string | null;
}

export interface ParsedOtpEntry {
  otpType: OtpType;
  secret: string;
  algorithm: OtpAlgorithm;
  digits: number;
  period: number;
  counter: number;
  t0: number;
  issuer?: string | null;
  accountName?: string | null;
  uri: string;
}

export interface OtpauthParseResult {
  success: boolean;
  secret?: string;
  issuer?: string;
  accountName?: string;
  otpType?: OtpType;
  algorithm?: OtpAlgorithm;
  digits?: number;
  period?: number;
  counter?: number;
  t0?: number;
  normalizedUri?: string;
  migrationEntries?: ParsedOtpEntry[];
  error?: string;
}

export interface OtpConfigInput {
  otpType: OtpType;
  secret: string;
  encoding?: SecretEncoding;
  algorithm: OtpAlgorithm;
  digits: number;
  period: number;
  counter: number;
  t0?: number;
  issuer?: string | null;
  accountName?: string | null;
}

export interface OtpMetaResponse {
  otpType: OtpType;
  algorithm: OtpAlgorithm;
  digits: number;
  period: number;
  counter: number;
  t0: number;
}

export interface MigrationImportItem {
  title: string;
  account?: string | null;
  otpUri: string;
  labelId?: string | null;
}

export interface ImportSummary {
  format: string;
  imported: number;
  skippedDuplicates: number;
  failed: number;
  errors: string[];
}

export interface ItemPayload {
  title: string;
  account: string | null;
  password?: string | null;
  totpSecret?: string | null;
  labelId: string | null;
}
