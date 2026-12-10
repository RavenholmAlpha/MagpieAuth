import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { motion, AnimatePresence } from "framer-motion";
import { useTranslation } from "react-i18next";
import { LockScreen } from "./components/LockScreen";
import { TitleBar } from "./components/TitleBar";
import { Header } from "./components/Header";
import { VaultList } from "./components/VaultList";
import { DetailDrawer } from "./components/DetailDrawer";
import { AddEditDialog } from "./components/AddEditDialog";
import { ExportImportDialog } from "./components/ExportImportDialog";
import { SettingsPanel } from "./components/SettingsPanel";
import { QrScannerDialog } from "./components/QrScannerDialog";
import { useIdleLock } from "./hooks/useIdleLock";
import { usePlatform } from "./hooks/usePlatform";
import { useAndroidBack, BACK_PRIORITY } from "./hooks/useAndroidBack";
import {
  getVaultItems,
  searchItems,
  getLabels,
  hideWindow,
  exitApp,
  registerGlobalShortcut,
  syncLockState,
  setScreenSecurity,
  moveToBackground,
  hasExistingVault,
} from "./lib/tauri-api";
import type { VaultItemBase, Label } from "./types";
import { PatternSetupDialog } from "./components/PatternSetupDialog";
import { LabelManager } from "./components/LabelManager";
import { LabelFilterDialog } from "./components/LabelFilterDialog";
import { SetupWizard } from "./components/SetupWizard";
import { CloseConfirmDialog } from "./components/CloseConfirmDialog";

export type LockMode = "strict" | "normal" | "relaxed";
export type AuthMethod = "system" | "pattern";

