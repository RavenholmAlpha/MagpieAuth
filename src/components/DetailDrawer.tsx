import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, ChevronLeft, Eye, EyeOff, Copy, Trash2, Edit3, Clock, Key, User, QrCode } from "lucide-react";
import { useTranslation } from "react-i18next";
import QRCode from "qrcode";
import { usePlatform } from "../hooks/usePlatform";
import { useAndroidBack, BACK_PRIORITY } from "../hooks/useAndroidBack";
import {
  copyToClipboard,
  copySensitiveToClipboard,
  formatDate,
  getInitial,
  stringToColorClass,
} from "../lib/utils";
import {
  getPasswordPlaintext,
  getTotpCode,
  incrementHotpCounter,
  setHotpCounter,
  getItemOtpauthUri,
  deleteItem,
} from "../lib/tauri-api";
import { getStoredTimeOffsetSecs } from "../lib/otp";
import { TotpDisplay } from "./TotpDisplay";
import type { VaultItemBase } from "../types";

interface DetailDrawerProps {
  item: VaultItemBase | null;
  onClose: () => void;
  onEdit: (item: VaultItemBase) => void;
  onDeleted: () => void;
  onToast?: (message: string) => void;
}

export function DetailDrawer({ item, onClose, onEdit, onDeleted, onToast }: DetailDrawerProps) {
  const { t, i18n } = useTranslation();
  const platform = usePlatform();
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [password, setPassword] = useState<string | null>(null);
  const [passwordCopied, setPasswordCopied] = useState(false);
  const [currentOtpCode, setCurrentOtpCode] = useState<string | null>(null);
  const [totpCopied, setTotpCopied] = useState(false);
  const [accountCopied, setAccountCopied] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Export QR modal state (uses inline SVG for CSP resilience and crisp scaling)
  const [showExportQr, setShowExportQr] = useState(false);
  const [exportQrSvg, setExportQrSvg] = useState<string | null>(null);
  const [exportOtpUri, setExportOtpUri] = useState<string | null>(null);
  const [exportQrError, setExportQrError] = useState<string | null>(null);
  const [uriCopied, setUriCopied] = useState(false);

  useEffect(() => {
    setPasswordVisible(false);
    setPassword(null);
    setCurrentOtpCode(null);
    setShowDeleteConfirm(false);
    setShowExportQr(false);
    setExportQrSvg(null);
    setExportOtpUri(null);
    setExportQrError(null);
  }, [item?.id]);

  // Close inner QR modal first on Escape before closing DetailDrawer
  useEffect(() => {
    if (!showExportQr) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setShowExportQr(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [showExportQr]);

  const handleShowPassword = async () => {
    if (passwordVisible) {
      setPasswordVisible(false);
      setPassword(null);
      return;
    }
    try {
      const result = await getPasswordPlaintext(item!.id);
      if (result.success && result.plaintext) {
        setPassword(result.plaintext);
        setPasswordVisible(true);
      } else {
        onToast?.(result.error || t("detailDrawer.loadFailed"));
      }
    } catch (e: any) {
      onToast?.(e?.toString() || t("detailDrawer.loadFailed"));
    }
  };

  const handleCopyPassword = async () => {
    if (!item) return;
    try {
      const result = await getPasswordPlaintext(item.id);
      if (result.success && result.plaintext) {
        const { copied, clearInSecs } = await copySensitiveToClipboard(result.plaintext);
        if (copied) {
          setPasswordCopied(true);
          setTimeout(() => setPasswordCopied(false), 1500);
          onToast?.(
            clearInSecs > 0
              ? t("toast.passwordCopiedAutoClear", { seconds: clearInSecs })
              : t("toast.passwordCopied")
          );
        } else {
          onToast?.(t("toast.copyFailed"));
        }
      } else {
        onToast?.(result.error || t("detailDrawer.loadFailed"));
      }
    } catch (e: any) {
      onToast?.(e?.toString() || t("toast.copyFailed"));
    }
  };

  const handleCopyTotp = async (code: string) => {
    const ok = await copyToClipboard(code);
    if (ok) {
      setTotpCopied(true);
      setTimeout(() => setTotpCopied(false), 1500);
    } else {
      onToast?.(t("toast.copyFailed"));
    }
  };

  const handleOpenExportQr = async () => {
    if (!item) return;
    setShowExportQr(true);
    setExportQrError(null);
    setExportQrSvg(null);
    setExportOtpUri(null);
    try {
      const uri = await getItemOtpauthUri(item.id);
      setExportOtpUri(uri);
      const svgString = await QRCode.toString(uri, {
        type: "svg",
        margin: 2,
        errorCorrectionLevel: "M",
        color: {
          dark: "#0f0f11",
          light: "#ffffff",
        },
      });
      setExportQrSvg(svgString);
    } catch (e: any) {
      setExportQrError(e?.toString() || "Failed to generate export QR code");
    }
  };

  const handleDelete = async () => {
    if (!item) return;
    setIsDeleting(true);
    try {
      await deleteItem(item.id);
      onDeleted();
    } catch (e: any) {
      onToast?.(e?.toString() || t("detailDrawer.deleteFailed"));
    } finally {
      setIsDeleting(false);
      setShowDeleteConfirm(false);
    }
  };

  const handleClose = () => {
    setPasswordVisible(false);
    setPassword(null);
    setShowExportQr(false);
    setShowDeleteConfirm(false);
    onClose();
  };

  // Layered Android back gesture support: QR modal -> delete confirm -> DetailDrawer
  useAndroidBack(Boolean(item && showExportQr), () => setShowExportQr(false), BACK_PRIORITY.DETAIL_QR_MODAL);
  useAndroidBack(Boolean(item && showDeleteConfirm), () => setShowDeleteConfirm(false), BACK_PRIORITY.DETAIL_CONFIRM);
  useAndroidBack(Boolean(item), handleClose, BACK_PRIORITY.DETAIL_DRAWER);

  return (
    <AnimatePresence>
      {item && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={handleClose}
            className="absolute inset-0 z-40 bg-black/20 dark:bg-black/45 backdrop-blur-sm"
          />

          {/* Drawer Panel (Bottom Sheet) */}
          <motion.div
            initial={{ y: "100%", opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: "100%", opacity: 0 }}
            transition={{ type: "spring", damping: 25, stiffness: 300 }}
            className="absolute bottom-0 left-0 right-0 z-50 h-[85vh] glass-strong
                       rounded-t-3xl border-t border-x border-border-subtle
                       flex flex-col overflow-hidden shadow-2xl"
          >
            {/* Header */}
            <div className="relative px-5 pt-5 pb-4 border-b border-border-subtle shrink-0 flex items-center justify-between gap-2">
              <div className="absolute top-2 left-1/2 -translate-x-1/2 w-10 h-1.5 rounded-full bg-primary/15" />
              <div className="flex items-center gap-2.5 min-w-0 pr-2 mt-2">
                {platform.isMobile && (
                  <button
                    onClick={handleClose}
                    className="w-9 h-9 -ml-1 rounded-full flex items-center justify-center bg-black/5 dark:bg-white/[0.06]
                               active:scale-95 transition-all duration-200 cursor-pointer shrink-0"
                    title={t("common.back")}
                    aria-label={t("common.back")}
                  >
                    <ChevronLeft className="w-5 h-5 text-primary" strokeWidth={2} />
                  </button>
                )}
                <div
                  className={`w-11 h-11 rounded-[14px] flex items-center justify-center text-[16px] font-semibold shrink-0 shadow-inner ${
                    !item.labelColor ? stringToColorClass(item.title) : ""
                  }`}
                  style={
                    item.labelColor
                      ? { color: item.labelColor, backgroundColor: `${item.labelColor}1F` }
                      : undefined
                  }
                >
                  {getInitial(item.title)}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <h2 className="text-[17px] font-semibold text-primary truncate tracking-tight">
                      {item.title}
                    </h2>
                    {item.labelName && (
                      <span
                        className="px-2 py-0.5 rounded-md text-[10px] font-medium shrink-0 border"
                        style={
                          item.labelColor
                            ? {
                                color: item.labelColor,
                                backgroundColor: `${item.labelColor}14`,
                                borderColor: `${item.labelColor}30`,
                              }
                            : undefined
                        }
                      >
                        {item.labelName}
                      </span>
                    )}
                  </div>
                  <p className="text-[13px] text-muted truncate leading-tight mt-0.5">
                    {item.account || t("detailDrawer.noAccount")}
                  </p>
                </div>
              </div>
              {!platform.isMobile && (
                <button
                  onClick={handleClose}
                  className="w-8 h-8 rounded-full flex items-center justify-center bg-black/5 dark:bg-white/[0.06]
                             hover:bg-black/10 dark:hover:bg-white/[0.12] transition-colors duration-200 cursor-pointer shrink-0 mt-2"
                  title="Close"
                  aria-label="Close details"
                >
                  <X className="w-4 h-4 text-muted" strokeWidth={2} />
                </button>
              )}
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              {/* OTP Section */}
              {item.hasTotp && (
                <section className="rounded-2xl glass-surface border border-border-subtle shadow-inner p-5">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-muted" strokeWidth={1.5} />
                      <span className="text-[11px] font-semibold text-primary/70 uppercase tracking-[0.1em] ml-1">
                        {t("detailDrawer.authenticator")}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleOpenExportQr}
                      className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-muted
                                 hover:text-primary hover:bg-black/5 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                      title={t("detailDrawer.showQr")}
                    >
                      <QrCode className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span>{t("detailDrawer.showQr")}</span>
                    </button>
                  </div>

                  <TotpDisplay
                    itemId={item.id}
                    getTotpCode={getTotpCode}
                    onIncrementHotp={incrementHotpCounter}
                    onSetHotpCounter={setHotpCounter}
                    onCodeChange={setCurrentOtpCode}
                    onCopyCode={handleCopyTotp}
                  />

                  <button
                    onClick={async () => {
                      if (currentOtpCode) {
                        handleCopyTotp(currentOtpCode);
                        return;
                      }
                      const result = await getTotpCode(item.id, getStoredTimeOffsetSecs());
                      if (result.success && result.code) {
                        handleCopyTotp(result.code);
                      } else {
                        onToast?.(result.error || t("detailDrawer.otpError"));
                      }
                    }}
                    className="w-full mt-2 py-2 rounded-lg text-xs text-muted hover:text-primary
                               hover:bg-black/5 dark:hover:bg-white/[0.06] transition-all duration-200 cursor-pointer
                               flex items-center justify-center gap-2"
                  >
                    {totpCopied ? (
                      <motion.span
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        className="text-success-text font-medium"
                      >
                        ✓ {t("detailDrawer.copied")}
                      </motion.span>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                        {t("detailDrawer.copy")}
                      </>
                    )}
                  </button>
                </section>
              )}

              {/* Password Section */}
              {item.hasPassword && (
                <section className="rounded-2xl glass-surface border border-border-subtle shadow-inner p-5">
                  <div className="flex items-center gap-2 mb-3">
                    <Key className="w-4 h-4 text-muted" strokeWidth={1.5} />
                    <span className="text-[11px] font-semibold text-primary/70 uppercase tracking-[0.1em] ml-1">
                      {t("detailDrawer.password")}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex-1 px-4 py-3.5 rounded-xl bg-surface-sunken border border-border-subtle shadow-inner
                                    text-[15px] font-mono text-primary/90 break-all select-text">
                      {passwordVisible && password ? password : "••••••••••••"}
                    </div>
                    <button
                      onClick={handleShowPassword}
                      className="w-9 h-9 rounded-lg flex items-center justify-center
                                 hover:bg-black/5 dark:hover:bg-white/[0.06] transition-colors duration-200 cursor-pointer shrink-0"
                      title={passwordVisible ? "Hide" : "Show"}
                    >
                      {passwordVisible ? (
                        <EyeOff className="w-4 h-4 text-muted" strokeWidth={1.5} />
                      ) : (
                        <Eye className="w-4 h-4 text-muted" strokeWidth={1.5} />
                      )}
                    </button>
                    <button
                      onClick={handleCopyPassword}
                      className="w-9 h-9 rounded-lg flex items-center justify-center
                                 hover:bg-black/5 dark:hover:bg-white/[0.06] transition-colors duration-200 cursor-pointer shrink-0"
                      title={t("detailDrawer.copy")}
                    >
                      {passwordCopied ? (
                        <motion.span
                          initial={{ scale: 0 }}
                          animate={{ scale: 1 }}
                          className="text-success-text text-xs font-bold"
                        >
                          ✓
                        </motion.span>
                      ) : (
                        <Copy className="w-4 h-4 text-muted" strokeWidth={1.5} />
                      )}
                    </button>
                  </div>
                </section>
              )}

              {/* Account Section */}
              {item.account && (
                <section className="rounded-2xl glass-surface border border-border-subtle shadow-inner p-5">
                  <div className="flex items-center gap-2 mb-3">
                    <User className="w-4 h-4 text-muted" strokeWidth={1.5} />
                    <span className="text-[11px] font-semibold text-primary/70 uppercase tracking-[0.1em] ml-1">
                      {t("detailDrawer.account")}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex-1 px-4 py-3.5 rounded-xl bg-surface-sunken border border-border-subtle shadow-inner
                                    text-[15px] text-primary/90 truncate select-text">
                      {item.account}
                    </div>
                    <button
                      onClick={async () => {
                        const ok = await copyToClipboard(item.account!);
                        if (ok) {
                          setAccountCopied(true);
                          setTimeout(() => setAccountCopied(false), 1500);
                        } else {
                          onToast?.(t("toast.copyFailed"));
                        }
                      }}
                      className="w-9 h-9 rounded-lg flex items-center justify-center
                                 hover:bg-black/5 dark:hover:bg-white/[0.06] transition-colors duration-200 cursor-pointer shrink-0"
                      title={t("detailDrawer.copy")}
                    >
                      {accountCopied ? (
                        <motion.span
                          initial={{ scale: 0 }}
                          animate={{ scale: 1 }}
                          className="text-success-text text-xs font-bold"
                        >
                          ✓
                        </motion.span>
                      ) : (
                        <Copy className="w-4 h-4 text-muted" strokeWidth={1.5} />
                      )}
                    </button>
                  </div>
                </section>
              )}

              {/* Metadata */}
              <section className="space-y-1.5 text-xs text-muted">
                <p>
                  {t("detailDrawer.created")}: {formatDate(item.createdAt, i18n.language)}
                </p>
                <p>
                  {t("detailDrawer.updated")}: {formatDate(item.updatedAt, i18n.language)}
                </p>
              </section>
            </div>

            {/* Footer Actions */}
            <div className="px-5 py-4 pb-safe border-t border-border-subtle flex items-center gap-2">
              <button
                onClick={() => onEdit(item)}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg
                           text-xs text-primary/85 bg-black/5 dark:bg-white/[0.05] hover:bg-black/10 dark:hover:bg-white/[0.1]
                           transition-all duration-200 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" strokeWidth={1.5} />
                {t("detailDrawer.edit")}
              </button>

              {showDeleteConfirm ? (
                <div className="flex-1 flex gap-1.5">
                  <button
                    onClick={handleDelete}
                    disabled={isDeleting}
                    className="flex-1 py-2.5 rounded-lg text-xs font-medium text-danger-text bg-danger/40
                               hover:bg-danger/60 transition-all duration-200 cursor-pointer
                               disabled:opacity-50"
                  >
                    {isDeleting ? "..." : t("common.confirm")}
                  </button>
                  <button
                    onClick={() => setShowDeleteConfirm(false)}
                    className="flex-1 py-2.5 rounded-lg text-xs text-muted
                               hover:bg-black/5 dark:hover:bg-white/[0.05] transition-all duration-200 cursor-pointer"
                  >
                    {t("detailDrawer.cancel")}
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setShowDeleteConfirm(true)}
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg
                             text-xs text-danger-text/80 hover:text-danger-text
                             hover:bg-danger/25 transition-all duration-200 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                  {t("detailDrawer.delete")}
                </button>
              )}
            </div>
          </motion.div>

          {/* Export OTP QR Code Modal */}
          <AnimatePresence>
            {showExportQr && (
              <>
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setShowExportQr(false)}
                  className="absolute inset-0 z-[60] bg-black/45 backdrop-blur-sm"
                />
                <motion.div
                  initial={{ opacity: 0, scale: 0.95, y: 10 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: 10 }}
                  className="absolute z-[65] top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2
                             w-[calc(100%-32px)] max-w-[320px] glass-strong border border-border-subtle rounded-2xl
                             shadow-2xl overflow-hidden flex flex-col"
                >
                  <div className="flex items-center justify-between px-4 py-3 border-b border-border-subtle">
                    <h3 className="text-sm font-semibold text-primary">
                      {t("detailDrawer.exportQrTitle")}
                    </h3>
                    <button
                      onClick={() => setShowExportQr(false)}
                      className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/[0.08] cursor-pointer"
                    >
                      <X className="w-4 h-4 text-muted" />
                    </button>
                  </div>
                  <div className="p-5 flex flex-col items-center gap-3 text-center">
                    {exportQrError ? (
                      <p className="text-xs text-danger-text">{exportQrError}</p>
                    ) : exportQrSvg ? (
                      <div
                        className="p-3 rounded-2xl bg-white shadow-inner w-[216px] h-[216px] [&>svg]:w-full [&>svg]:h-full"
                        dangerouslySetInnerHTML={{ __html: exportQrSvg }}
                      />
                    ) : (
                      <div className="w-[216px] h-[216px] rounded-2xl bg-surface-sunken animate-pulse" />
                    )}
                    <p className="text-[11px] text-muted leading-relaxed">
                      {t("detailDrawer.exportQrDesc")}
                    </p>
                    {exportOtpUri && (
                      <button
                        type="button"
                        onClick={async () => {
                          const { copied } = await copySensitiveToClipboard(exportOtpUri);
                          if (copied) {
                            setUriCopied(true);
                            setTimeout(() => setUriCopied(false), 1500);
                          }
                        }}
                        className="w-full py-2 rounded-xl text-xs font-medium bg-surface-sunken hover:bg-black/10 dark:hover:bg-white/[0.1]
                                   border border-border text-primary flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        {uriCopied ? t("detailDrawer.uriCopied") : t("detailDrawer.copyUri")}
                      </button>
                    )}
                  </div>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </>
      )}
    </AnimatePresence>
  );
}
