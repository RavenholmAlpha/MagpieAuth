import { motion, AnimatePresence } from "framer-motion";
import { Key, Clock, SearchX, Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  cn,
  getInitial,
  stringToColorClass,
  copyToClipboard,
  copySensitiveToClipboard,
} from "../lib/utils";
import { getPasswordPlaintext, getTotpCode } from "../lib/tauri-api";
import { getStoredTimeOffsetSecs } from "../lib/otp";
import { useState } from "react";
import type { VaultItemBase } from "../types";

interface VaultListProps {
  items: VaultItemBase[];
  selectedId: string | null;
  hasActiveFilter: boolean;
  onClearFilters: () => void;
  onSelect: (item: VaultItemBase) => void;
  onToast: (message: string) => void;
}

export function VaultList({
  items,
  selectedId,
  hasActiveFilter,
  onClearFilters,
  onSelect,
  onToast,
}: VaultListProps) {
  return (
    <div className="flex-1 overflow-y-auto px-4 py-2">
      {items.length === 0 ? (
        hasActiveFilter ? (
          <NoResultsState onClearFilters={onClearFilters} />
        ) : (
          <EmptyState />
        )
      ) : (
        <div className="space-y-1">
          <AnimatePresence>
            {items.map((item, index) => (
              <motion.div
                key={item.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ delay: Math.min(index * 0.02, 0.2), duration: 0.18 }}
              >
                <VaultItem
                  item={item}
                  isSelected={selectedId === item.id}
                  onSelect={() => onSelect(item)}
                  onToast={onToast}
                />
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

function VaultItem({
  item,
  isSelected,
  onSelect,
  onToast,
}: {
  item: VaultItemBase;
  isSelected: boolean;
  onSelect: () => void;
  onToast: (message: string) => void;
}) {
  const { t } = useTranslation();
  const [copiedPw, setCopiedPw] = useState(false);
  const [copiedOtp, setCopiedOtp] = useState(false);

  const handleCopyPassword = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const result = await getPasswordPlaintext(item.id);
      if (result.success && result.plaintext) {
        const { copied, clearInSecs } = await copySensitiveToClipboard(result.plaintext);
        if (copied) {
          setCopiedPw(true);
          setTimeout(() => setCopiedPw(false), 1500);
          onToast(
            clearInSecs > 0
              ? t("toast.passwordCopiedAutoClear", { seconds: clearInSecs })
              : t("toast.passwordCopied")
          );
        } else {
          onToast(t("toast.copyFailed"));
        }
      } else {
        onToast(result.error || t("toast.copyFailed"));
      }
    } catch (err: any) {
      onToast(err?.toString() || t("toast.copyFailed"));
    }
  };

  const handleCopyOtp = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const result = await getTotpCode(item.id, getStoredTimeOffsetSecs());
      if (result.success && result.code) {
        const ok = await copyToClipboard(result.code);
        if (ok) {
          setCopiedOtp(true);
          setTimeout(() => setCopiedOtp(false), 1500);
          onToast(t("toast.otpCopied"));
        } else {
          onToast(t("toast.copyFailed"));
        }
      } else {
        onToast(result.error || t("detailDrawer.otpError"));
      }
    } catch (err: any) {
      onToast(err?.toString() || t("detailDrawer.otpError"));
    }
  };

  return (
    <motion.div
      whileTap={{ scale: 0.985 }}
      onClick={onSelect}
      className={cn(
        "group flex items-center gap-3.5 px-3.5 py-3 mb-2 rounded-2xl cursor-pointer transition-all duration-200",
        "glass-surface hover:bg-black/5 dark:hover:bg-white/[0.06] shadow-[0_2px_10px_rgba(0,0,0,0.04)] dark:shadow-[0_2px_10px_rgba(0,0,0,0.12)]",
        isSelected &&
          "bg-black/5 dark:bg-white/[0.08] border-border dark:border-white/20 shadow-[0_4px_16px_rgba(0,0,0,0.08)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.3)] ring-1 ring-black/10 dark:ring-white/15"
      )}
    >
      {/* Avatar */}
      <div
        className={cn(
          "w-11 h-11 rounded-[14px] flex items-center justify-center text-[17px] font-semibold shrink-0 shadow-inner",
          !item.labelColor && stringToColorClass(item.title)
        )}
        style={
          item.labelColor
            ? { color: item.labelColor, backgroundColor: `${item.labelColor}1F` }
            : undefined
        }
      >
        {getInitial(item.title)}
      </div>

      {/* Info */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <p className="text-[15px] font-medium text-primary truncate tracking-tight">
            {item.title}
          </p>
          {item.labelName && (
            <span
              className="px-1.5 py-0.5 rounded-md text-[10px] font-medium shrink-0 max-w-[84px] truncate border"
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
        <p className="text-[12.5px] text-muted truncate mt-0.5 font-light">
          {item.account || t("detailDrawer.noAccount")}
        </p>
      </div>

      {/* Quick Actions: 1-click Copy OTP & 1-click Copy Password */}
      <div className="flex items-center gap-1.5 shrink-0">
        {item.hasTotp && (
          <button
            type="button"
            onClick={handleCopyOtp}
            className="h-8 px-2 rounded-lg flex items-center justify-center gap-1
                       bg-surface-sunken hover:bg-black/10 dark:hover:bg-white/15
                       border border-border-subtle transition-all duration-150 cursor-pointer text-muted hover:text-primary"
            title={t("vaultList.copyOtp")}
            aria-label={t("vaultList.copyOtp")}
          >
            {copiedOtp ? (
              <Check className="w-3.5 h-3.5 text-success-text" strokeWidth={2.5} />
            ) : (
              <Clock className="w-3.5 h-3.5" strokeWidth={1.8} />
            )}
            <span className="text-[10px] font-medium">OTP</span>
          </button>
        )}
        {item.hasPassword && (
          <button
            type="button"
            onClick={handleCopyPassword}
            className="w-8 h-8 rounded-lg flex items-center justify-center
                       bg-surface-sunken hover:bg-black/10 dark:hover:bg-white/15
                       border border-border-subtle transition-all duration-150 cursor-pointer text-muted hover:text-primary"
            title={t("vaultList.copyPassword")}
            aria-label={t("vaultList.copyPassword")}
          >
            {copiedPw ? (
              <Check className="w-3.5 h-3.5 text-success-text" strokeWidth={2.5} />
            ) : (
              <Key className="w-3.5 h-3.5" strokeWidth={1.8} />
            )}
          </button>
        )}
      </div>
    </motion.div>
  );
}

function NoResultsState({ onClearFilters }: { onClearFilters: () => void }) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col items-center justify-center h-full px-6 text-center py-12">
      <div className="w-16 h-16 rounded-2xl glass-surface flex items-center justify-center mb-4 border border-border-subtle">
        <SearchX className="w-7 h-7 text-muted" strokeWidth={1.5} />
      </div>
      <p className="text-[15px] font-medium text-primary">{t("vaultList.noResults")}</p>
      <p className="text-[12.5px] text-muted mt-1.5 leading-relaxed">
        {t("vaultList.clearSearch")}
      </p>
      <button
        type="button"
        onClick={onClearFilters}
        className="mt-4 px-4 py-2 rounded-xl text-xs font-medium bg-surface-sunken hover:bg-black/10 dark:hover:bg-white/10 border border-border text-primary transition-colors cursor-pointer"
      >
        {t("vaultList.resetFilters")}
      </button>
    </div>
  );
}

function EmptyState() {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col items-center justify-center h-full opacity-75 px-6 text-center">
      <div className="w-20 h-20 rounded-3xl glass-surface flex items-center justify-center mb-6 shadow-[0_4px_20px_rgba(0,0,0,0.1)]">
        <Key className="w-8 h-8 text-primary/40" strokeWidth={1.5} />
      </div>
      <p className="text-[15px] font-medium text-primary">{t("vaultList.empty")}</p>
      <p className="text-[13px] text-muted mt-2 leading-relaxed">
        {t("vaultList.clickAdd")}
      </p>
    </div>
  );
}
