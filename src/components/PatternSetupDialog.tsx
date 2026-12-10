import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, ChevronLeft, ShieldCheck, AlertCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { PatternLock } from "./PatternLock";
import { setPatternLock } from "../lib/tauri-api";
import { useAndroidBack, BACK_PRIORITY } from "../hooks/useAndroidBack";

interface PatternSetupDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSetSuccess: () => void;
}

type Step = "draw" | "confirm";

export function PatternSetupDialog({ isOpen, onClose, onSetSuccess }: PatternSetupDialogProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>("draw");
  const [firstPattern, setFirstPattern] = useState<number[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setStep("draw");
      setFirstPattern([]);
      setErrorMsg(null);
      setSaving(false);
      setResetKey((k) => k + 1);
    }
  }, [isOpen]);

  const handleStepBack = () => {
    if (step === "confirm") {
      setStep("draw");
      setFirstPattern([]);
      setErrorMsg(null);
      setResetKey((k) => k + 1);
    } else if (!saving) {
      onClose();
    }
  };

  useAndroidBack(isOpen, handleStepBack, BACK_PRIORITY.PATTERN_SETUP);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const handlePatternComplete = async (pattern: number[]) => {
    if (saving) return;

    if (step === "draw") {
      if (pattern.length < 4) {
        setErrorMsg(t("patternSetup.tooShort"));
        setTimeout(() => setErrorMsg(null), 2000);
        return;
      }
      setFirstPattern(pattern);
      setStep("confirm");
      setErrorMsg(null);
      setResetKey((k) => k + 1);
    } else {
      if (pattern.join(",") === firstPattern.join(",")) {
        setSaving(true);
        try {
          await setPatternLock(JSON.stringify(pattern));
          onSetSuccess();
        } catch (e: any) {
          setErrorMsg(e?.toString() || t("lockScreen.authFailed"));
        } finally {
          setSaving(false);
        }
      } else {
        setErrorMsg(t("patternSetup.mismatch"));
        setTimeout(() => setErrorMsg(null), 2000);
        setStep("draw");
        setFirstPattern([]);
        setResetKey((k) => k + 1);
      }
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="absolute inset-0 z-[105] flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/35 dark:bg-black/60 backdrop-blur-md"
            onClick={onClose}
          />

          <motion.div
            initial={{ scale: 0.95, opacity: 0, y: 20 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.95, opacity: 0, y: 20 }}
            className="relative w-full max-w-[340px] glass-strong rounded-3xl p-6 border border-border-subtle shadow-2xl flex flex-col items-center"
          >
            {step === "confirm" && (
              <button
                onClick={handleStepBack}
                className="absolute top-4 left-4 p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-muted hover:text-primary transition-colors cursor-pointer"
                aria-label={t("common.back")}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={onClose}
              className="absolute top-4 right-4 p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-muted hover:text-primary transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>

            <ShieldCheck className="w-10 h-10 text-primary/80 mb-3" strokeWidth={1.5} />

            <h3 className="text-sm font-semibold text-primary mb-1 text-center">
              {step === "draw" ? t("patternSetup.drawTitle") : t("patternSetup.confirmTitle")}
            </h3>

            <p className="text-xs text-muted text-center mb-5 min-h-[18px]">
              {errorMsg ? (
                <span className="text-danger-text flex items-center justify-center gap-1 font-medium">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {errorMsg}
                </span>
              ) : step === "draw" ? (
                t("patternSetup.drawDesc")
              ) : (
                t("patternSetup.confirmDesc")
              )}
            </p>

            <div className="bg-surface-sunken rounded-2xl p-4 border border-border-subtle relative">
              <PatternLock
                onComplete={handlePatternComplete}
                error={errorMsg}
                disabled={saving}
                resetKey={resetKey}
                size={232}
                gridSize={4}
              />
            </div>

            <div className="flex justify-center gap-1.5 mt-5">
              <div
                className={`w-2 h-2 rounded-full transition-colors ${
                  step === "draw" ? "bg-primary" : "bg-primary/20"
                }`}
              />
              <div
                className={`w-2 h-2 rounded-full transition-colors ${
                  step === "confirm" ? "bg-primary" : "bg-primary/20"
                }`}
              />
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
