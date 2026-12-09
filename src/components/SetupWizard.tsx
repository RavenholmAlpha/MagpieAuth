import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { Fingerprint, Grid, ShieldCheck, AlertCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { checkSystemAuthAvailable, verifySystemAuth } from "../lib/tauri-api";
import { useTheme } from "../hooks/useTheme";
import { usePlatform } from "../hooks/usePlatform";
import { PatternSetupDialog } from "./PatternSetupDialog";
import type { AuthMethod } from "../App";

interface SetupWizardProps {
  onComplete: (method: AuthMethod) => void;
}

export function SetupWizard({ onComplete }: SetupWizardProps) {
  const { t } = useTranslation();
  const { actualTheme } = useTheme();
  const platform = usePlatform();
  const [systemAuthAvailable, setSystemAuthAvailable] = useState<boolean | null>(null);
  const [showPatternSetup, setShowPatternSetup] = useState(false);
  const [systemVerifying, setSystemVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    checkSystemAuthAvailable()
      .then((available) => setSystemAuthAvailable(available))
      .catch(() => setSystemAuthAvailable(false));
  }, []);

  const handleSystemSelect = async () => {
    if (systemAuthAvailable && !systemVerifying) {
      setSystemVerifying(true);
      setError(null);
      try {
        if (await verifySystemAuth()) {
          onComplete("system");
        } else {
          setError(t("lockScreen.authDenied"));
        }
      } catch {
        setError(t("lockScreen.authFailed"));
      } finally {
        setSystemVerifying(false);
      }
    }
  };

  const handlePatternSelect = () => {
    setShowPatternSetup(true);
  };

  const handlePatternSetupSuccess = () => {
    setShowPatternSetup(false);
    onComplete("pattern");
  };

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, scale: 1.03 }}
        transition={{ duration: 0.45, ease: "easeOut" }}
        className="absolute inset-0 z-[100] flex flex-col bg-background/95 backdrop-blur-3xl overflow-y-auto"
      >
        {/* Background Gradients */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute w-[600px] h-[600px] rounded-full opacity-[0.03] -top-[10%] -right-[10%] bg-[radial-gradient(circle,#ffffff_0%,transparent_70%)]" />
          <div className="absolute w-[500px] h-[500px] rounded-full opacity-[0.02] bottom-[0%] -left-[10%] bg-[radial-gradient(circle,#ffffff_0%,transparent_70%)]" />
        </div>

        <div className="flex-1 flex flex-col items-center justify-center p-6 relative z-10 max-w-sm mx-auto w-full">
          {/* Header */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.15, duration: 0.4 }}
            className="flex flex-col items-center text-center mb-8"
          >
            <div className="w-20 h-20 rounded-2xl glass-strong flex items-center justify-center mb-5 shadow-xl relative overflow-hidden">
              <img
                src={actualTheme === "dark" ? "/MPAW.png" : "/MPA.png"}
                alt="MagpieAuth Logo"
                className="w-14 h-14 object-contain relative z-10"
              />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-primary mb-2">
              {t("setupWizard.welcomeTitle")}
            </h1>
            <p className="text-sm text-muted leading-relaxed">
              {t("setupWizard.welcomeDesc")}
            </p>
          </motion.div>

          {/* Options */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.25, duration: 0.4 }}
            className="w-full space-y-3.5"
          >
            {/* System Auth Option */}
            <button
              onClick={handleSystemSelect}
              disabled={systemAuthAvailable === false || systemVerifying}
              className={`w-full flex items-start gap-4 p-5 rounded-2xl border text-left transition-all duration-200
                ${
                  systemAuthAvailable === false
                    ? "bg-surface/40 border-border-subtle opacity-60 cursor-not-allowed"
                    : "glass-surface border-border hover:bg-black/5 dark:hover:bg-white/[0.06] cursor-pointer hover:shadow-lg hover:-translate-y-0.5"
                }
              `}
            >
              <div
                className={`p-3 rounded-xl flex-shrink-0 ${
                  systemAuthAvailable === false ? "bg-surface-sunken text-muted" : "bg-primary/10 text-primary"
                }`}
              >
                <Fingerprint className="w-6 h-6" strokeWidth={1.5} />
              </div>
              <div className="flex-1">
                <h3 className="font-medium text-primary text-sm mb-1 flex items-center gap-2 flex-wrap">
                  {platform.os === "macos"
                    ? t("setupWizard.systemAuthTitleMac")
                    : platform.os === "android"
                    ? t("setupWizard.systemAuthTitleAndroid")
                    : t("setupWizard.systemAuthTitle")}
                  {systemAuthAvailable === false && (
                    <span className="inline-flex items-center gap-1 text-[10px] uppercase font-bold tracking-wider text-danger-text bg-danger/20 px-2 py-0.5 rounded-full">
                      <AlertCircle className="w-3 h-3" /> {t("setupWizard.unsupported")}
                    </span>
                  )}
                </h3>
                <p className="text-xs text-muted leading-relaxed">
                  {systemVerifying
                    ? t("setupWizard.systemVerifying")
                    : platform.os === "macos"
                    ? t("setupWizard.systemAuthDescMac")
                    : platform.os === "android"
                    ? t("setupWizard.systemAuthDescAndroid")
                    : t("setupWizard.systemAuthDesc")}
                </p>
              </div>
            </button>

            {/* Pattern Lock Option */}
            <button
              onClick={handlePatternSelect}
              className="w-full flex items-start gap-4 p-5 rounded-2xl border border-border glass-surface text-left transition-all duration-200 hover:bg-black/5 dark:hover:bg-white/[0.06] cursor-pointer hover:shadow-lg hover:-translate-y-0.5"
            >
              <div className="p-3 rounded-xl bg-primary/10 text-primary flex-shrink-0">
                <Grid className="w-6 h-6" strokeWidth={1.5} />
              </div>
              <div className="flex-1">
                <h3 className="font-medium text-primary text-sm mb-1">
                  {t("setupWizard.patternTitle")}
                </h3>
                <p className="text-xs text-muted leading-relaxed">
                  {platform.isMobile
                    ? t("setupWizard.patternDescMobile")
                    : t("setupWizard.patternDesc")}
                </p>
              </div>
            </button>
          </motion.div>

          {error && (
            <p className="mt-4 text-xs text-danger-text text-center">{error}</p>
          )}

          {/* Footer Security Note */}
          <div className="mt-auto pt-8 pb-2 flex items-center justify-center gap-2 text-muted text-xs">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>{t("setupWizard.securityFooter")}</span>
          </div>
        </div>
      </motion.div>

      {/* Embedded Pattern Setup */}
      <PatternSetupDialog
        isOpen={showPatternSetup}
        onClose={() => setShowPatternSetup(false)}
        onSetSuccess={handlePatternSetupSuccess}
      />
    </>
  );
}
