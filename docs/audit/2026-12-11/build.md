# Build / CI / release-process / code-reuse audit — prologue.dev

Read-only audit. Nothing in the repo was modified. The only file written is this one.

- Repo: `D:\prologue.dev`, HEAD `1ef646070768` (2026-12-11). Node v26.14.0 local, `engines.node: 24.x`, Yarn 4.18.1.
- Checks run here: `node scripts/verify-export.mjs` (PASS), `yarn lint` (PASS, 178 files), `yarn eslint . --format json` (coverage check), `grep TODO|FIXME|XXX|HACK` (zero hits), file/line counts, `git ls-files`.
- `CLAUDE.md` was read first; items it already documents **with a measured justification** are not re-reported. Items it documents as *known defects* are reported once, flagged as already-known, because they are still open.

---

## Severity summary

| ID | Sev | Area | One-line |
|----|-----|------|----------|
| B1 | **P1** | release | The 60+ assertions in `verify-export.mjs` are not part of the deploy command, and the deploy does not wait for CI |
| B2 | **P1** | release | `worker/index.js` (583 lines, the only runtime code) is executed by no test |
| B5 | **P1** | release | Template publish force-pushes the maintainer's *entire git history* to the public repo |
| B6 | **P1** | release | `CLAUDE.md` + `AGENTS.md` ship into the public template (known, still open) |
| B4 | P2 | CI | The only service-worker/export test always self-skips in CI **and** is deterministically wrong when it runs |
| B7 | P2 | release | Template publish is ungated, unbuilt and racy (no `concurrency`, `push -f`) |
| B8 | P2 | build | OG cards go silently stale when the renderer/font/avatar change (hash excludes them) |
| B9 | P2 | release | Deploy toolchain is unpinned (`npx --yes wrangler`), and `wrangler.jsonc`'s `$schema` points at a path that does not exist |
| B10 | P2 | CI | `build:e2e` claims to mirror `yarn build` but omits `build-api-catalog` and `build-og-images` |
| B11 | P2 | CI | Counts and slugs baked into 5 test/build gates: any post edit turns CI red in 4+ places |
| B12 | P2 | build | Unreadable source image silently loses all responsive variants (console count only) |
| B3 | P2 | build | `build-markdown.mjs` silently skips a page whose Markdown came out empty |
| B13 | P3 | build | `build-cf-assets.mjs` warns on every successful build and carries ~60 lines of now-dead stylesheet logic |
| B14 | P3 | build | `generatedAt`/`Date.now()` in `version.json` and `sw-manifest.json` break "identical content ⇒ identical bytes" on cold builds |
| B15 | P3 | CI | `eslint` lints generated `.wrangler/**` and `.remember/**` (12+1 of 178 files locally) |
| B16 | P3 | build | `optimize-images.mjs --apply` crashes after mutating `public/` (missing `mkdir` for its map file) |
| B17 | P3 | build | `data/route-manifest.js` is generated, committed, and read by nothing |
| B18 | P3 | CI | `ci.yml` has no `permissions:` block (default token scope) |
| B19 | P3 | build | `verify-export.mjs` advertises `CF_ASSETS_OUT` but hardcodes `out` for the OG check |

---

## B1 — P1 — the deploy path runs no verification, and the deploy does not wait for CI

**Where** `package.json:14` (`export`), `.github/workflows/ci.yml:113-120`, `docs/DEPLOY-CLOUDFLARE.md:71,226`, `CLAUDE.md:39`.

**What is wrong.** The `export` script is a 9-link `&&` chain that ends at `build-service-worker.mjs`. It does not run `verify-export.mjs`. The only place `verify-export` runs is the `export` job of the GitHub workflow (`.github/workflows/ci.yml:117`). Per the repo's own deploy docs, production is built and shipped by **Cloudflare Workers Builds**, whose build command is `yarn run export` and whose deploy command is `npx wrangler deploy` (`docs/DEPLOY-CLOUDFLARE.md:226`, also `:71`). `CLAUDE.md:39` states it plainly: *"CI is the only gate — Cloudflare Workers Builds runs `yarn export` + `wrangler deploy` directly; it does not run lint or e2e."*

So the sequence on a `master` push is: Workers Builds starts building immediately, GitHub CI starts in parallel. There is no ordering, and no `needs:`. Nothing that CI checks can prevent the deploy that the same push already triggered. Concretely, a commit that breaks any of these ships before (or regardless of) the red CI run:

- `verify-export.mjs:152` one Markdown variant per HTML page — a page whose `__markdown` render fails would ship, and the Worker would answer `Accept: text/markdown` for that route with nothing.
- `verify-export.mjs:36-57` the `.well-known` JWKS/skill-digest recomputation.
- `verify-export.mjs:339-345` the `! Cache-Control` detach discipline — the failure mode the script exists to catch is a duplicate `max-age`, i.e. silently broken caching in production.
- `verify-export.mjs:38-44` the animated-source guard (this one *shipped as a real bug* before, per `CLAUDE.md`).
- `yarn lint` and the whole Playwright suite, which CI runs but the deploy does not.

Evidence that the assertions are real and cheap (so there is no reason to keep them off the deploy path):

```
$ node scripts/verify-export.mjs
verify-export OK: 2577 files, 88 HTML, 70 OG cards, 31 header rules, preload , largest 5890 KB
```

**Fix** — one line, and it is the highest-value change in this audit:

