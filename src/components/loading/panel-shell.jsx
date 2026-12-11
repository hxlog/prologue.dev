"use client";

import { Dialog, DialogPanel, DialogTitle } from "@headlessui/react";

import { Line } from "./skeleton-primitives";

/**
 * Immediate shell for a lazily-loaded dialog panel.
 *
 * The panel chunks are loaded on intent, but on a slow connection the first
 * click used to render nothing at all until the chunk arrived. This shell is a
 * real Headless UI dialog (focus, Esc, backdrop) with the target panel's
 * surface and a skeleton body, so the click gets feedback in the same frame and
 * the real panel swaps in without a geometry jump.
 */
export default function PanelShell({
  title = "正在打开…",
  variant = "modal",
  error = null,
  onClose,
  onRetry,
}) {
  const search = variant === "search";
  return (
    <Dialog open onClose={onClose} className="relative z-50">
      <div className="fixed inset-0 bg-black/50 backdrop-blur-sm" aria-hidden="true" />
      <div className="fixed inset-0 flex items-center justify-center p-4">
        <DialogPanel
          className={
            search
              ? "search-dialog-panel w-full p-5"
              : "modal-panel w-full max-w-md p-6"
          }
          aria-busy="true"
        >
          <DialogTitle className="text-base font-semibold text-foreground">
            {title}
          </DialogTitle>
          <p className="sr-only" role="status">
            {error ? "面板加载失败" : "正在加载"}
          </p>
          {error ? (
            <div className="mt-4 space-y-3 text-sm text-muted">
              <p>{error}</p>
              {onRetry ? (
                <button type="button" className="btn btn-ghost" onClick={onRetry}>
                  重试
                </button>
              ) : null}
            </div>
          ) : (
            <div className="mt-4 space-y-3" aria-hidden="true">
              <Line className="text-sm" widths={[28]} />
              <Line className="text-sm" lines={3} widths={[100, 92, 68]} />
              <Line className="text-sm" lines={2} widths={[96, 60]} />
            </div>
          )}
        </DialogPanel>
      </div>
    </Dialog>
  );
}
