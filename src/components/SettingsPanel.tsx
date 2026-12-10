import { motion, AnimatePresence } from "framer-motion";
import { X, ChevronLeft, Download, Upload, Shield, Clock, Globe, Sun, Moon, Monitor, Tag, ClipboardCheck, EyeOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useTheme } from "../hooks/useTheme";
import { usePlatform } from "../hooks/usePlatform";
import { useAndroidBack, BACK_PRIORITY } from "../hooks/useAndroidBack";
import type { LockMode } from "../App";

interface SettingsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  onExport: () => void;
  onImport: () => void;
  lockMode: LockMode;
  onLockModeChange: (mode: LockMode) => void;
  lockTimeoutMs: number;
  onLockTimeoutChange: (ms: number) => void;
  onOpenPatternSetup: () => void;
  globalShortcut: string;
  onGlobalShortcutChange: (shortcut: string) => void;
  closeBehavior: "close" | "tray" | "ask";
  onCloseBehaviorChange: (behavior: "close" | "tray" | "ask") => void;
  timeOffsetSecs: number;
  onTimeOffsetChange: (secs: number) => void;
  clipboardClearSecs: number;
  onClipboardClearSecsChange: (secs: number) => void;
  screenSecurityEnabled: boolean;
  onScreenSecurityChange: (enabled: boolean) => void;
  onManageLabels: () => void;
}

const activeSegmentClass =
  "bg-surface text-primary shadow-sm border border-border-subtle dark:bg-white/15 dark:border-white/10";
const idleSegmentClass =
  "text-muted hover:text-primary hover:bg-black/5 dark:hover:bg-white/5 border border-transparent";

