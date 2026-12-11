# React 19 / client-side correctness audit — prologue.dev

Scope: every `"use client"` module (40 files) under `src/components/**`, `src/app/error.js`, `src/app/global-error.js`, `src/lib/use-copy.js`, plus the browser-executed modules they pull in (`src/lib/search-client.js`, `src/lib/date.js`, `src/lib/overlay.js`, `src/lib/css-probe.js`, `src/lib/idle-preload.js`, `src/components/card.js`). Read-only: no source file was modified. No deploy, no commit.
Method: full read of the 40 client modules + the RSC trees that mount them; `yarn lint` (passes clean); `node_modules/next/dist/docs/01-app/02-guides/view-transitions.md`; the actual installed sources of `react@19.3.1`, `react-dom@19.3.1`, `next-themes@0.4.6`, `@headlessui/react@2.2.10`; measurements against the real `out/` export (gzip sizes, DOM counts, listener inventory, a runnable repro of the one P1).

**Totals: P0 = 0, P1 = 1, P2 = 3, P3 = 13.**
No P0: nothing here can break the static export, the deploy, or a first paint.

---

## P1 — must fix

### F1. Search: the keyboard cursor indexes a different array than the one it opens (`Enter` can open a different result than the highlighted row)

- **Where:** `src/components/search-dialog-panel.js:171`, `:182`, `:186-188`, `:294-302`, `:311-322`, `:331-343`
- **What is wrong:** the rendered rows are grouped by type (`[...posts, ...pages, ...tagPages]`), but `active` is used as an index into `sorted` (the raw, ungrouped, score-ordered array). When a page or tag outranks a post, the highlighted row and the row `Enter` opens diverge. The mouse path is correct (`onSelect={() => go(result)}` per row); only the keyboard path is wrong.
- **Evidence (code):**
  ```js
  const sorted = sortResults(results, sortMode);            // :171  score/date order, NOT grouped
  const posts = sorted.filter(r => r.type === "post");      // :186
  ...
  posts.map((result, index) => <ResultRow active={active === index} .../>)   // :294-298  row index = position in posts
  pages.map((result, index) => { const rowIndex = posts.length + index; ... })  // :311-312
  ...
  } else if (event.key === "Enter") { event.preventDefault(); go(sorted[active]); }  // :180-182
  ```
  The comment at `:167-170` states the intent ("The keyboard cursor indexes the rendered order, which is the grouped list below"), so this is an implementation/comment mismatch, not a design choice.
- **Evidence (runnable repro, real `sortResults` from the repo):** three results `post /blog/a (0.90)`, `page /about (0.80)`, `post /blog/c (0.70)`:
  ```
  sorted order      : post:/blog/a page:/about post:/blog/c
  rendered row order: post:/blog/a post:/blog/c page:/about
  active=1 highlighted row = /blog/c | Enter opens = /about *** MISMATCH
  active=2 highlighted row = /about | Enter opens = /blog/c *** MISMATCH
  ```
  Any query whose results mix types (a tag or page ranking above a post — e.g. `关于` → `/about`, a taxonomy word → `/tags/*`) hits it. Arrow-down one row and Enter lands on the row *below* what the user saw highlighted.
- **Why it was not caught:** `e2e/search-mock.js` returns exactly one chunk of type `post`, so the only search e2e (`e2e/ui-overlays.spec.js:5`) can never exercise mixed-type ordering; there is no assertion on `Enter` navigation, only on the result score being visible.
- **Fix:** build the rendered order once and use it for both the highlight and the action:
  ```js
  const ordered = [...posts, ...pages, ...tagPages];   // == what the DOM renders, top to bottom
  ... go(ordered[active]);
  ```
  and (optionally) derive `rowIndex` from `ordered.indexOf(result)` in the three groups so the two can never drift again.
- **Fix risk:** very low. Pure index bookkeeping in one component; no layout, no data, no bundle change. Add one e2e case (mock returning `post + page + post`) asserting `Enter` after `ArrowDown` navigates to the highlighted href.

---

## P2 — should fix

### F2. Spotlight: the cursor-tracked card decoration freezes after any scroll/resize while hovering — the exact symptom the file says it already fixed

