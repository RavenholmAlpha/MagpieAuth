import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Fingerprint, AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { verifySystemAuth, verifyPatternLock, hasPatternLock, checkSystemAuthAvailable } from "../lib/tauri-api";
import { useTheme } from "../hooks/useTheme";
import { usePlatform } from "../hooks/usePlatform";
import { PatternLock } from "./PatternLock";

interface LockScreenProps {
  onUnlock: () => void;
}

export function LockScreen({ onUnlock }: LockScreenProps) {
  const { t } = useTranslation();
  const { actualTheme } = useTheme();
  const platform = usePlatform();
  const [isVerifying, setIsVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  const [resetKey, setResetKey] = useState(0);

  const [hasPattern, setHasPattern] = useState(false);
  const [systemAuthAvailable, setSystemAuthAvailable] = useState(false);
  const [checkingMethods, setCheckingMethods] = useState(true);

  useEffect(() => {
    Promise.all([
      hasPatternLock().catch(() => false),
      checkSystemAuthAvailable().catch(() => false),
    ]).then(([pattern, sys]) => {
      setHasPattern(pattern);
      setSystemAuthAvailable(sys);
      setCheckingMethods(false);
    });
  }, []);

  const handleSystemUnlock = async () => {
    if (isVerifying) return;
    setIsVerifying(true);
    setError(null);
    try {
      const result = await verifySystemAuth();
      if (result) {
        setUnlocked(true);
        setTimeout(onUnlock, 350);
      } else {
        setError(t("lockScreen.authDenied"));
      }
    } catch (e: any) {
      setError(e?.toString() || t("lockScreen.authFailed"));
    } finally {
      setIsVerifying(false);
    }
  };

  const handlePatternComplete = async (pattern: number[]) => {
    if (isVerifying) return;
    if (pattern.length < 4) {
      setError(t("patternSetup.tooShort"));
      return;
    }

    setIsVerifying(true);
    setError(null);
    try {
      const result = await verifyPatternLock(JSON.stringify(pattern));
      if (result) {
        setUnlocked(true);
        setTimeout(onUnlock, 300);
      } else {
        setError(t("lockScreen.wrongPattern"));
      }
    } catch (e: any) {
      const msg = typeof e === "string" ? e : e?.toString?.() || "";
      if (msg.includes("No pattern set")) {
        setError(t("lockScreen.noPatternFallback"));
      } else if (msg.includes("Too many failed attempts")) {
        const secsMatch = msg.match(/(\d+)/);
        const secs = secsMatch ? secsMatch[1] : "30";
        setError(t("lockScreen.rateLimited", { seconds: secs }));
        setResetKey((k) => k + 1);
      } else {
        setError(msg || t("lockScreen.authFailed"));
      }
    } finally {
      setIsVerifying(false);
    }
  };

  const bothAvailable = hasPattern && systemAuthAvailable;
  const neitherAvailable = !checkingMethods && !hasPattern && !systemAuthAvailable;

  return (
    <AnimatePresence>
      {!unlocked && (
        <motion.div
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, scale: 1.02 }}
          transition={{ duration: 0.35, ease: "easeOut" }}
          className="absolute inset-0 z-50 flex items-center justify-center bg-background/95 backdrop-blur-[40px] px-5 overflow-y-auto"
        >
          {/* Subtle gradient circles in background */}
          <div className="absolute inset-0 overflow-hidden pointer-events-none">
            <div className="absolute w-[500px] h-[500px] rounded-full opacity-[0.03] top-[20%] left-[30%] bg-[radial-gradient(circle,#ffffff_0%,transparent_70%)]" />
            <div className="absolute w-[400px] h-[400px] rounded-full opacity-[0.02] bottom-[10%] right-[20%] bg-[radial-gradient(circle,#ffffff_0%,transparent_70%)]" />
          </div>

          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1, duration: 0.35 }}
            className="flex flex-col items-center gap-5 relative z-10 py-6 w-full max-w-[300px]"
          >
            {/* Logo */}
            <div className="relative">
              <div className="w-18 h-18 rounded-2xl glass flex items-center justify-center overflow-hidden">
                <img
                  src={actualTheme === "dark" ? "/MPAW.png" : "/MPA.png"}
                  alt="MagpieAuth Logo"
                  className="w-14 h-14 object-contain"
                />
              </div>
            </div>

            {/* App Name */}
            <div className="text-center">
              <h1 className="text-2xl font-semibold tracking-tight text-primary">
                {t("app.title")}
              </h1>
              <p className="text-sm text-muted mt-1 font-light">
                {t("lockScreen.welcome")}
              </p>
            </div>

            {/* Pattern Lock */}
            {hasPattern && (
              <div className="bg-surface-sunken rounded-2xl p-3.5 border border-border-subtle relative">
                <PatternLock
                  onComplete={handlePatternComplete}
                  error={error}
                  disabled={isVerifying}
                  resetKey={resetKey}
                  size={232}
                  gridSize={4}
                />
              </div>
            )}

            {/* Divider */}
            {bothAvailable && (
              <div className="flex items-center gap-3 w-full px-4">
                <div className="flex-1 h-px bg-border" />
                <span className="text-xs text-muted font-light">{t("lockScreen.or")}</span>
                <div className="flex-1 h-px bg-border" />
              </div>
            )}

            {/* Windows Hello button */}
            {systemAuthAvailable && (
              <motion.button
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                onClick={handleSystemUnlock}
                disabled={isVerifying}
                className="flex items-center justify-center gap-3 px-7 py-3.5 rounded-xl glass-strong
                           border border-border text-primary text-sm font-medium cursor-pointer
                           transition-all duration-200 hover:bg-black/5 dark:hover:bg-white/[0.08]
                           disabled:opacity-50 disabled:cursor-not-allowed w-full"
              >
                <Fingerprint className="w-5 h-5 opacity-75" strokeWidth={1.5} />
                {isVerifying
                  ? t("lockScreen.unlocking")
                  : platform.os === "macos"
                  ? t("lockScreen.unlockMac")
                  : platform.os === "android"
                  ? t("lockScreen.unlockAndroid")
                  : t("lockScreen.unlock")}
              </motion.button>
            )}

            {/* No auth available error */}
            {neitherAvailable && (
              <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-danger/20 border border-danger-text/30">
                <AlertTriangle className="w-4 h-4 text-danger-text shrink-0" strokeWidth={1.5} />
                <span className="text-xs text-danger-text">
                  {t("lockScreen.noAuthAvailable")}
                </span>
              </div>
            )}

            {/* Hint / Error */}
            <div className="min-h-[20px] text-center">
              <AnimatePresence mode="wait">
                {error ? (
                  <motion.p
                    key="err"
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="text-danger-text text-xs leading-relaxed"
                  >
                    {error}
                  </motion.p>
                ) : (
                  <motion.p
                    key="hint"
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="text-muted text-xs"
                  >
                    {hasPattern
                      ? t("lockScreen.enterPattern")
                      : systemAuthAvailable
                      ? platform.os === "macos"
                        ? t("lockScreen.enterPinMac")
                        : platform.os === "android"
                        ? t("lockScreen.enterPinAndroid")
                        : t("lockScreen.enterPin")
                      : ""}
                  </motion.p>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
