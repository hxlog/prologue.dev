"use client";

import { useCallback, useState } from "react";

/**
 * Shared state machine for the intent-loaded dialog panels (search, RSS, email,
 * Agent). The panel chunk only loads on click/preload; until it resolves the
 * trigger renders PanelShell, then the real panel takes over. A failed chunk
 * keeps the shell and exposes retry instead of silently closing.
 */
export function useLazyPanel(loadPanel) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const request = useCallback(() => {
    setOpen(true);
    if (loaded) return;
    setFailed(false);
    loadPanel()
      .then(() => setLoaded(true))
      .catch(() => setFailed(true));
  }, [loadPanel, loaded]);

  const retry = useCallback(() => {
    setFailed(false);
    loadPanel()
      .then(() => setLoaded(true))
      .catch(() => setFailed(true));
  }, [loadPanel]);

  const close = useCallback(() => setOpen(false), []);

  return { open, loaded, failed, request, retry, close };
}
