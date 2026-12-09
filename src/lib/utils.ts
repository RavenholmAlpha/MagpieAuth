import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

let clipboardClearTimer: ReturnType<typeof setTimeout> | null = null;
let lastSensitiveText: string | null = null;

/**
 * Get user-configured clipboard auto-clear delay in seconds (0 = disabled, default = 30)
 */
export function getClipboardClearSecs(): number {
  const raw = localStorage.getItem("magpie_clipboard_clear_secs");
  if (raw === null) return 30;
  const parsed = parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 30;
  return parsed;
}

/**
 * Copy plain text to clipboard
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Copy sensitive text (password / OTP secret / URI) and schedule automatic clipboard clearing.
 * Returns the delay in seconds if auto-clear was scheduled (0 if disabled).
 */
export async function copySensitiveToClipboard(
  text: string,
  overrideSecs?: number
): Promise<{ copied: boolean; clearInSecs: number }> {
  const copied = await copyToClipboard(text);
  if (!copied) {
    return { copied: false, clearInSecs: 0 };
  }

  if (clipboardClearTimer) {
    clearTimeout(clipboardClearTimer);
    clipboardClearTimer = null;
  }

  const clearSecs = overrideSecs ?? getClipboardClearSecs();
  if (clearSecs > 0) {
    lastSensitiveText = text;
    clipboardClearTimer = setTimeout(async () => {
      try {
        // Only clear if clipboard still holds the sensitive value we wrote
        const current = await navigator.clipboard.readText().catch(() => null);
        if (current === null || current === lastSensitiveText) {
          await navigator.clipboard.writeText("");
        }
      } catch {
        // Best-effort clear
      } finally {
        lastSensitiveText = null;
        clipboardClearTimer = null;
      }
    }, clearSecs * 1000);
  }

  return { copied: true, clearInSecs: clearSecs };
}

/**
 * Generate a consistent Tailwind color class from a string (for avatars)
 */
export function stringToColorClass(str: string): string {
  const classes = [
    "bg-blue-500/10 text-blue-600 dark:bg-blue-500/20 dark:text-blue-400",
    "bg-emerald-500/10 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400",
    "bg-violet-500/10 text-violet-600 dark:bg-violet-500/20 dark:text-violet-400",
    "bg-amber-500/10 text-amber-600 dark:bg-amber-500/20 dark:text-amber-400",
    "bg-rose-500/10 text-rose-600 dark:bg-rose-500/20 dark:text-rose-400",
    "bg-cyan-500/10 text-cyan-600 dark:bg-cyan-500/20 dark:text-cyan-400",
    "bg-fuchsia-500/10 text-fuchsia-600 dark:bg-fuchsia-500/20 dark:text-fuchsia-400",
    "bg-zinc-500/10 text-zinc-600 dark:bg-zinc-500/20 dark:text-zinc-400",
  ];
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  return classes[Math.abs(hash) % classes.length];
}

/**
 * Get the first letter of a string for avatar display
 */
export function getInitial(str: string): string {
  return str.charAt(0).toUpperCase();
}

/**
 * Format a timestamp to human readable date respecting current UI language
 */
export function formatDate(timestamp: number, language?: string): string {
  const date = new Date(timestamp);
  const locale = language?.startsWith("zh") ? "zh-CN" : "en-US";
  return date.toLocaleDateString(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

/**
 * Generate a random strong password
 */
export function generatePassword(length: number = 20): string {
  const upper = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const lower = "abcdefghijklmnopqrstuvwxyz";
  const digits = "0123456789";
  const symbols = "!@#$%^&*()_+-=[]{}|;:,.<>?";
  const all = upper + lower + digits + symbols;
  const passwordLength = Math.max(4, Math.floor(length));

  const randomInt = (maxExclusive: number): number => {
    if (maxExclusive <= 0 || maxExclusive > 0x100000000) {
      throw new RangeError("Invalid random range");
    }

    const random = new Uint32Array(1);
    const limit = 0x100000000 - (0x100000000 % maxExclusive);
    do {
      crypto.getRandomValues(random);
    } while (random[0] >= limit);
    return random[0] % maxExclusive;
  };

  const pick = (chars: string): string => chars[randomInt(chars.length)];

  let password = "";
  password += pick(upper);
  password += pick(lower);
  password += pick(digits);
  password += pick(symbols);

  for (let i = 4; i < passwordLength; i++) {
    password += pick(all);
  }

  const chars = password.split("");
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join("");
}
