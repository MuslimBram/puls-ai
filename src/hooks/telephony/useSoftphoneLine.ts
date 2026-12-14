/**
 * Which telephony line (channels row, channel_type = 'voip') the softphone and
 * click-to-call use. Stored in localStorage per workspace and shared between every
 * component that calls useTelephony(), so the choice is the same everywhere.
 */
import { useCallback, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const key = (workspaceId: string) => `pulse.softphone.line.${workspaceId}`;

export function getSelectedLineId(workspaceId: string | undefined): string | null {
  if (!workspaceId || typeof window === "undefined") return null;
  try { return window.localStorage.getItem(key(workspaceId)); } catch { return null; }
}

export function useSoftphoneLine(workspaceId: string | undefined) {
  const subscribe = useCallback((cb: () => void) => {
    listeners.add(cb);
    return () => { listeners.delete(cb); };
  }, []);
  const selectedLineId = useSyncExternalStore(
    subscribe,
    () => getSelectedLineId(workspaceId),
    () => null,
  );
  const selectLine = useCallback((lineId: string) => {
    if (!workspaceId) return;
    try { window.localStorage.setItem(key(workspaceId), lineId); } catch { /* storage blocked */ }
    listeners.forEach((cb) => cb());
  }, [workspaceId]);
  return { selectedLineId, selectLine };
}
