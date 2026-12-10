import { motion, AnimatePresence } from "framer-motion";
import { X, Check, Tag, Layers } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAndroidBack, BACK_PRIORITY } from "../hooks/useAndroidBack";
import type { Label } from "../types";

interface LabelFilterDialogProps {
  isOpen: boolean;
  labels: Label[];
  selectedLabelId: string | null;
  onSelect: (labelId: string | null) => void;
  onManageLabels: () => void;
  onClose: () => void;
}

export function LabelFilterDialog({
  isOpen,
  labels,
  selectedLabelId,
  onSelect,
  onManageLabels,
  onClose,
}: LabelFilterDialogProps) {
  const { t } = useTranslation();

  useAndroidBack(isOpen, onClose, BACK_PRIORITY.SETTINGS);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="absolute inset-0 z-[55] flex items-center justify-center p-5">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/35 dark:bg-black/55 backdrop-blur-sm"
          />

          {/* Compact Glass Modal */}
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 12 }}
            transition={{ type: "spring", damping: 26, stiffness: 360 }}
            className="relative w-full max-w-[320px] max-h-[70vh] glass-strong rounded-2xl
                       border border-border-subtle shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-border-subtle shrink-0">
              <span className="text-sm font-semibold text-primary">
                {t("labels.filterTitle")}
              </span>
              <button
                type="button"
                onClick={onClose}
                className="w-7 h-7 rounded-full flex items-center justify-center bg-black/5 dark:bg-white/[0.06] hover:bg-black/10 dark:hover:bg-white/[0.12] transition-colors cursor-pointer"
                aria-label="Close"
              >
                <X className="w-3.5 h-3.5 text-muted" strokeWidth={2} />
              </button>
            </div>

            {/* Label Options */}
            <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
              {/* All */}
              <button
                type="button"
                onClick={() => onSelect(null)}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-left transition-all cursor-pointer border ${
                  selectedLabelId === null
                    ? "bg-primary/10 dark:bg-white/12 border-border text-primary font-medium"
                    : "border-transparent text-primary/80 hover:bg-black/5 dark:hover:bg-white/[0.06]"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Layers className="w-3.5 h-3.5 text-muted shrink-0" strokeWidth={1.8} />
                  <span className="text-[13px] truncate">{t("labels.all")}</span>
                </div>
                {selectedLabelId === null && (
                  <Check className="w-4 h-4 text-primary shrink-0" strokeWidth={2.2} />
                )}
              </button>

              {labels.length === 0 ? (
                <p className="text-[11px] text-muted text-center py-4 px-3 leading-relaxed">
                  {t("labels.empty")}
                </p>
              ) : (
                labels.map((lbl) => {
                  const active = selectedLabelId === lbl.id;
                  return (
                    <button
                      key={lbl.id}
                      type="button"
                      onClick={() => onSelect(active ? null : lbl.id)}
                      className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-left transition-all cursor-pointer border ${
                        active
                          ? "bg-primary/10 dark:bg-white/12 border-border text-primary font-medium"
                          : "border-transparent text-primary/85 hover:bg-black/5 dark:hover:bg-white/[0.06]"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: lbl.color }}
                        />
                        <span className="text-[13px] truncate">{lbl.name}</span>
                      </div>
                      {active && (
                        <Check className="w-4 h-4 text-primary shrink-0" strokeWidth={2.2} />
                      )}
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer: Manage Labels */}
            <div className="p-2.5 border-t border-border-subtle shrink-0 bg-surface-sunken/40">
              <button
                type="button"
                onClick={onManageLabels}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-medium
                           text-muted hover:text-primary bg-black/5 dark:bg-white/[0.05]
                           hover:bg-black/10 dark:hover:bg-white/[0.1] transition-colors cursor-pointer"
              >
                <Tag className="w-3.5 h-3.5" strokeWidth={1.8} />
                {t("labels.manageTitle")}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