- **Where:** `src/components/spotlight.js:68-71`, `:73`, `:98-100`, `:103-106`
- **What is wrong:** the cached `rect` is recomputed only when the hovered card *changes* (`:68`), while `invalidate()` (`:98-100`) sets `rect = null` on `scroll`, `resize` and `pointerleave`. The next `pointermove` inside the *same* card therefore fails the `card !== current` branch, hits `if (!rect) return` (`:73`), and never repaints. The decoration stays at the last written `--spot-x/--spot-y/--spot-ang` until the pointer leaves the card and re-enters.
- **Evidence:** code above, plus the file's own header, which documents this as the historical bug: *"THE BUG THIS FILE USED TO HAVE: an `if (card === current) return` guard meant the position was written once … the decoration froze where the pointer had crossed the edge."* The new guard was removed but the invalidation path re-creates it. Trigger: hover a card and scroll one wheel notch (the `scroll` listener fires with a stationary pointer, `rect` becomes `null`), then move 1 px — rim and glow stop following. Chrome does not re-fire `pointermove` on scroll under a stationary pointer, so nothing repairs the state.
- **Fix:** treat a missing rect as a cache miss:
  ```js
  if (card !== current || !rect) { current = card; rect = card.getBoundingClientRect(); }
  ```
- **Fix risk:** negligible (one boolean, same read count; a re-read only happens on the first move after a scroll/resize).

### F3. Lightbox: wheel zoom steps 1.35× per wheel *event*, so one trackpad gesture jumps 1× → 4× instantly

- **Where:** `src/components/lightbox-viewer.js:8` (`ZOOM_STEP = 1.35`), `:310-319`
- **What is wrong:** `zoomBy(event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP)` runs per wheel event with no magnitude from `deltaY`, no rAF coalescing and no debounce. A macOS/precision trackpad emits dozens of wheel events per two-finger gesture (~60-120/s), so the zoom saturates at `MAX_ZOOM` (4) in roughly 5 events (~50-100 ms) and saturates at `MIN_ZOOM` on the reverse gesture. Mouse-wheel users get one 1.35× step per notch, which is fine — the bug is trackpad/precision-wheel specific.
- **Evidence:** code above; the fix direction is the same one the site already uses elsewhere (`spotlight.js:92` "One write per frame at most"), i.e. the codebase already knows per-event work needs coalescing.
- **Fix:** accumulate `deltaY` per animation frame and apply one step per frame, or scale the exponent (`factor = Math.exp(-deltaY * 0.0015)`) and clamp per gesture.
- **Fix risk:** low, contained to the lightbox; keyboard `+`/`-` and the bar buttons already go through `zoomBy` and would keep one step per activation if the coalescing lives only in the wheel handler.

### F4. Card tag chips render two copies of every chip row (desktop + mobile) — measured 4.5 KB raw / 340 B gzip of markup that is never displayed

- **Where:** `src/components/tag-chips.js:53-61`
- **What is wrong:** both responsive groups are always rendered; CSS (`hidden … sm:inline-flex` / `inline-flex … sm:hidden`) shows exactly one. For every card there are up to 5 chip anchors in the DOM/HTML where a reader can ever see at most 3.
- **Evidence (measured on the real export):** `out/index.html` contains **18 desktop chip groups and 18 mobile chip groups**, **81 `class="chip"` anchors**, 11 `+N` buttons. Stripping the mobile duplicates removes 4,557 raw bytes and **340 B of the 83,423 B gzipped page** (0.4 %).
- **Fix (only if the byte budget is tight):** render one group and collapse the count with CSS only where it can be done without JS (`nth-child` + `sm:` variants cannot express "2 on mobile, 3 on desktop" for a variable list, so this is a real tradeoff) — or accept it and note it in the budget doc. The duplication is documented in the component comment but not measured anywhere.
- **Fix risk:** low-medium (a wrong implementation re-introduces overflow or loses chips on one breakpoint); **not worth doing on byte grounds alone** — flagging it because the repo budgets HTML+CSS as one number and this is 0.4 % of the homepage.

---

## P3 — nits / should-fix-when-touched

