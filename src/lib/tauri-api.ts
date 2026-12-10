import { invoke } from "@tauri-apps/api/core";
import type {
  VaultItemBase,
  PasswordResponse,
  TotpCodeResponse,
  OtpauthParseResult,
  OtpConfigInput,
  OtpMetaResponse,
  MigrationImportItem,
  ImportSummary,
  ItemPayload,
  Label,
  LabelPayload,
  PlatformInfo,
  ExportTextResponse,
} from "../types";

// ============================================================
// Platform Capabilities & Screen Security
// ============================================================

export async function getPlatformInfo(): Promise<PlatformInfo> {
  return invoke<PlatformInfo>("get_platform_info");
}

export async function setScreenSecurity(enabled: boolean): Promise<boolean> {
  return invoke<boolean>("set_screen_security", { enabled });
}

export async function moveToBackground(): Promise<void> {
  return invoke<void>("move_to_background");
}

// ============================================================
// Vault CRUD
// ============================================================

export async function getVaultItems(): Promise<VaultItemBase[]> {
  return invoke<VaultItemBase[]>("get_vault_items");
}

export async function searchItems(query: string): Promise<VaultItemBase[]> {
  return invoke<VaultItemBase[]>("search_items", { query });
}

export async function addItem(payload: ItemPayload): Promise<string> {
  return invoke<string>("add_item", { payload });
}

export async function updateItem(
  id: string,
  payload: ItemPayload
): Promise<void> {
  return invoke<void>("update_item", { id, payload });
}

export async function deleteItem(id: string): Promise<void> {
  return invoke<void>("delete_item", { id });
}

// ============================================================
// Label CRUD
// ============================================================

export async function getLabels(): Promise<Label[]> {
  return invoke<Label[]>("get_labels");
}

export async function addLabel(payload: LabelPayload): Promise<string> {
  return invoke<string>("add_label", { payload });
}

export async function updateLabel(id: string, payload: LabelPayload): Promise<void> {
  return invoke<void>("update_label", { id, payload });
}

export async function deleteLabel(id: string): Promise<void> {
  return invoke<void>("delete_label", { id });
}

// ============================================================
// Sensitive Data Access & OTP Operations
// ============================================================

export async function getPasswordPlaintext(
  id: string
): Promise<PasswordResponse> {
  return invoke<PasswordResponse>("get_password_plaintext", { id });
}

export async function getTotpCode(
  id: string,
  timeOffsetSecs?: number
): Promise<TotpCodeResponse> {
  return invoke<TotpCodeResponse>("get_totp_code", {
    id,
    timeOffsetSecs: timeOffsetSecs ?? 0,
  });
}

export async function incrementHotpCounter(
  id: string
): Promise<TotpCodeResponse> {
  return invoke<TotpCodeResponse>("increment_hotp_counter", { id });
}

export async function setHotpCounter(
  id: string,
  counter: number
): Promise<TotpCodeResponse> {
  return invoke<TotpCodeResponse>("set_hotp_counter", { id, counter });
}

export async function parseOtpauthUri(uri: string): Promise<OtpauthParseResult> {
  return invoke<OtpauthParseResult>("parse_otpauth_uri", { uri });
}

export async function buildOtpUri(config: OtpConfigInput): Promise<string> {
  return invoke<string>("build_otp_uri", { config });
}

export async function getItemOtpMeta(id: string): Promise<OtpMetaResponse> {
  return invoke<OtpMetaResponse>("get_item_otp_meta", { id });
}

export async function getItemOtpauthUri(id: string): Promise<string> {
  return invoke<string>("get_item_otpauth_uri", { id });
}

export async function importMigrationEntries(
  entries: MigrationImportItem[],
  skipDuplicates = true
): Promise<ImportSummary> {
  return invoke<ImportSummary>("import_migration_entries", {
    entries,
    skipDuplicates,
  });
}

export async function getRemainingSeconds(): Promise<number> {
  return invoke<number>("get_remaining_seconds");
}

// ============================================================
// System Auth
// ============================================================

export async function verifySystemAuth(): Promise<boolean> {
  return invoke<boolean>("verify_system_auth");
}

export async function checkSystemAuthAvailable(): Promise<boolean> {
  return invoke<boolean>("check_system_auth_available");
}

export async function setPatternLock(pattern: string): Promise<void> {
  return invoke<void>("set_pattern_lock", { pattern });
}

export async function verifyPatternLock(pattern: string): Promise<boolean> {
  return invoke<boolean>("verify_pattern_lock", { pattern });
}

export async function hasPatternLock(): Promise<boolean> {
  return invoke<boolean>("has_pattern_lock");
}

export async function hasExistingVault(): Promise<boolean> {
  return invoke<boolean>("has_existing_vault");
}

export async function toggleWindowVisibility(): Promise<void> {
  return invoke<void>("toggle_window_visibility");
}

export async function hideWindow(): Promise<void> {
  return invoke<void>("hide_window");
}

export async function closeWindow(): Promise<void> {
  return invoke<void>("close_window");
}

export async function exitApp(): Promise<void> {
  return invoke<void>("exit_app");
}

export async function registerGlobalShortcut(shortcut: string): Promise<void> {
  return invoke<void>("register_global_shortcut", { shortcut });
}

export async function syncLockState(isLocked: boolean): Promise<void> {
  return invoke<void>("sync_lock_state", { isLocked });
}

// ============================================================
// Export / Import
// ============================================================

export async function exportVault(
  password: string,
  filePath: string
): Promise<void> {
  return invoke<void>("export_vault", { password, filePath });
}

export async function exportVaultBytes(password: string): Promise<number[]> {
  return invoke<number[]>("export_vault_bytes", { password });
}

export async function importVault(
  filePath: string,
  password: string,
  skipDuplicates = true
): Promise<ImportSummary> {
  return invoke<ImportSummary>("import_vault", {
    filePath,
    password,
    skipDuplicates,
  });
}

export async function importVaultBytes(
  fileBytes: number[],
  password: string,
  skipDuplicates = true
): Promise<ImportSummary> {
  return invoke<ImportSummary>("import_vault_bytes", {
    fileBytes,
    password,
    skipDuplicates,
  });
}

export async function exportOtpUris(filePath: string): Promise<number> {
  return invoke<number>("export_otp_uris", { filePath });
}

export async function exportOtpUrisText(): Promise<ExportTextResponse> {
  return invoke<ExportTextResponse>("export_otp_uris_text");
}

export async function importExternalFile(
  filePath: string,
  skipDuplicates = true
): Promise<ImportSummary> {
  return invoke<ImportSummary>("import_external_file", {
    filePath,
    skipDuplicates,
  });
}

export async function importExternalText(
  content: string,
  fileHint?: string | null,
  skipDuplicates = true
): Promise<ImportSummary> {
  return invoke<ImportSummary>("import_external_text", {
    content,
    fileHint: fileHint ?? null,
    skipDuplicates,
  });
}
