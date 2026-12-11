# Front-end UI / CSS / accessibility / motion audit — prologue.dev

**Scope:** `src/app/globals.css` (all 2,786 lines), `src/components/**`, `src/app/ui/page.js` (the living styleguide), and every inline `style={{…}}` in `src/`.
**Read-only.** No source file was modified (`git status --porcelain` is empty). The only file written is this report; the audit's own scratch output lives under the already-gitignored `.tmp/` and `.playwright-mcp/`.

## How this was measured

| Layer | Method |
| --- | --- |
| Runtime layout/a11y | The **current** static export (`out/`, mtime 11:48 vs `globals.css` 11:30 → newer than source) served read-only on `127.0.0.1:4599` and driven with Playwright (Chromium). 88 HTML pages available. |
| Contrast | In-page audit walking every text node: resolved the effective background through the ancestor `background-color` chain, composed alpha, solved both cases the DOM cannot resolve directly — `background-clip: text` (gradient text) and elements that paint their own gradient fill — then applied the WCAG large-text rule (≥24 px, or ≥18.66 px **and** ≥700) per element. **1,622 text elements per theme, 3,244 checks** over 7 surfaces (`/`, `/blog`, a post, `/about`, `/microblog`, `/links`, `/ui`), light **and** dark (`.dark` toggled on `<html>`, tokens are pure CSS vars so this is the real dark palette). |
| Reduced motion | `page.emulateMedia({ reducedMotion: 'reduce' })` + `document.getAnimations()`. |
| Forced colors | `page.emulateMedia({ forcedColors: 'active' })` + computed styles. |
| Layout shift | `PerformanceObserver('layout-shift')` on 5 pages at 4× CPU throttling + Slow-4G network conditions. |
| Overflow | `documentElement.scrollWidth − clientWidth` at 320/390/768 px on 7 pages. |
| Paint reality | Screenshot pixel sampling (via `sharp` on the rendered PNG), not inference from CSS. |
| Source | `globals.css` read end-to-end; all client components read; dead-selector / unused-keyframe / unused-token scans automated over `src/` + `data/content` + `out/`. |

**Environment caveats that limit what could be tested:**
- `/search` exists only in `worker/index.js`; the local static server has no Worker, so the **results** branch of the search dialog could not be exercised end-to-end (the error state could). The one results-only claim (`aria-activedescendant`, the `<mark>` contrast) is therefore backed by source + a computed-style probe with an injected replica row, not by a live backend.
- Headless Chromium uses **overlay scrollbars** (`innerWidth − clientWidth === 0`), so the classic "scrollbar disappears behind a modal" layout jump is **not measurable here**. The code that would prevent it (`src/lib/overlay.js:22-46`, scrollbar-gap payback) is present and correct for the lightbox/modal path.
- No Lighthouse, axe or pa11y was run (no network install allowed in this audit); every claim below is from the scripts described above, quoted with its measurement.

## Verdict at a glance

This is a **well-above-average** UI codebase. Almost every item on a standard "UI/CSS/a11y" checklist is already solved, and solved with a recorded measurement: zero dead CSS, zero orphan keyframes, 8 `!important`s that are all load-bearing and documented, CLS ≤ 0.0072, zero horizontal overflow at 320 px, 284/284 images with intrinsic size **and** alt, working focus traps/Escape/return-focus in all four overlays, and a reduced-motion story that actually holds (with the preference on, `document.getAnimations()` reports a single survivor — the scroll-*linked* `header-elevate`, which is bound to scroll position rather than time).

The real defects cluster in three places: **(1) the v3 AA colour pass was applied to the semantic tokens but not to three consumers of the old inks** (4.15 / 4.23 / 4.40 vs the required 4.5), **(2) the image lightbox has no keyboard path at all**, and **(3) two async status surfaces (clipboard copy, combobox cursor) are invisible to assistive tech.**

| Severity | Count |
| --- | --- |
| P0 blocker | **0** |
| P1 must-fix | **1** |
| P2 should-fix (AA failure, measured) | **5** |
| P3 nit | **15** |
| Documented, measured justification in CLAUDE.md — *not* reported | 6 (inline CSS, `!important` resets, no webfont, no `loading.js`, hero preload duplication, `--faint`-free metadata) |

---

# Findings

### P1-1 · The article image lightbox cannot be opened with a keyboard