### F5. `formatDate` is time-zone dependent but runs in the browser, so a search row can show a different calendar day than the card
- **Where:** `src/lib/date.js:12`, `:19-23`; consumer `src/lib/search-client.js:256` in the client bundle via `search-dialog-panel.js:14-21`.
- **Evidence:** `new Intl.DateTimeFormat("zh-CN", { dateStyle: "long" })` has no `timeZone`, so it formats in the *runtime* zone. Content dates are UTC-midnight instants (`out/blog/*.html`: `dateTime="2026-10-13T00:00:00.000Z"`; `e2e/search-mock.js` uses `"2026-01-02T00:00:00.000Z"`). Server-rendered cards are formatted on the build machine (UTC or +08:00) and are correct; the search dialog formats the same instant on the reader's machine, so a reader at UTC-5 sees `2026年1月1日` for a post the card dates `2026年1月2日`. The loader already worries about exactly this class of error (`src/lib/content/load.js:80-91`: "west of UTC+8, a different calendar day"), and `formatRailDate`/`yearInBeijing` (`:51`, `:70`) pin `Asia/Shanghai` — `formatDate` does not.
- **Fix:** add `timeZone: "Asia/Shanghai"` to the `longDate` formatter (same output as today for every date on the site, which are all UTC-midnight or +08:00).
- **Risk:** none observable (build output unchanged); it only makes the browser agree with the build.

### F6. TOC observer watches every `h2/h3/h4` in the article, including ones that are not TOC entries — the "you are here" pill disappears when 相关推荐 scrolls in
- **Where:** `src/components/toc.js:39-41`
- **Evidence:** `scope.querySelectorAll("h2, h3, h4")` inside `main article`; the post page renders `<h2>相关推荐</h2>` (`src/components/related-posts.js:22`) **without an id** inside that same `<article>` (`src/app/blog/[...slug]/page.js:163, 249-258`). When it intersects, `setActiveId("")` → `activeAncestors` returns `new Set()` (`:53`) → no row is marked active.
- **Fix:** observe only the ids in `headings` (`document.getElementById(h.id)`), which also removes the "observe everything then hope" coupling.
- **Risk:** low; strictly fewer observed nodes.

### F7. A theme toggle re-renders and re-renders-with-Mermaid every diagram on the page
- **Where:** `src/components/mermaid-block.js:48-95` (effect deps include `resolvedTheme`), `src/components/themeswitch.js:8`
- **Evidence / count:** only three modules subscribe to `useTheme()` (`giscus-embed.js:12`, `mermaid-block.js:23`, `themeswitch.js:8`). `next-themes@0.4.6` re-renders context consumers only (its `ThemeProvider` returns the same `children` element, so the page subtree bails out), so the cost is: 1 ThemeSwitch + 1 GiscusEmbed (when mounted) + **one full `mermaid.initialize()` + `mermaid.render()` + `innerHTML` replacement per diagram**. The busiest current post (`out/blog/evaluating-ai-data-labeling-accuracy.html`) has **3** `.mermaid` blocks → 3 diagram re-layouts per toggle. Not a correctness bug (the theme must change), but it is the most expensive thing a toggle does and it is unbounded in the number of diagrams.
- **Fix (optional):** keep the rendered SVG and swap only a root class, or cache the SVG per theme in a module-level `Map` keyed by chart+theme.
- **Risk:** low, but it touches the documented Mermaid "classic look" contract — get a screenshot comparison first.

### F8. `role="tablist"`/`role="tab"` without any `tabpanel`, `aria-controls` or roving tabindex
- **Where:** `src/components/agent-entry-panel.js:77-102`
- **Evidence:** the trigger row uses `role="tablist"` + `aria-selected` but the content region (`:104`) has no `role="tabpanel"` / `aria-labelledby`, and both tabs stay in the tab sequence (APG requires only the selected tab to be tabbable). A screen reader announces a tab widget that has no panels.
- **Fix:** either drop the tab roles and keep two toggle buttons with `aria-pressed`, or complete the pattern (`id`/`aria-controls`, `role="tabpanel"`, `tabIndex`, arrow keys).
- **Risk:** low.

### F9. Search input declares `role="combobox"` + `aria-autocomplete="list"` but never exposes `aria-activedescendant`
- **Where:** `src/components/search-dialog-panel.js:239-257`, active row `:430-447`
- **Evidence:** `aria-expanded="true"` is hard-coded and the active `role="option"` row is only marked visually (`data-active`); with `aria-autocomplete="list"` the AT needs `aria-activedescendant` on the input (or focus on the option) to announce the arrow-key position. Also `aria-live="polite"` on the whole `role="listbox"` (`:276`) re-announces the entire result list on every keystroke.
- **Fix:** give each `ResultRow` an id and set `aria-activedescendant={activeId}`; move `aria-live` to a small status line (the `.search-dialog-count` text is already the right place).
- **Risk:** low.

