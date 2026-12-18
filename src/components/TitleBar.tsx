import { Minus, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { usePlatform } from "../hooks/usePlatform";

export function TitleBar() {
  const platform = usePlatform();

  // Mobile platforms use OS status bar + safe area padding instead of a desktop title bar
  if (platform.isMobile) {
    return null;
  }

  // macOS uses native overlay traffic-light buttons on the top-left; provide a clean drag bar
  if (platform.os === "macos") {
    return (
      <div
        data-tauri-drag-region="deep"
        className="macos-drag-region h-8 w-full flex items-center justify-center px-20 shrink-0 glass-surface border-b border-border-subtle backdrop-blur-md relative z-[120] select-none cursor-default"
      >
        <div className="w-10 h-1 rounded-full bg-primary/15 pointer-events-none" />
      </div>
    );
  }

  // Windows / Linux custom frameless title bar
  return (
    <div
      data-tauri-drag-region
      className="h-9 w-full flex items-center justify-between px-2 shrink-0 glass-surface border-b border-border-subtle backdrop-blur-md relative z-[120] select-none cursor-default"
    >
      <div className="w-18 shrink-0 pointer-events-none" />

      <div className="flex-1 flex items-center justify-center pointer-events-none">
        <div className="w-12 h-1 rounded-full bg-primary/15" />
      </div>

      <div className="flex items-center justify-end w-18 gap-1 z-10" data-tauri-drag-region="false">
        <button
          onClick={() => invoke("minimize_window")}
          data-tauri-drag-region="false"
          className="w-8 h-7 flex items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10 active:bg-black/10 dark:active:bg-white/20 transition-colors cursor-pointer text-muted hover:text-primary pointer-events-auto"
          title="Minimize"
          aria-label="Minimize window"
        >
          <Minus className="w-4 h-4 pointer-events-none" strokeWidth={2} />
        </button>
        <button
          onClick={() => invoke("close_window")}
          data-tauri-drag-region="false"
          className="w-8 h-7 flex items-center justify-center rounded hover:bg-danger/30 hover:text-danger-text active:bg-danger/40 transition-colors cursor-pointer text-muted pointer-events-auto"
          title="Close"
          aria-label="Close window"
        >
          <X className="w-4 h-4 pointer-events-none" strokeWidth={2} />
        </button>
      </div>
    </div>
  );
}