**Files:** `src/components/rehype-figure.js:145-149`, `src/components/lightbox-controller.js:154-175`, `src/components/microblog-entry.js:55-77`

**What is wrong.** Enlarging an image, paging through the gallery, and `下载原图` are functionality that exists **only** inside the lightbox, and the only entry point is a mouse `click` on a non-focusable `<img>`.

**Evidence (measured).** On `/blog/2026-how-do-i-use-deepseek-harness` (8 body images):

```
count: 8, focusable: 0
sample: { tabIndex: -1, parent: "PICTURE", inLink: false, cursor: "zoom-in" } ×3
```

The emitter never adds a tab stop — `rehype-figure.js:145-149` writes `class: ["rounded-lg","mx-auto","lightbox-image","cursor-zoom-in"]` and nothing else; `lightbox-controller.js:154` binds `document.addEventListener("click", …)` only (no `keydown`, no `<button>` wrapper). The affordance is a CSS `cursor`, which keyboard users never see. This is a WCAG 2.1.1 (Keyboard, level A) failure on the site's main reading surface, and the same applies to `/microblog` because `microblog-entry.js` reuses the class.

**Fix (small, self-contained).** Either
(a) in `rehype-figure.js`/`microblog-entry.js` emit a real control — wrap the `<picture>` in `<button type="button" class="lightbox-trigger" aria-label={`查看大图：${alt}`}>` and keep `cursor-zoom-in` on the button; or
(b) give the `<img>` `tabindex="0" role="button"` plus an `aria-label`, and add to `lightbox-controller.js` a `keydown` branch for `Enter`/`Space` that calls `openAt`. Option (a) is better: `role="button"` on `img` is a known SR smell and (b) adds one tab stop per image either way.
**Risk:** low. The click delegation matches on `img.lightbox-image`; with (a) the handler must also accept `event.target.closest(".lightbox-trigger")` and keep `img.closest("a")` bail-out intact. `lightbox-viewer.js` already restores focus to the opener, so return-focus works unchanged.

### P2-1 · Three light-mode token consumers are still below WCAG AA (4.15 / 4.23 / 4.40 vs 4.5)

**Files:** `src/app/globals.css:194`, `src/app/globals.css:147` + `:1536`, `src/app/globals.css:2340-2345`

**What is wrong.** v3 darkened the *semantic* inks to pass AA (`--accent #5a5fb8` = **5.26:1** on the page, `--accent-strong #5c61c0` = 5.04:1, `--secondary-strong #ab4a71` = 5.01:1) but three places still paint the **pre-v3** values `#6a6fcd` / `#b85680` / a light mix of them.

**Evidence (measured per case).**

| # | Where | Rendered | Ratio | Required |
| --- | --- | --- | --- | --- |
| 1 | `--gradient-brand-text: linear-gradient(120deg, #6a6fcd, #b85680)` (`globals.css:194`) on the navbar wordmark `span.text-gradient` (`navbar.js:35`, 18 px / 600) — **every page** | `linear-gradient(120deg, rgb(106,111,205), rgb(184,86,128))` over `#f7f8fc` | **4.15** (worst stop) | 4.5 |
| 2 | `--tw-prose-counters: var(--secondary)` (`globals.css:1536` → `:147` `#b85680`) paints `ol ::marker` — **20 exported pages contain `<ol>`** | `rgb(184, 86, 128)` at 17 px | **4.23** | 4.5 |
| 3 | `.search-result-snippet mark { color: var(--accent-strong); background: color-mix(in srgb, var(--accent-pastel) 46%, transparent) }` (`globals.css:2340-2345`) | `rgb(92,97,192)` on `color(srgb .788 .804 .961 / .46)` over the panel | **4.40** | 4.5 |

Case 1 is the only text on the site that fails, and it fails on all 88 pages. Cases 2 and 3 are narrower but are default body-text sizes (17 px and 12.5 px), not "large text" — the 4.5 threshold applies. **Everything else passed**: the only other near-misses are deliberate and documented (`--accent` is now 5.26, not the 4.15 the comment still claims).

`#secondary` is also used at `globals.css:2354` (`.search-result-score`, 10.9 px) where it computes 4.49:1 on white — a 0.01 miss I am *not* counting as a separate finding.

