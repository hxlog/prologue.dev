"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect } from "react";
import AgentMark from "./agent-mark";
import { scheduleIdlePreload } from "../lib/idle-preload";
import PanelShell from "./loading/panel-shell";
import { useLazyPanel } from "../lib/use-lazy-panel";

let panelPromise = null;
function loadPanel() {
  if (!panelPromise) {
    panelPromise = import("./agent-entry-panel").catch((error) => {
      panelPromise = null;
      throw error;
    });
  }
  return panelPromise;
}

const Panel = dynamic(loadPanel, { ssr: false });

/**
 * Agent/MCP entry in the icon toolbar, between search and RSS. The panel
 * (Headless UI dialog plus copy/config code) is lazy-loaded on intent and
 * retired on close, so the navbar shell does not ship it on every route.
 */
export default function AgentEntry({ code }) {
  const { open, loaded, failed, request, retry, close } = useLazyPanel(loadPanel);

  const preload = useCallback(() => {
    loadPanel().catch(() => {});
  }, []);

  useEffect(() => scheduleIdlePreload(() => preload()), [preload]);

  const openPanel = useCallback(() => {
    preload();
    request();
  }, [preload, request]);

  return (
    <>
      <button
        type="button"
        onClick={openPanel}
        onPointerEnter={preload}
        onFocus={preload}
        aria-label="Agent 接入（MCP / A2A）"
        title="Agent 接入（MCP / A2A）"
        aria-haspopup="dialog"
        className="btn-icon group"
      >
        <AgentMark variant="node" />
      </button>

      {open && !loaded ? (
        <PanelShell
          title="正在打开 Agent 接入"
          error={failed ? "Agent 面板加载失败" : null}
          onClose={close}
          onRetry={retry}
        />
      ) : null}
      {loaded ? <Panel open={open} onClose={close} code={code} /> : null}
    </>
  );
}
