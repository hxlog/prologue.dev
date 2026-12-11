"use client";

import { copy as uiCopy } from "../../data/copy.js";

import { useState } from "react";
import Modal from "./modal";
import siteMetadata, { wechatofficialaccount } from "../../data/sitemetadata";
import { useCopy } from "../lib/use-copy";

const SITE = String(siteMetadata.siteUrl || "").replace(/\/+$/, "");

const FEEDS = [
  { key: "wechat", ...uiCopy.rss.feeds.wechat, url: wechatofficialaccount },
  { key: "rss", ...uiCopy.rss.feeds.rss, url: `${SITE}/rss` },
  { key: "atom", ...uiCopy.rss.feeds.atom, url: `${SITE}/atomfeed` },
  { key: "json", ...uiCopy.rss.feeds.json, url: `${SITE}/jsonfeed` },
  { key: "microblog", ...uiCopy.rss.feeds.microblog, url: `${SITE}/microblog/rss` },
];

export default function RssModalPanel({ open, onClose }) {
  const [copiedKey, setCopiedKey] = useState(null);
  const { state, copy } = useCopy();

  const copyFeed = (feed) => {
    copy(feed.url);
    setCopiedKey(feed.key);
  };

  return (
    <Modal open={open} onClose={onClose} title={uiCopy.rss.title}>
      <p className="text-sm leading-6 text-muted">
        {uiCopy.rss.intro}
        <span className="font-medium text-accent">{uiCopy.rss.fullText}</span>
        {uiCopy.rss.introRest}
      </p>

      <ul className="mt-4 space-y-2.5">
        {FEEDS.map((feed) => (
          <li key={feed.key}>
            <button
              type="button"
              onClick={() => copyFeed(feed)}
              className="group flex w-full items-center justify-between gap-3 rounded-control border border-border bg-surface px-4 py-3 text-left transition-[transform,border-color,box-shadow] duration-(--duration-fast) ease-out-expo hover:-translate-y-px hover:border-accent hover:shadow-card-hover"
            >
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-foreground group-hover:text-accent">
                  {feed.label} · {feed.desc}
                </span>
                <span className="mt-0.5 block truncate font-mono text-xs text-faint">
                  {feed.url}
                </span>
              </span>
              <span
                className={`shrink-0 rounded-md px-2 py-1 text-xs font-medium transition-colors duration-(--duration-fast) ${
                  state === "copied" && copiedKey === feed.key
                    ? "bg-accent-soft text-accent"
                    : "bg-surface-2 text-muted group-hover:bg-accent-strong group-hover:text-on-accent"
                }`}
              >
                {state === "copied" && copiedKey === feed.key ? uiCopy.common.copied : uiCopy.common.copy}
              </span>
            </button>
          </li>
        ))}
      </ul>

      {/* The "已复制 ✓" badge is a visual-only state change; this live region
          announces the result to assistive tech without moving focus
          (WCAG 4.1.3). It stays mounted so a change is actually announced. */}
      <p className="sr-only" role="status" aria-live="polite">
        {state === "copied" && copiedKey
          ? FEEDS.find((feed) => feed.key === copiedKey)?.copied || uiCopy.common.copied
          : state === "error"
            ? uiCopy.common.copyFailed
            : ""}
      </p>

      {state === "error" && (
        <p className="mt-3 text-xs text-secondary">
          {uiCopy.rss.copyFailedManual}
        </p>
      )}
    </Modal>
  );
}
