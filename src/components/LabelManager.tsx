import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, ChevronLeft, Plus, Trash2, Edit2, Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { getLabels, addLabel, updateLabel, deleteLabel } from "../lib/tauri-api";
import { usePlatform } from "../hooks/usePlatform";
import { useAndroidBack, BACK_PRIORITY } from "../hooks/useAndroidBack";
import type { Label } from "../types";

const LABEL_COLORS = [
  "#EF4444", "#F97316", "#F59E0B", "#EAB308", "#84CC16", "#22C55E",
  "#10B981", "#14B8A6", "#06B6D4", "#0EA5E9", "#3B82F6", "#6366F1",
  "#8B5CF6", "#A855F7", "#D946EF", "#EC4899", "#F43F5E", "#64748B",
];

interface LabelManagerProps {
  isOpen: boolean;
  onClose: () => void;
  onLabelsChange: (labels: Label[]) => void;
}

export function LabelManager({ isOpen, onClose, onLabelsChange }: LabelManagerProps) {
  const { t } = useTranslation();
  const platform = usePlatform();
  const [labels, setLabels] = useState<Label[]>([]);
  const [loading, setLoading] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftColor, setDraftColor] = useState(LABEL_COLORS[6]);

  const loadLabels = async () => {
    try {
      setLoading(true);
      const data = await getLabels();
      setLabels(data);
      onLabelsChange(data);
    } catch (e) {
      console.error("Failed to load labels:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadLabels();
      setEditingId(null);
      setConfirmDeleteId(null);
      setDraftName("");
    }
  }, [isOpen]);

  const handleStartAdd = () => {
    setConfirmDeleteId(null);
    setEditingId("new");
    setDraftName("");
    setDraftColor(LABEL_COLORS[Math.floor(Math.random() * LABEL_COLORS.length)]);
  };

  const handleStartEdit = (label: Label) => {
    setConfirmDeleteId(null);
    setEditingId(label.id);
    setDraftName(label.name);
    setDraftColor(label.color);
  };

  const handleCancelEdit = () => {
    setEditingId(null);
  };

  // Layered Android back support: inner edit/delete confirm -> close LabelManager
  useAndroidBack(
    isOpen && (confirmDeleteId !== null || editingId !== null),
    () => {
      if (confirmDeleteId !== null) setConfirmDeleteId(null);
      else setEditingId(null);
    },
    BACK_PRIORITY.LABEL_MANAGER_INNER
  );
  useAndroidBack(isOpen, onClose, BACK_PRIORITY.LABEL_MANAGER);

  const handleSave = async () => {
    if (!draftName.trim()) return;

    try {
      if (editingId === "new") {
        await addLabel({ name: draftName.trim(), color: draftColor });
      } else if (editingId) {
        await updateLabel(editingId, { name: draftName.trim(), color: draftColor });
      }
      setEditingId(null);
      await loadLabels();
    } catch (e) {
      console.error("Failed to save label:", e);
    }
  };

  const handleConfirmDelete = async (id: string) => {
    try {
      await deleteLabel(id);
      setConfirmDeleteId(null);
      await loadLabels();
    } catch (err) {
      console.error("Failed to delete label:", err);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 z-[60] bg-black/30 dark:bg-black/50 backdrop-blur-sm"
          />

          <motion.div
            initial={{ y: "100%", opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: "100%", opacity: 0 }}
            transition={{ type: "spring", damping: 25, stiffness: 300 }}
            className="absolute bottom-0 left-0 right-0 z-[60] h-[75vh] glass-strong
                       rounded-t-3xl border-t border-x border-border-subtle shadow-2xl
                       flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="relative flex items-center justify-center px-6 pt-5 pb-4 border-b border-border-subtle shrink-0">
              <div className="absolute top-2 left-1/2 -translate-x-1/2 w-10 h-1.5 rounded-full bg-primary/15" />
              {platform.isMobile && (
                <button
                  onClick={() => {
                    if (confirmDeleteId !== null) setConfirmDeleteId(null);
                    else if (editingId !== null) setEditingId(null);
                    else onClose();
                  }}
                  className="absolute left-5 top-1/2 -translate-y-1/2 mt-1 w-9 h-9 rounded-full flex items-center justify-center bg-black/5 dark:bg-white/[0.06] active:scale-95 transition-all duration-200 cursor-pointer shrink-0"
                  title={t("common.back")}
                  aria-label={t("common.back")}
                >
                  <ChevronLeft className="w-5 h-5 text-primary" strokeWidth={2} />
                </button>
              )}
              <h2 className="text-[17px] font-semibold text-primary mt-1">
                {t("labels.manageTitle")}
              </h2>
              {!platform.isMobile && (
                <button
                  onClick={onClose}
                  className="absolute right-6 top-1/2 -translate-y-1/2 mt-1 w-8 h-8 rounded-full flex items-center justify-center bg-black/5 dark:bg-white/[0.06] hover:bg-black/10 dark:hover:bg-white/[0.12] transition-colors duration-200 cursor-pointer shrink-0"
                  aria-label="Close"
                >
                  <X className="w-4 h-4 text-muted" strokeWidth={2} />
                </button>
              )}
            </div>

            {/* List Body */}
            <div className="flex-1 overflow-y-auto p-6 pb-safe space-y-4">
              {!editingId && (
                <button
                  onClick={handleStartAdd}
                  className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl border border-dashed border-border text-primary/80 hover:bg-black/5 dark:hover:bg-white/[0.05] hover:text-primary transition-colors duration-200 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span className="text-sm font-medium">{t("labels.addNew")}</span>
                </button>
              )}

              {loading ? (
                <div className="flex justify-center p-4">
                  <div className="w-5 h-5 rounded-full border-2 border-primary border-t-transparent animate-spin" />
                </div>
              ) : (
                <div className="space-y-2">
                  <AnimatePresence>
                    {editingId === "new" && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        className="overflow-hidden mb-3"
                      >
                        <LabelEditorRow
                          name={draftName}
                          color={draftColor}
                          onNameChange={setDraftName}
                          onColorChange={setDraftColor}
                          onSave={handleSave}
                          onCancel={handleCancelEdit}
                        />
                      </motion.div>
                    )}

                    {labels.length === 0 && editingId !== "new" && (
                      <p className="text-xs text-muted text-center py-8">{t("labels.empty")}</p>
                    )}

                    {labels.map((label) => (
                      <motion.div
                        key={label.id}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        className="w-full"
                      >
                        {editingId === label.id ? (
                          <LabelEditorRow
                            name={draftName}
                            color={draftColor}
                            onNameChange={setDraftName}
                            onColorChange={setDraftColor}
                            onSave={handleSave}
                            onCancel={handleCancelEdit}
                          />
                        ) : (
                          <div className="group flex items-center gap-3 p-3.5 glass-surface rounded-xl border border-border-subtle transition-colors hover:bg-black/5 dark:hover:bg-white/[0.06]">
                            <div
                              className="w-4 h-4 rounded-full shrink-0 shadow-inner border border-black/10 dark:border-white/15"
                              style={{ backgroundColor: label.color }}
                            />
                            <span className="flex-1 text-[15px] font-medium text-primary truncate">
                              {label.name}
                            </span>

                            {confirmDeleteId === label.id ? (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleConfirmDelete(label.id)}
                                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-danger/40 hover:bg-danger/60 text-danger-text transition-colors cursor-pointer"
                                >
                                  {t("labels.confirmDeleteShort")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1 rounded-lg text-[11px] text-muted hover:text-primary hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
                                >
                                  {t("common.cancel")}
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1 opacity-75 group-hover:opacity-100 transition-opacity shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleStartEdit(label)}
                                  className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-black/10 dark:hover:bg-white/[0.1] text-muted hover:text-primary transition-colors cursor-pointer"
                                  title={t("detailDrawer.edit")}
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(label.id)}
                                  className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-danger/30 text-muted hover:text-danger-text transition-colors cursor-pointer"
                                  title={t("common.delete")}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

function LabelEditorRow({
  name,
  color,
  onNameChange,
  onColorChange,
  onSave,
  onCancel,
}: {
  name: string;
  color: string;
  onNameChange: (val: string) => void;
  onColorChange: (val: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="glass-surface p-4 rounded-xl border border-border shadow-lg space-y-4">
      <div className="flex gap-2">
        <input
          autoFocus
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          placeholder={t("labels.namePlaceholder")}
          className="flex-1 px-3 py-2 text-sm bg-surface-sunken rounded-lg border border-border-subtle text-primary placeholder:text-muted/60 focus:border-border outline-none"
          onKeyDown={(e) => {
            if (e.key === "Enter") onSave();
            if (e.key === "Escape") {
              e.stopPropagation();
              onCancel();
            }
          }}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        {LABEL_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => onColorChange(c)}
            className={`w-6 h-6 rounded-full border-2 transition-all duration-200 flex items-center justify-center cursor-pointer ${
              color === c
                ? "border-primary scale-110 shadow-md"
                : "border-transparent hover:scale-110"
            }`}
            style={{ backgroundColor: c }}
          >
            {color === c && <Check className="w-3.5 h-3.5 text-white drop-shadow" strokeWidth={3} />}
          </button>
        ))}
      </div>

      <div className="flex gap-2 justify-end pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="px-3 py-1.5 rounded-lg text-xs font-medium text-muted hover:text-primary hover:bg-black/5 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
        >
          {t("common.cancel")}
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={!name.trim()}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-background bg-primary/90 hover:bg-primary disabled:opacity-40 transition-colors cursor-pointer shadow-sm"
        >
          {t("common.save")}
        </button>
      </div>
    </div>
  );
}
