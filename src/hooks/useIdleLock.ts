import { useEffect, useRef, useCallback } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { LockMode } from "../App";

const STRICT_BLUR_GRACE_MS = 5000;

/**
 * Cross-platform auto-lock hook:
 * - Desktop (Windows / macOS): tracks input activity + native `tauri://blur` (in strict mode)
 * - Mobile (Android): tracks touch activity + `document.visibilitychange` background duration
 * When `suspended` is true (e.g. file picker, native camera scanner, or OS biometric prompt),
 * locking is paused so user workflows are never interrupted.
 */
export function useIdleLock(
  onLock: () => void,
  mode: LockMode,
  timeoutMs: number,
  suspended = false,
  isMobile = false
) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backgroundAtRef = useRef<number | null>(null);

  const resetTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (mode !== "relaxed" && !suspended) {
      timerRef.current = setTimeout(onLock, timeoutMs);
    }
  }, [onLock, timeoutMs, mode, suspended]);

  useEffect(() => {
    if (suspended || mode === "relaxed") {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      backgroundAtRef.current = null;
      return;
    }

    const events: (keyof WindowEventMap)[] = isMobile
      ? ["touchstart", "click", "keydown", "scroll"]
      : ["mousemove", "keydown", "mousedown", "scroll", "touchstart"];

    resetTimer();

    events.forEach((event) => {
      window.addEventListener(event, resetTimer, { passive: true });
    });

    let unlistenBlur: (() => void) | null = null;
    let unlistenFocus: (() => void) | null = null;
    let blurTimeout: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const handleVisibilityChange = () => {
      if (document.hidden) {
        backgroundAtRef.current = Date.now();
        if (mode === "strict") {
          if (blurTimeout) clearTimeout(blurTimeout);
          blurTimeout = setTimeout(() => {
            onLock();
          }, STRICT_BLUR_GRACE_MS);
        }
      } else {
        if (blurTimeout) {
          clearTimeout(blurTimeout);
          blurTimeout = null;
        }
        const leftAt = backgroundAtRef.current;
        backgroundAtRef.current = null;
        if (leftAt !== null) {
          const awayMs = Date.now() - leftAt;
          const threshold = mode === "strict" ? STRICT_BLUR_GRACE_MS : timeoutMs;
          if (awayMs >= threshold) {
            onLock();
            return;
          }
        }
        resetTimer();
      }
    };

    if (isMobile) {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    } else if (mode === "strict") {
      const win = getCurrentWindow();

      win
        .listen("tauri://blur", () => {
          if (blurTimeout) clearTimeout(blurTimeout);
          blurTimeout = setTimeout(() => {
            onLock();
          }, STRICT_BLUR_GRACE_MS);
        })
        .then((unlisten) => {
          if (disposed) unlisten();
          else unlistenBlur = unlisten;
        })
        .catch(console.error);

      win
        .listen("tauri://focus", () => {
          if (blurTimeout) {
            clearTimeout(blurTimeout);
            blurTimeout = null;
          }
          resetTimer();
        })
        .then((unlisten) => {
          if (disposed) unlisten();
          else unlistenFocus = unlisten;
        })
        .catch(console.error);
    }

    return () => {
      disposed = true;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (blurTimeout) {
        clearTimeout(blurTimeout);
      }
      events.forEach((event) => {
        window.removeEventListener(event, resetTimer);
      });
      if (isMobile) {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
      if (unlistenBlur) unlistenBlur();
      if (unlistenFocus) unlistenFocus();
    };
  }, [resetTimer, onLock, mode, timeoutMs, suspended, isMobile]);
}