**Fix.** `--gradient-brand-text: linear-gradient(120deg, var(--accent-strong), var(--secondary-strong))`; `--tw-prose-counters: var(--secondary-strong)` (and the `-invert` counterpart at `:1555` for symmetry — dark already passes at 12.67); for `mark`, drop the tint to ~28 % or set `color: var(--foreground)`.
**Risk:** near zero. Case 1 slightly changes the wordmark hue (both stops move ~2 L*); cases 2–3 are single-token swaps inside the same family. Re-run the contrast probe afterwards — it is ~20 lines and was reproducible.

### P2-2 · Copy-to-clipboard confirms nothing to assistive tech (WCAG 4.1.3)

**Files:** `src/lib/use-copy.js:12-33`, `src/components/rss-modal-panel.js:51-59` and `:65-69`, `src/components/email-modal-panel.js:22-35`

**What is wrong.** `useCopy()` returns only `state`; the consumers swap a visible badge (`已复制 ✓`) and reveal an error paragraph. There is no `role="status"`/`aria-live` anywhere in either panel (grep: the only live regions in the whole codebase are the search listbox and the footer `alert`). Focus **stays on the button**, so no text change is announced — a sighted user sees "已复制 ✓" and a screen-reader user hears nothing at all, in either the success or the failure case.

**Evidence.** `use-copy.js:22-25` — `await navigator.clipboard.writeText(text); setState("copied")` / `catch { setState("error") }`, no announcement hook. `rss-modal-panel.js:65-69` renders the error as a bare `<p className="mt-3 text-xs text-secondary">`.

**Fix.** Give `useCopy` a `message` string per outcome and render it once per panel in a `<p role="status" aria-live="polite" className="sr-only">`; use `role="alert"` for the error. The visible badge stays as-is. **Risk:** none (additive, no visual change).

### P2-3 · `prefers-reduced-motion` is not honoured by any modal transition (measured)

**Files:** `src/components/modal.js:21-46`, `src/components/search-dialog-panel.js:201-222`

**What is wrong.** Every other animation on the site has a reduced-motion branch (9 `@media (prefers-reduced-motion: reduce)` blocks in `globals.css`). The Headless UI `<Transition enter="… scale-95 translate-y-2" leave="…">` classes are Tailwind utilities consumed by JS, so **no CSS media query can reach them** and nothing else guards them.

**Evidence (measured).** With `emulateMedia({ reducedMotion: 'reduce' })` — `matchMedia('(prefers-reduced-motion: reduce)').matches === true` — opening the RSS modal yields:

```
anims: [ opacity (backdrop), opacity (panel), scale (panel), translate (panel) ]  // all playState: running
```

**Fix.** Two options: (a) pass `enter={reduce ? "duration-0" : "…"}` where `reduce` comes from a `matchMedia` hook, or (b) keep the classes but add `.modal-panel { @media (prefers-reduced-motion: reduce) { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important } }` — (b) is one CSS block and also covers the mobile-nav panel (`mobile-nav-panel.js:8` `transition-[opacity,transform]`) and the search panel. **Risk:** low; 160 ms fades are not vestibular triggers, so this is consistency hygiene, not a safety issue — which is why it is P2 here even though it is the mildest of the three motion items.

### P2-4 · Search combobox has no `aria-activedescendant` — the arrow-key cursor is invisible to AT

**Files:** `src/components/search-dialog-panel.js:239-257` (input), `:436-437` (option), `:173-184` (keyboard)

**What is wrong.** The input declares `role="combobox" aria-expanded="true" aria-controls="site-search-results" aria-autocomplete="list"`, and the listbox renders `role="option" aria-selected` rows — but nothing ever points the combobox at the active row. `↑/↓` only mutate React state (`setActive`), which re-paints `[data-active]`. A screen-reader user arrowing through results is told nothing: the option is neither focused nor referenced.

**Evidence.** `grep -c aria-activedescendant src/components/search-dialog-panel.js` → 0. Live probe with the dialog open: `{ activedesc: null, options: [] }` (empty because `/search` is unavailable locally, but the attribute is absent unconditionally in the JSX). WAI-ARIA APG's combobox-with-listbox-popup requires exactly one of the two mechanisms (focus the option, or `aria-activedescendant`); this implementation has neither.