### F10. Mobile nav is exposed as `role="menu"`/`role="menuitem"` but only ever holds navigation links
- **Where:** `src/components/mobile-nav-panel.js:78-101` (and the trigger's `aria-haspopup="menu"` at `mobilenav.js:79`)
- **Evidence:** all 5 children are `next/link` navigation links; a `menu` role promises an application menu (arrow-key + type-ahead semantics, no `Tab` between items). The component *also* implements a Tab trap, which a menu must not have. The behaviour is deliberate and well-tested (`e2e/ui-overlays.spec.js:114-141`), so this is semantics only.
- **Fix:** `nav` + a plain list of links (a disclosure), keeping `aria-expanded`/`aria-controls` on the trigger and the current Escape/focus-return logic.
- **Risk:** medium if done blindly (the e2e test selects by `role=menu`/`menuitem`); a semantics-only change needs those selectors updated.

### F11. The global `/rss` click interceptor calls `preventDefault()` on every click, including modified clicks
- **Where:** `src/components/rss-modal.js:43-53`
- **Evidence:** `document.addEventListener("click", openFromAbout)` with `event.preventDefault()` and no `metaKey/ctrlKey/shiftKey/altKey/button` check. It is mounted on every page (navbar, `src/components/navbar.js:49`), so it intercepts any `a[href="/rss"]` anywhere in content — measured: exactly 1 such anchor in `out/about.html`. Ctrl/Cmd-click on it (open in new tab / copy link) is cancelled and the modal opens instead. Every other delegated click handler in this codebase checks modifiers first (`lightbox-controller.js:155-163`, `navigation-skeleton.js:51-54`, `search-dialog-panel.js:441-443`), so this one is the outlier.
- **Fix:** `if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;` before `preventDefault()`, and `if (event.defaultPrevented) return;`.
- **Risk:** negligible.

### F12. `reading-progress.js` is a client boundary with no client behaviour
- **Where:** `src/components/reading-progress.js:1-10`
- **Evidence:** the component is `<div className="reading-progress" aria-hidden="true" />` — pure CSS, zero hooks, zero events ("Reading progress bar — pure CSS, zero JS"). Because of `"use client"` its code ships in a client chunk: the string `reading-progress` is present in `out/_next/static/chunks/0gno_bflfhxf6.js` in the real export.
- **Fix:** drop the directive (it is rendered from a server component, `src/app/blog/[...slug]/page.js:152`), or fold the div into the page.
- **Risk:** none — the markup and CSS are unchanged.

### F13. Theme toggle: a second toggle inside the 0.618 s reveal removes `.theme-vt` early, re-enabling the transitions the block exists to suppress
- **Where:** `src/components/themeswitch.js:44-52`
- **Evidence:** `document.startViewTransition(applyTheme).finished.then(release, release)`. Per spec, starting a new view transition skips the running one, so the first call's `finished` settles immediately and its `release` runs while the *second* transition is still animating — `.theme-vt` is removed mid-reveal and `html.theme-vt * { transition: none !important }` no longer applies (the module's own header measures 561 CSS transitions without that rule). Each toggle adds a new `.theme-vt` before starting, so the class exists again, but the stale release strips it.
- **Fix:** guard with a generation token (`const gen = ++genRef.current; release = () => { if (gen === genRef.current) root.classList.remove("theme-vt"); }`).
- **Risk:** negligible.

### F14. Tab switch resets paging through a 0 ms timeout, so a frame can paint the new tab with the previous tab's `visible` count
- **Where:** `src/components/articles.js:49-52`
- **Evidence:** `useEffect(() => { const t = setTimeout(() => setVisible(PAGE_SIZE), 0); ... }, [tabIndex])`. If the reader loaded 16 cards on 最新, then switches to a tag tab, the new tab renders 16 cards in the first commit and snaps to 8 one macrotask later — a visible jump in a layout where the tab row is above the swapped content. The reset belongs in the event that changes the tab (`onChange={(index) => { setTabIndex(index); setVisible(PAGE_SIZE); }}`), which is exactly the "effect that should be an event handler" shape.
- **Fix:** as above; `TabGroup onChange` already receives the index.
- **Risk:** none (one state update instead of two, in the same event).

