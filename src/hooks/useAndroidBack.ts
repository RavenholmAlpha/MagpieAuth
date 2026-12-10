import { useEffect, useRef } from "react";

export const BACK_PRIORITY = {
  ROOT: 0,
  FILTER: 20,
  SETTINGS: 55,
  DETAIL_DRAWER: 60,
  ADD_EDIT: 65,
  EXPORT_IMPORT: 70,
  LABEL_MANAGER: 75,
  LABEL_MANAGER_INNER: 80,
  DETAIL_CONFIRM: 84,
  DETAIL_QR_MODAL: 85,
  PATTERN_SETUP: 90,
  QR_SCANNER: 100,
} as const;

type BackHandler = () => boolean | void | Promise<boolean | void>;

interface BackEntry {
  id: number;
  priority: number;
  order: number;
  handler: BackHandler;
}

const backStack: BackEntry[] = [];
let nextId = 1;
let listenerAttached = false;

function dispatchAndroidBack() {
  if (backStack.length === 0) return;

  // Highest priority first; LIFO (most recently registered) within the same priority
  const ordered = [...backStack].sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return b.order - a.order;
  });

  for (const entry of ordered) {
    try {
      const result = entry.handler();
      if (result !== false) {
        return;
      }
    } catch (e) {
      console.error("Android back handler error:", e);
      return;
    }
  }
}

function ensureGlobalListener() {
  if (listenerAttached || typeof window === "undefined") return;
  window.addEventListener("magpie-android-back", dispatchAndroidBack);
  listenerAttached = true;
}

/**
 * Registers an Android system back gesture / back button handler while `enabled` is true.
 * Handlers execute from highest `priority` down to lowest (LIFO within equal priority).
 * Return `false` from `onBack` to fall through to the next lower handler; returning
 * `true`, `undefined`, or a Promise consumes the back event.
 */
export function useAndroidBack(
  enabled: boolean,
  onBack: BackHandler,
  priority: number = BACK_PRIORITY.SETTINGS
): void {
  const handlerRef = useRef<BackHandler>(onBack);
  handlerRef.current = onBack;

  useEffect(() => {
    if (!enabled) return;
    ensureGlobalListener();

    const id = nextId++;
    const entry: BackEntry = {
      id,
      priority,
      order: id,
      handler: () => handlerRef.current(),
    };
    backStack.push(entry);

    return () => {
      const idx = backStack.findIndex((item) => item.id === id);
      if (idx !== -1) {
        backStack.splice(idx, 1);
      }
    };
  }, [enabled, priority]);
}