```jsonc
"export": "... && node scripts/build-service-worker.mjs && node scripts/verify-export.mjs"
```

Then every producer of `out/` self-validates, including Workers Builds. A second, optional step is to make the release wait for CI (Cloudflare Workers Builds has no native GitHub-check gate; the usual workarounds are a `workflow_run` deploy job or branch protection plus a required-check on `master`).

**Risk of fix** none: the script takes seconds, already passes, and its own header comment says *"Run after `yarn export`. Exits non-zero on the first structural regression so CI catches a broken export before wrangler deploys it"* — which is currently not what happens.

---

## B2 — P1 — the only runtime code is never executed by any test

**Where** `worker/index.js` (583 lines); no reference from `e2e/**` or `scripts/**` (grep for `wrangler|worker/index|preview:cf` in `e2e/` and `scripts/` → zero hits).

**What is wrong.** Everything the site serves in production goes through this Worker: Markdown negotiation, `/search` proxy, `/mcp`, `/a2a`, `/agent/*`, preview `noindex`/`no-store`. The e2e suite runs `yarn build:e2e && yarn start --port 3108` (`playwright.config.js:15`), i.e. `next start` — there is no Worker, no `out/_headers`, no `out/__markdown`, no `out/sw.js` in that server. So the entire worker is validated by ESLint (which parses it) and by a human running `yarn preview:cf`. `verify-export.mjs` validates the *shape* of the JSON the Worker serves (`.well-known/**`) but never that the Worker serves it, and never that `/agent/token`, `/agent/claim`, `/agent/revoke` — all advertised in `public/.well-known/oauth-authorization-server` (`build-api-catalog.mjs:145-158`) — exist or respond.

**Evidence the advertisement/implementation pair is unchecked:** `verify-export.mjs:86-98` asserts `authorization_servers`, `scopes_supported`, `bearer_methods_supported`, and that `agent_auth.register_uri` exists as a *string*. Nothing requests it.

**Fix** add one CI step after `yarn export`: `npx --yes wrangler dev --local --port 8787` in the background plus a smoke request set (`Accept: text/markdown` on a post, `/rss`, `/search` CORS preflight, each `/agent/*` route, a 404 path). Cheapest partial version: `wrangler deploy --dry-run --outdir .tmp/wrangler-bundle` — it bundles and resolves the Worker and fails on syntax/import errors without touching the account.

**Risk of fix** medium for the live smoke test (another background process in CI, some flake risk); low for `--dry-run`.

---

## B5 — P1 — template publish force-pushes the maintainer's whole git history

**Where** `scripts/publish-template.mjs:82`, `:430`, `:438`, `:149`.

```js
git(["worktree", "add", "--force", "--detach", WORKTREE_DIR, "HEAD"], { cwd: ROOT });   // :82
git(["checkout", "-B", "template-publish"], { cwd });                                    // :430
git(["commit", "-m", "chore: sync template snapshot"], { cwd });                          // :438
"push", "-f", remoteUrl, `HEAD:${TARGET_BRANCH}`                                         // :149
```

**What is wrong.** The snapshot commit is created **on top of** `HEAD`, so its parent is the maintainer's tip commit. `git push -f HEAD:master` therefore publishes the entire ancestry to `hxlog/prologue-blog-template`: every post ever written (including ones deleted from `data/content/blog/`), every previous version of personal assets under `public/static/**`, and anything ever committed and later removed. The template's *working tree* is scrubbed; its *history* is not. That is not what "mirrored to a public template without the author's posts" means to a reader of `CLAUDE.md:103-114`, and no doc in `docs/` mentions `orphan`, history rewriting or squashing (grep: only force-push mentions, `CLAUDE.md:36,105,112`).

**Fix** make the snapshot a root commit — three lines, no other behaviour change:

```js
git(["checkout", "--orphan", "template-publish"], { cwd });
git(["add", "-A"], { cwd });
// commit as today
```

(`--orphan` keeps the working tree, drops the parent; the existing `push -f` then uploads a single-commit history.)

**Risk of fix** low technically, but note this is **irreversible for the already-published history**: past versions stay reachable in the template repo until GitHub's cache/GH Archive expire, and a force-push does not delete them. Treat it as a one-way decision that needs an explicit owner call.

---

## B6 — P1 — `CLAUDE.md` and `AGENTS.md` still ship into the public template (known, open)

**Where** `scripts/publish-template.mjs:168-191` and `:245-246` (the delete list), `CLAUDE.md:114` ("Known leak to fix before any real publish").

The delete list removes `template/`, `docs/`, `.idea/`, `.obsidian/`, `scripts/`, `e2e/`, `README.template.md`, `README.en.md`, `Dockerfile`, `fly.toml`, the deploy/publish/monitor workflows — and not `CLAUDE.md` / `AGENTS.md`. Both are 44-60 KB of maintainer notes that describe features the starter does not have (AI Search, `/mcp`, `/a2a`, the Cloudflare Worker) and personal specifics. `CLAUDE.md` already names this as a defect with no justification attached, so it is reported here to close it, not as a new discovery.

**Fix** one line each in `applyStarterTemplate()`:
```js
rmSync(path.join(worktreeRoot, "CLAUDE.md"), { force: true });
rmSync(path.join(worktreeRoot, "AGENTS.md"), { force: true });
```
or ship a minimal starter `AGENTS.md` from `template/` (as `CLAUDE.md` suggests).