### F15. `PostGrid`'s `visible` state survives a tag → tag switch
- **Where:** `src/components/post-grid.js:17`; mounted per route at `src/app/tags/[...slug]/page.js:121` with no `key`.
- **Evidence:** `/tags/*` is a persistent layout segment (`src/app/tags/layout.js`), so React reuses the same `PostGrid` instance for the new tag. If the reader pressed 加载更多 twice on tag A, tag B opens already showing 24 of its cards. Harmless but inconsistent with the archive's own "8 per page" presentation — and the `TagPendingProvider` skeleton (`tag-content-skeleton.js:8`, `SKELETON_CARDS = 8`) promises exactly 8.
- **Fix:** `<PostGrid key={slug} .../>` on the tag page (or lift the reset into the same place the skeleton is armed).
- **Risk:** none.

### F16. `useId().replace(/:/g, "")` is dead code under React 19
- **Where:** `src/components/mermaid-block.js:24`
- **Evidence:** React 18's client `useId` produced `:r0:`; React 19.3 produces a selector-safe id. Verified by rendering this exact version: `renderToStaticMarkup` of a component using `useId()` prints `<div id="_R_0_">`. The `.replace(/:/g, "")` therefore never matches, and the `Date.now()` suffix (`:78`) is the only uniqueness mechanism.
- **Fix:** keep the id as-is (the replace is harmless) or drop it; if uniqueness is the real concern, `useId` alone is already unique per mounted tree.
- **Risk:** none.

### F17. Lightbox: zooming out does not re-clamp the pan offset, so the image stays displaced after a zoom-out
- **Where:** `src/components/lightbox-viewer.js:235-244` (`zoomTo` clamps, `zoomBy` does not), `:41-49` (`clampOffset` returns `{0,0}` at `MIN_ZOOM`), transform at `:438`.
- **Evidence:** `zoomBy = (factor) => setZoom(cur => clamp(cur * factor, MIN_ZOOM, MAX_ZOOM))` never touches `offset`, while the figure renders `translate3d(offset) scale(zoom)`. Pan at 2×, then wheel/`-` back to 1×: the offset is still applied at zoom 1 and the bitmap sits off-centre. A subsequent drag cannot recover it (a drag only starts when `zoom > MIN_ZOOM`, `:345-352`); only 原始大小/`0` (`resetView`) does.
- **Fix:** `zoomBy` should also do `setOffset(cur => clampOffset(cur, next, imageRef.current))` (needs the functional form).
- **Risk:** low.

