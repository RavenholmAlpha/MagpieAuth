import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getPlatformInfo } from "../lib/tauri-api";
import type { PlatformInfo, PlatformOS } from "../types";

function guessInitialPlatform(): PlatformInfo {
  const ua = (navigator.userAgent || "").toLowerCase();
  let os: PlatformOS = "windows";
  if (ua.includes("android")) {
    os = "android";
  } else if (ua.includes("iphone") || ua.includes("ipad")) {
    os = "ios";
  } else if (ua.includes("mac os") || ua.includes("macintosh")) {
    os = "macos";
  } else if (ua.includes("linux")) {
    os = "linux";
  }

  const isMobile = os === "android" || os === "ios";
  return {
    os,
    isMobile,
    isDesktop: !isMobile,
    supportsTray: !isMobile,
    supportsGlobalShortcut: !isMobile,
    supportsNativeScanner: os === "android",
    supportsScreenSecurity: os === "android",
  };
}

const PlatformContext = createContext<PlatformInfo>(guessInitialPlatform());

export function PlatformProvider({ children }: { children: ReactNode }) {
  const [platform, setPlatform] = useState<PlatformInfo>(() => guessInitialPlatform());

  useEffect(() => {
    getPlatformInfo()
      .then((info) => setPlatform(info))
      .catch(() => {
        // Keep userAgent heuristic when running outside Tauri webview (e.g. vite dev preview)
      });
  }, []);

  return <PlatformContext.Provider value={platform}>{children}</PlatformContext.Provider>;
}

export function usePlatform(): PlatformInfo {
  return useContext(PlatformContext);
}