**Risk of fix** nil — `ensureTemplateInputs()` (`:527-550`) does not list either file, and nothing in the shipped `package.json`/CI references them.

---

## B4 — P2 — the export-artifact test always skips in CI, and is wrong when it runs

**Where** `e2e/service-worker.spec.js:151-179`, `:155-158`, `:163`; `.github/workflows/ci.yml:122-172`.

```js
test.skip(
  !existsSync(swPath) || !existsSync(manifestPath),
  "No static export in this workspace: /sw.js is produced by yarn export, while the e2e webServer only runs yarn build:e2e.",
);
...
expect(manifest.precache.some((url) => url.endsWith(".css"))).toBe(true);   // :163
```

**Two independent defects.**

1. **It is dead in CI.** The `e2e` job checks out a clean tree, runs `yarn install`, restores only `public/static/{variants,source,opt}`, `public/og` and four `data/*.js` manifests (`ci.yml:153-166`) — it never runs `yarn export` and never caches `out/`. On a clean runner `out/sw.js` does not exist, so this test skips every time. The comment says as much. It is the *only* test that checks "every precache URL exists in the export".
2. **It fails whenever it does run.** `experimental.inlineCss: true` (`next.config.js:35`) means no exported page links a stylesheet; `build-service-worker.mjs:86-101` precaches the intersection of `<link rel=stylesheet>` and `<script src>` references, so the intersection can never contain CSS. `verify-export.mjs:395-401` independently asserts that zero pages link a stylesheet (and it passes). Measured on this workspace:

```
$ cat out/sw-manifest.json | jq -r '.precache[]'   # 10 entries
/_next/static/chunks/0cz1d0mv5g_q7.js  ...  /_next/static/chunks/turbopack-077hmtqrhcoji.js
# 10 .js, 0 .css
```

Also note the ambient-state hazard: this workspace's `out/` was built from `d96460625783` while `HEAD` is `1ef646070768`, so a developer running `yarn test:e2e` here asserts against a *different commit's* export and gets a red test unrelated to their change.

**Fix** delete the `test.describe("static export artifacts")` block and move its two real assertions into `verify-export.mjs` (it already runs on the export job and already knows `OUT`): every `sw-manifest.precache` URL exists in `out/`, and `sw.js` contains `CACHE_VERSION` equal to `sw-manifest.version`. Add "precache is non-empty", not "contains CSS".

**Risk of fix** low.

---

## B7 — P2 — template publish is ungated, unbuilt and racy

**Where** `.github/workflows/publish-template.yml:11-57`; `scripts/publish-template.mjs`.

**Three separate issues in one workflow:**

1. **No `concurrency:`** (the file has none; `grep concurrency .github/workflows/*.yml` → zero hits). Two pushes within the workflow's runtime start two jobs that both `git push -f` the same branch. Whichever finishes last wins, and that can be the *older* commit — the public template then regresses until the next push.
2. **No gate on CI.** The workflow triggers on `push: branches: [master]` (`:3-5`). It has no dependency on `ci.yml` (impossible across workflows without `workflow_run`) and no build step of its own, so a commit that fails `yarn lint`/`yarn build`/`yarn export` still republishes the public starter.
3. **The snapshot is never built.** `applyStarterTemplate()` checks 12 paths exist (`:527-550`) and rewrites `package.json` (`:396-426`), then commits and pushes. Nothing runs `yarn install --immutable && yarn build` in the worktree. `CLAUDE.md:116-119` acknowledges the invariant ("**Anything the shipped scripts invoke must be in that list**, or a fresh clone fails on its first command") but only `ensureTemplateInputs()` enforces it, and only for files it knows about. A missing import, a broken `patchStarterPackageJson` rewrite, or a removed `data/*.js` module reaches users.

**Fix** (in increasing cost): `concurrency: { group: publish-template, cancel-in-progress: false }`; convert to `on: workflow_run: [CI] ... types: [completed]` + `if: github.event.workflow_run.conclusion == 'success'`; add a `--verify` flag to `publish-template.mjs` that runs `yarn install --immutable && yarn build` in the worktree before `pushTemplateRepo()` (the docs already claim `--keep-worktree` exists "to prove a fresh clone builds" — make that automatic).

**Risk of fix** low for concurrency, medium for the build gate (a few minutes of CI).

---

## B8 — P2 — OG cards silently stay stale when the renderer, font or avatar changes

**Where** `scripts/build-og-images.mjs:254-268` (`cardHash`), `:410-418` (skip decision), `:374-396` (glyph check); `src/lib/og/render.js`; `assets/og/**`; `.github/workflows/ci.yml:57` (cache key).

```js
function cardHash(card) {
  return createHash("sha256").update(JSON.stringify({
    version: OG_IMAGE_VERSION, kind: card.kind, title: card.title,
    date: card.date || "", read: card.read || "", tags: card.tags || [],
  })).digest("hex").slice(0, 16);
  }
```

**What is wrong.** A card is re-rendered only when that hash, or `--force`, says so. The hash covers *only* the text inputs plus the manually bumped `OG_IMAGE_VERSION`. It does not cover `src/lib/og/render.js` (the card design), `assets/og/*.ttf` (the font subset), or `assets/og/avatar-152.png` (inlined into every card). `CLAUDE.md` documents the consequence as a manual rule — *"bump OG_IMAGE_VERSION when the card design or its text changes"* — and the CI asset cache key (`ci.yml:57`) also omits `src/lib/og/render.js`, so a warm cache hides the mistake on a second machine too. Result: a design change ships with the previous design's PNGs and nothing fails.

