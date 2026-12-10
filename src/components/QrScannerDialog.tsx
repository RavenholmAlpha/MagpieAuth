import { useEffect, useRef, useState, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, ChevronLeft, Camera, Image as ImageIcon, ClipboardPaste, Upload, Settings as SettingsIcon } from "lucide-react";
import { Html5Qrcode } from "html5-qrcode";
import { useTranslation } from "react-i18next";
import { usePlatform } from "../hooks/usePlatform";
import { useAndroidBack, BACK_PRIORITY } from "../hooks/useAndroidBack";

interface QrScannerDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onScanSuccess: (decodedText: string) => void;
  onNativeScanningChange?: (active: boolean) => void;
}

type ScanTab = "image" | "camera";

function isSupportedOtpPayload(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return (
    lower.startsWith("otpauth://") ||
    lower.startsWith("otpauth-migration://") ||
    lower.startsWith("steam://")
  );
}

export function QrScannerDialog({
  isOpen,
  onClose,
  onScanSuccess,
  onNativeScanningChange,
}: QrScannerDialogProps) {
  const { t } = useTranslation();
  const platform = usePlatform();
  const isNativeMobile = platform.supportsNativeScanner;

  const [activeTab, setActiveTab] = useState<ScanTab>(isNativeMobile ? "camera" : "image");
  const [error, setError] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [nativeScanning, setNativeScanning] = useState(false);
  const [decodingImage, setDecodingImage] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onScanSuccessRef = useRef(onScanSuccess);
  const onCloseRef = useRef(onClose);
  const onNativeScanningChangeRef = useRef(onNativeScanningChange);
  const cameraContainerId = "qr-reader-camera";
  const fileContainerId = "qr-reader-file-hidden";

  useEffect(() => {
    onScanSuccessRef.current = onScanSuccess;
    onCloseRef.current = onClose;
    onNativeScanningChangeRef.current = onNativeScanningChange;
  }, [onScanSuccess, onClose, onNativeScanningChange]);

  // Reset tab whenever dialog opens
  useEffect(() => {
    if (isOpen) {
      setError(null);
      setPermissionDenied(false);
      setActiveTab(isNativeMobile ? "camera" : "image");
    }
  }, [isOpen, isNativeMobile]);

  const setNativeOverlayActive = useCallback((active: boolean) => {
    setNativeScanning(active);
    if (active) {
      document.documentElement.classList.add("native-scanner-active");
    } else {
      document.documentElement.classList.remove("native-scanner-active");
    }
    onNativeScanningChangeRef.current?.(active);
  }, []);

  const stopNativeScanner = useCallback(async () => {
    if (!isNativeMobile) return;
    try {
      const { cancel } = await import("@tauri-apps/plugin-barcode-scanner");
      await cancel();
    } catch {
      // ignore if already stopped
    } finally {
      setNativeOverlayActive(false);
    }
  }, [isNativeMobile, setNativeOverlayActive]);

  const handleClose = useCallback(async () => {
    await stopNativeScanner();
    onCloseRef.current();
  }, [stopNativeScanner]);

  // Android back gesture / back button closes native camera scanner cleanly
  useAndroidBack(
    isOpen,
    () => {
      void handleClose();
    },
    BACK_PRIORITY.QR_SCANNER
  );

  // Close QrScannerDialog on Escape without bubbling to AddEditDialog underneath
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        void handleClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, handleClose]);

  const decodeImageFile = useCallback(
    async (file: File) => {
      setError(null);
      setDecodingImage(true);
      let tempScanner: Html5Qrcode | null = null;
      try {
        tempScanner = new Html5Qrcode(fileContainerId);
        const decodedText = await tempScanner.scanFile(file, false);
        const trimmed = decodedText.trim();
        if (isSupportedOtpPayload(trimmed)) {
          onScanSuccessRef.current(trimmed);
          onCloseRef.current();
        } else {
          setError(t("qrScanner.noQrFound"));
        }
      } catch {
        setError(t("qrScanner.noQrFound"));
      } finally {
        try {
          tempScanner?.clear();
        } catch {
          // ignore cleanup error
        }
        setDecodingImage(false);
      }
    },
    [t]
  );

  // Android Native Barcode Scanner Lifecycle
  useEffect(() => {
    if (!isOpen || !isNativeMobile || activeTab !== "camera") return;

    let cancelled = false;
    setError(null);
    setPermissionDenied(false);

    const runNativeScan = async () => {
      try {
        const scanner = await import("@tauri-apps/plugin-barcode-scanner");
        let perm = await scanner.checkPermissions();
        if (perm !== "granted") {
          perm = await scanner.requestPermissions();
        }

        if (cancelled) return;

        if (perm !== "granted") {
          setPermissionDenied(true);
          setError(t("qrScanner.cameraPermissionDenied"));
          return;
        }

        setNativeOverlayActive(true);
        const result = await scanner.scan({
          windowed: true,
          formats: [scanner.Format.QRCode],
        });

        setNativeOverlayActive(false);
        if (cancelled) return;

        const trimmed = (result?.content || "").trim();
        if (isSupportedOtpPayload(trimmed)) {
          onScanSuccessRef.current(trimmed);
          onCloseRef.current();
        } else if (trimmed) {
          setError(t("qrScanner.noQrFound"));
        }
      } catch (err: any) {
        setNativeOverlayActive(false);
        if (!cancelled) {
          const msg = err?.toString?.() || "";
          if (!/cancel/i.test(msg)) {
            setError(msg || t("addEdit.scanError"));
          }
        }
      }
    };

    void runNativeScan();

    return () => {
      cancelled = true;
      void stopNativeScanner();
    };
  }, [isOpen, isNativeMobile, activeTab, setNativeOverlayActive, stopNativeScanner, t]);

  // Global clipboard Ctrl/Cmd+V paste listener when dialog is open on image tab (Desktop)
  useEffect(() => {
    if (!isOpen || activeTab !== "image" || isNativeMobile) return;

    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;

      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            void decodeImageFile(blob);
            return;
          }
        }
      }

      const text = e.clipboardData?.getData("text")?.trim();
      if (text && isSupportedOtpPayload(text)) {
        e.preventDefault();
        onScanSuccessRef.current(text);
        onCloseRef.current();
      }
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [isOpen, activeTab, isNativeMobile, decodeImageFile]);

  // Desktop WebRTC camera scanner lifecycle
  useEffect(() => {
    if (!isOpen || isNativeMobile || activeTab !== "camera") return;

    setError(null);
    let isMounted = true;
    let isStopping = false;
    let scanner: Html5Qrcode | null = null;
    let startPromise: Promise<any> | null = null;

    const safeStop = async () => {
      if (isStopping || !scanner) return;
      isStopping = true;
      try {
        if (startPromise) {
          await startPromise.catch(() => {});
        }
        if (scanner.isScanning) {
          await scanner.stop();
        }
        scanner.clear();
      } catch {
        // ignore stop errors
      }
    };

    const startScanner = async () => {
      try {
        scanner = new Html5Qrcode(cameraContainerId);
        let cameraConfig: string | MediaTrackConstraints = { facingMode: "environment" };
        try {
          const cameras = await Html5Qrcode.getCameras();
          if (cameras && cameras.length > 0) {
            const backCam = cameras.find((c) => /back|rear|environment/i.test(c.label));
            cameraConfig = (backCam ?? cameras[0]).id;
          }
        } catch {
          // fallback to default
        }

        const onDecoded = (decodedText: string) => {
          const trimmed = decodedText.trim();
          if (isSupportedOtpPayload(trimmed) && !isStopping) {
            void safeStop();
            onScanSuccessRef.current(trimmed);
            onCloseRef.current();
          }
        };

        startPromise = scanner.start(
          cameraConfig,
          { fps: 10, qrbox: { width: 220, height: 220 } },
          onDecoded,
          () => {}
        );
        await startPromise;
      } catch (err: any) {
        if (isMounted && !isStopping) {
          setError(err?.message || t("addEdit.scanError"));
        }
      }
    };

    const timer = setTimeout(startScanner, 120);

    return () => {
      isMounted = false;
      clearTimeout(timer);
      void safeStop();
    };
  }, [isOpen, isNativeMobile, activeTab, t]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void decodeImageFile(file);
    }
    e.target.value = "";
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith("image/")) {
      void decodeImageFile(file);
    }
  };

  const handleOpenAppSettings = async () => {
    try {
      const { openAppSettings } = await import("@tauri-apps/plugin-barcode-scanner");
      await openAppSettings();
    } catch {
      // ignore
    }
  };

  const pasteKeyLabel = platform.os === "macos" ? "⌘V" : "Ctrl+V";

  // Full-screen transparent overlay when Android native camera preview is behind WebView
  if (isOpen && nativeScanning) {
    return (
      <div className="fixed inset-0 z-[200] flex flex-col justify-between bg-transparent pt-safe pb-safe">
        <div id={fileContainerId} className="hidden" />
        {/* Top bar */}
        <div className="relative flex items-center justify-center px-5 py-4 bg-black/55 backdrop-blur-sm">
          <button
            type="button"
            onClick={() => void handleClose()}
            className="absolute left-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center active:scale-95"
            aria-label={t("common.back")}
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <span className="text-sm font-semibold text-white">
            {t("qrScanner.title")}
          </span>
        </div>

        {/* Center transparent viewfinder cutout */}
        <div className="flex-1 flex flex-col items-center justify-center px-8 pointer-events-none">
          <div className="w-64 h-64 relative rounded-3xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.48)]">
            <div className="absolute -top-0.5 -left-0.5 w-8 h-8 border-t-4 border-l-4 border-white rounded-tl-3xl" />
            <div className="absolute -top-0.5 -right-0.5 w-8 h-8 border-t-4 border-r-4 border-white rounded-tr-3xl" />
            <div className="absolute -bottom-0.5 -left-0.5 w-8 h-8 border-b-4 border-l-4 border-white rounded-bl-3xl" />
            <div className="absolute -bottom-0.5 -right-0.5 w-8 h-8 border-b-4 border-r-4 border-white rounded-br-3xl" />
          </div>
          <p className="mt-6 text-xs text-white/90 text-center drop-shadow">
            {t("qrScanner.cameraHint")}
          </p>
        </div>

        {/* Bottom action bar */}
        <div className="px-6 py-5 bg-black/60 backdrop-blur-sm flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={async () => {
              await stopNativeScanner();
              setActiveTab("image");
            }}
            className="flex-1 py-3 rounded-xl bg-white/15 text-white text-xs font-medium flex items-center justify-center gap-2 active:scale-95"
          >
            <ImageIcon className="w-4 h-4" />
            {t("qrScanner.chooseFromGallery")}
          </button>
          <button
            type="button"
            onClick={() => void handleClose()}
            className="px-5 py-3 rounded-xl bg-white/10 text-white/90 text-xs font-medium active:scale-95"
          >
            {t("common.cancel")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => void handleClose()}
            className="absolute inset-0 z-[60] bg-black/30 dark:bg-black/60 backdrop-blur-md"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            className="absolute z-[60] top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2
                       w-[calc(100%-32px)] max-w-[340px] glass-strong border border-border-subtle rounded-2xl overflow-hidden
                       shadow-2xl flex flex-col"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-border-subtle">
              <h3 className="text-sm font-semibold text-primary">
                {t("qrScanner.title")}
              </h3>
              <button
                onClick={() => void handleClose()}
                className="w-7 h-7 rounded-lg flex items-center justify-center
                           hover:bg-black/5 dark:hover:bg-white/[0.06] transition-colors duration-200 cursor-pointer"
                title="Close"
              >
                <X className="w-4 h-4 text-muted" strokeWidth={1.5} />
              </button>
            </div>

            {/* Mode Switcher Tabs */}
            <div className="px-4 pt-3">
              <div className="grid grid-cols-2 gap-1 bg-surface-sunken p-1 rounded-xl border border-border-subtle">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setActiveTab("image");
                  }}
                  className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer border ${
                    activeTab === "image"
                      ? "bg-surface text-primary shadow-sm border-border-subtle dark:bg-white/15 dark:border-white/10"
                      : "text-muted hover:text-primary border-transparent"
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  {isNativeMobile ? t("qrScanner.tabGallery") : t("qrScanner.tabImage")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setActiveTab("camera");
                  }}
                  className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer border ${
                    activeTab === "camera"
                      ? "bg-surface text-primary shadow-sm border-border-subtle dark:bg-white/15 dark:border-white/10"
                      : "text-muted hover:text-primary border-transparent"
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  {t("qrScanner.tabCamera")}
                </button>
              </div>
            </div>

            {/* Hidden container required by html5-qrcode scanFile */}
            <div id={fileContainerId} className="hidden" />

            {/* Scanner Content */}
            <div className="p-4 flex flex-col items-center justify-center min-h-[240px]">
              {activeTab === "image" ? (
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full min-h-[195px] rounded-xl border border-dashed border-border
                             bg-surface-sunken hover:bg-black/5 dark:hover:bg-white/[0.04] transition-colors
                             flex flex-col items-center justify-center gap-3 p-5 text-center cursor-pointer"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <div className="w-11 h-11 rounded-2xl bg-black/5 dark:bg-white/[0.06] border border-border-subtle flex items-center justify-center">
                    <ClipboardPaste className="w-5 h-5 text-primary/80" strokeWidth={1.5} />
                  </div>
                  {decodingImage ? (
                    <p className="text-xs text-primary/80">
                      {t("qrScanner.scanningImage")}
                    </p>
                  ) : (
                    <>
                      <p className="text-xs text-primary/90 leading-relaxed">
                        {isNativeMobile
                          ? t("qrScanner.galleryHint")
                          : t("qrScanner.dropHint", { pasteKey: pasteKeyLabel })}
                      </p>
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium bg-surface border border-border text-primary shadow-sm">
                        <Upload className="w-3 h-3" />
                        {isNativeMobile ? t("qrScanner.chooseFromGallery") : t("qrScanner.chooseFile")}
                      </span>
                    </>
                  )}
                </div>
              ) : (
                <div className="w-full min-h-[210px] rounded-xl bg-surface-sunken flex flex-col items-center justify-center gap-3 p-4 overflow-hidden text-center">
                  {error ? (
                    <>
                      <div className="text-xs text-danger-text leading-relaxed">{error}</div>
                      {isNativeMobile && permissionDenied && (
                        <button
                          type="button"
                          onClick={handleOpenAppSettings}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-surface border border-border text-primary cursor-pointer"
                        >
                          <SettingsIcon className="w-3.5 h-3.5" />
                          {t("qrScanner.openSettings")}
                        </button>
                      )}
                    </>
                  ) : isNativeMobile ? (
                    <p className="text-xs text-muted">{t("qrScanner.startingCamera")}</p>
                  ) : (
                    <div
                      id={cameraContainerId}
                      className="w-full rounded-lg overflow-hidden [&>video]:rounded-lg"
                    />
                  )}
                </div>
              )}

              {error && activeTab === "image" && (
                <p className="text-[11px] text-danger-text text-center mt-3 leading-snug">{error}</p>
              )}
            </div>

            {/* Footer hint */}
            <div className="px-4 py-3 border-t border-border-subtle text-center">
              <p className="text-[10px] text-muted leading-tight">
                {activeTab === "image"
                  ? isNativeMobile
                    ? t("qrScanner.galleryFooter")
                    : t("qrScanner.pasteReady", { pasteKey: pasteKeyLabel })
                  : t("qrScanner.cameraHint")}
              </p>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
