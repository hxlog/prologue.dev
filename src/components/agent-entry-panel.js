"use client";

import { copy as uiCopy } from "../../data/copy.js";

import { useState } from "react";
import Modal from "./modal";
import { useCopy } from "../lib/use-copy";
import ShikiCode from "./shiki-code";
import {
  A2A_CARD,
  A2A_CURL,
  A2A_ENDPOINT,
  MCP_CONFIG,
  MCP_ENDPOINT,
} from "../lib/agent-code";



function CopyButton({ value, label = uiCopy.common.copy }) {
  const { state, copy } = useCopy();
  return (
    <button
      type="button"
      onClick={() => copy(value)}
      className="shrink-0 rounded-md bg-surface-2 px-2 py-1 text-xs font-medium text-muted transition-colors duration-(--duration-fast) hover:bg-accent-strong hover:text-on-accent"
    >
      {state === "copied" ? uiCopy.common.copied : state === "error" ? uiCopy.agent.manual : label}
    </button>
  );
}

function CodeBlock({ label, code, html }) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="section-label">{label}</span>
        <CopyButton value={code} />
      </div>
      <ShikiCode html={html} />
    </div>
  );
}

function CopyRow({ label, description, value }) {
  const { state, copy } = useCopy();
  return (
    <button
      type="button"
      onClick={() => copy(value)}
      className="group flex w-full items-center justify-between gap-3 rounded-control border border-border bg-surface px-4 py-3 text-left transition-[transform,border-color,box-shadow] duration-(--duration-fast) ease-out-expo hover:-translate-y-px hover:border-accent hover:shadow-card-hover"
    >
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-foreground group-hover:text-accent">
          {label}
        </span>
        <span className="mt-0.5 block text-xs text-muted">{description}</span>
        <span className="mt-1 block truncate font-mono text-xs text-faint">{value}</span>
      </span>
      <span
        className={
          "shrink-0 rounded-md px-2 py-1 text-xs font-medium transition-colors duration-(--duration-fast) " +
          (state === "copied"
            ? "bg-accent-soft text-accent"
            : "bg-surface-2 text-muted group-hover:bg-accent-strong group-hover:text-on-accent")
        }
      >
        {state === "copied" ? uiCopy.common.copied : uiCopy.common.copy}
      </span>
    </button>
  );
}

export default function AgentEntryPanel({ open, onClose, code }) {
  const [tab, setTab] = useState("mcp");
  const isMcp = tab === "mcp";

  return (
    <Modal open={open} onClose={onClose} title={uiCopy.agent.title}>
      <div
        role="tablist"
        aria-label={uiCopy.agent.ariaModes}
        className="grid grid-cols-2 gap-1 rounded-pill border border-border bg-surface-2 p-1"
      >
        {[
          { id: "mcp", label: "MCP" },
          { id: "a2a", label: "A2A" },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={
              "rounded-pill px-3 py-1.5 text-sm font-medium transition-colors duration-(--duration-fast) " +
              (tab === item.id
                ? "bg-surface text-foreground shadow-card"
                : "text-muted hover:text-foreground")
            }
          >
            {item.label}
          </button>
        ))}
      </div>

      <div key={tab} className="page-enter mt-4">
        {isMcp ? (
          <div className="space-y-3">
            <CodeBlock label={uiCopy.agent.clientConfig} code={MCP_CONFIG} html={code.mcpHtml} />
            <CopyRow
              label={uiCopy.agent.mcpEndpoint}
              description="Streamable HTTP"
              value={MCP_ENDPOINT}
            />
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm leading-6 text-muted">
              {uiCopy.agent.a2aIntro}
            </p>
            <CodeBlock label={uiCopy.agent.a2aExample} code={A2A_CURL} html={code.a2aHtml} />
            <CopyRow
              label="A2A Agent Card"
              description={uiCopy.agent.discovery}
              value={A2A_CARD}
            />
            <CopyRow
              label="A2A JSON-RPC"
              description={uiCopy.agent.send}
              value={A2A_ENDPOINT}
            />
          </div>
        )}
      </div>
    </Modal>
  );
}