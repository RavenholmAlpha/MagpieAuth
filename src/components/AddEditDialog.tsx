import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, ChevronLeft, Eye, EyeOff, RefreshCw, QrCode, ChevronDown, Check, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { usePlatform } from "../hooks/usePlatform";
import { useAndroidBack, BACK_PRIORITY } from "../hooks/useAndroidBack";
import {
  addItem,
  updateItem,
  parseOtpauthUri,
  buildOtpUri,
  getItemOtpMeta,
  importMigrationEntries,
} from "../lib/tauri-api";
import { generatePassword } from "../lib/utils";
import { evaluatePasswordStrength } from "../lib/passwordStrength";
import { QrScannerDialog } from "./QrScannerDialog";
import type {
  VaultItemBase,
  ItemPayload,
  Label,
  OtpType,
  OtpAlgorithm,
  SecretEncoding,
  OtpMetaResponse,
  ParsedOtpEntry,
} from "../types";

interface AddEditDialogProps {
  isOpen: boolean;
  editingItem: VaultItemBase | null; // null = add mode
  labels: Label[];
  initialScannedPayload?: string | null;
  onClose: () => void;
  onSaved: (message?: string) => void;
  onManageLabels: () => void;
  onSuspendAutoLock?: (suspended: boolean) => void;
  onNativeScanningChange?: (active: boolean) => void;
}

function isStructuredOtpInput(val: string): boolean {
  const trimmed = val.trim();
  const lower = trimmed.toLowerCase();
  return (
    lower.startsWith("otpauth://") ||
    lower.startsWith("otpauth-migration://") ||
    lower.startsWith("steam://") ||
    (trimmed.startsWith("{") && trimmed.endsWith("}"))
  );
}