export function SettingsPanel({
  isOpen,
  onClose,
  onExport,
  onImport,
  lockMode,
  onLockModeChange,
  lockTimeoutMs,
  onLockTimeoutChange,
  onOpenPatternSetup,
  globalShortcut,
  onGlobalShortcutChange,
  closeBehavior,
  onCloseBehaviorChange,
  timeOffsetSecs,
  onTimeOffsetChange,
  clipboardClearSecs,
  onClipboardClearSecsChange,
  screenSecurityEnabled,
  onScreenSecurityChange,
  onManageLabels,
}: SettingsPanelProps) {
  const { t, i18n } = useTranslation();
  const { theme, setTheme } = useTheme();
  const platform = usePlatform();

  useAndroidBack(isOpen, onClose, BACK_PRIORITY.SETTINGS);

  const handleLanguageChange = (lang: string) => {
    i18n.changeLanguage(lang);
    localStorage.setItem("magpie_language", lang);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="absolute inset-0 z-40 bg-black/30 dark:bg-black/45 backdrop-blur-sm"
          />

          {/* Panel (Bottom Sheet) */}
          <motion.div
            initial={{ y: "100%", opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: "100%", opacity: 0 }}
            transition={{ type: "spring", damping: 25, stiffness: 300 }}
            className="absolute bottom-0 left-0 right-0 z-50 h-[82vh] glass-strong rounded-t-3xl
                       border-t border-x border-border-subtle flex flex-col overflow-hidden shadow-2xl"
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
              <h2 className="text-[17px] font-semibold text-primary mt-1">{t("settings.title")}</h2>
              {!platform.isMobile && (
                <button
                  onClick={onClose}
                  className="absolute right-6 top-1/2 -translate-y-1/2 mt-1 w-8 h-8 rounded-full flex items-center justify-center bg-black/5 dark:bg-white/[0.06] hover:bg-black/10 dark:hover:bg-white/[0.12] transition-colors duration-200 cursor-pointer shrink-0"
                  title="Close settings"
                  aria-label="Close settings"
                >
                  <X className="w-4 h-4 text-muted" strokeWidth={2} />
                </button>
              )}
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto px-6 py-6 pb-safe space-y-6">
              {/* Language */}
              <section>
                <h3 className="text-[11px] font-semibold text-primary/70 uppercase tracking-[0.1em] ml-1 mb-3">
                  {t("settings.language")}
                </h3>
                <div className="rounded-2xl glass-surface border border-border-subtle shadow-inner p-4 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2">
                    <Globe className="w-4 h-4 text-muted" strokeWidth={1.5} />
                    <span className="text-xs text-primary/85">{t("settings.chooseLanguage")}</span>
                  </div>
                  <div className="flex bg-surface-sunken p-1 rounded-xl border border-border-subtle gap-1">
                    <button
                      onClick={() => handleLanguageChange("en")}
                      className={`py-1.5 px-3 rounded-lg text-xs font-medium transition-all duration-200 cursor-pointer ${
                        i18n.language.startsWith("en") ? activeSegmentClass : idleSegmentClass
                      }`}
                    >
                      English
                    </button>
                    <button
                      onClick={() => handleLanguageChange("zh")}
                      className={`py-1.5 px-3 rounded-lg text-xs font-medium transition-all duration-200 cursor-pointer ${
                        i18n.language.startsWith("zh") ? activeSegmentClass : idleSegmentClass
                      }`}
                    >
                      中文
                    </button>
                  </div>
                </div>
              </section>

              {/* Appearance / Theme */}
              <section>
                <h3 className="text-[11px] font-semibold text-primary/70 uppercase tracking-[0.1em] ml-1 mb-3">
                  {t("settings.appearance")}
                </h3>
                <div className="rounded-2xl glass-surface border border-border-subtle shadow-inner p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <Monitor className="w-4 h-4 text-muted" strokeWidth={1.5} />
                    <span className="text-xs text-primary/85">{t("settings.theme")}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 bg-surface-sunken p-1 rounded-xl border border-border-subtle">
                    <button
                      onClick={() => setTheme("light")}
                      className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition-all duration-200 cursor-pointer ${
                        theme === "light" ? activeSegmentClass : idleSegmentClass
                      }`}
                    >
                      <Sun className="w-3.5 h-3.5" /> {t("settings.light")}
                    </button>
                    <button
                      onClick={() => setTheme("dark")}
                      className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition-all duration-200 cursor-pointer ${
                        theme === "dark" ? activeSegmentClass : idleSegmentClass
                      }`}
                    >
                      <Moon className="w-3.5 h-3.5" /> {t("settings.dark")}
                    </button>
                    <button
                      onClick={() => setTheme("system")}
                      className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition-all duration-200 cursor-pointer ${
                        theme === "system" ? activeSegmentClass : idleSegmentClass
                      }`}
                    >
                      <Monitor className="w-3.5 h-3.5" /> {t("settings.system")}
                    </button>
                  </div>
                </div>
              </section>

              {/* Data & Label Management */}
              <section>
                <h3 className="text-[11px] font-semibold text-primary/70 uppercase tracking-[0.1em] ml-1 mb-3">
                  {t("settings.dataManagement")}
                </h3>
                <div className="space-y-2">
                  <button
                    onClick={onManageLabels}
                    className="w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl
                               glass-surface border border-border-subtle shadow-inner
                               hover:bg-black/5 dark:hover:bg-white/[0.06] transition-all duration-200 cursor-pointer group"
                  >
                    <Tag className="w-4 h-4 text-muted group-hover:text-primary transition-colors" strokeWidth={1.5} />
                    <div className="text-left">
                      <p className="text-sm text-primary/90">{t("labels.manageTitle")}</p>
                      <p className="text-[11px] text-muted mt-0.5">{t("labels.manageDesc")}</p>
                    </div>
                  </button>
                  <button
                    onClick={onExport}
                    className="w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl
                               glass-surface border border-border-subtle shadow-inner
                               hover:bg-black/5 dark:hover:bg-white/[0.06] transition-all duration-200 cursor-pointer group"
                  >
                    <Download className="w-4 h-4 text-muted group-hover:text-primary transition-colors" strokeWidth={1.5} />
                    <div className="text-left">
                      <p className="text-sm text-primary/90">{t("settings.exportVault")}</p>
                      <p className="text-[11px] text-muted mt-0.5">{t("settings.exportDesc")}</p>
                    </div>
                  </button>
                  <button
                    onClick={onImport}
                    className="w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl
                               glass-surface border border-border-subtle shadow-inner
                               hover:bg-black/5 dark:hover:bg-white/[0.06] transition-all duration-200 cursor-pointer group"
                  >
                    <Upload className="w-4 h-4 text-muted group-hover:text-primary transition-colors" strokeWidth={1.5} />
                    <div className="text-left">
                      <p className="text-sm text-primary/90">{t("settings.importVault")}</p>
                      <p className="text-[11px] text-muted mt-0.5">{t("settings.importDesc")}</p>
                    </div>
                  </button>
                </div>
              </section>

              {/* Security & Auto-Lock */}
              <section>
                <h3 className="text-[11px] font-semibold text-primary/70 uppercase tracking-[0.1em] ml-1 mb-3">
                  {t("settings.securityAutoLock")}
                </h3>
                <div className="space-y-4 rounded-2xl glass-surface border border-border-subtle shadow-inner p-4">
                  <div className="space-y-3">
                    <div className="flex items-center gap-2">
                      <Shield className="w-4 h-4 text-muted" strokeWidth={1.5} />
                      <span className="text-xs text-primary/85">{t("settings.authMethod")}</span>
                    </div>

                    <button
                      onClick={onOpenPatternSetup}
                      className="w-full py-2.5 bg-surface-sunken hover:bg-black/10 dark:hover:bg-white/[0.1] transition-colors border border-border shadow-sm rounded-xl text-xs font-medium text-primary cursor-pointer"
                    >
                      {t("settings.setPattern")}
                    </button>

                    <p className="text-[11px] text-muted leading-relaxed">
                      {platform.os === "macos"
                        ? t("settings.bothAuthDescMac")
                        : platform.os === "android"
                        ? t("settings.bothAuthDescAndroid")
                        : t("settings.bothAuthDesc")}
                    </p>

                    <div className="h-px w-full bg-border-subtle my-3" />

                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-muted" strokeWidth={1.5} />
                      <span className="text-xs text-primary/85">{t("settings.autoLockBehavior")}</span>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5 bg-surface-sunken p-1 rounded-xl border border-border-subtle">
                      {(["strict", "normal", "relaxed"] as LockMode[]).map((mode) => (
                        <button
                          key={mode}
                          onClick={() => onLockModeChange(mode)}
                          className={`py-1.5 px-2 rounded-lg text-xs font-medium transition-all duration-200 capitalize cursor-pointer ${
                            lockMode === mode ? activeSegmentClass : idleSegmentClass
                          }`}
                        >
                          {t(`settings.${mode}`)}
                        </button>
                      ))}
                    </div>

                    <p className="text-[11px] text-muted leading-relaxed">
                      {lockMode === "strict" && t("settings.strictDesc")}
                      {lockMode === "normal" && t("settings.normalDesc")}
                      {lockMode === "relaxed" && t("settings.relaxedDesc")}
                    </p>

                    <AnimatePresence>
                      {lockMode !== "relaxed" && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                          className="pt-2 overflow-hidden"
                        >
                          <div className="flex justify-between items-center mb-2">
                            <span className="text-[11px] text-muted">{t("settings.idleTimeout")}</span>
                            <span className="text-[11px] text-primary font-mono">
                              {lockTimeoutMs / 1000}s
                            </span>
                          </div>
                          <input
                            type="range"
                            min="15"
                            max="300"
                            step="15"
                            value={lockTimeoutMs / 1000}
                            onChange={(e) => onLockTimeoutChange(parseInt(e.target.value, 10) * 1000)}
                            className="w-full h-1.5 bg-surface-sunken rounded-lg appearance-none cursor-pointer
                                       [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4
                                       [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:rounded-full
                                       [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:shadow-md"
                          />
                          <div className="flex justify-between mt-1 px-1">
                            <span className="text-[10px] text-muted">15s</span>
                            <span className="text-[10px] text-muted">5m</span>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    <div className="h-px w-full bg-border-subtle my-3" />

                    {/* Android FLAG_SECURE Screenshot / App Switcher Protection */}
                    {platform.supportsScreenSecurity && (
                      <>
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1 flex-1">
                            <div className="flex items-center gap-2">
                              <EyeOff className="w-4 h-4 text-muted" strokeWidth={1.5} />
                              <span className="text-xs text-primary/85">
                                {t("settings.screenSecurity")}
                              </span>
                            </div>
                            <p className="text-[11px] text-muted leading-relaxed">
                              {t("settings.screenSecurityDesc")}
                            </p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={screenSecurityEnabled}
                            onClick={() => onScreenSecurityChange(!screenSecurityEnabled)}
                            className={`relative w-11 h-6 rounded-full transition-colors shrink-0 mt-0.5 cursor-pointer border ${
                              screenSecurityEnabled
                                ? "bg-primary border-primary"
                                : "bg-surface-sunken border-border"
                            }`}
                          >
                            <span
                              className={`block w-4.5 h-4.5 rounded-full transition-transform ${
                                screenSecurityEnabled
                                  ? "translate-x-5.5 bg-background"
                                  : "translate-x-0.5 bg-muted"
                              }`}
                            />
                          </button>
                        </div>
                        <div className="h-px w-full bg-border-subtle my-3" />
                      </>
                    )}

                    {/* Clipboard Auto-Clear */}
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <ClipboardCheck className="w-4 h-4 text-muted" strokeWidth={1.5} />
                        <span className="text-xs text-primary/85">{t("settings.clipboardClear")}</span>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5 bg-surface-sunken p-1 rounded-xl border border-border-subtle">
                        {[0, 15, 30, 60].map((secs) => (
                          <button
                            key={secs}
                            type="button"
                            onClick={() => onClipboardClearSecsChange(secs)}
                            className={`py-1.5 px-2 rounded-lg text-xs font-medium transition-all duration-200 cursor-pointer ${
                              clipboardClearSecs === secs ? activeSegmentClass : idleSegmentClass
                            }`}
                          >
                            {secs === 0 ? t("common.off") : `${secs}s`}
                          </button>
                        ))}
                      </div>
                      <p className="text-[11px] text-muted leading-relaxed">
                        {t("settings.clipboardClearDesc")}
                      </p>
                    </div>
                  </div>
                </div>
              </section>

              {/* General / Advanced Settings */}
              <section>
                <h3 className="text-[11px] font-semibold text-primary/70 uppercase tracking-[0.1em] ml-1 mb-3">
                  {t("settings.advanced")}
                </h3>
                <div className="rounded-2xl glass-surface border border-border-subtle shadow-inner p-4 space-y-5">
                  {/* Desktop-only: Close Behavior */}
                  {platform.supportsTray && (
                    <div className="flex flex-col gap-2">
                      <span className="text-xs text-primary/85">{t("settings.closeBehavior")}</span>
                      <div className="grid grid-cols-3 gap-1.5 bg-surface-sunken p-1 rounded-xl border border-border-subtle">
                        {(["close", "tray", "ask"] as const).map((behavior) => (
                          <button
                            key={behavior}
                            onClick={() => onCloseBehaviorChange(behavior)}
                            className={`py-1.5 px-2 rounded-lg text-xs font-medium transition-all duration-200 cursor-pointer ${
                              closeBehavior === behavior ? activeSegmentClass : idleSegmentClass
                            }`}
                          >
                            {t(`settings.closeBehavior_${behavior}`)}
                          </button>
                        ))}
                      </div>
                      <p className="text-[11px] text-muted leading-relaxed">
                        {t("settings.closeBehaviorDesc")}
                      </p>
                    </div>
                  )}

                  {/* Desktop-only: Global Shortcut */}
                  {platform.supportsGlobalShortcut && (
                    <div className="flex flex-col gap-2 pt-4 border-t border-border-subtle">
                      <span className="text-xs text-primary/85">{t("settings.globalShortcut")}</span>
                      <input
                        type="text"
                        className="w-full bg-surface-sunken border border-border-subtle rounded-lg px-3 py-2 text-xs text-primary font-mono tracking-wide placeholder:text-muted focus:outline-none focus:border-border transition-colors cursor-pointer select-text"
                        value={globalShortcut}
                        readOnly
                        onKeyDown={(e) => {
                          e.preventDefault();
                          if (e.key === "Escape") {
                            e.stopPropagation();
                            e.currentTarget.blur();
                            return;
                          }
                          if (e.key === "Backspace" || e.key === "Delete") {
                            onGlobalShortcutChange("");
                            return;
                          }
                          const modifiers = [];
                          if (e.ctrlKey || e.metaKey) modifiers.push("CommandOrControl");
                          if (e.shiftKey) modifiers.push("Shift");
                          if (e.altKey) modifiers.push("Alt");
                          if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;

                          let key = e.key.toUpperCase();
                          if (key === " ") key = "Space";
                          if (key === "+" || key === "=") key = "Plus";
                          if (key === "-") key = "Minus";

                          const shortcut = [...modifiers, key].join("+");
                          onGlobalShortcutChange(shortcut);
                          e.currentTarget.blur();
                        }}
                        placeholder={t("settings.shortcutPlaceholder")}
                        title={t("settings.globalShortcutDesc")}
                      />
                      <p className="text-[11px] text-muted leading-relaxed">
                        {t("settings.globalShortcutDesc")}
                      </p>
                    </div>
                  )}

                  {/* OTP Clock Offset Calibration */}
                  <div
                    className={`flex flex-col gap-2 ${
                      platform.isDesktop ? "pt-4 border-t border-border-subtle" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-primary/85">{t("settings.timeOffset")}</span>
                      <span className="text-xs font-mono text-primary">
                        {timeOffsetSecs > 0 ? `+${timeOffsetSecs}s` : `${timeOffsetSecs}s`}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onTimeOffsetChange(Math.max(-3600, timeOffsetSecs - 5))}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-mono bg-surface-sunken border border-border-subtle text-primary hover:bg-black/5 dark:hover:bg-white/[0.08] cursor-pointer"
                      >
                        -5s
                      </button>
                      <input
                        type="number"
                        min={-3600}
                        max={3600}
                        value={timeOffsetSecs}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10);
                          onTimeOffsetChange(
                            Number.isFinite(v) ? Math.max(-3600, Math.min(3600, v)) : 0
                          );
                        }}
                        className="flex-1 bg-surface-sunken border border-border-subtle rounded-lg px-3 py-1.5 text-xs text-center font-mono text-primary outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => onTimeOffsetChange(Math.min(3600, timeOffsetSecs + 5))}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-mono bg-surface-sunken border border-border-subtle text-primary hover:bg-black/5 dark:hover:bg-white/[0.08] cursor-pointer"
                      >
                        +5s
                      </button>
                      {timeOffsetSecs !== 0 && (
                        <button
                          type="button"
                          onClick={() => onTimeOffsetChange(0)}
                          className="px-2.5 py-1.5 rounded-lg text-xs bg-surface-sunken hover:bg-black/10 dark:hover:bg-white/[0.1] border border-border-subtle text-muted hover:text-primary cursor-pointer"
                        >
                          {t("settings.timeOffsetReset")}
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-muted leading-relaxed">
                      {t("settings.timeOffsetDesc")}
                    </p>
                  </div>
                </div>
              </section>

              {/* About */}
              <section>
                <h3 className="text-[11px] font-semibold text-primary/70 uppercase tracking-[0.1em] ml-1 mb-3">
                  {t("settings.about")}
                </h3>
                <div className="rounded-2xl glass-surface border border-border-subtle shadow-inner p-4">
                  <div className="flex items-center gap-2 mb-2">
                    <img src="/logo-icon.svg" alt="MagpieAuth" className="w-5 h-5 rounded-md object-contain" />
                    <span className="text-xs font-medium text-primary">{t("app.title")} v1.4.1</span>
                  </div>
                  <p className="text-[11px] text-muted leading-relaxed">
                    {t("settings.aboutDesc")}
                  </p>
                </div>
              </section>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