**Fix** add the missing inputs to the hash (and to the cache key):

```js
const RENDERER_DIGEST = createHash("sha256").update(await readFile(RENDER_SOURCE)).digest("hex").slice(0,12);
const ASSET_DIGEST = <sha1 over assets/og/*>;
// include both in the JSON.stringify payload of cardHash
```

Then the manual version bump becomes optional rather than load-bearing.

**Risk of fix** low; the only cost is one full re-render (70 cards) the first time the digest changes.

---

## B9 — P2 — unpinned deploy toolchain, and a config schema that resolves to nothing

**Where** `package.json:15-16`, `wrangler.jsonc:9`.

```json
"deploy:cf": "npx --yes wrangler deploy",
"preview:cf": "npx --yes wrangler dev",
```
```jsonc
"$schema": "node_modules/wrangler/config-schema.json",   // wrangler.jsonc:9
```

**What is wrong.** `wrangler` is in neither `dependencies` nor `devDependencies`, and has no `yarn.lock` entry (`grep wrangler package.json yarn.lock` → only the two script lines). `node_modules/wrangler` does not exist. Two consequences:

1. Every deploy — including the production Workers Builds command — resolves `wrangler@latest` from the registry at build time. A wrangler major release can change the meaning of `run_worker_first`, `html_handling`/`not_found_handling` or reject the config; the failure mode is either a red deploy or, worse, a subtly different asset routing. For a project whose whole deployment story is "static assets + one thin Worker", the deploy tool is part of the artifact contract.
2. `wrangler.jsonc`'s `$schema` points at a file that will never exist, so editors never validate the config that controls routing.

**Fix** `yarn add -D wrangler` and change the two scripts to `yarn wrangler deploy|dev`; the schema path then works. (Keep `--yes` out of the picture entirely.)

**Risk of fix** low; regenerates part of `yarn.lock`, which CI installs immutably — no behaviour change for the app.

---

## B10 — P2 — `build:e2e` claims to mirror `yarn build` and does not

**Where** `scripts/build-e2e.mjs:3-22` vs `package.json:12`.

```js
 * Test-only production build. ... this script sets the flag and runs the same two steps
 * as yarn build.
run(["scripts/build-search-index.mjs"]);
run(["scripts/build-image-variants.mjs"]);
run(["scripts/build-version.mjs"]);
run(["node_modules/next/dist/bin/next", "build", "--turbopack"]);
```

`yarn build` is `build-api-catalog → build-search-index → build-image-variants → build-og-images → build-version → next build`. `build:e2e` omits **`build-api-catalog.mjs`** and **`build-og-images.mjs`**. On a clean CI runner the e2e artifact therefore has no `public/.well-known/**`, no `public/auth.md` and no `public/og/*.png`, while the artifact the site deploys has all three. The e2e suite is green on a tree that differs from production in exactly the surfaces most likely to be forgotten (discovery documents, OG images).

**Fix** make the two paths share one list: export the step array from a small module (or have `build-e2e.mjs` spawn `yarn build` with `EXPOSE_TESTING_API=1`).

**Risk of fix** low; e2e gets slower by the OG render on a cold cache (the asset cache in `ci.yml` already covers `public/og`).

---

## B11 — P2 — content-coupled gates: one post edit breaks CI in four unrelated places

**Where**

| File:line | Hardcoded |
|---|---|
| `e2e/feed.spec.js:36` | `expect(parsed.items.length).toBe(65)` |
| `e2e/feed.spec.js:44,48` | `(<item>g).length).toBe(65)`, `encoded.length).toBe(65)` |
| `e2e/tag-partial-refresh.spec.js:164` | `toHaveCount(8)` cards on `/tags/Inequality` |
| `e2e/tag-partial-refresh.spec.js:238` | `toHaveCount(15)` sidebar links |
| `e2e/asset-priority.spec.js:17-18`, `media.spec.js:20,57`, `static-html.spec.js:10,24`, `navigation-ux.spec.js:3`, `instant-navigation.spec.js:40,73,85`, `performance.spec.js:22`, `seo.spec.js:85` | specific post/tag slugs |
| `scripts/verify-export.mjs:153` | `__markdown/blog/first_job_first_exit_stop_the_bleeding.md` |
| `scripts/check-export-budget.mjs:30,33` | `blog/evaluating-ai-data-labeling-accuracy.html`, `tags/Philosophy.html` |

Measured today: 65 posts in `data/content/blog/`, 15 keys in `data/tagLabels.js`, so everything currently passes. The failure mode is a content edit, not a code edit — and the error message is misleading: deleting/renaming `evaluating-ai-data-labeling-accuracy` makes `yarn budget:export` die with a raw `ENOENT` on a path, not with "budget exceeded". For a blog, this is the most likely source of future red CI.

**Fix** derive expectations instead of hardcoding them: `expect(items.length).toBe((await getPosts()).filter(p => !p.draft).length)` or, better, assert invariants ("one `<item>` per `<loc>` in `/sitemap.xml`", "every card `href` exists in `out/`", "every Markdown file corresponds to an HTML file" — the last already exists at `verify-export.mjs:152`). For `check-export-budget`, pick the sample pages by route type (first post, first tag, largest HTML) rather than by slug.

