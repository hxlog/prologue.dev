"use client";

import { copy as uiCopy } from "../../data/copy.js";

import Modal from "./modal";
import siteMetadata from "../../data/sitemetadata";
import { useCopy } from "../lib/use-copy";

export default function EmailModalPanel({ open, onClose }) {
  const { state, copy } = useCopy();
  const email = siteMetadata.email;

  return (
    <Modal open={open} onClose={onClose} title={uiCopy.email.title}>
      <p className="text-sm leading-6 text-muted">
        {uiCopy.email.intro}
      </p>

      <div className="copy-field mt-4">
        <span className="min-w-0 flex-1">{email}</span>
        <button
          type="button"
          onClick={() => copy(email)}
          className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-(--duration-fast) ${
            state === "copied"
              ? "bg-accent-soft text-accent"
              : "bg-accent-strong text-on-accent hover:bg-accent-strong/90"
          }`}
        >
          {state === "copied" ? uiCopy.common.copied : uiCopy.common.copy}
        </button>
      </div>

      {/* The badge change is visual-only; announce it for assistive tech
          (WCAG 4.1.3) without stealing focus from the button. */}
      <p className="sr-only" role="status" aria-live="polite">
        {state === "copied" ? uiCopy.email.copied : state === "error" ? uiCopy.common.copyFailed : ""}
      </p>

      {state === "error" && (
        <p className="mt-2 text-xs text-secondary">
          {uiCopy.email.copyFailedManual}
        </p>
      )}

      <p className="mt-4 text-xs text-faint">
        {uiCopy.email.or}{" "}
        <a href={`mailto:${email}`} className="link">
          {uiCopy.email.openApp}
        </a>
      </p>
    </Modal>
  );
}