function App() {
  const { t } = useTranslation();
  const platform = usePlatform();

  // ======== State ========
  const [isLocked, setIsLocked] = useState(true);
  const [items, setItems] = useState<VaultItemBase[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedLabelId, setSelectedLabelId] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<VaultItemBase | null>(null);

  const [isInitialized, setIsInitialized] = useState(() => {
    return localStorage.getItem("magpie_is_initialized") === "true";
  });
  const [checkingExistingVault, setCheckingExistingVault] = useState(() => {
    return localStorage.getItem("magpie_is_initialized") !== "true";
  });

  // Auto-detect pre-existing vault data or pattern lock on upgrades / WebView cache resets
  useEffect(() => {
    if (isInitialized) {
      setCheckingExistingVault(false);
      return;
    }
    let active = true;
    hasExistingVault()
      .then((exists) => {
        if (!active) return;
        if (exists) {
          localStorage.setItem("magpie_is_initialized", "true");
          setIsInitialized(true);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setCheckingExistingVault(false);
      });
    return () => {
      active = false;
    };
  }, [isInitialized]);

  // Settings state (default to 'normal' to prevent disruptive instant-lock on native dialogs/Alt+Tab)
  const [lockMode, setLockMode] = useState<LockMode>(() => {
    return (localStorage.getItem("magpie_lock_mode") as LockMode) || "normal";
  });
  const [lockTimeoutMs, setLockTimeoutMs] = useState<number>(() => {
    const saved = localStorage.getItem("magpie_lock_timeout");
    return saved ? parseInt(saved, 10) : 60000; // Default 60s
  });

  const [showAddEdit, setShowAddEdit] = useState(false);
  const [editingItem, setEditingItem] = useState<VaultItemBase | null>(null);
  const [showQuickScanner, setShowQuickScanner] = useState(false);
  const [pendingScannedPayload, setPendingScannedPayload] = useState<string | null>(null);
  const [nativeScannerActive, setNativeScannerActive] = useState(false);
  const [showExportImport, setShowExportImport] = useState(false);
  const [showPatternSetup, setShowPatternSetup] = useState(false);
  const [showLabelManager, setShowLabelManager] = useState(false);
  const [showLabelFilter, setShowLabelFilter] = useState(false);
  const [exportImportMode, setExportImportMode] = useState<"export" | "import">("export");
  const [showSettings, setShowSettings] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);

  // Suspend auto-lock while native OS dialogs (file picker / Windows Hello) are open
  const [lockSuspended, setLockSuspended] = useState(false);

  const [labels, setLabels] = useState<Label[]>([]);

  const [globalShortcut, setGlobalShortcut] = useState<string>(() => {
    return localStorage.getItem("magpie_global_shortcut") || "CommandOrControl+Shift+L";
  });

  const [closeBehavior, setCloseBehavior] = useState<"close" | "tray" | "ask">(() => {
    return (localStorage.getItem("magpie_close_behavior") as "close" | "tray" | "ask") || "tray";
  });

  const [timeOffsetSecs, setTimeOffsetSecs] = useState<number>(() => {
    const saved = localStorage.getItem("magpie_time_offset_secs");
    const parsed = saved ? parseInt(saved, 10) : 0;
    return Number.isFinite(parsed) ? Math.max(-3600, Math.min(3600, parsed)) : 0;
  });

  const [clipboardClearSecs, setClipboardClearSecs] = useState<number>(() => {
    const saved = localStorage.getItem("magpie_clipboard_clear_secs");
    if (saved === null) return 30;
    const parsed = parseInt(saved, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 30;
  });

  // Android FLAG_SECURE anti-screenshot / task-switcher privacy (enabled by default)
  const [screenSecurityEnabled, setScreenSecurityEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem("magpie_screen_security");
    return saved === null ? true : saved !== "false";
  });

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastBackPressRef = useRef<number>(0);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMessage(msg);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 3000);
  }, []);

  // ======== Android Screen Security (FLAG_SECURE) Sync ========
  useEffect(() => {
    localStorage.setItem("magpie_screen_security", screenSecurityEnabled ? "true" : "false");
    if (!platform.supportsScreenSecurity) return;
    setScreenSecurity(screenSecurityEnabled).catch((e) => {
      console.warn("Failed to update screen security flag:", e);
    });
  }, [screenSecurityEnabled, platform.supportsScreenSecurity]);

  // ======== Global Shortcut Registration (Desktop only) ========
  useEffect(() => {
    if (!platform.supportsGlobalShortcut) return;
    let active = true;

    const setupShortcut = async () => {
      if (!active) return;

      try {
        await registerGlobalShortcut(globalShortcut);
      } catch (e) {
        console.warn("Global shortcut registration failed", e);
        if (active && globalShortcut) {
          showToast(t("toast.shortcutFailed", { shortcut: globalShortcut }));
        }
      }
    };

    setupShortcut();

    return () => {
      active = false;
    };
  }, [globalShortcut, platform.supportsGlobalShortcut, showToast, t]);

  // ======== Window Close Behavior (Desktop only) ========
  useEffect(() => {
    if (!platform.supportsTray) return;
    let active = true;
    let unlistenFn: (() => void) | undefined;

    const setupCloseHandler = async () => {
      const appWindow = getCurrentWindow();
      const unlisten = await appWindow.onCloseRequested(async (event) => {
        if (closeBehavior === "tray") {
          event.preventDefault();
          await hideWindow();
        } else if (closeBehavior === "ask") {
          event.preventDefault();
          setShowCloseConfirm(true);
        } else {
          event.preventDefault();
          await exitApp();
        }
      });

      if (!active) {
        unlisten();
      } else {
        unlistenFn = unlisten;
      }
    };

    setupCloseHandler().catch(console.error);

    return () => {
      active = false;
      if (unlistenFn) unlistenFn();
    };
  }, [closeBehavior, platform.supportsTray]);

  // ======== System Tray Menu Sync & Events ========
  useEffect(() => {
    syncLockState(isLocked).catch((e) => {
      console.error("Failed to sync lock state:", e);
    });
  }, [isLocked]);

  // ======== Data Loading ========
  const loadItems = useCallback(async () => {
    try {
      const [data, labelData] = await Promise.all([getVaultItems(), getLabels()]);
      setItems(data);
      setLabels(labelData);
      setSelectedLabelId((prev) =>
        prev && !labelData.some((l) => l.id === prev) ? null : prev
      );
    } catch (e) {
      console.error("Failed to load items/labels:", e);
    }
  }, []);

  // Debounced search
  useEffect(() => {
    if (isLocked) return;
    const timer = setTimeout(() => {
      if (searchQuery.trim()) {
        searchItems(searchQuery).then(setItems).catch(() => {});
      } else {
        loadItems();
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery, isLocked, loadItems]);

  useEffect(() => {
    if (!isLocked) {
      loadItems();
    }
  }, [isLocked, loadItems]);

  // Client-side label filter layered over vault items / search results
  const visibleItems = useMemo(() => {
    if (!selectedLabelId) return items;
    return items.filter((item) => item.labelId === selectedLabelId);
  }, [items, selectedLabelId]);

  const hasActiveFilter = Boolean(searchQuery.trim() || selectedLabelId);

  // ======== Auto-Lock Handlers ========
  const handleLock = useCallback(() => {
    if (isLocked || !isInitialized) return;
    setIsLocked(true);
    setSelectedItem(null);
    setShowAddEdit(false);
    setShowQuickScanner(false);
    setPendingScannedPayload(null);
    setShowSettings(false);
    setShowExportImport(false);
    setShowLabelManager(false);
    setShowLabelFilter(false);
    setShowPatternSetup(false);
  }, [isLocked, isInitialized]);

  // Listen for 'tray-lock-request' from rust system tray menu (Desktop only)
  useEffect(() => {
    if (!platform.supportsTray) return;
    let unlistenFn: (() => void) | undefined;
    const setupTrayListener = async () => {
      const unlisten = await listen("tray-lock-request", () => {
        handleLock();
      });
      unlistenFn = unlisten;
    };
    setupTrayListener();
    return () => {
      if (unlistenFn) unlistenFn();
    };
  }, [handleLock, platform.supportsTray]);

  // Reset double-back exit timer whenever navigation state changes
  useEffect(() => {
    lastBackPressRef.current = 0;
  }, [
    isLocked,
    isInitialized,
    selectedItem,
    showAddEdit,
    showQuickScanner,
    showSettings,
    showExportImport,
    showLabelManager,
    showLabelFilter,
    showPatternSetup,
    hasActiveFilter,
  ]);

  // Android back gesture: clear active search/label filter before triggering root exit prompt
  useAndroidBack(
    platform.isMobile && !isLocked && isInitialized && hasActiveFilter,
    () => {
      setSearchQuery("");
      setSelectedLabelId(null);
      searchInputRef.current?.blur();
    },
    BACK_PRIORITY.FILTER
  );

  // Android root back gesture: require double-back within 2s to smoothly return to launcher
  useAndroidBack(
    platform.isMobile,
    () => {
      const now = Date.now();
      if (now - lastBackPressRef.current < 2000) {
        lastBackPressRef.current = 0;
        void moveToBackground();
      } else {
        lastBackPressRef.current = now;
        showToast(t("toast.swipeBackToExit"));
      }
    },
    BACK_PRIORITY.ROOT
  );

  // Pause auto-lock when locked, during initial setup, or when native file/auth/scanner overlays are active
  useIdleLock(
    handleLock,
    lockMode,
    lockTimeoutMs,
    isLocked || !isInitialized || lockSuspended || showExportImport || showQuickScanner || nativeScannerActive,
    platform.isMobile
  );

  // ======== Global Keyboard Shortcuts (Ctrl+F, /, Esc) ========
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isLocked || !isInitialized) return;

      // Ctrl/Cmd+F -> focus search bar
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      // '/' when not typing in an input -> focus search bar
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isEditingField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (e.key === "/" && !isEditingField && !showAddEdit && !showSettings && !showExportImport && !showLabelFilter) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      // Escape closes topmost modal/drawer in priority order
      if (e.key === "Escape") {
        if (showCloseConfirm) {
          setShowCloseConfirm(false);
        } else if (showPatternSetup) {
          setShowPatternSetup(false);
        } else if (showLabelManager) {
          setShowLabelManager(false);
        } else if (showLabelFilter) {
          setShowLabelFilter(false);
        } else if (showExportImport) {
          setShowExportImport(false);
        } else if (showAddEdit) {
          setShowAddEdit(false);
          setEditingItem(null);
        } else if (selectedItem) {
          setSelectedItem(null);
        } else if (showSettings) {
          setShowSettings(false);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isLocked,
    isInitialized,
    showCloseConfirm,
    showPatternSetup,
    showLabelManager,
    showLabelFilter,
    showExportImport,
    showAddEdit,
    selectedItem,
    showSettings,
  ]);

  // Sync settings to localStorage
  useEffect(() => {
    localStorage.setItem("magpie_lock_mode", lockMode);
    localStorage.setItem("magpie_lock_timeout", lockTimeoutMs.toString());
    localStorage.setItem("magpie_global_shortcut", globalShortcut);
    localStorage.setItem("magpie_close_behavior", closeBehavior);
    localStorage.setItem("magpie_time_offset_secs", timeOffsetSecs.toString());
    localStorage.setItem("magpie_clipboard_clear_secs", clipboardClearSecs.toString());
  }, [lockMode, lockTimeoutMs, globalShortcut, closeBehavior, timeOffsetSecs, clipboardClearSecs]);

  // ======== Handlers ========
  const handleUnlock = () => {
    setIsLocked(false);
  };

  const handleAddNew = () => {
    setEditingItem(null);
    setPendingScannedPayload(null);
    setShowAddEdit(true);
  };

  const handleEdit = (item: VaultItemBase) => {
    setEditingItem(item);
    setPendingScannedPayload(null);
    setShowAddEdit(true);
    setSelectedItem(null);
  };

  const handleItemDeleted = () => {
    setSelectedItem(null);
    loadItems();
    showToast(t("toast.itemDeleted"));
  };

  const handleSaved = (message?: string) => {
    loadItems();
    setEditingItem(null);
    setPendingScannedPayload(null);
    if (message) {
      showToast(message);
    }
  };

  const handleExportImportComplete = (msg: string) => {
    showToast(msg);
    loadItems();
  };

  const handleOpenExport = () => {
    setShowSettings(false);
    setExportImportMode("export");
    setShowExportImport(true);
  };

  const handleOpenImport = () => {
    setShowSettings(false);
    setExportImportMode("import");
    setShowExportImport(true);
  };

  // ======== Render ========
  return (
    <div
      className={`h-screen w-screen flex flex-col overflow-hidden select-none ${
        nativeScannerActive ? "bg-transparent" : "bg-background"
      } ${platform.isMobile ? "pt-safe pb-safe" : ""}`}
    >
      {/* Persistent Window Title Bar (Windows custom frameless controls, macOS clean overlay drag bar, hidden on mobile) */}
      <TitleBar />

      {/* Main App Viewport */}
      <div
        className={`flex-1 w-full relative flex flex-col min-h-0 overflow-hidden ${
          platform.isMobile ? "" : "max-w-[540px] mx-auto"
        } ${nativeScannerActive ? "bg-transparent" : "bg-background"}`}
      >
        {/* Setup Wizard */}
        <AnimatePresence>
          {!checkingExistingVault && !isInitialized && (
            <SetupWizard
              onComplete={() => {
                setIsInitialized(true);
                localStorage.setItem("magpie_is_initialized", "true");
                setIsLocked(false);
              }}
            />
          )}
        </AnimatePresence>

        {/* Lock Screen */}
        <AnimatePresence>
          {!checkingExistingVault && isInitialized && isLocked && <LockScreen onUnlock={handleUnlock} />}
        </AnimatePresence>

        {/* Main Layout */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: isLocked || nativeScannerActive ? 0 : 1 }}
          transition={{ duration: 0.25 }}
          className={`flex flex-col w-full h-full absolute inset-0 ${
            nativeScannerActive ? "pointer-events-none" : ""
          }`}
        >
          {/* Header (Top Navigation, Search + Filter Button, Quick Scan on mobile) */}
          <Header
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            searchInputRef={searchInputRef}
            labels={labels}
            selectedLabelId={selectedLabelId}
            onOpenLabelFilter={() => setShowLabelFilter(true)}
            onAddNew={handleAddNew}
            onQuickScan={() => setShowQuickScanner(true)}
            onOpenSettings={() => setShowSettings(!showSettings)}
            onManualLock={handleLock}
          />

          {/* Main Content Area */}
          <div className="flex-1 flex min-h-0 overflow-hidden">
            <VaultList
              items={visibleItems}
              selectedId={selectedItem?.id ?? null}
              hasActiveFilter={hasActiveFilter}
              onClearFilters={() => {
                setSearchQuery("");
                setSelectedLabelId(null);
              }}
              onSelect={(item) => setSelectedItem(item)}
              onToast={showToast}
            />
          </div>
        </motion.div>

        {/* Settings Panel */}
        <SettingsPanel
          isOpen={showSettings}
          onClose={() => setShowSettings(false)}
          onExport={handleOpenExport}
          onImport={handleOpenImport}
          lockMode={lockMode}
          onLockModeChange={setLockMode}
          lockTimeoutMs={lockTimeoutMs}
          onLockTimeoutChange={setLockTimeoutMs}
          onOpenPatternSetup={() => {
            setShowSettings(false);
            setShowPatternSetup(true);
          }}
          globalShortcut={globalShortcut}
          onGlobalShortcutChange={setGlobalShortcut}
          closeBehavior={closeBehavior}
          onCloseBehaviorChange={setCloseBehavior}
          timeOffsetSecs={timeOffsetSecs}
          onTimeOffsetChange={setTimeOffsetSecs}
          clipboardClearSecs={clipboardClearSecs}
          onClipboardClearSecsChange={setClipboardClearSecs}
          screenSecurityEnabled={screenSecurityEnabled}
          onScreenSecurityChange={setScreenSecurityEnabled}
          onManageLabels={() => {
            setShowSettings(false);
            setShowLabelManager(true);
          }}
        />

        {/* Detail Drawer */}
        <DetailDrawer
          item={selectedItem}
          onClose={() => setSelectedItem(null)}
          onEdit={handleEdit}
          onDeleted={handleItemDeleted}
          onToast={showToast}
        />

        {/* Add/Edit Dialog */}
        <AddEditDialog
          isOpen={showAddEdit}
          editingItem={editingItem}
          labels={labels}
          initialScannedPayload={pendingScannedPayload}
          onClose={() => {
            setShowAddEdit(false);
            setEditingItem(null);
            setPendingScannedPayload(null);
          }}
          onSaved={handleSaved}
          onManageLabels={() => setShowLabelManager(true)}
          onSuspendAutoLock={setLockSuspended}
          onNativeScanningChange={setNativeScannerActive}
        />

        {/* Mobile Quick QR Scanner (launched directly from Header) */}
        <QrScannerDialog
          isOpen={showQuickScanner}
          onClose={() => setShowQuickScanner(false)}
          onNativeScanningChange={setNativeScannerActive}
          onScanSuccess={(decoded) => {
            setShowQuickScanner(false);
            setEditingItem(null);
            setPendingScannedPayload(decoded);
            setShowAddEdit(true);
          }}
        />

        {/* Label Filter Dialog */}
        <LabelFilterDialog
          isOpen={showLabelFilter}
          labels={labels}
          selectedLabelId={selectedLabelId}
          onSelect={(id) => {
            setSelectedLabelId(id);
            setShowLabelFilter(false);
          }}
          onManageLabels={() => {
            setShowLabelFilter(false);
            setShowLabelManager(true);
          }}
          onClose={() => setShowLabelFilter(false)}
        />

        {/* Label Manager Dialog */}
        <LabelManager
          isOpen={showLabelManager}
          onClose={() => setShowLabelManager(false)}
          onLabelsChange={(updated) => {
            setLabels(updated);
            loadItems();
          }}
        />

        {/* Export/Import Dialog */}
        <ExportImportDialog
          isOpen={showExportImport}
          mode={exportImportMode}
          onClose={() => setShowExportImport(false)}
          onComplete={handleExportImportComplete}
        />

        {/* Pattern Setup Dialog */}
        <PatternSetupDialog
          isOpen={showPatternSetup}
          onClose={() => setShowPatternSetup(false)}
          onSetSuccess={() => {
            setShowPatternSetup(false);
            showToast(t("toast.patternUpdated"));
          }}
        />

        {/* Close Confirm Dialog */}
        <CloseConfirmDialog
          isOpen={showCloseConfirm}
          onCancel={() => setShowCloseConfirm(false)}
          onExit={async () => {
            setShowCloseConfirm(false);
            await exitApp();
          }}
          onMinimizeToTray={async () => {
            setShowCloseConfirm(false);
            await hideWindow();
          }}
        />

        {/* Toast */}
        <AnimatePresence>
          {toastMessage && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              className="absolute bottom-6 left-1/2 -translate-x-1/2 z-[115]
                         max-w-[calc(100%-32px)] text-center
                         px-4 py-2.5 rounded-xl glass-strong text-xs text-primary
                         border border-border shadow-2xl backdrop-blur-md"
            >
              {toastMessage}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

export default App;