**Risk of fix** low.

---

## B12 — P2 — an unreadable source image silently loses all responsive variants

**Where** `scripts/build-image-variants.mjs:113-127`, `:225`, `:231-234`.

```js
try {
  hash = createHash("sha1").update(readFileSync(file)).digest("hex").slice(0, 12);
  meta = await sharp(file, { failOn: "none", animated: true }).metadata();
} catch {
  skippedSources += 1;
  continue;
}
```

**What is wrong.** A referenced bitmap that sharp cannot read is skipped for *all* widths. `writeFileAtomic`/encode failures do fail the build (`:231-234` sets `process.exitCode = 1`), but this pre-read failure only increments a counter that appears in one console line (`:225`). The page keeps working — `ResponsiveImage` falls back to the authored `<img src>` — so nothing is red; the image just loses AVIF/WebP and multi-width srcset forever, with no per-file warning. `verify-export.mjs` does not cross-check that every referenced bitmap has variants.

Note this is distinct from the documented rule for `rehype-figure` ("this is an enhancement, never a build gate"), which is about *intrinsic dimensions* for a single image, not about generating the responsive set.

**Fix** collect `{src, message}` and `console.error` each one; set `process.exitCode = 1` when a *content-referenced* bitmap is unreadable (the file is committed content, so unreadable should be a build error, exactly like the missing-file gate in `build-search-index.mjs:205-215`).

**Risk of fix** low, but check first that the current tree has zero skips (the log line reports `skippedSources`; it is `0` when the line is absent).

---

## B3 — P2 — `build-markdown.mjs` silently skips a page

**Where** `scripts/build-markdown.mjs:157-179`, `:173`.

```js
const markdown = toMarkdown(html, rel);
if (!markdown.trim()) continue;
```

`toMarkdown()` returns `""` when no root element is found (`:128-129`), and a page with no `main`/`article` also falls back to `document.body`, so today this never fires. If it ever does — a route whose export has an empty `<main>` after chrome removal, or a linkedom parse regression — the page silently has no Markdown variant and the Worker serves nothing for `Accept: text/markdown` on that route. The only detector is `verify-export.mjs:152`'s parity assertion, which runs in a script that is not part of the build (B1) or of `yarn dev`/`yarn build`.

**Fix** make the skip loud (`console.warn` with `rel`) and/or delete it: `toMarkdown` always emits frontmatter, so an empty result is a bug, not a legitimate skip.

**Risk of fix** nil.

---

## B13 — P3 — `build-cf-assets.mjs` warns on every good build and carries dead stylesheet logic

**Where** `scripts/build-cf-assets.mjs:58-120` (`extractSharedStylesheets`, `linkHeaderValue`), `:420-424`, and `scripts/build-service-worker.mjs:18-23`.

With `experimental.inlineCss: true` (`next.config.js:35`) no exported page links a stylesheet, so `shared.shared.length === 0` on every build and the script prints:

```
[build-cf-assets] no stylesheet is linked by every exported HTML page; skipping the Link preload header
```

i.e. a warning for the expected state, on every single build — which trains operators to ignore that channel. The ~60 lines that compute `shared`/`missingOn`/`missingFile`, plus the `if (sharedStylesheets.length > 0)` branch in `buildHeaders()` and `linkHeaderValue()`, are unreachable in practice, and the invariant they guard ("no page links a stylesheet") is already asserted by `verify-export.mjs:395-401`. Separately, `build-service-worker.mjs:18-23` still documents *"today's intersection is 1 CSS + 10 JS (~0.7 MB raw)"*; measured: 10 JS, 0 CSS.

**Fix** drop the extraction (and the `console.warn`), or keep it and `console.log` only when it *finds* a stylesheet; update the SW docstring.

**Risk of fix** low, but keep the `verify-export` assertion — that is the part that actually protects the inlineCss decision.

---

## B14 — P3 — `generatedAt` breaks "identical content ⇒ identical bytes" on cold builds

**Where** `scripts/build-version.mjs:20-23`, `scripts/build-service-worker.mjs:442-454`.

```js
const payload = { version, generatedAt: new Date().toISOString() };   // build-version.mjs:22
```
```js
const generatedAt = previous && previous.version === version && ... ? previous.generatedAt : new Date().toISOString();
```

Two points, one minor and one worth noting because the repo states the opposite rule for feeds (`CLAUDE.md` "`<lastBuildDate>` is content-derived ... Identical content must produce identical bytes so a rebuild does not churn the feeds"):

1. `version.json`'s `generatedAt` is written unconditionally, is read by nothing (the guard compares `version` only), and makes two builds of identical content produce different bytes.
2. `sw-manifest.json`'s `generatedAt` is preserved only when a *previous* `out/sw-manifest.json` exists. On a cold CI/Workers build it never does, so the "byte-identical rebuild" comment (`:442-445`) only holds for incremental local runs.

**Fix** drop `generatedAt` from both (or set it to the build version). If a human-readable build time is wanted, put it in a log line, not in a deployed artifact.

**Risk of fix** nil.

---

## B15 — P3 — `eslint` lints generated `.wrangler/**` and `.remember/**`

**Where** `eslint.config.mjs:8-15`.