### F18. `hover-playground.js` (the /ui live demo) reads `getBoundingClientRect()` on every pointermove and never cancels its rAF on unmount
- **Where:** `src/components/ui-standard/hover-playground.js:105-129`, `:131-136`
- **Evidence:** `const rect = card.getBoundingClientRect()` per event — the exact per-move layout read `spotlight.js:95-100` documents as the thing to avoid; and the pending `requestAnimationFrame` is only cancelled in `leave`, so navigating away while hovering leaves one callback that calls `setPointer` on an unmounted component (harmless in React 18+, but it is a missing cleanup). Demo-only page.
- **Fix:** cache the rect per card (or reuse `spotlight`'s pattern) and return `() => cancelAnimationFrame(...)` from an effect/ref cleanup.
- **Risk:** none.

---

## Dead code

| Item | Where | Note |
|---|---|---|
| `useId().replace(/:/g, "")` no-op | `mermaid-block.js:24` | React 19 ids are `_R_0_`; see F16 |
| `preload` wrapper that only calls `preloadPanel` | `search-dialog.js:34-44` | two `useCallback`s for one call; the wrapper adds a dependency edge (`preload` → `preloadPanel`) and nothing else |
| `aria-expanded` on the `+N` chip button | `tag-chips.js:36` | the button is unmounted as soon as `expanded` is true, so AT can never observe `true`; the attribute is unreachable state |
| `.light` class toggle | `themeswitch.js:33` | not dead, but it duplicates next-themes' own `classList.remove(...)/add(theme)` (`next-themes@0.4.6`, `themes: ["light","dark"]`); no `.light` selector exists in `globals.css` |
| `inertBackground`/`lockScroll`/`trapFocus` | `src/lib/overlay.js` | documented as "shared by the image lightbox **and the modals**" — the modals use Headless UI's equivalents instead, so today there is exactly one caller (lightbox). Not dead, mis-documented; see D5 |

## Duplicated logic that should be shared

| # | What | Where | Notes |
|---|---|---|---|
| D1 | The entire client-navigation detection: `normalizePath`, `isTagPath`, `navigationTarget` (same-origin/anchor/modifier/download/target/nested-control checks) **plus** the three-effect pending state machine (arm at 140 ms, clear on `pathname`, hide on `popstate`/`pageshow`, 8 s safety valve) | `navigation-skeleton.js:41-48, 50-97, 107-172` and `tag-pending.js:44-51, 53-94, 96-161` | ~110 lines, byte-for-byte equivalent except "both ends must be /tags". Two capture-phase `click` listeners run on every click on every page. Extract `lib/nav-intent.js` (predicate + `usePendingNavigation({ from, to })` hook) and let both consumers pass their path filter |
| D2 | `tagFromPathname` / `activeTagFromPathname` (identical bodies, different names) | `tag-header.js:8-18` and `tag-sidebar.js:14-24` | move to `lib/tag-path.js` |
| D3 | `filenameOf` (identical) | `lightbox-controller.js:24-31` and `lightbox-viewer.js:24-32` | the viewer could receive `filename`/`sourceFilename` from the controller, which already computes both |
| D4 | Archive pager: `PAGE_SIZE = 8` + `visible` + 加载更多 | `post-grid.js:6-51` and `articles.js:8, 23, 54, 66-73` | two implementations of the same paging (and F14/F15 are the places they diverge). `usePagedList(list)` would remove both bugs by construction |
| D5 | Overlay plumbing: scroll lock (with scrollbar-gap compensation), background inerting, focus trap | `src/lib/overlay.js` vs Headless UI's `Dialog` as used by `modal.js` | two implementations of one behaviour; the lightbox one is bespoke because the lightbox is not a `<dialog>` (documented at `lightbox-viewer.js:51-59`), but any future overlay must now choose correctly |
| D6 | HTML-entity decoders | `src/lib/html-entities.js` (`decodeHtmlEntities`, 3-pass) and `src/lib/search-client.js:46-65` (`decodeEntities`, single-pass/idempotent) | deliberately different contracts (documented in both), but two decoders in one repo with no shared test |

## Best-practice notes (not bugs today)

1. **Headless UI v2 legacy `Transition`/`TransitionChild`.** `modal.js:4, 18-46` and `search-dialog-panel.js:12, 193-222` use the v1 idiom (`<Transition appear show={open} as={Fragment}><Dialog>`). @headlessui/react 2.2.10 still ships and implements them (verified in `dist/components/transition/transition.js`), so this works — but v2's documented path is `<Dialog transition ...>` / `<DialogPanel transition ...>`, and the two call sites already disagree (`modal.js` passes `appear`, the search dialog does not). Migration is mechanical and should be done together with the next Headless UI bump.
2. **`useLayoutEffect` + synchronous `setState` on /ui.** `color-system.js:216-232` and `token-list.js:92-105` call `setValues(next)` directly in the layout effect; `type-ladder.js:42-50` defers the same shape with `requestAnimationFrame` and a comment claiming "the lint rule for React 19 rejects a synchronous setState in an effect body". `react-hooks/set-state-in-effect` **is** enabled as an error in this repo (`eslint.config.mjs` → `eslint-config-next/core-web-vitals`) and does **not** flag `useLayoutEffect` (measure-then-rerender is its sanctioned use), so the rAF in `type-ladder.js` is cargo-culted from a rule that does not fire there. Pick one idiom.
3. **`Providers` + `useTheme` fan-out is otherwise clean.** `next-themes@0.4.6` returns the same `children` element on a theme change, so the page subtree does not re-render; only the 3 `useTheme` consumers do (counted in F7). Worth keeping that way — do not move theme reads into a shared layout-level client component.
4. **No `loading.js`, no server Suspense, no `prefetch={true}`** — consistent with CLAUDE.md and with the Next 16 prefetching model; nothing client-side contradicts it.
5. **`ViewTransition` usage matches the Next 16 docs exactly.** `route-transition.js:64` (`<ViewTransition exit="page-exit" enter="page-enter-fade" default="none">`) is the docs' "step 2" form: a plain string assigns the view-transition *class* and `default="none"` keeps it out of unrelated transitions (`view-transitions.md:116-124, 150-171`); the CSS targets `::view-transition-old(.page-exit)` / `::view-transition-new(.page-enter-fade)` (`globals.css:1433-1437`), and `::view-transition { pointer-events: none }` (`:1430`) is the docs' interactivity rule (`:362-368`). No misuse found, including the `html:not(.theme-vt)::view-transition-old(root)` exclusion.
6. **Static-export hygiene holds in the client layer:** no `Date.now`/`Math.random`/`new Date()`/`toLocale*` in any client render path; no browser API read during render; `<html suppressHydrationWarning>` is present for next-themes and used correctly (only the theme icon is `mounted`-gated).
7. **Listener/cost inventory (from code, per full page):** `spotlight` 4 (pointermove, scroll, resize, pointerleave) + `lightbox-controller` 4 (click, pointerover, focusin, touchstart) + `rss-modal` 1 (click) + `navigation-skeleton` 1 (capture click) + `search-dialog` 1 (keydown) + `version-guard` 4 (visibilitychange, focus, pageshow, online) + 1 `setInterval(5 min)`; on `/tags/*` add another 4 + 1 capture click (`tag-pending`); on a post page add 2 `IntersectionObserver`s (TOC, comments) which disconnect on unmount. All `add`/`remove` pairs match; `passive: true` is used for the hot paths (`pointermove`, `scroll`, `resize`, `pointerover`, `touchstart`) and correctly omitted only where `preventDefault` is required (`wheel`, `keydown`). No listener leak found.

## Adversarial pass — candidates checked and falsified (do not report these)

1. **"Home ships duplicate cards for the hidden tag tabs."** False. Headless UI v2 renders inactive `TabPanel`s as an empty, visually-hidden `<span>` (inline `clip`/`1px` style): parsing `out/index.html` finds 4 `role="tabpanel"` nodes but **0** post cards in panels 1-3: the 18 post cards in the page are 10 featured + 8 latest, and the payload carries none of the tag-tab cards; no duplication.
2. **"Missing effect dependencies."** `react-hooks/exhaustive-deps` is on (warn) and `yarn lint` exits 0 with empty output, i.e. all dependency arrays pass, and `set-state-in-effect` (error) passes too.
3. **"Hydration mismatch from the theme icon / next-themes."** No: both server and first client render take the moon branch; `mounted` gates only the swap afterwards.
4. **"`inert={!open}` is an invalid React prop."** No: React 19 supports boolean `inert`.
5. **"`flushSync` in `lightbox-controller` is illegal."** No: it is called from a promise continuation, not from a render/lifecycle.
6. **"The `useId` value can break `mermaid.render`'s `querySelector('#'+id)`."** No: React 19.3 emits `_R_0_` (verified by rendering); `:` is React 18.
7. **"Comments' 128 px fallback vs 320 px container causes a footer shift."** No: the exported HTML contains the real `#comments`/`min-h-[320px]` container, not the `h-32` `loading` fallback — the fallback never ships.
8. **"`lockScroll` is not ref-counted although its comment claims it is."** True as a statement, but unreachable: the only caller is the lightbox, and the modals use Headless UI's own scroll lock. Latent only if a second caller is added; not reported as a bug.
9. **"`themeswitch` leaves `.theme-vt` stuck on a rejected transition."** False: `.then(release, release)` handles both outcomes (`:52`) — the real defect is the *opposite* case (F13, early release).
10. **"`aria-hidden` + `sr-only` in `tag-header.js:56` is contradictory."** Intentional (AI Search reads the header text; readers must not). No action.

## Not verified / out of scope

- No browser session was run; F1 is proven by executing the repo's real `sortResults` + the dialog's grouping, F2/F3/F17 are proven by code path analysis. Everything else cited is measured on the exported files or read from installed sources.
- Cloudflare/Worker/CDN behaviour is not implicated by any client component (the only network call in the browser is the same-origin `/search` POST from `search-client.js`, which sets `cache: no-store` implicitly by `POST` and `credentials: "omit"`; `version.json` is fetched with `cache:"no-store"`).
- The server-side counterpart of several items (RSC payload size, `params`-as-Promise) belongs to another area.
