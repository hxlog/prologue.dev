"use client";

import { copy } from "../../data/copy.js";

import {
  Fragment,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from "react";
import { Dialog, DialogPanel, Transition, TransitionChild } from "@headlessui/react";
import { useRouter } from "next/navigation";
import {
  MIN_QUERY,
  isSearchConfigured,
  resetSearchCache,
  searchSite,
  sortResults,
  warmSearch,
} from "../lib/search-client";

/**
 * Site-wide search dialog.
 *
 * Interaction: ⌘K / Ctrl+K toggles it, "/" opens it when the reader is not in a
 * field, Esc / a click outside closes it (Headless UI Dialog owns focus trap,
 * scroll lock, inert background and outside-click). Results come from the
 * same-origin Cloudflare AI Search proxy at /search (worker/index.js) through
 * src/lib/search-client.js; there is no browser-side corpus.
 *
 * The panel module is loaded only when the trigger opens; the network query
 * starts after the 250 ms debounce.
 */

export default function SearchDialogPanel({ open, onClose }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [status, setStatus] = useState("idle"); // idle | loading | ready | error
  const [active, setActive] = useState(0);
  const [took, setTook] = useState(0);
  const [retryToken, setRetryToken] = useState(0);
  const [sortMode, setSortMode] = useState("relevance");
  const requestRef = useRef(null);

  // The input stays bound to the immediate value; results are computed from the
  // deferred one so typing never waits on Fuse.
  const deferredQuery = useDeferredValue(query);

  const inputRef = useRef(null);
  const listRef = useRef(null);

  /* Hide the remote service cold start before the reader types. Once per tab. */
  useEffect(() => {
    if (!open) return;
    try {
      if (sessionStorage.getItem("search-warmed")) return;
      sessionStorage.setItem("search-warmed", "1");
    } catch {
      // private mode / storage disabled: warming is still harmless
    }
    warmSearch();
  }, [open]);

  const reset = useCallback(() => {
    requestRef.current?.abort();
    requestRef.current = null;
    setQuery("");
    setResults([]);
    setStatus("idle");
    setActive(0);
    setTook(0);
  }, []);

  const close = useCallback(() => {
    onClose();
    reset();
  }, [onClose, reset]);

  /* Network search. Keep old rows on screen while the next query is in flight
     (same as the old local Fuse behaviour), debounce to avoid one AI Search
     query per keystroke, and abort stale requests so out-of-order responses
     cannot replace the current query. */
  useEffect(() => {
    if (!open) return undefined;
    const q = deferredQuery.trim();

    requestRef.current?.abort();
    requestRef.current = null;

    if (q.length < MIN_QUERY) {
      const idleTimer = setTimeout(() => {
        setResults([]);
        setStatus("idle");
        setTook(0);
      }, 0);
      return () => clearTimeout(idleTimer);
    }
    if (!isSearchConfigured()) {
      const errorTimer = setTimeout(() => {
        setResults([]);
        setStatus("error");
        setTook(0);
      }, 0);
      return () => clearTimeout(errorTimer);
    }

    const loadingTimer = setTimeout(() => setStatus("loading"), 0);
    const timer = setTimeout(() => {
      const controller = new AbortController();
      requestRef.current = controller;
      searchSite(q, { signal: controller.signal })
        .then((data) => {
          if (controller.signal.aborted) return;
          startTransition(() => {
            setResults(data.results);
            setTook(data.took);
            setStatus("ready");
            setActive(0);
          });
        })
        .catch((error) => {
          if (controller.signal.aborted || error?.name === "AbortError") return;
          if (error) {
            startTransition(() => setStatus("error"));
          }
        });
    }, 250);

    return () => {
      clearTimeout(loadingTimer);
      clearTimeout(timer);
    };
  }, [open, deferredQuery, retryToken]);

  useEffect(() => {
    if (!open) return undefined;
    return () => requestRef.current?.abort();
  }, [open]);

  /* Headless UI only applies initialFocus on mount. Reopening during the leave
     transition reuses the same Dialog, so put the caret back in the field by
     hand — otherwise the second open has focus on <body> and typing is lost. */
  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, [open]);

  /* Keep the active row in view while arrowing through a long list. */
  useEffect(() => {
    if (!open) return;
    const row = listRef.current?.querySelector('[data-active="true"]');
    row?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const go = useCallback(
    (result) => {
      if (!result) return;
      close();
      router.push(result.href);
    },
    [close, router]
  );

  /* The keyboard cursor indexes the RENDERED order: article rows first, then
     pages, then tags. `sortResults` reorders by relevance/date and the groups
     re-bucket it, so neither `results[active]` nor `sorted[active]` is the row
     under the cursor — indexing either one opened a different result than the
     highlighted one. Everything below (arrows, Enter, the highlighted row) reads
     `ordered`. */
  const sorted = sortResults(results, sortMode);
  const posts = sorted.filter((result) => result.type === "post");
  const pages = sorted.filter((result) => result.type === "page");
  const tagPages = sorted.filter((result) => result.type === "tag");
  const ordered = [...posts, ...pages, ...tagPages];

  const onInputKeyDown = (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((current) => Math.min(current + 1, Math.max(0, ordered.length - 1)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) => Math.max(current - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      go(ordered[Math.min(active, Math.max(0, ordered.length - 1))]);
    }
  };

  const loading = status === "loading";
  const showSkeleton = loading && results.length === 0;

  return (
      <Transition appear show={open} as={Fragment}>
        <Dialog
          as="div"
          className="search-dialog"
          onClose={close}
          initialFocus={inputRef}
          aria-label={copy.search.ariaLabel}
        >
          <TransitionChild
            as={Fragment}
            enter="ease-out duration-200"
            enterFrom="opacity-0"
            enterTo="opacity-100"
            leave="ease-in duration-150"
            leaveFrom="opacity-100"
            leaveTo="opacity-0"
          >
            <div className="search-dialog-backdrop" aria-hidden="true" />
          </TransitionChild>

          <div className="search-dialog-viewport">
            <TransitionChild
              as={Fragment}
              enter="ease-out duration-200"
              enterFrom="opacity-0 translate-y-1"
              enterTo="opacity-100 translate-y-0"
              leave="ease-in duration-150"
              leaveFrom="opacity-100 translate-y-0"
              leaveTo="opacity-0 translate-y-1"
            >
              <DialogPanel className="search-dialog-panel">
                <div className="search-dialog-topline" aria-hidden="true" />

                <div className="search-dialog-input">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth={1.6}
                    stroke="currentColor"
                    className="h-[18px] w-[18px] shrink-0 text-faint"
                    aria-hidden="true"
                  >
                    <circle cx="10.5" cy="10.5" r="6.5" />
                    <path strokeLinecap="round" d="m16 16 4.5 4.5" />
                  </svg>
                  <input
                    ref={inputRef}
                    id="site-search"
                    name="q"
                    type="search"
                    role="combobox"
                    aria-expanded="true"
                    aria-controls="site-search-results"
                    aria-autocomplete="list"
                    autoComplete="off"
                    spellCheck={false}
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setActive(0);
                    }}
                    onKeyDown={onInputKeyDown}
                    placeholder={copy.search.placeholder}
                  />
                  <span className="hidden sm:inline-flex">
                    <kbd>esc</kbd>
                  </span>
                </div>

                <div
                  className="search-dialog-progress"
                  data-active={loading ? "true" : undefined}
                  aria-hidden="true"
                />

                <div
                  ref={listRef}
                  id="site-search-results"
                  className="search-dialog-body"
                  data-loading={loading || undefined}
                  role="listbox"
                  aria-label={copy.search.resultsLabel}
                  aria-live="polite"
                >
                  {showSkeleton ? (
                    <div className="search-skeleton" aria-hidden="true">
                      {[0, 1, 2].map((row) => (
                        <div key={row} className="search-skeleton-row">
                          <div className="search-skeleton-line w-1/3" />
                          <div className="search-skeleton-line w-11/12" />
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {posts.length > 0 ? (
                    <>
                      <p className="search-dialog-group">
                        {copy.search.posts} <em>{posts.length}</em>
                      </p>
                      {posts.map((result, index) => (
                        <ResultRow
                          key={result.href}
                          result={result}
                          active={active === index}
                          onHover={() => setActive(index)}
                          onSelect={() => go(result)}
                        />
                      ))}
                    </>
                  ) : null}

                  {pages.length > 0 ? (
                    <>
                      <p className="search-dialog-group">
                        {copy.search.pages} <em>{pages.length}</em>
                      </p>
                      {pages.map((result, index) => {
                        const rowIndex = posts.length + index;
                        return (
                          <ResultRow
                            key={result.href}
                            result={result}
                            active={active === rowIndex}
                            onHover={() => setActive(rowIndex)}
                            onSelect={() => go(result)}
                          />
                        );
                      })}
                    </>
                  ) : null}

                  {tagPages.length > 0 ? (
                    <>
                      <p className="search-dialog-group">
                        {copy.search.tags} <em>{tagPages.length}</em>
                      </p>
                      {tagPages.map((result, index) => {
                        const rowIndex = posts.length + pages.length + index;
                        return (
                          <ResultRow
                            key={result.href}
                            result={result}
                            active={active === rowIndex}
                            onHover={() => setActive(rowIndex)}
                            onSelect={() => go(result)}
                          />
                        );
                      })}
                    </>
                  ) : null}

                  {status === "ready" && results.length === 0 ? (
                    <div className="search-dialog-empty">
                      <b>{copy.search.emptyTitle(query.trim())}</b>
                      {copy.search.emptyHint}
                    </div>
                  ) : null}

                  {status === "error" ? (
                    <div className="search-dialog-empty">
                      <b>{copy.search.errorTitle}</b>
                      {copy.search.errorHint}
                      <div>
                        <button
                          type="button"
                          className="search-dialog-retry"
                          onClick={() => {
                            resetSearchCache();
                            setRetryToken((token) => token + 1);
                          }}
                        >
                          {copy.search.retry}
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {status === "idle" ? (
                    <div className="search-dialog-hint">
                      {copy.search.minQuery(MIN_QUERY)}
                    </div>
                  ) : null}
                </div>

                <div className="search-dialog-foot">
                  <span className="search-dialog-key inline-flex">
                    <kbd>↑</kbd>
                    <kbd>↓</kbd> {copy.search.keySelect}
                  </span>
                  <span className="search-dialog-key hidden sm:inline-flex">
                    <kbd>↵</kbd> {copy.search.keyOpen}
                  </span>
                  <span className="search-dialog-key hidden sm:inline-flex">
                    <kbd>esc</kbd> {copy.search.keyClose}
                  </span>
                  <button
                    type="button"
                    className="search-dialog-sort"
                    onClick={() =>
                      setSortMode((mode) => (mode === "relevance" ? "date" : "relevance"))
                    }
                    aria-label={
                      sortMode === "relevance"
                        ? copy.search.sortToDate
                        : copy.search.sortToRelevance
                    }
                  >
                    {sortMode === "relevance" ? copy.search.sortRelevance : copy.search.sortDate} <span aria-hidden="true">↓</span>
                  </button>
                  <span className="search-dialog-count">
                    {status === "ready"
                      ? copy.search.resultCount(results.length, took)
                      : loading
                        ? copy.search.searching
                        : copy.search.idle}
                  </span>
                </div>
              </DialogPanel>
            </TransitionChild>
          </div>
        </Dialog>
      </Transition>
  );
}

function ResultRow({ result, active, onHover, onSelect }) {
  const meta =
    result.type === "page"
      ? copy.search.pages
      : result.type === "tag"
        ? copy.search.tags
        : [result.date, result.read].filter(Boolean).join(" · ");
  const score = Math.round(Math.max(0, Math.min(1, result.score || 0)) * 100);

  return (
    <a
      href={result.href}
      className="search-result"
      data-kind={result.type}
      data-score={score}
      data-active={active ? "true" : undefined}
      role="option"
      aria-selected={active ? "true" : undefined}
      onMouseEnter={onHover}
      onClick={(event) => {
        /* Keep modified clicks (open in a new tab, copy link) native. */
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
          return;
        }
        event.preventDefault();
        onSelect();
      }}
    >
      <span className="search-result-dot" aria-hidden="true" />
      <span className="search-result-title">{result.title}</span>
      <span className="search-result-snippet">
        {result.snippet.map((part, index) =>
          part.hit ? <mark key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>
        )}
      </span>
      <span className="search-result-meta">
        {meta ? <span>{meta}</span> : null}
        <span className="search-result-score" title={copy.search.scoreTitle(score)}>
          {meta ? " · " : ""}{copy.search.score(score)}
        </span>
      </span>
    </a>
  );
}