Measured `yarn eslint . --format json`: **178 files** linted, including 12 under `.wrangler/tmp/bundle-*/` (`middleware-insertion-facade.js`, `middleware-loader.entry.ts`, …) and 1 under `.remember/`. Those are generated by `yarn preview:cf` / local tooling; `.wrangler/` is gitignored so CI is unaffected, but a developer who runs the documented preview command before committing gets generated code in their lint run, and a future wrangler/Next release that emits syntax ESLint dislikes turns `yarn lint` red for reasons unrelated to the repo.

**Fix** add `.wrangler/**`, `.remember/**`, `.openidea/**`, `test-results/**`, `playwright-report/**` to `globalIgnores`.

**Risk of fix** nil (none of these exist on a clean CI checkout).

---

## B16 — P3 — `optimize-images.mjs --apply` crashes after it has already mutated `public/`

**Where** `scripts/optimize-images.mjs:27`, `:58`, `:76`, `:87`, `:101-128`.

`MAP_FILE = path.join(ROOT, ".tmp", "lead", "image-map.json")` (`:27`) is written at `:87` with no `mkdirSync` for `.tmp/lead`. `.tmp/` is gitignored (`.gitignore:31`) and absent on a clean checkout, so `--apply` writes every new `public/static/opt/*` file (`:76`, `mkdirSync(OUT_DIR)` *is* called at `:58`), then throws `ENOENT` **before** rewriting references (`:101-115`) and **before** deleting the originals (`:122-128`) — leaving orphan opt files and a tree with no reference changes, which is exactly the state the script exists to prevent. The delete-safety check at `:118-121` also only scans `data`, `src`, `template/data`, `docs`, so a reference from `README*.md` or `worker/` would not protect an original.

**Fix** `mkdirSync(path.dirname(MAP_FILE), { recursive: true })` before `:87`; add `README.md`, `README.en.md`, `README.template.md`, `worker` to `REF_ROOTS`.

**Risk of fix** nil (maintainer-only one-off script, documented as such in `CLAUDE.md`).

---

## B17 — P3 — `data/route-manifest.js` is generated, committed and read by nothing

**Where** `scripts/build-search-index.mjs:36-71`; `data/route-manifest.js:1`; `scripts/publish-template.mjs:307`.

The generator's own comment still says *"The route manifest is consumed by proxy.js"* — `proxy.js` no longer exists. Grep for `ROUTE_MANIFEST|route-manifest` across `src/`, `data/`, `worker/`, `e2e/`, `scripts/` returns only the data file itself. `CLAUDE.md` agrees ("nothing reads it any more — it is a leftover from the deleted proxy allowlist"). It is tracked in git, rewritten on every `dev`/`build`/`export`, and `publish-template.mjs:307` deletes it from the snapshot only for the builder to recreate it on the first template build.

**Fix** delete the `routeManifest` block (`build-search-index.mjs:36-71`) and the file. Keep the `image-sizes` half of the script.

**Risk of fix** nil — verified no importer.

---

## B18 — P3 — `ci.yml` has no `permissions:` block

**Where** `.github/workflows/ci.yml:1-9` vs `.github/workflows/publish-template.yml:8-9`.

`publish-template.yml` correctly declares `permissions: contents: read`. `ci.yml` declares none, so every job gets the repository default `GITHUB_TOKEN` scope (read/write for many repos), and `actions/checkout@v4` leaves the token in `.git/config` for the rest of the job — including the `e2e` job, which then runs `npx playwright` against a `next start` server and pulls a Wrangler binary in no job at all. Least privilege costs one block. Also cosmetic: `publish-template.yml:25` uses `node-version: "24"` while `ci.yml:19,76,131` use `"24.x"` — identical today, but `24` is not the `engines` range and the inconsistency invites drift.

**Fix**
```yaml
permissions:
  contents: read
```
at the top of `ci.yml`, and `24.x` in `publish-template.yml`.

**Risk of fix** nil.

---

## B19 — P3 — `verify-export.mjs` advertises `CF_ASSETS_OUT` but hardcodes `out` for the OG check

**Where** `scripts/verify-export.mjs:11` vs `:370`.

```js
const OUT = process.env.CF_ASSETS_OUT || join(process.cwd(), "out");        // :11
const ogFiles = files.filter((f) => f.includes(join("out", "og") + sep()) || f.includes("/og/"));   // :370
```

`build-cf-assets.mjs:51-56` and `build-service-worker.mjs:477-484` both honour `argv[2]` *and* `CF_ASSETS_OUT` (with `SW_OUT_DIR` in between); `verify-export` honours only the env var, and then its OG assertion searches for the literal `out/og/`. With `CF_ASSETS_OUT=dist` on Windows both `includes()` branches are false, so `ogFiles.length === 0` and the script fails with a misleading "no generated OG cards in out/og" even though the export is fine. Three scripts, three different out-dir precedence rules.

**Fix** compute `path.join(OUT, "og")` inside the filter (and accept `argv[2]` for parity with the other two).

**Risk of fix** nil.

---

# Dead code