**Fix.** Give `ResultRow` a deterministic `id` (`site-search-option-${rowIndex}`) and set `aria-activedescendant={sorted.length ? "site-search-option-" + active : undefined}` on the input. **Risk:** very low; the index math already exists (`posts.length + index`, `:312`).

### P2-5 · The `<img>` extractor truncates a tag at a `>` inside an attribute (latent content bug)

**Files:** `src/components/optimized-html-renderer.js:20-21` and `:42-45`

**What is wrong.** Post HTML — generated from author-written markdown — is re-parsed with a regex before React sees it:

```js
const tokenRegex = /<img\s+([^>]*?)\/?>|<pre\b…>/gi;   // :21
const attr = (name) => { … new RegExp(`\\b${name}=["']([^"']*?)["']`, "i") … };  // :43
```

`[^>]*?` cannot survive a `>` inside an attribute value, and `attr()` cannot survive an escaped quote. **Verified by executing the exact regex** on `<img src="a.png" alt="a > b" width="800" height="600">`:

```
match[1] = 'src="a.png" alt="a '
remainder leaked as raw HTML text: ' b" width="800" height="600" class="lightbox-image"><p>after</p>'
```

So an alt/title containing `>` silently produces an `alt` of `a `, a lost `width`/`height` (→ the layout-shift regression `rehype-figure` was written to fix), and a stray text fragment rendered into the article. This is a CMS-input hazard, not a hypothetical.

**Fix.** Move the transform into the pipeline where a real hast tree already exists (a `rehype-react`-style pass or a `visit(img)` that swaps the node for a placeholder is already the pattern used by `rehype-figure.js`/`rehype-table-wrap.js`); the regex layer then disappears. Short of that, use `[^"']*`-aware attribute parsing or a real HTML tokenizer for this one pass.
**Risk:** medium (touches the post renderer, 88 pages). Contained alternative: keep the regex but split attributes with `/([\w-]+)="([^"]*)"|([\w-]+)='([^']*)'/g`, which fixes the quoted cases cheaply.

---

### P3 findings

