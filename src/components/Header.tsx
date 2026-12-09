import type { RefObject } from "react";
import { Search, Plus, Settings, Lock, X, Tag, QrCode } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useTheme } from "../hooks/useTheme";
import { usePlatform } from "../hooks/usePlatform";
import type { Label } from "../types";

interface HeaderProps {
  searchQuery: string;
  onSearchChange: (query: string) => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  labels: Label[];
  selectedLabelId: string | null;
  onSelectLabel: (labelId: string | null) => void;
  onManageLabels: () => void;
  onAddNew: () => void;
  onQuickScan?: () => void;
  onOpenSettings: () => void;
  onManualLock: () => void;
}

export function Header({
  searchQuery,
  onSearchChange,
  searchInputRef,
  labels,
  selectedLabelId,
  onSelectLabel,
  onManageLabels,
  onAddNew,
  onQuickScan,
  onOpenSettings,
  onManualLock,
}: HeaderProps) {
  const { t } = useTranslation();
  const { actualTheme } = useTheme();
  const platform = usePlatform();

  const searchPlaceholder = platform.isMobile
    ? t("app.searchPlaceholderMobile")
    : platform.os === "macos"
    ? t("app.searchPlaceholderMac")
    : t("app.searchPlaceholder");

  return (
    <div className="flex flex-col gap-2.5 px-4 py-3 glass-surface border-b border-border-subtle shrink-0 z-10 sticky top-0 shadow-sm transition-colors">
      {/* Top Bar: Title + Actions */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 shrink-0 overflow-hidden flex items-center justify-center">
            <img
              src={actualTheme === "dark" ? "/MPAW.png" : "/MPA.png"}
              alt="Logo"
              className="w-full h-full object-contain drop-shadow-sm transition-opacity"
            />
          </div>
          <h1 className="text-lg font-semibold tracking-tight text-primary">
            {t("app.title")}
          </h1>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={onManualLock}
            className="w-9 h-9 rounded-full flex items-center justify-center
                       bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/20 active:scale-95 transition-all duration-200 cursor-pointer"
            title={t("app.lockVault")}
            aria-label={t("app.lockVault")}
          >
            <Lock className="w-4.5 h-4.5 text-primary/80" strokeWidth={1.5} />
          </button>
          {platform.isMobile && onQuickScan && (
            <button
              onClick={onQuickScan}
              className="w-9 h-9 rounded-full flex items-center justify-center
                         bg-primary text-background shadow-sm
                         hover:opacity-90 active:scale-95 transition-all duration-200 cursor-pointer"
              title={t("addEdit.scanQr")}
              aria-label={t("addEdit.scanQr")}
            >
              <QrCode className="w-4.5 h-4.5" strokeWidth={2} />
            </button>
          )}
          <button
            onClick={onAddNew}
            className="w-9 h-9 rounded-full flex items-center justify-center
                       bg-black/5 dark:bg-white/10 border border-border-subtle shadow-sm
                       hover:bg-black/10 dark:hover:bg-white/20 active:scale-95 transition-all duration-200 cursor-pointer"
            title={t("app.addNewItem")}
            aria-label={t("app.addNewItem")}
          >
            <Plus className="w-5 h-5 text-primary" strokeWidth={2} />
          </button>
          <button
            onClick={onOpenSettings}
            className="w-9 h-9 rounded-full flex items-center justify-center
                       bg-transparent hover:bg-black/5 dark:hover:bg-white/10
                       transition-all duration-200 cursor-pointer"
            title={t("app.settings")}
            aria-label={t("app.settings")}
          >
            <Settings className="w-4.5 h-4.5 text-primary/80" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {/* Search Bar */}
      <div className="flex items-center w-full h-10 px-3 rounded-xl bg-surface-sunken border border-border-subtle shadow-inner focus-within:border-border focus-within:bg-surface transition-all duration-200 group">
        <Search
          className="w-4 h-4 text-muted group-focus-within:text-primary transition-colors shrink-0"
          strokeWidth={2}
        />
        <input
          ref={searchInputRef}
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              if (searchQuery) {
                e.stopPropagation();
                onSearchChange("");
              } else {
                e.currentTarget.blur();
              }
            }
          }}
          placeholder={searchPlaceholder}
          className="flex-1 h-full bg-transparent outline-none pl-2.5 pr-1 text-[14px]
                     text-primary placeholder:text-muted/70 border-none shadow-none focus:shadow-none"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => {
              onSearchChange("");
              searchInputRef?.current?.focus();
            }}
            className="w-6 h-6 rounded-md flex items-center justify-center text-muted hover:text-primary hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            title={t("app.clearSearch")}
            aria-label={t("app.clearSearch")}
          >
            <X className="w-3.5 h-3.5" strokeWidth={2} />
          </button>
        )}
      </div>

      {/* Horizontal Label Filter Chips */}
      {labels.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          <button
            type="button"
            onClick={() => onSelectLabel(null)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap transition-all cursor-pointer shrink-0 border ${
              selectedLabelId === null
                ? "bg-primary text-background border-primary shadow-sm"
                : "bg-surface-sunken text-muted border-border-subtle hover:text-primary hover:bg-black/5 dark:hover:bg-white/10"
            }`}
          >
            {t("labels.all")}
          </button>
          {labels.map((lbl) => {
            const active = selectedLabelId === lbl.id;
            return (
              <button
                key={lbl.id}
                type="button"
                onClick={() => onSelectLabel(active ? null : lbl.id)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap transition-all cursor-pointer shrink-0 border ${
                  active
                    ? "bg-primary text-background border-primary shadow-sm"
                    : "bg-surface-sunken text-muted border-border-subtle hover:text-primary hover:bg-black/5 dark:hover:bg-white/10"
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: lbl.color }}
                />
                {lbl.name}
              </button>
            );
          })}
          <button
            type="button"
            onClick={onManageLabels}
            className="w-6 h-6 rounded-lg flex items-center justify-center text-muted hover:text-primary hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0 ml-0.5"
            title={t("labels.manageTitle")}
            aria-label={t("labels.manageTitle")}
          >
            <Tag className="w-3 h-3" strokeWidth={2} />
          </button>
        </div>
      )}
    </div>
  );
}