| Item | Evidence |
|---|---|
| `data/route-manifest.js` + its generator (`build-search-index.mjs:36-71`) | B17; zero importers |
| Stylesheet-extraction path in `build-cf-assets.mjs` (`:58-120`, `:131-138`, `:167`, `:395-401`) | unreachable under `inlineCss: true`; ~60 lines + a per-build warning |
| `publish-template.mjs:412-420` — the `build-og-images` injection | `packageJson.scripts.build.includes("build-og-images")` is already true in the upstream manifest, so the branch can never fire |
| `e2e/service-worker.spec.js:151-179` "static export artifacts" | never runs in CI, wrong when it does (B4) |
| `build-service-worker.mjs:18-23` precache docstring | claims "1 CSS + 10 JS"; measured 10 JS, 0 CSS |
| `feed.spec.js:9-10` docblock | "the deploy workflow purges Cloudflare after a successful rollout" — no purge exists (`CLAUDE.md`, same file's own `:26`) |
| `media.spec.js:8-9` docblock | "The renderer now passes `unoptimized`" — `unoptimized` is a `next/image` prop and this site does not use `next/image` anymore |
| `data/tagLabels.js:8` docblock | "the Fuse search index" — Fuse is gone; search is the Worker/AI-Search dialog |
| `check-tags.mjs:56-70` `--json` mode | sets no exit code, so `--json` always exits 0 even with `unknown.size > 0`; the human mode does `process.exitCode = 1` (`:97`). A CI consumer would silently pass. |
| `package.json:17` `"start": "next start"` | invalid for an `output: "export"` build; it only works because `build:e2e` omits `NEXT_EXPORT` (`build-e2e.mjs:19-22`). `yarn export && yarn start` cannot work, and nothing says so. |

Untracked scratch at the repo root (`git status` → `?? .tmp-audit-classes.cjs`) is not in `.gitignore`; it is not part of any script and will be swept into `git add -A` if someone gets as far as a dirty-tree commit.

---

# Duplicated logic that should be shared

1. **Route → Markdown path**, in two languages with no shared test:
   `scripts/build-markdown.mjs:45-55` (`urlPathFor` + `markdownRelPath`) and `worker/index.js:78-90` (`markdownAssetPath`). They agree today (`/` → `index.md`, `/blog/x` → `blog/x.md`, trailing `.html` stripped, trailing slashes stripped) and the contract is enforced only by a count assertion (`verify-export.mjs:152`) plus one hardcoded slug (`:153`). Any change to the emitter's layout breaks the Worker silently; any change to the Worker's rule is invisible to the emitter.

2. **The header policy table**, hand-copied: `scripts/build-cf-assets.mjs:131-347` (generated → `out/_headers`) vs `vercel.json:3-237` (hand-maintained). Nothing compares them. `_headers` has 31 rules, `vercel.json` 12; `_headers` sends `Content-Signal: search=yes, ai-input=yes, ai-train=no` on `/*` at `:159` and **`vercel.json` never sends it at all**; the five-relation `Link` value is duplicated verbatim (`build-cf-assets.mjs:171-176` vs `vercel.json:28-29`). Some of the missing Vercel rules are harmless (extension-based MIME covers `.txt`/`.json`, and the feeds are route handlers), but the duplication is unconditional: every new MIME surface must be added twice and only one copy is validated.

3. **`<link rel=stylesheet>` / `<script src>` reference parsing**, three implementations: `build-cf-assets.mjs:63-72` (`stylesheetHrefs`), `build-service-worker.mjs:86-101` (`collectReferences`), `verify-export.mjs:386-391` (inline loop). The third one is the assertion for the first two.

4. **`walk`/`walkFiles`**, six implementations: `build-cf-assets.mjs:371-379`, `build-service-worker.mjs:108-115`, `build-markdown.mjs:33-42`, `verify-export.mjs:15-22` *and* a second local copy at `:130-141`, `build-image-variants.mjs:50-58`, `optimize-images.mjs:32-39`. They differ only in sync/async.

5. **`writeIfChanged`**, two identical copies: `build-cf-assets.mjs:381-391`, `build-service-worker.mjs:117-127`.

6. **Out-dir resolution**, three different precedence rules: `build-cf-assets.mjs:51-56` (`argv[2] > CF_ASSETS_OUT > <repo>/out`), `build-service-worker.mjs:477-484` (`argv[2] > SW_OUT_DIR > CF_ASSETS_OUT > <repo>/out`), `verify-export.mjs:11` (`CF_ASSETS_OUT > <cwd>/out`, no argv). See B19 for the concrete consequence.

7. **`posts = getPosts().filter(p => p.draft !== true)`**, repeated in `build-search-index.mjs:21`, `check-tags.mjs:26`, `build-og-images.mjs:147` — cheap, but it means "published post" is defined three times.

8. **CI job boilerplate**: `ci.yml:10-65`, `:67-121`, `:122-172` are three copies of the same 40 lines (checkout → node → corepack → `yarn config get cacheFolder` → `actions/cache` → `yarn install --immutable` → the identical 8-path asset cache). The cache key's `hashFiles(...)` list (`:57`, `:109`, `:164`) is copy-pasted three times; adding a generated asset means editing three lists or silently getting three different caches.

---

# Practice issues (not bugs, still worth fixing)

- **`reuseExistingServer: !process.env.CI`** (`playwright.config.js:17`): locally, if anything already answers on `:3108`, `yarn test:e2e` skips `build:e2e` entirely and tests *that* server. A green run can therefore describe code that was never built, and `@next/playwright`'s `instant()` needs the testing API that only `build:e2e` exposes — pointing at a `next dev` produces confusing failures. Consider `reuseExistingServer: false` plus a clear error, or document it.
- **No `engines` enforcement.** `package.json:7-9` pins `node: 24.x`, but nothing enforces it (no `engineStrict`/`devEngines`, no `preinstall` check) and this workspace runs Node v26.14.0 with no complaint. For a build whose output feeds Cloudflare Workers Builds, a version mismatch is only discovered by a failed deploy.
- **Generated files committed to git.** `data/image-sizes.js`, `data/image-variants.js`, `data/image-sources.js`, `data/route-manifest.js` are all tracked although each is rewritten by a build step. `CLAUDE.md` justifies `image-sizes.js` (a clean checkout must boot) and that reasoning is sound; `route-manifest.js` has no such justification (B17) and `image-variants.js` points at gitignored files (`/public/static/variants/`), so its committed content can only ever be a superset of what exists on a fresh clone.
- **`build-og-images.mjs` writes a temp module into `src/`** (`:215-225`, `.render.generated-<pid>.mjs` under `src/lib/og/`, removed in `finally`). A killed build (Ctrl-C, CI timeout) leaves a `.mjs` inside the source tree that Turbopack/ESLint will then see. Prefer `os.tmpdir()` + a rewritten import map, or at least add the pattern to `.gitignore` and the ESLint ignores.
- **Network at build time.** `build-og-images.mjs:374-396` falls back to a per-card Google Fonts fetch when the committed subset misses a glyph and only `console.warn`s. `CLAUDE.md` documents this as intentional, so it is not a bug — but it means a cold build is not hermetic, and a font-service change can alter committed PNGs. If reproducibility matters, make a glyph miss fatal (`--force` + `build-og-font.mjs` is already the documented remedy).

---

# Falsified / checked and clean

Recorded so the next reader does not redo this work. Each item was a hypothesis that the evidence rejected.

- **`yarn lint` is not a silent no-op.** `yarn eslint . --format json` → 178 files, `errorCount` 0, `warningCount` 0, covering `src/` (117), `scripts/` (16), `e2e/` (13), `data/` (9), `template/` (4), `worker/` (1), plus the configs. The flat config resolves `eslint-config-next/core-web-vitals` and `eslint-config-prettier/flat` correctly.
- **`verify-export.mjs` asserts real things.** The `_headers` parser compares *exact* directives (not substrings, `:215-220`), enforces the `! Cache-Control` detach rule per rule (`:339-345`), the 100-rule / 2,000-char / 20,000-file / 25 MiB limits, recomputes every `agent-skills` sha256 (`:68-72`), and checks Markdown/HTML parity (`:152`). It passed here: `2577 files, 88 HTML, 70 OG cards, 31 header rules`.
- **No `TODO`/`FIXME`/`XXX`/`HACK`** anywhere in `scripts/`, `src/`, `worker/`, `e2e/`, `.github/`, `data/`.
- **`webBotAuthKey` is not a leaked private key.** `data/sitemetadata.js:21-25` contains only `kty`/`crv`/`x` (an Ed25519 *public* key); no `d` member, and `build-api-catalog.mjs:161-167` spreads it into the published JWKS as-is. Nothing secret is published.
- **sharp/fs error handling is mostly correct.** `build-og-images` throws on a wrong card size (`:422-427`) and `main().catch` exits 1 (`:496-499`); `build-cf-assets` and `build-service-worker` throw with actionable messages and set `process.exitCode = 1`; `build-image-variants` fails the build on encode errors (`:231-234`). The only swallowed failure is the metadata pre-read (B12) and the stylesheet absence (B13).
- **`optimize-images.mjs` deleted-originals guard is not the only guard** — it refuses to delete unless no scanned file still names the original; the defect is the narrower scan and the missing `mkdir` (B16), not an unconditional `rm`.
- **`readdirSync` ordering** — I considered reporting the committed `data/image-sizes.js` / `route-manifest.js` key order as non-deterministic across OSes. Node does not *document* an order, but libuv's `scandir` sorts, and I found no evidence of divergence, so this is **not** reported.
- **CI caches are not self-referential.** The `hashFiles('public/static/**', ...)` key is evaluated on a fresh checkout where `public/static/variants` is gitignored/absent, so the key is stable across runs and `restore-keys` cannot poison it. Confirmed against `.gitignore:15`.
- **`verify-export` failing first on a missing file is not silent.** Every `ok()` pushes to `failures` and the script exits 1 (`:416-419`); several reads (`:110`, `:244`) would throw a raw `ENOENT` before reaching that summary, which is ugly but loud.
- **`build-cf-assets` RSC payload flattening is idempotent and bounded** (`:355-369`, `:444-466`) and the 20,000-file cap throws rather than truncating (`:487-491`).

---

# Suggested order of work

1. **B1** — append `verify-export` to the `export` script (1 line, protects 60+ assertions on the real deploy path).
2. **B6** — delete `CLAUDE.md`/`AGENTS.md` from the template snapshot (2 lines, already flagged as a leak).
3. **B4** — move the service-worker export assertions into `verify-export.mjs` and delete the always-skipped, always-wrong test.
4. **B10 + B11** — one shared step list for `build`/`export`/`build:e2e`; derive counts from content instead of hardcoding 65/15/8.
5. **B7/B8/B9** — concurrency group, hash the OG renderer, pin wrangler (all small, all reduce release entropy).
6. **B5** — decide the history question explicitly before the next template publish (needs an owner call; not reversible).
