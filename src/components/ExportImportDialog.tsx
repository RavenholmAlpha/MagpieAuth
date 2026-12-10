import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, ChevronLeft, Download, Upload, FileKey, FileText, ShieldAlert, Eye, EyeOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  exportVault,
  exportVaultBytes,
  importVault,
  importVaultBytes,
  exportOtpUris,
  exportOtpUrisText,
  importExternalFile,
  importExternalText,
} from "../lib/tauri-api";
import type { ImportSummary } from "../types";
import { usePlatform } from "../hooks/usePlatform";
import { useAndroidBack, BACK_PRIORITY } from "../hooks/useAndroidBack";

interface ExportImportDialogProps {
  isOpen: boolean;
  mode: "export" | "import";
  onClose: () => void;
  onComplete: (message: string) => void;
}

type FormatTab = "magpie" | "external";

export function ExportImportDialog({
  isOpen,
  mode,
  onClose,
  onComplete,
}: ExportImportDialogProps) {
  const { t } = useTranslation();
  const platform = usePlatform();
  const [tab, setTab] = useState<FormatTab>("magpie");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTab("magpie");
      setPassword("");
      setConfirmPassword("");
      setShowPassword(false);
      setShowConfirmPassword(false);
      setSkipDuplicates(true);
      setError(null);
      setProcessing(false);
    }
  }, [isOpen, mode]);

  useAndroidBack(
    isOpen,
    () => {
      if (!processing) onClose();
    },
    BACK_PRIORITY.EXPORT_IMPORT
  );

  const formatBackendError = (err: unknown, context: "export" | "magpieImport" | "externalImport"): string => {
    const raw = typeof err === "string" ? err : (err as any)?.toString?.() || "";
    if (raw.includes("No OTP items found to export")) {
      return t("exportImport.noOtpToExport");
    }
    if (raw.includes("Vault is empty")) {
      return t("exportImport.emptyVaultExport");
    }
    if (
      context === "externalImport" &&
      (raw.toLowerCase().includes("utf-8") ||
        raw.toLowerCase().includes("utf8") ||
        raw.toLowerCase().includes("invalid data"))
    ) {
      return t("exportImport.wrongTabMagpieHint");
    }
    return raw || t("exportImport.importFailed");
  };

  const finishImportSummary = (summary: ImportSummary) => {
    if (summary.imported === 0 && summary.skippedDuplicates === 0 && summary.failed > 0) {
      setError(summary.errors[0] || t("exportImport.importFailed"));
      return;
    }

    if (summary.imported === 0 && summary.skippedDuplicates > 0 && summary.failed === 0) {
      onComplete(t("exportImport.allSkipped", { count: summary.skippedDuplicates }));
      onClose();
      return;
    }

    const parts: string[] = [t("exportImport.importedPart", { count: summary.imported })];
    if (summary.skippedDuplicates > 0) {
      parts.push(t("exportImport.skippedPart", { count: summary.skippedDuplicates }));
    }
    if (summary.failed > 0) {
      parts.push(t("exportImport.failedPart", { count: summary.failed }));
    }
    const prefix = summary.format ? `[${summary.format}] ` : "";
    onComplete(`${prefix}${parts.join(" · ")}`);
    onClose();
  };

  const handleExportMagpie = async () => {
    if (password.length < 8) {
      setError(t("exportImport.passwordTooShort"));
      return;
    }
    if (password !== confirmPassword) {
      setError(t("exportImport.passwordMismatch"));
      return;
    }

    setProcessing(true);
    setError(null);

    try {
      const { save } = await import("@tauri-apps/plugin-dialog");

      if (platform.isMobile) {
        // On Android SAF, authenticate & build encrypted bytes FIRST so cancelling auth
        // or exporting an empty vault never leaves behind a 0-byte file in Downloads.
        const bytes = await exportVaultBytes(password);
        const path = await save({
          defaultPath: "magpieauth_backup.magpie",
        });
        if (path) {
          const { writeFile } = await import("@tauri-apps/plugin-fs");
          await writeFile(path, new Uint8Array(bytes));
          onComplete(t("exportImport.exportSuccess"));
          onClose();
        }
      } else {
        const path = await save({
          defaultPath: "magpieauth_backup.magpie",
          filters: [{ name: "MagpieAuth Backup", extensions: ["magpie"] }],
        });
        if (path) {
          await exportVault(password, path);
          onComplete(t("exportImport.exportSuccess"));
          onClose();
        }
      }
    } catch (e: unknown) {
      setError(formatBackendError(e, "export"));
    } finally {
      setProcessing(false);
    }
  };

  const handleExportUriList = async () => {
    setProcessing(true);
    setError(null);
    try {
      const { save } = await import("@tauri-apps/plugin-dialog");

      if (platform.isMobile) {
        // Authenticate & verify OTP items exist BEFORE creating a SAF document on Android.
        const res = await exportOtpUrisText();
        const path = await save({
          defaultPath: "magpieauth_otp_uris.txt",
        });
        if (path) {
          const { writeTextFile } = await import("@tauri-apps/plugin-fs");
          await writeTextFile(path, res.content);
          onComplete(`${t("exportImport.exportSuccess")} (${res.count} OTP)`);
          onClose();
        }
      } else {
        const path = await save({
          defaultPath: "magpieauth_otp_uris.txt",
          filters: [{ name: "OTP URI Text", extensions: ["txt"] }],
        });
        if (path) {
          const count = await exportOtpUris(path);
          onComplete(`${t("exportImport.exportSuccess")} (${count} OTP)`);
          onClose();
        }
      }
    } catch (e: unknown) {
      setError(formatBackendError(e, "export"));
    } finally {
      setProcessing(false);
    }
  };

  const handleImportMagpie = async () => {
    if (!password) {
      setError(t("exportImport.passwordRequired"));
      return;
    }

    setProcessing(true);
    setError(null);

    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      // Omit extension filters on Android so SAF opens */* and never grays out .magpie files
      const selected = await open(
        platform.isMobile
          ? { multiple: false }
          : {
              filters: [{ name: "MagpieAuth Backup", extensions: ["magpie"] }],
              multiple: false,
            }
      );

      const path = typeof selected === "string" ? selected : null;
      if (path) {
        let summary: ImportSummary;
        if (platform.isMobile || path.startsWith("content://")) {
          const { readFile } = await import("@tauri-apps/plugin-fs");
          const bytes = await readFile(path);
          summary = await importVaultBytes(Array.from(bytes), password, skipDuplicates);
        } else {
          summary = await importVault(path, password, skipDuplicates);
        }
        finishImportSummary(summary);
      }
    } catch (e: unknown) {
      setError(formatBackendError(e, "magpieImport"));
    } finally {
      setProcessing(false);
    }
  };

  const handleImportExternal = async () => {
    setProcessing(true);
    setError(null);

    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      // Omit MIME/extension filters on Android so .2fas, .maFile, .uri, and .csv are never grayed out
      const selected = await open(
        platform.isMobile
          ? { multiple: false }
          : {
              filters: [
                {
                  name: "Authenticator / Password Backups",
                  extensions: ["json", "2fas", "txt", "uri", "csv", "maFile", "mafile"],
                },
                { name: "All Files", extensions: ["*"] },
              ],
              multiple: false,
            }
      );

      const path = typeof selected === "string" ? selected : null;
      if (path) {
        if (path.toLowerCase().endsWith(".magpie")) {
          setError(t("exportImport.wrongTabMagpieHint"));
          return;
        }
        let summary: ImportSummary;
        if (platform.isMobile || path.startsWith("content://")) {
          const { readTextFile } = await import("@tauri-apps/plugin-fs");
          const content = await readTextFile(path);
          summary = await importExternalText(content, path, skipDuplicates);
        } else {
          summary = await importExternalFile(path, skipDuplicates);
        }
        finishImportSummary(summary);
      }
    } catch (e: unknown) {
      setError(formatBackendError(e, "externalImport"));
    } finally {
      setProcessing(false);
    }
  };

  const handlePrimaryAction = () => {
    if (mode === "export") {
      if (tab === "magpie") void handleExportMagpie();
      else void handleExportUriList();
    } else {
      if (tab === "magpie") void handleImportMagpie();
      else void handleImportExternal();
    }
  };

  const primaryDisabled = processing || (tab === "magpie" && !password);

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 z-50 bg-black/30 dark:bg-black/50 backdrop-blur-sm"
          />
          <motion.div
            initial={{ y: "100%", opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: "100%", opacity: 0 }}
            transition={{ type: "spring", damping: 25, stiffness: 300 }}
            className="absolute bottom-0 left-0 right-0 z-50 glass-strong rounded-t-3xl
                       border-t border-x border-border-subtle shadow-2xl flex flex-col pb-safe"
          >
            {/* Header */}
            <div className="relative flex items-center justify-center px-6 pt-5 pb-4 border-b border-border-subtle shrink-0">
              <div className="absolute top-2 left-1/2 -translate-x-1/2 w-10 h-1.5 rounded-full bg-primary/15" />
              {platform.isMobile && (
                <button
                  onClick={onClose}
                  className="absolute left-5 top-1/2 -translate-y-1/2 mt-1 w-9 h-9 rounded-full flex items-center justify-center bg-black/5 dark:bg-white/[0.06] active:scale-95 transition-all duration-200 cursor-pointer shrink-0"
                  title={t("common.back")}
                  aria-label={t("common.back")}
                >
                  <ChevronLeft className="w-5 h-5 text-primary" strokeWidth={2} />
                </button>
              )}
              <div className="flex items-center gap-2 mt-1">
                {mode === "export" ? (
                  <Download className="w-4 h-4 text-muted" strokeWidth={1.5} />
                ) : (
                  <Upload className="w-4 h-4 text-muted" strokeWidth={1.5} />
                )}
                <h2 className="text-[17px] font-semibold text-primary">
                  {mode === "export"
                    ? t("exportImport.exportTitle")
                    : t("exportImport.importTitle")}
                </h2>
              </div>
              {!platform.isMobile && (
                <button
                  onClick={onClose}
                  className="absolute right-6 top-1/2 -translate-y-1/2 mt-1 w-8 h-8 rounded-full flex items-center justify-center bg-black/5 dark:bg-white/[0.06] hover:bg-black/10 dark:hover:bg-white/[0.12] transition-colors duration-200 cursor-pointer shrink-0"
                  title="Close"
                >
                  <X className="w-4 h-4 text-muted" strokeWidth={2} />
                </button>
              )}
            </div>

            {/* Format Tabs */}
            <div className="px-6 pt-4">
              <div className="grid grid-cols-2 gap-1.5 bg-surface-sunken p-1 rounded-xl border border-border-subtle">
                <button
                  type="button"
                  onClick={() => {
                    setTab("magpie");
                    setError(null);
                  }}
                  className={`py-2 px-2 rounded-lg text-xs font-medium transition-all cursor-pointer border ${
                    tab === "magpie"
                      ? "bg-surface text-primary shadow-sm border-border-subtle dark:bg-white/15 dark:border-white/10"
                      : "text-muted hover:text-primary border-transparent"
                  }`}
                >
                  {t("exportImport.tabMagpie")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab("external");
                    setError(null);
                  }}
                  className={`py-2 px-2 rounded-lg text-xs font-medium transition-all cursor-pointer border ${
                    tab === "external"
                      ? "bg-surface text-primary shadow-sm border-border-subtle dark:bg-white/15 dark:border-white/10"
                      : "text-muted hover:text-primary border-transparent"
                  }`}
                >
                  {mode === "export"
                    ? t("exportImport.tabUriList")
                    : t("exportImport.tabExternal")}
                </button>
              </div>
            </div>

            {/* Content */}
            <div className="px-6 py-5 space-y-5">
              {tab === "magpie" ? (
                <>
                  <div className="flex items-center gap-3 p-4 rounded-2xl glass-surface border-border-subtle shadow-inner">
                    <FileKey className="w-5 h-5 text-muted shrink-0" strokeWidth={1.5} />
                    <p className="text-xs text-muted leading-relaxed">
                      {mode === "export"
                        ? t("exportImport.exportDesc")
                        : t("exportImport.importDesc")}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label className="text-[11px] font-semibold text-primary/70 uppercase tracking-[0.1em] ml-1">
                      {t("exportImport.passwordLabel")}
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? "text" : "password"}
                        value={password}
                        autoComplete="off"
                        onChange={(e) => setPassword(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !primaryDisabled) {
                            handlePrimaryAction();
                          }
                        }}
                        placeholder={t("exportImport.passwordPlaceholder")}
                        className="w-full px-4 py-3.5 pr-11 rounded-xl text-[15px]
                                   glass-surface border-border-subtle shadow-inner text-primary
                                   placeholder:text-muted/60
                                   focus:border-border focus:bg-background transition-all duration-300 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-muted hover:text-primary hover:bg-black/5 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                        title={showPassword ? t("exportImport.hidePassword") : t("exportImport.showPassword")}
                        aria-label={showPassword ? t("exportImport.hidePassword") : t("exportImport.showPassword")}
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" strokeWidth={1.5} />
                        ) : (
                          <Eye className="w-4 h-4" strokeWidth={1.5} />
                        )}
                      </button>
                    </div>
                  </div>

                  {mode === "export" ? (
                    <div className="space-y-2">
                      <label className="text-[11px] font-semibold text-primary/70 uppercase tracking-[0.1em] ml-1">
                        {t("exportImport.confirmPasswordLabel")}
                      </label>
                      <div className="relative">
                        <input
                          type={showConfirmPassword ? "text" : "password"}
                          value={confirmPassword}
                          autoComplete="off"
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !primaryDisabled) {
                              handlePrimaryAction();
                            }
                          }}
                          placeholder={t("exportImport.confirmPasswordPlaceholder")}
                          className="w-full px-4 py-3.5 pr-11 rounded-xl text-[15px]
                                     glass-surface border-border-subtle shadow-inner text-primary
                                     placeholder:text-muted/60
                                     focus:border-border focus:bg-background transition-all duration-300 outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPassword((v) => !v)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-muted hover:text-primary hover:bg-black/5 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                          title={showConfirmPassword ? t("exportImport.hidePassword") : t("exportImport.showPassword")}
                          aria-label={showConfirmPassword ? t("exportImport.hidePassword") : t("exportImport.showPassword")}
                        >
                          {showConfirmPassword ? (
                            <EyeOff className="w-4 h-4" strokeWidth={1.5} />
                          ) : (
                            <Eye className="w-4 h-4" strokeWidth={1.5} />
                          )}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <label className="flex items-center gap-2.5 px-1 text-xs text-primary/80 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={skipDuplicates}
                        onChange={(e) => setSkipDuplicates(e.target.checked)}
                        className="h-4 w-4 accent-primary"
                      />
                      {t("exportImport.skipDuplicates")}
                    </label>
                  )}
                </>
              ) : mode === "export" ? (
                <div className="flex items-start gap-3 p-4 rounded-2xl glass-surface border border-danger/30 shadow-inner">
                  <ShieldAlert className="w-5 h-5 text-danger-text shrink-0 mt-0.5" strokeWidth={1.5} />
                  <p className="text-xs text-muted leading-relaxed">
                    {t("exportImport.exportUriDesc")}
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-start gap-3 p-4 rounded-2xl glass-surface border-border-subtle shadow-inner">
                    <FileText className="w-5 h-5 text-muted shrink-0 mt-0.5" strokeWidth={1.5} />
                    <p className="text-xs text-muted leading-relaxed">
                      {t("exportImport.importExternalDesc")}
                    </p>
                  </div>
                  <label className="flex items-center gap-2.5 px-1 text-xs text-primary/80 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={skipDuplicates}
                      onChange={(e) => setSkipDuplicates(e.target.checked)}
                      className="h-4 w-4 accent-primary"
                    />
                    {t("exportImport.skipDuplicates")}
                  </label>
                </div>
              )}

              <AnimatePresence>
                {error && (
                  <motion.p
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="text-xs text-danger-text leading-relaxed"
                  >
                    {error}
                  </motion.p>
                )}
              </AnimatePresence>
            </div>

            {/* Footer */}
            <div className="px-6 py-5 border-t border-border-subtle flex gap-3 pb-7 shrink-0 bg-background/50 backdrop-blur-md">
              <button
                onClick={onClose}
                className="flex-1 py-3 rounded-xl text-sm font-medium text-muted
                           bg-black/5 dark:bg-white/[0.03] hover:bg-black/10 dark:hover:bg-white/[0.06] border border-border-subtle
                           transition-colors duration-200 cursor-pointer"
              >
                {t("exportImport.cancel")}
              </button>
              <button
                onClick={handlePrimaryAction}
                disabled={primaryDisabled}
                className="flex-1 py-3 rounded-xl text-sm font-semibold text-background
                           bg-primary/90 hover:bg-primary
                           shadow-[0_0_15px_rgba(255,255,255,0.15)]
                           transition-all duration-200 cursor-pointer
                           disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {processing
                  ? "..."
                  : mode === "export"
                  ? tab === "magpie"
                    ? t("exportImport.exportBtn")
                    : t("exportImport.exportUriBtn")
                  : tab === "magpie"
                  ? t("exportImport.importBtn")
                  : t("exportImport.importExternalBtn")}
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