export function AddEditDialog({
  isOpen,
  editingItem,
  labels,
  initialScannedPayload,
  onClose,
  onSaved,
  onManageLabels,
  onSuspendAutoLock,
  onNativeScanningChange,
}: AddEditDialogProps) {
  const { t } = useTranslation();
  const platform = usePlatform();
  const isEditing = editingItem !== null;

  const [title, setTitle] = useState("");
  const [account, setAccount] = useState("");
  const [labelId, setLabelId] = useState<string>("");
  const [password, setPassword] = useState("");
  const [totpInput, setTotpInput] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [clearTotpSecret, setClearTotpSecret] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showQrScanner, setShowQrScanner] = useState(false);
  const [nativeScanning, setNativeScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Advanced OTP parameter states
  const [showAdvancedOtp, setShowAdvancedOtp] = useState(false);
  const [otpType, setOtpType] = useState<OtpType>("totp");
  const [secretEncoding, setSecretEncoding] = useState<SecretEncoding>("base32");
  const [algorithm, setAlgorithm] = useState<OtpAlgorithm>("SHA1");
  const [digits, setDigits] = useState<number>(6);
  const [period, setPeriod] = useState<number>(30);
  const [counter, setCounter] = useState<number>(0);
  const [t0, setT0] = useState<number>(0);
  const [parsedHint, setParsedHint] = useState<string | null>(null);
  const [existingOtpMeta, setExistingOtpMeta] = useState<OtpMetaResponse | null>(null);

  // Google Authenticator migration batch import preview
  const [migrationEntries, setMigrationEntries] = useState<ParsedOtpEntry[]>([]);
  const [selectedMigrationIdx, setSelectedMigrationIdx] = useState<Set<number>>(new Set());

  // Reset form when dialog opens/closes or editing item changes
  useEffect(() => {
    if (isOpen) {
      if (editingItem) {
        setTitle(editingItem.title);
        setAccount(editingItem.account || "");
        setLabelId(editingItem.labelId || "");
      } else {
        setTitle("");
        setAccount("");
        setLabelId("");
      }
      setPassword("");
      setTotpInput("");
      setClearPassword(false);
      setClearTotpSecret(false);
      setShowPassword(false);
      setShowQrScanner(false);
      setShowAdvancedOtp(false);
      setOtpType("totp");
      setSecretEncoding("base32");
      setAlgorithm("SHA1");
      setDigits(6);
      setPeriod(30);
      setCounter(0);
      setT0(0);
      setParsedHint(null);
      setExistingOtpMeta(null);
      setMigrationEntries([]);
      setSelectedMigrationIdx(new Set());
      setError(null);
      setSaving(false);

      if (editingItem?.hasTotp) {
        getItemOtpMeta(editingItem.id)
          .then((meta) => {
            setExistingOtpMeta(meta);
            setOtpType(meta.otpType);
            setAlgorithm(meta.algorithm);
            setDigits(meta.digits);
            setPeriod(meta.period);
            setCounter(meta.counter);
            setT0(meta.t0);
          })
          .catch(() => {
            setExistingOtpMeta(null);
          });
      } else if (!editingItem && initialScannedPayload?.trim()) {
        const scanned = initialScannedPayload.trim();
        setTotpInput(scanned);
        if (isStructuredOtpInput(scanned)) {
          void applyParsedResult(scanned, true);
        }
      }
    }
  }, [isOpen, editingItem, initialScannedPayload]);

  // Suspend blur auto-lock while QR scanner / image picker is open
  useEffect(() => {
    onSuspendAutoLock?.(showQrScanner);
    return () => {
      if (showQrScanner) onSuspendAutoLock?.(false);
    };
  }, [showQrScanner, onSuspendAutoLock]);

  useAndroidBack(
    isOpen,
    () => {
      if (!saving) onClose();
    },
    BACK_PRIORITY.ADD_EDIT
  );

  const handleGeneratePassword = () => {
    const pw = generatePassword(20);
    setPassword(pw);
    setShowPassword(true);
    setClearPassword(false);
  };

  const applyParsedResult = async (rawValue: string, resetMetaBeforeFill = false) => {
    const trimmed = rawValue.trim();
    setError(null);
    setParsedHint(null);

    if (!trimmed) {
      setMigrationEntries([]);
      setSelectedMigrationIdx(new Set());
      return;
    }

    if (!isStructuredOtpInput(trimmed)) {
      setMigrationEntries([]);
      setSelectedMigrationIdx(new Set());
      return;
    }

    try {
      const res = await parseOtpauthUri(trimmed);
      if (!res.success) {
        // Keep the user's raw input intact and show a clear error instead of corrupting it
        setError(res.error || "Invalid OTP URI or JSON");
        setMigrationEntries([]);
        return;
      }

      // Google Authenticator batch migration with multiple entries
      if (res.migrationEntries && res.migrationEntries.length > 1) {
        setMigrationEntries(res.migrationEntries);
        setSelectedMigrationIdx(new Set(res.migrationEntries.map((_, i) => i)));
        setParsedHint(`${t("addEdit.migrationDetected")} (${res.migrationEntries.length})`);
        return;
      }

      setMigrationEntries([]);
      setSelectedMigrationIdx(new Set());

      if (res.secret) {
        // Store the clean Base32 secret in the input box & sync all advanced params
        setTotpInput(res.secret);
        setSecretEncoding("base32");
      }

      const detectedType = res.otpType ?? "totp";
      const detectedAlgo = res.algorithm ?? "SHA1";
      const detectedDigits = res.digits ?? (detectedType === "steam" ? 5 : 6);
      const detectedPeriod = res.period ?? 30;
      const detectedCounter = res.counter ?? 0;
      const detectedT0 = res.t0 ?? 0;

      setOtpType(detectedType);
      setAlgorithm(detectedAlgo);
      setDigits(detectedDigits);
      setPeriod(detectedPeriod);
      setCounter(detectedCounter);
      setT0(detectedT0);

      if (
        detectedType !== "totp" ||
        detectedAlgo !== "SHA1" ||
        detectedDigits !== 6 ||
        detectedPeriod !== 30 ||
        detectedT0 !== 0
      ) {
        setShowAdvancedOtp(true);
      }

      if (res.issuer) {
        setTitle((prev) => (resetMetaBeforeFill || !prev.trim() ? res.issuer! : prev));
      }
      if (res.accountName) {
        setAccount((prev) => (resetMetaBeforeFill || !prev.trim() ? res.accountName! : prev));
      }

      const summaryParts = [
        detectedType.toUpperCase(),
        detectedAlgo,
        `${detectedDigits}d`,
        detectedType === "hotp" ? `#${detectedCounter}` : `${detectedPeriod}s`,
      ];
      setParsedHint(`${t("addEdit.parsedBadge", "Parsed")}: ${summaryParts.join(" · ")}`);
    } catch (e: any) {
      setError(e?.toString() || "Failed to parse OTP input");
    }
  };

  const handleTotpInputChange = (val: string) => {
    setTotpInput(val);
    if (val) setClearTotpSecret(false);
    if (isStructuredOtpInput(val)) {
      void applyParsedResult(val);
    } else {
      setParsedHint(null);
      setMigrationEntries([]);
      setSelectedMigrationIdx(new Set());
      if (error) setError(null);
    }
  };

  const handleImportMigrationBatch = async () => {
    const selected = migrationEntries
      .filter((_, idx) => selectedMigrationIdx.has(idx))
      .map((entry) => ({
        title: entry.issuer || entry.accountName || "Imported Account",
        account: entry.accountName ?? null,
        otpUri: entry.uri,
        labelId: labelId || null,
      }));

    if (selected.length === 0) {
      setError("Please select at least one account to import");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const summary = await importMigrationEntries(selected, true);
      const msg =
        summary.skippedDuplicates > 0
          ? `${summary.imported} imported, ${summary.skippedDuplicates} duplicate(s) skipped`
          : `${summary.imported} ${t("exportImport.importSuccess")}`;
      onSaved(msg);
      onClose();
    } catch (e: any) {
      setError(e?.toString() || "Batch migration import failed");
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    if (migrationEntries.length > 1) {
      await handleImportMigrationBatch();
      return;
    }

    if (!title.trim()) {
      setError(t("addEdit.titleRequired"));
      return;
    }

    if (!isEditing && !password.trim() && !totpInput.trim()) {
      setError(t("addEdit.credentialRequired"));
      return;
    }

    setSaving(true);
    setError(null);

    const payload: ItemPayload = {
      title: title.trim(),
      account: account.trim() || null,
      labelId: labelId || null,
    };

    try {
      let resolvedTotpUri: string | null | undefined = undefined;
      const trimmedOtp = totpInput.trim();

      if (trimmedOtp) {
        if (isStructuredOtpInput(trimmedOtp)) {
          const parsed = await parseOtpauthUri(trimmedOtp);
          if (!parsed.success || !parsed.normalizedUri) {
            setError(parsed.error || "Invalid OTP URI or JSON");
            setSaving(false);
            return;
          }
          resolvedTotpUri = parsed.normalizedUri;
        } else {
          // Validate & construct normalized URI using the selected encoding & advanced params
          resolvedTotpUri = await buildOtpUri({
            otpType,
            secret: trimmedOtp,
            encoding: secretEncoding,
            algorithm: otpType === "steam" ? "SHA1" : algorithm,
            digits: otpType === "steam" ? 5 : digits,
            period: otpType === "hotp" ? 30 : period,
            counter: otpType === "hotp" ? counter : 0,
            t0: otpType === "hotp" ? 0 : t0,
            issuer: title.trim() || null,
            accountName: account.trim() || null,
          });
        }
      }

      if (isEditing) {
        if (password) {
          payload.password = password;
        } else if (clearPassword) {
          payload.password = null;
        }

        if (resolvedTotpUri) {
          payload.totpSecret = resolvedTotpUri;
        } else if (clearTotpSecret) {
          payload.totpSecret = null;
        }
      } else {
        payload.password = password || null;
        payload.totpSecret = resolvedTotpUri ?? null;
      }

      if (isEditing) {
        await updateItem(editingItem.id, payload);
      } else {
        await addItem(payload);
      }
      onSaved();
      onClose();
    } catch (e: any) {
      setError(e?.toString() || "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && (title.trim() || migrationEntries.length > 1)) {
      handleSave();
    }
    if (e.key === "Escape") {
      onClose();
    }
  };

  const handleOtpTypeChange = (nextType: OtpType) => {
    setOtpType(nextType);
    if (nextType === "steam") {
      setAlgorithm("SHA1");
      setDigits(5);
      setPeriod(30);
    } else if (digits === 5 && otpType === "steam") {
      setDigits(6);
    }
  };

  const toggleMigrationSelection = (idx: number) => {
    setSelectedMigrationIdx((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <>
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: nativeScanning ? 0 : 1 }}
              exit={{ opacity: 0 }}
              onClick={onClose}
              className={`absolute inset-0 z-50 bg-black/50 backdrop-blur-sm ${
                nativeScanning ? "pointer-events-none" : ""
              }`}
            />

            {/* Dialog (Bottom Sheet Style) */}
            <motion.div
              initial={{ y: "100%", opacity: 0 }}
              animate={{ y: 0, opacity: nativeScanning ? 0 : 1 }}
              exit={{ y: "100%", opacity: 0 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className={`absolute bottom-0 left-0 right-0 z-50 h-[90vh] glass-strong
                         rounded-t-3xl border-t border-x border-border-subtle shadow-2xl
                         flex flex-col overflow-hidden ${
                           nativeScanning ? "pointer-events-none" : ""
                         }`}
              onKeyDown={handleKeyDown}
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
                <h2 className="text-[17px] font-semibold text-primary mt-1">
                  {isEditing ? t("addEdit.editTitle") : t("addEdit.addTitle")}
                </h2>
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

              {/* Form */}
              <div className="flex-1 overflow-y-auto px-6 py-6 space-y-5">
                {/* Google Authenticator Migration Batch Preview */}
                {migrationEntries.length > 1 && (
                  <div className="rounded-2xl glass-surface border border-white/10 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-primary/80" />
                        <span className="text-xs font-semibold text-primary">
                          {t("addEdit.migrationDetected")} ({selectedMigrationIdx.size}/{migrationEntries.length})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setMigrationEntries([]);
                          setSelectedMigrationIdx(new Set());
                          setTotpInput("");
                          setParsedHint(null);
                        }}
                        className="text-[11px] text-muted-dark hover:text-primary cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                    <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                      {migrationEntries.map((entry, idx) => {
                        const checked = selectedMigrationIdx.has(idx);
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => toggleMigrationSelection(idx)}
                            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-left border transition-colors cursor-pointer ${
                              checked
                                ? "bg-white/[0.07] border-white/15"
                                : "bg-surface-sunken border-white/5 opacity-60"
                            }`}
                          >
                            <span
                              className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                                checked
                                  ? "bg-primary text-background border-primary"
                                  : "border-white/20"
                              }`}
                            >
                              {checked && <Check className="w-3 h-3" strokeWidth={2.5} />}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium text-primary truncate">
                                {entry.issuer || entry.accountName || "Account"}
                              </p>
                              <p className="text-[10px] text-muted-dark truncate">
                                {entry.accountName || "No account"} · {entry.otpType.toUpperCase()} · {entry.algorithm} · {entry.digits}d
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Title */}
                <FieldGroup label={t("addEdit.titleLabel")}>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={t("addEdit.titlePlaceholder")}
                    autoFocus
                    className="w-full px-4 py-3.5 text-[15px]
                               glass-surface rounded-xl border border-border-subtle shadow-inner
                               text-primary placeholder:text-muted/60
                               focus:border-border transition-all duration-200 outline-none"
                  />
                </FieldGroup>

                {/* Account */}
                <FieldGroup label={t("addEdit.accountLabel")}>
                  <input
                    type="text"
                    value={account}
                    onChange={(e) => setAccount(e.target.value)}
                    placeholder={t("addEdit.accountPlaceholder")}
                    className="w-full px-4 py-3.5 text-[15px]
                               glass-surface rounded-xl border border-border-subtle shadow-inner
                               text-primary placeholder:text-muted/60
                               focus:border-border transition-all duration-200 outline-none"
                  />
                </FieldGroup>

                {/* Label Selector */}
                <FieldGroup label={t("addEdit.labelLabel")}>
                  <div className="flex gap-2">
                    <select
                      value={labelId}
                      onChange={(e) => setLabelId(e.target.value)}
                      className="w-full px-4 py-3.5 text-[15px] appearance-none
                                 glass-surface rounded-xl border border-border-subtle shadow-inner
                                 text-primary bg-transparent
                                 focus:border-border transition-all duration-200 outline-none cursor-pointer"
                    >
                      <option value="" className="bg-background text-muted">
                        {t("addEdit.noLabel")}
                      </option>
                      {labels.map((lbl) => (
                        <option key={lbl.id} value={lbl.id} className="bg-background text-primary">
                          {lbl.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={onManageLabels}
                      className="w-[52px] h-[52px] rounded-xl flex items-center justify-center
                                 glass-surface border-white/10 shadow-[0_2px_10px_rgba(0,0,0,0.2)]
                                 hover:bg-white/[0.08] active:scale-95 transition-all duration-200 cursor-pointer shrink-0"
                      title={t("labels.manageTitle", "Manage Labels")}
                    >
                      <div className="w-5 h-5 opacity-70">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.707 8.707a2 2 0 0 0 2.828 0l7.293-7.293a2 2 0 0 0 0-2.828z" />
                          <circle cx="7.5" cy="7.5" r=".5" fill="currentColor" />
                        </svg>
                      </div>
                    </button>
                  </div>
                </FieldGroup>

                {/* Password */}
                <FieldGroup label={t("addEdit.passwordLabel")}>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showPassword ? "text" : "password"}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (e.target.value) setClearPassword(false);
                        }}
                        placeholder={isEditing ? t("addEdit.keepCurrentPlaceholder") : t("addEdit.passwordPlaceholder")}
                        className="w-full px-4 py-3.5 pr-12 text-[15px] font-mono
                                   glass-surface rounded-xl border border-border-subtle shadow-inner
                                   text-primary placeholder:text-muted/60
                                   focus:border-border transition-all duration-200 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-2 top-1/2 -translate-y-1/2
                                   w-9 h-9 flex items-center justify-center rounded-lg
                                   hover:bg-white/[0.08] cursor-pointer transition-colors"
                        title={showPassword ? "Hide password" : "Show password"}
                      >
                        {showPassword ? (
                          <EyeOff className="w-3.5 h-3.5 text-muted" strokeWidth={1.5} />
                        ) : (
                          <Eye className="w-3.5 h-3.5 text-muted" strokeWidth={1.5} />
                        )}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleGeneratePassword}
                      className="w-[52px] h-[52px] rounded-xl flex items-center justify-center
                                 glass-surface border-white/10 shadow-[0_2px_10px_rgba(0,0,0,0.2)]
                                 hover:bg-white/[0.08] active:scale-95 transition-all duration-200 cursor-pointer"
                      title="Generate strong password"
                    >
                      <RefreshCw className="w-4 h-4 text-muted" strokeWidth={1.5} />
                    </button>
                  </div>
                  {password && (
                    <div className="mt-2">
                      <div className="flex gap-1 h-1">
                        {[0, 1, 2, 3].map((i) => {
                          const strength = evaluatePasswordStrength(password);
                          return (
                            <div
                              key={i}
                              className={`flex-1 rounded-full transition-all duration-300 ${
                                i <= strength.score - 1
                                  ? strength.bgClass
                                  : "bg-white/[0.06]"
                              }`}
                            />
                          );
                        })}
                      </div>
                      <p
                        className={`text-[10px] mt-1 transition-colors duration-200 ${evaluatePasswordStrength(password).textClass}`}
                      >
                        {evaluatePasswordStrength(password).label}
                      </p>
                    </div>
                  )}
                  {isEditing && editingItem?.hasPassword && (
                    <label className="mt-2 flex items-center gap-2 text-[11px] text-muted-dark">
                      <input
                        type="checkbox"
                        checked={clearPassword}
                        onChange={(e) => {
                          setClearPassword(e.target.checked);
                          if (e.target.checked) setPassword("");
                        }}
                        className="h-3.5 w-3.5 accent-primary"
                      />
                      {t("addEdit.clearPassword")}
                    </label>
                  )}
                </FieldGroup>

                {/* OTP Secret & Advanced Parameters */}
                <FieldGroup label={t("addEdit.totpLabel")}>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={totpInput}
                      onChange={(e) => handleTotpInputChange(e.target.value)}
                      placeholder={isEditing ? t("addEdit.keepCurrentPlaceholder") : t("addEdit.totpPlaceholder")}
                      className="w-full px-4 py-3.5 text-[14px] font-mono
                                 glass-surface rounded-xl border border-border-subtle shadow-inner text-primary
                                 placeholder:text-muted/60
                                 focus:border-border transition-all duration-200 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowQrScanner(true)}
                      className="w-[52px] h-[52px] rounded-xl flex items-center justify-center
                                 glass-surface border-white/10 shadow-[0_2px_10px_rgba(0,0,0,0.2)]
                                 hover:bg-white/[0.08] active:scale-95 transition-all duration-200 cursor-pointer shrink-0"
                      title={t("addEdit.scanQr")}
                    >
                      <QrCode className="w-4 h-4 text-muted" strokeWidth={1.5} />
                    </button>
                  </div>

                  {parsedHint && (
                    <p className="text-[11px] text-success-text mt-1.5 font-mono">{parsedHint}</p>
                  )}

                  {isEditing && existingOtpMeta && !totpInput && !clearTotpSecret && (
                    <p className="text-[11px] text-muted mt-1.5 font-mono">
                      {t("addEdit.currentConfig")}: {existingOtpMeta.otpType.toUpperCase()} ·{" "}
                      {existingOtpMeta.algorithm} · {existingOtpMeta.digits}d ·{" "}
                      {existingOtpMeta.otpType === "hotp"
                        ? `#${existingOtpMeta.counter}`
                        : `${existingOtpMeta.period}s`}
                    </p>
                  )}

                  <p className="text-[10px] text-muted-dark mt-1 leading-relaxed">
                    {t("addEdit.totpHint")}
                  </p>

                  {/* Collapsible Advanced OTP Settings */}
                  <button
                    type="button"
                    onClick={() => setShowAdvancedOtp(!showAdvancedOtp)}
                    className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-muted hover:text-primary transition-colors cursor-pointer"
                  >
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-200 ${
                        showAdvancedOtp ? "rotate-180" : ""
                      }`}
                    />
                    {t("addEdit.advancedOtp", "Advanced OTP Settings")}
                  </button>

                  <AnimatePresence>
                    {showAdvancedOtp && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        className="overflow-hidden"
                      >
                        <div className="mt-2 p-3.5 rounded-xl bg-surface-sunken border border-border-subtle space-y-3">
                          {/* Row 1: Type + Secret Encoding */}
                          <div className="grid grid-cols-2 gap-2.5">
                            <div className="space-y-1">
                              <label className="text-[10px] text-muted-dark uppercase">
                                {t("addEdit.otpType", "Type")}
                              </label>
                              <select
                                value={otpType}
                                onChange={(e) => handleOtpTypeChange(e.target.value as OtpType)}
                                className="w-full px-2.5 py-2 text-xs rounded-lg bg-background/70 border border-border-subtle text-primary outline-none"
                              >
                                <option value="totp">TOTP</option>
                                <option value="hotp">HOTP</option>
                                <option value="steam">Steam Guard</option>
                              </select>
                            </div>
                            <div className="space-y-1">
                              <label className="text-[10px] text-muted-dark uppercase">
                                {t("addEdit.secretEncoding", "Encoding")}
                              </label>
                              <select
                                value={secretEncoding}
                                onChange={(e) => setSecretEncoding(e.target.value as SecretEncoding)}
                                className="w-full px-2.5 py-2 text-xs rounded-lg bg-background/70 border border-border-subtle text-primary outline-none"
                              >
                                <option value="base32">Base32</option>
                                <option value="hex">Hex (Battle.net)</option>
                                <option value="base64">Base64 (Steam)</option>
                                <option value="raw">UTF-8 Text</option>
                              </select>
                            </div>
                          </div>

                          {/* Row 2: Algorithm + Digits */}
                          {otpType !== "steam" && (
                            <div className="grid grid-cols-2 gap-2.5">
                              <div className="space-y-1">
                                <label className="text-[10px] text-muted-dark uppercase">
                                  {t("addEdit.algorithm", "Algorithm")}
                                </label>
                                <select
                                  value={algorithm}
                                  onChange={(e) => setAlgorithm(e.target.value as OtpAlgorithm)}
                                  className="w-full px-2.5 py-2 text-xs rounded-lg bg-background/70 border border-border-subtle text-primary outline-none"
                                >
                                  <option value="SHA1">SHA-1</option>
                                  <option value="SHA256">SHA-256</option>
                                  <option value="SHA512">SHA-512</option>
                                  <option value="MD5">MD5 (Legacy)</option>
                                </select>
                              </div>
                              <div className="space-y-1">
                                <label className="text-[10px] text-muted-dark uppercase">
                                  {t("addEdit.digits", "Digits")}
                                </label>
                                <select
                                  value={digits}
                                  onChange={(e) => setDigits(parseInt(e.target.value, 10))}
                                  className="w-full px-2.5 py-2 text-xs rounded-lg bg-background/70 border border-border-subtle text-primary outline-none"
                                >
                                  {[4, 5, 6, 7, 8, 9, 10].map((d) => (
                                    <option key={d} value={d}>
                                      {d}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>
                          )}

                          {/* Row 3: Period + t0 OR Counter */}
                          {otpType === "hotp" ? (
                            <div className="space-y-1">
                              <label className="text-[10px] text-muted-dark uppercase">
                                {t("addEdit.counter", "Counter")}
                              </label>
                              <input
                                type="number"
                                min={0}
                                value={counter}
                                onChange={(e) => setCounter(Math.max(0, parseInt(e.target.value, 10) || 0))}
                                className="w-full px-2.5 py-2 text-xs font-mono rounded-lg bg-background/70 border border-border-subtle text-primary outline-none"
                              />
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 gap-2.5">
                              <div className="space-y-1">
                                <label className="text-[10px] text-muted-dark uppercase">
                                  {t("addEdit.period", "Period (s)")}
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  max={86400}
                                  value={period}
                                  onChange={(e) => setPeriod(Math.max(1, parseInt(e.target.value, 10) || 30))}
                                  className="w-full px-2.5 py-2 text-xs font-mono rounded-lg bg-background/70 border border-border-subtle text-primary outline-none"
                                />
                              </div>
                              <div className="space-y-1">
                                <label className="text-[10px] text-muted-dark uppercase">
                                  {t("addEdit.t0", "Start Epoch (t0)")}
                                </label>
                                <input
                                  type="number"
                                  value={t0}
                                  onChange={(e) => setT0(parseInt(e.target.value, 10) || 0)}
                                  className="w-full px-2.5 py-2 text-xs font-mono rounded-lg bg-background/70 border border-border-subtle text-primary outline-none"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {isEditing && editingItem?.hasTotp && (
                    <label className="mt-2 flex items-center gap-2 text-[11px] text-muted-dark">
                      <input
                        type="checkbox"
                        checked={clearTotpSecret}
                        onChange={(e) => {
                          setClearTotpSecret(e.target.checked);
                          if (e.target.checked) {
                            setTotpInput("");
                            setParsedHint(null);
                          }
                        }}
                        className="h-3.5 w-3.5 accent-primary"
                      />
                      {t("addEdit.clearTotp")}
                    </label>
                  )}
                </FieldGroup>

                {/* Error */}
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
              <div className="px-6 py-5 pb-safe border-t border-border-subtle flex gap-3 shrink-0 bg-background/50 backdrop-blur-md">
                <button
                  onClick={onClose}
                  className="flex-1 py-3 rounded-xl text-sm font-medium text-muted-dark
                             bg-white/[0.03] hover:bg-white/[0.06] border border-border-subtle
                             transition-colors duration-200 cursor-pointer"
                >
                  {t("addEdit.cancel")}
                </button>
                <button
                  onClick={handleSave}
                  disabled={
                    saving ||
                    (migrationEntries.length > 1
                      ? selectedMigrationIdx.size === 0
                      : !title.trim())
                  }
                  className="flex-1 py-3 rounded-xl text-sm font-semibold text-background
                             bg-primary/90 hover:bg-primary
                             shadow-[0_0_15px_rgba(255,255,255,0.15)]
                             transition-all duration-200 cursor-pointer
                             disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {saving
                    ? "..."
                    : migrationEntries.length > 1
                    ? `${t("addEdit.migrationImportBtn")} (${selectedMigrationIdx.size})`
                    : t("addEdit.save")}
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* QR Scanner Overlay must be OUTSIDE the main AnimatePresence to prevent unmount crashing */}
      <QrScannerDialog
        isOpen={showQrScanner}
        onClose={() => setShowQrScanner(false)}
        onScanSuccess={handleTotpInputChange}
        onNativeScanningChange={(active) => {
          setNativeScanning(active);
          onNativeScanningChange?.(active);
        }}
      />
    </>
  );
}

function FieldGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <label className="text-[11px] font-semibold text-primary/70 uppercase tracking-[0.1em] ml-1">
        {label}
      </label>
      {children}
    </div>
  );
}