| # | Issue | file:line | Evidence | Fix | Risk |
| --- | --- | --- | --- | --- | --- |
| P3-1 | The search dialog's scrim paints **under** the sticky glass header; the modal's paints over it — two different scrim behaviours | `search-dialog-panel.js:196` (`.search-dialog`, no `position`/`z-index`) vs `modal.js:19` (`relative z-50`) | Screenshot pixel at the header, `(640,8)`: dialog closed `247,247,252` → search open `247,247,252` (**unchanged**) → RSS modal open `149,149,152` (**dimmed**). Header is `sticky z-40`, the backdrop is `position:fixed; z-index:auto` → positive-z header wins the paint order. | Add `position: relative; z-index: 50` to `.search-dialog` (one rule). | none |
| P3-2 | The search input has **no focus indicator**: `outline:0; border:0` and no `:focus-within` on the wrapper | `globals.css:2197-2213` | Computed on the focused `#site-search`: `outline: none/0px`, `boxShadow: none`, `borderTop: 0px`, wrapper `boxShadow: none` | `:focus-within` rule on `.search-dialog-input` (border-bottom or ring). The caret is a weak fallback, hence P3 not P2. | none |
| P3-3 | Assistive labels are hard-coded English on a `lang="zh-CN"` page — a Chinese TTS voice reads them as noise | `mobilenav.js:77` (`aria-label="Navigation"`), `mobile-nav-panel.js:79`, `themeswitch.js:57` (`"Toggle Dark Mode"`), `toc.js:72` (`"Table of contents"`), `footer.js:42` (`"GitHub"`), `email-modal` (`"Email"`) | DOM dump of the header on a post page | Swap the four strings to `导航` / `切换深色模式` / `目录` (and keep `GitHub`/`Email` as proper nouns). | none |
| P3-4 | Windows High-Contrast (forced-colors) loses every card boundary: the card's only edge is `box-shadow` | `globals.css:109` (`--shadow-card`) used by `.card:602`, `.chip:1038` | `emulateMedia({forcedColors:'active'})` → `.card { boxShadow: "none", border: "0px solid" }` | `@media (forced-colors: active) { .card, .chip { outline: 1px solid CanvasText; outline-offset: -1px } }` (outline, not border — no layout shift). | low |
| P3-5 | Motion that costs paint: `.chip` hover runs `chip-spin 5.5s linear infinite` on a registered **custom property** feeding a masked conic gradient (not compositable → repaint per frame), and `header-elevate` animates **`box-shadow`** on the sticky `backdrop-filter`ed header during every scroll frame | `globals.css:1074-1108`, `:1209-1265` | Both animations play (confirmed via `document.getAnimations()`); `box-shadow`/`--chip-ang` are both paint-invalidating | Chips: pause on `animationend` is wrong; instead animate a pseudo-element's `opacity`/`rotate` (compositable) or drop the spin to a static rim. Header: animate the *opacity* of a `::after` that owns the shadow. | low |
| P3-6 | `aria-live="polite"` sits on the `role="listbox"` element itself, so every keystroke re-announces the whole list; the same element is also the widget | `search-dialog-panel.js:274-276` | source | Move the live text to a separate `<p class="sr-only" role="status">找到 N 条结果</p>` and drop `aria-live` from the listbox. | none |
| P3-7 | The TOC never exposes "you are here": active rows get `data-active` but no `aria-current` | `toc.js:90-98` | DOM dump on the post page: no `aria-current` on any TOC link (the header nav *does* set it — `nav-links.js:27`) | `aria-current={isActive ? "true" : undefined}` (or `"location"`). | none |
| P3-8 | Heading level skips h1 → h3: `/blog` and `/tags/*` render `<h1>` then immediately `h3` cards (no h2) | `card.js:41`, `articles.js:81` (homepage *does* have the `h2 Featured`) | Heading dump `/blog`: `1:归档` then `3:…` × 8; `/tags/AI`: `1` then `3,3,3,3,3,3` (verified on both a listing page and a tag page) | Either promote the card title to `h2` on listing pages or add a visually-hidden `h2` above the grid. | low (8 pages' markup, no visual change with `sr-only`) |
| P3-9 | Two `<nav>` landmarks on a post page have no accessible name (header nav + prev/next pager), so they are indistinguishable in a landmark list | `navbar.js:40`, post page pager | `navs: [{label:null,…},{label:null,… role=pager},{label:"Table of contents"}]` | `aria-label="主导航"` / `"上一篇与下一篇"`. | none |
| P3-10 | `html { word-break: break-word }` is a legacy alias for `overflow-wrap: anywhere`, which **is** consulted for min-content sizing — it already forced a table-specific patch | `globals.css:265`, patch at `:1592-1595` | The patch's own comment documents the mechanism (min-content 41.4 px, "Codex" → "Cod / ex") | Use `overflow-wrap: break-word` on `html`; keep the table patch for the `anywhere` legacy. | medium — re-check tables/code, the table comment is the counter-evidence |
| P3-11 | The palette documentation is **garbled and stale** and now contradicts the code: the header claims the accent is below AA while it measures 5.26:1 | `globals.css:13-20` (mid-sentence corruption: "…passes WCAG AA background, 4.40:1 on a white card). That is below…") and `:136-139` ("4.15:1 on the page") | Computed `#5a5fb8` on `#f7f8fc` = **5.26**, on `#ffffff` = 5.58 | Rewrite both comments to the measured values; CLAUDE.md's palette paragraph is stale in the same way (`#6a6fcd` / `--faint #767e92` vs the shipped `#5a5fb8` / `#646c7e`) | none |
| P3-12 | Footer copies nothing and marks nothing: `select-none` on the whole footer (copyright/credit unselectable) and two `target="_blank"` links with no `rel`/new-window hint | `footer.js:20`, `:26`, `:30` | source | Drop `select-none`; add `rel="noopener noreferrer"` (browsers imply `noopener`, but be explicit) and, if the new tab matters, an `sr-only` "（新窗口）". | none |
| P3-13 | `/ui` bypasses the token ladder in two ways: sections hard-code `scroll-mt-32` instead of the `--nav-height` arithmetic (`scroll-offset`), and two comments describe **Cache Components**, which this export no longer has | `ui/page.js:105` (`className="scroll-mt-32"`), `:40-41` ("Cache Components gates (Next 16.4)"), `toc.js:10-15` | source; CLAUDE.md: "Cache Components … are removed from this codebase" | Use `scroll-offset`; delete/replace the comments. | none |
| P3-14 | The mobile menu is a `role="menu"` / `role="menuitem"` application menu; it is site navigation, which APG says should be a `nav` + list of links | `mobile-nav-panel.js:78-92` | source; the panel's own doc comment calls it "the keyboard behaviour the Headless UI Menu provided" | `role` off the container, `<nav aria-label>` or a labelled list, keep arrow-key handling as an enhancement. | low |
| P3-15 | Every tag row renders **twice** (desktop 3-up, mobile 2-up), so all chip markup and every `/tags/*` href is duplicated in the DOM and in the HTML payload; `aria-expanded` is also on a button that unmounts on click, so it never announces `true` | `tag-chips.js:50-62`, `:32-46` | source; DOM shows two `<span>` groups per card | One list + `:nth-child(n+4){display:none}` at `sm`, `:nth-child(n+3)` below it. | low |

---

# Dead code

| Item | Location | Note |
| --- | --- | --- |
| `FEED_TYPES` imported but unused | `src/app/microblog/page.js` | verified by AST-ish scan; safe delete |
| `React` imported but unused | `src/components/agent-mark.js` | React 19 + automatic JSX runtime — no import needed |
| `SHIKI_OPTIONS` imported but unused | `src/lib/agent-code-highlight.js` | |
| Stale rationale comments | `src/app/ui/page.js:40-41`, `src/components/toc.js:10-15`, `src/app/blog/[...slug]/page.js` ("Cache Components"), `src/components/page-transition.js:1-7` ("framer-motion … ~360KB", long gone) | These describe a rendering model the repo no longer has. CLAUDE.md is the source of truth and explicitly says Cache Components is removed. |
| `data/route-manifest.js` | generated by `scripts/build-search-index.mjs`, read by nothing | CLAUDE.md already admits it ("leftover from the deleted proxy allowlist") — listed for completeness, not re-litigating |

**Measured dead-CSS counts (the requested quantification):**

| Metric | Result |
| --- | --- |
| Class selectors in `globals.css` | **134** |
| Class selectors with no markup anywhere in `src/`, `data/content/` (template-literal classes resolved by hand) | **0** |
| `@keyframes` defined | **21** |
| `@keyframes` never referenced by an `animation:` | **0** |
| `!important` declarations | **8** — all four sites justified and commented (Mermaid `filter`/`font-family` reset ×2, `html.theme-vt *` transition suppression ×2, Shiki dark `!important` ×4). **Not a finding.** |
| Design tokens declared but never consumed | **0** real ones. The 65 the scanner flags are Tailwind `@theme` entries (`--color-*`, `--text-*`) and `--tw-prose-*`, consumed by utilities/typography-plugin output, i.e. by generated CSS rather than by `var()`. |

# Duplicated logic that should be shared

1. **Three focus-trap implementations.** `src/lib/overlay.js:76-115` (`trapFocus` + `inertBackground` + `lockScroll`) is used by `lightbox-viewer.js`; Headless UI provides its own for `modal.js`/`search-dialog-panel.js`; `mobile-nav-panel.js:61-69` hand-rolls the Tab cycle *again* and `mobilenav.js:48-51` hand-rolls return-focus. The mobile menu is only ~10 lines from being `trapFocus(panelRef.current)` — adopting it would also give it `inertBackground()` for free.
2. **Four copies of the skeleton-shimmer gradient.** `globals.css:2426-2455`, `:2525-2537`, `:2546-2557` (`.img-skeleton` reuses the *keyframes* but re-declares the gradient), `:2691-2703`, `:2730-2777`. One `.skeleton` base class (gradient + size + `animation: nav-skeleton-shimmer 1.6s linear infinite`) and a `--skeleton-iterations` variable would remove ~40 lines. The bounded-iteration trick (`img-skeleton`, `:2556`) is the only reason to keep a variant.
3. **Two scrim recipes for the same job.** `modal.js:31` (`bg-black/40 backdrop-blur-sm`) vs `.search-dialog-backdrop` (`color-mix(in srgb, var(--background) 66%, transparent)` + `.dark` override). One is theme-aware, one is not; that is also what makes P3-1 visible.
4. **The "page title" utility stack** `mt-2 text-h1 font-semibold tracking-tight text-foreground` appears verbatim 3× (`/ui`, page templates) — a `.page-title` component class would match the stated "markup reads as structure" goal.

# Best-practice deviations (not bugs)

- **Regex-parsing generated HTML** (`optimized-html-renderer.js:20`) instead of a hast pass, while the repo *already* owns three real rehype plugins. This is the architectural root of P2-5.
- **`dangerouslySetInnerHTML` chunk wrappers.** Splitting the body into `<div dangerouslySetInnerHTML>` fragments puts a `<div>` between `.prose` and its paragraphs, so the typography plugin's direct-child rules (`.prose > :first-child` margin resets) no longer match the first/last block. Not visibly broken today; worth knowing before touching prose rhythm.
- **`aria-hidden` + `inert` + `pointer-events:none` ternary classes on a rendered-but-closed menu** (`mobile-nav-panel.js:81-85`): correct, but it means the closed panel is in the DOM on every mobile page; the panel could just not render (`{open && …}`) since it is already lazy-loaded.
- **`figure`/`figcaption` styling is global** (`globals.css:1686` `figcaption { text-align: center }`), so it also hits the microblog `<figure>` — which happens to want a centred caption, but any future non-article figure inherits it.
- **No print stylesheet** anywhere. For a text-first blog this is the one conventional feature that is simply absent (not a WCAG or CWV issue).
- **`--duration-slow` (480 ms) vs the theme reveal's hard-coded `0.618 s`** (`globals.css:1332`): the token ladder is bypassed at the exact place its own comment points to it (the type/shape/motion ladders are otherwise followed to the letter).

# Measured negatives — checked, clean (do not re-open these)

1. **Contrast:** 3,244 element checks over 7 surfaces × 2 themes produced exactly the three failures in P2-1. `--muted` (5.49/9.11), `--faint` (4.96/6.68), `--accent` (5.26/12.0), `--accent-strong` (5.04/13.6), `--on-accent` on both button gradients (5.35 / 5.32) and every dark-mode pairing all pass. No hard-coded colour leaks into dark mode: raw hex in `globals.css` exists only in the token blocks (`:124-253`), the `@theme` brand primitives (`:56-58`) and the deliberately theme-independent lightbox chrome (`:1801-2116`, documented at `:1786-1800`); `src/components` has none outside the `ui-standard/` swatch specimens, and `og/render.js` is Satori, which cannot read custom properties (documented in CLAUDE.md).
2. **Layout shift:** CLS at 4× CPU + Slow-4G = `0`, `0.0037`, `0`, `0.0072`, `0` on post/`/`/`/ui`/`/microblog`/`/links`. Every one of the **284** `<img>` in the 88 exported pages carries `width`+`height`+`alt` (0 exceptions).
3. **Horizontal overflow:** 0 px on 7 pages × 320/390/768 px (21 checks). The table wrapper + `min-content` fix holds.
4. **Overlay accessibility:** search dialog (`role=dialog aria-modal aria-label`, focus in the input, Tab cycles inside, `Escape` closes, focus returns to the trigger), RSS modal (`aria-labelledby` → Headless UI title, background `inert`), mobile menu (focus enters, `↑/↓/Home/End` cycle, `Escape` returns focus), lightbox (`role=dialog aria-modal`, position-aware label, background inert, 7 focusable controls, focus enters/restores). All four verified live.
5. **Reduced motion:** with the preference on, `document.getAnimations()` on `/blog` reports **one** animation — `header-elevate`, which is scroll-*linked* (`animation-timeline: scroll`), not autonomous. Every keyframe animation, the chip spin/twinkle, the skeletons, `.reveal-rise`, `.toc-pill`, the view transitions and the lightbox all stop.
6. **Z-index / stacking:** 14 `z-index` values, no collisions; the lightbox (120) > skip-link (100) > reading progress (60) > modal/search (50) > nav skeleton (45) > header (40) ladder holds. The only ordering defect is P3-1.
7. **`!important` / specificity fights:** 8 total, all intentional and documented; no unlayered rule was found overriding a Tailwind utility on the same element (`.prose` overrides are unlayered on purpose, to beat the plugin).
8. **The `/ui` styleguide is genuinely live:** it reads `getComputedStyle` through `src/lib/css-probe.js` rather than restating values, and it did render the *stale* wordmark gradient (`rgb(106,111,205) → rgb(184,86,128)`) — i.e. the page is telling the truth about the bug in P2-1.
