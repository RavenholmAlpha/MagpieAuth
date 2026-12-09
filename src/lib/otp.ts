import type { OtpType } from "../types";

/**
 * Format an OTP code for display based on type and digit length.
 * - Steam (5 chars alphanumeric): "K7M9P"
 * - 6 digits: "123 456"
 * - 7 digits: "123 4567"
 * - 8 digits: "1234 5678"
 * - 9 digits: "123 456 789"
 * - 10 digits: "12345 67890"
 */
export function formatOtpCodeGroups(code: string, otpType?: OtpType | null): string[] {
  if (!code) return [];
  if (otpType === "steam" || /[^0-9]/.test(code)) {
    return [code];
  }

  switch (code.length) {
    case 6:
      return [code.slice(0, 3), code.slice(3)];
    case 7:
      return [code.slice(0, 3), code.slice(3)];
    case 8:
      return [code.slice(0, 4), code.slice(4)];
    case 9:
      return [code.slice(0, 3), code.slice(3, 6), code.slice(6)];
    case 10:
      return [code.slice(0, 5), code.slice(5)];
    default:
      return [code];
  }
}

export function formatOtpCodeText(code: string, otpType?: OtpType | null): string {
  return formatOtpCodeGroups(code, otpType).join(" ");
}

export function getStoredTimeOffsetSecs(): number {
  const raw = localStorage.getItem("magpie_time_offset_secs");
  if (!raw) return 0;
  const parsed = parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(-3600, Math.min(3600, parsed));
}
