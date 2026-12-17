# Deploy: Cloudflare Workers Static Assets (static export)

The site is a **Next.js 16 static export** (`output: "export"`) deployed as a
**Cloudflare Worker with static assets only** — no Worker script, no origin, no
server runtime. This is the production target; **Vercel is an equivalent
alternative** for the same codebase (see [DEPLOY-VERCEL](./DEPLOY-VERCEL.md)),
and the published template supports both one-click.

## One-click

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hxlog/prologue-blog-template)

The button clones the template repository and deploys it as an assets-only
Worker. The template ships its own `wrangler.jsonc` + `yarn export` /
`yarn deploy:cf` scripts; this repository uses the same pipeline.

## Static correctness (important)

- Every page awaits its build-time data directly: **no server Suspense fallbacks, no `loading.js`**. The exported HTML contains the full article/body, which is verified with JavaScript disabled in `e2e/static-html.spec.js`; this is both the crawler contract and the fix for the "layout renders but the article stays loading" failure mode.
- **Do not use `prefetch={true}`** on links in this static export. A completed full prefetch can leave a client router-cache entry that makes clicks do nothing; Next's default prefetch strategy is used instead; pending navigation is covered by the client-only NavigationSkeleton (never a document navigation).
- `scripts/build-version.mjs` writes `public/version.json` on every build. `VersionGuard` checks it on idle load, focus/visibility/pageshow/online and every 5 minutes while visible, hard-reloading an open tab when a newer build is deployed. This bounds Cloudflare's documented HTML/asset [version skew](https://developers.cloudflare.com/workers/versions-and-deployments/version-skew/) for long-lived tabs; `staleTimes.static` is 60s for the same reason.

## Why static export

- Next 16 rejects Cache Components / PPR together with `output: "export"`
  ("PPR cannot be enabled in export mode"), so the source is plain static Next:
  every route is prerendered at build, client navigation uses the generated
  RSC payload `.txt` files, and React 19 `<ViewTransition>` keeps working.
- Cloudflare serves asset bytes for free, but this zone sets `run_worker_first: true`,
  so every request (HTML, RSC, JS, static asset) first reaches the Worker and is
  counted against the Workers Free plan's **100,000 requests/day**. A cold page
  load is ~55 same-origin requests, so the free tier covers roughly 1.8k cold
  loads/day; past that Cloudflare answers **429** until the UTC day resets. That
  ceiling is the accepted trade for Markdown-for-Agents plus `/search` on the Free
  plan (the alternatives are a paid Workers plan, or `run_worker_first` exceptions
  that change routing and re-introduce the asset-served-directly path). Storage
  limits are not the binding constraint: 20,000 files / 25 MiB per file, custom
  domains included.
- Everything render-time is generated at build: OG cards (70), RSS/Atom/JSON
  feeds, llms.txt, sitemap.xml, robots.txt, the search index (full + lite).

## Build & deploy

```bash
corepack enable
yarn install --immutable

yarn export        # image sizes/route manifest + image variants + OG cards + next build (export) + host files
node scripts/verify-export.mjs   # structural assertions on out/

npx wrangler deploy --config wrangler.jsonc   # assets-only Worker
```

`yarn export` writes `out/` (gitignored) and `scripts/build-cf-assets.mjs`
adds:

- `out/_headers` — feed Content-Type, cache policies (`/_next/static/*` and
  content-hashed image derivatives immutable, HTML `max-age=0, must-revalidate`).
- `out/_redirects` — currently empty; www → apex lives in a zone redirect rule.
- flattened RSC segment payloads (`<route>/__next.<seg>.__PAGE__.txt`) because
  the exported files are nested directories while the client requests dot paths.

## Cloudflare configuration

`wrangler.jsonc` (committed): assets-only, `html_handling: auto-trailing-slash`,
`not_found_handling: 404-page` (this replaces the old `proxy.js` hard-404).
Custom domains are declared as `routes` entries; the zone-internal preview is
`cf.prologue.dev` (workers.dev is DNS-poisoned in mainland China).

Zone-level settings that matter:

- **Cache Rules: none.** Static assets are versioned by the Worker deployment;
  the edge asset cache and `_headers` are the source of truth. Delete the old
  Fly-era cache rules and the post-deploy purge step when the Fly origin is
  decommissioned.
- **Current zone (2026-12-17, supersedes older notes):** Bot Fight Mode is OFF (`fight_mode=false`) because Cloudflare Free has no verified-bot allowlist and it blocked AI/search crawlers such as PerplexityBot; `crawler_protection` (AI Labyrinth), Managed Rules, DDoS and WAF stay on. Per user preference to maximize free Cloudflare features, Rocket Loader, Speed Brain/Speculation Rules and Early Hints remain ON and were verified benign (Speed Brain returns valid JSON, Rocket Loader is dormant in live HTML, Early Hints 504s are internal cache misses). Earlier notes recommending Rocket Loader/Speed Brain off are historical. See the 2026-12-17 remediation section at the end.
- **Cloudflare Workers Builds is the single deploy path.** The GitHub repo is connected to Worker `prologue-blog`; `master` builds with `yarn run export` and deploys with `npx wrangler deploy`. GitHub Actions only runs CI (`lint`, `build`, `export`, e2e) and template publishing. The old `deploy-cloudflare.yml` workflow, its Cloudflare deploy/purge secrets and the `DEPLOY_CLOUDFLARE` variable are removed. `demo.prologue.dev` is a public custom domain on the same Worker and deploys with production; it is the replacement for the removed Vercel demo.
- **Test branch is a Worker Preview.** Branch `test` builds through the same Git integration with the Preview command `npx wrangler preview`; its custom-domain Preview URL is `https://test.prologue.dev`. The `test.prologue.dev` Preview is protected by Cloudflare Access (one-time PIN, owner email allowlist) and returns `X-Robots-Tag: noindex, nofollow` plus `Cache-Control: no-store` from the Worker, so it never competes with production SEO.
- **There is no post-deploy cache purge.** HTML and RSC use `max-age=0, must-revalidate` (RSC browser TTL 60 s, `s-maxage=0`); feeds/SEO surfaces revalidate; hashed `/_next/static`, image variants and `/og/*` stay immutable. Cloudflare Workers Assets serves the versioned export; no zone purge step or purge token exists.
- **Security headers** are generated into `out/_headers`: nosniff, Referrer-Policy, Permissions-Policy, X-Frame-Options and a `frame-ancestors 'self'` CSP, inherited by every asset.
- Keep: Always Use HTTPS, HSTS, TLS 1.3, Brotli, HTTP/3, 0-RTT, Early Hints.
- **Hotlink Protection stays ON, with one documented exemption.** The zone setting `hotlink_protection` was `on` (Scrape Shield, re-enabled 2026-11-27) and it silently broke every cross-site embed: a request for `/static/favicons/avatar.png` with a foreign `Referer` returned **403 / Cloudflare error 1011** (`Vary: referer`, `Referrer-Policy: same-origin`, `text/plain` body, page title `Access denied ... used Cloudflare to restrict hotlinking`). Friend links and other sites therefore could not show the avatar even though the file was served fine same-origin. Fixed with a zone **Configuration Rule** (`http_config_settings`, `set_config`, `action_parameters.hotlink_protection: false`) matching `starts_with(http.request.uri.path, "/static/favicons/") or starts_with(http.request.uri.path, "/static/hotlink-ok/")`. Two constraints found the hard way: the Free plan rejects the `matches` (regex) operator (`not entitled: ... a Business plan or a WAF Advanced plan is required`), so the expression must use `starts_with`; and the rule only covers those two prefixes — content images under `/static/variants|source|opt|images` still return 403 to a foreign referer, which is the intent. Cloudflare also documents a zero-config alternative: any directory named `hotlink-ok` is never checked, so new shareable assets can be dropped in `/static/hotlink-ok/`. Verify with `curl -sI -H 'Referer: https://example.com/' https://prologue.dev/static/favicons/avatar.png` (expect 200) and the same probe against a content image (expect 403).
- `public/static/favicons/avatar.png` is the canonical shareable avatar: **512×512 PNG, ~79 KB** (it was a 1077×1078 / 852 KB photo that every friend-link page would have downloaded). Keep it square and under ~100 KB; it is referenced by `siteMetadata.avatar` (AboutMe card plus `Person.image` in JSON-LD), and external sites embed this exact URL, so changing the path breaks them.
- **HTML charset**: Workers Static Assets serves `text/html` without a charset, so a zone Response Header Transform Rule sets `text/html; charset=utf-8` for extensionless HTML paths (`not path contains "."`, not `/static//og/`, and not the four extensionless feed paths). It is scoped to the preview host first and extended to apex/www at cutover.
- **Managed robots / AI crawler controls stay ON**: the zone prepends its
  managed robots block at the edge, which is what production served before the
  migration too (verified: both stacks return the same 3,153-byte `/robots.txt`).
- Do not touch MX / SPF / DKIM / DMARC.

## Verification (acceptance)

```bash
node .tmp/m1/audit.mjs   # 42 checks against BASE_URL (env)
```

The suite covers routes, feeds (Content-Type/counts), llms/sitemap/robots, OG
cards, the 7 hard-404 cases, AVIF→WebP→`img` picture order, lightbox loading,
SPA navigation, ViewTransition activation, theme toggle, client-side search,
SEO/JSON-LD/twitter meta. Run it against the preview domain
before cutover and against apex/www after.

## Migration status (2026-11-24)

Cutover is **complete**: `prologue.dev` + `www.prologue.dev` are Worker Custom Domains, `www` 301s to apex at the zone edge, `cf.prologue.dev` and the Fly app/tunnel/uptime Worker were removed, and the Fly-era Cache Rules were cleared (no purge step).

## Cutover (approved procedure)

The exact executable plan lives in `.tmp/m1/cutover.mjs` (dry-run by default; `--execute` after approval) with `.tmp/m1/rollback.mjs` as its inverse.

1. Snapshot DNS/rules/settings: `.tmp/m1/zone-snapshot/` (read-only API dump).
2. Build + deploy preview; acceptance on `https://cf.prologue.dev`.
3. Delete the apex and `www` `cfargotunnel.com` CNAMEs (Fly Tunnel).
4. Add `prologue.dev` and `www.prologue.dev` as Worker custom domains
   (`wrangler.jsonc` `routes`), deploy.
5. Add the zone Single Redirect: `www → https://prologue.dev` 301.
6. Re-run acceptance on apex/www + headers/cache + mainland reachability.
7. Keep Fly running with zero traffic for a rollback window; then remove
   `Dockerfile`/`fly.toml`/`deploy-fly.yml`/`monitor.yml`/`__uptime` and the
   zone cache rules + purge secrets.

Rollback: delete the custom domains, recreate the tunnel CNAMEs (the DNS
snapshot has the exact values) — Fly never stopped serving, so this is a
minutes-scale revert.

## Verification results (2026-11-24)

- **Feeds**: W3C Feed Validation Service reports `https://prologue.dev/rss`, `/atomfeed` and `/microblog/rss` as **valid** (the Atom feed's only notes are recommendations: the intentional Folo namespace and two posts sharing a publish date).
- **Lighthouse** (same static build served by the Workers runtime; production measurement from an automated client is polluted by Cloudflare's bot-challenge injection for that client): desktop profile run **100 / 100 / 100 / 100** (performance / accessibility / best-practices / SEO); repeated runs vary 93-100 performance because hydration TBT fluctuates, while accessibility, best-practices and SEO stay at 100. Mobile performance remains below 100 (Next hydration + 4x CPU throttling), tracked as a bundle/hydration follow-up.
- **CI**: GitHub Actions runs `lint`, `build`, `export` + verify, and e2e on `master` and `test`; it does not deploy. Cloudflare Workers Builds deploys `master` to production plus the public `demo.prologue.dev` alias, and builds the `test` branch as a protected Preview at `test.prologue.dev`. The e2e job prebuilds on a cold runner and needs the longer Playwright webServer timeout.

## Maintenance

- Content change = commit + push; CI builds and deploys a new asset version.
- OG card content: bump `OG_IMAGE_VERSION` in `src/lib/og/keys.js` so
  `?v=` changes and caches refresh.
- New glyph in a post title: run `node scripts/build-og-font.mjs` (network +
  sharp) then `node scripts/build-og-images.mjs --force`; the build script
  warns when a card falls back to Google Fonts.
- Images: add the file under `public/static/`; `scripts/build-image-variants.mjs`
  generates AVIF+WebP variants on the next build (AVIF first, WebP fallback).


## 2026-11-26 navigation/performance update

This section supersedes older details above where they conflict.

- **Navigation**: the former NavigationWatchdog was removed (its URL check was inverted, so a successful client navigation was followed by a full document reload after 4 s). Internal links now stay client-side. A client-only NavigationSkeleton overlay appears after ~140 ms of a pending route swap, renders null on the server (never in exported HTML), is pointer-events:none and causes no document request.
- **Article priority**: the cover image is loading=eager + fetchpriority=high and has an explicit preload link with href/imageSrcSet/imageSizes. The first body image is eager; later images remain lazy. Markdown tables are wrapped in .table-scroll at build time; wide inline MathML scrolls inside its own box. At 320/375/390 px the document scrollWidth equals the viewport on the table-heavy test post.
- **Progressive work**: mermaid is imported and rendered only when a diagram is within 400 px of the viewport; comments already use an IntersectionObserver; search/modals/lightbox panels remain intent-lazy.
- **Service worker**: node scripts/build-service-worker.mjs runs after the export and writes out/sw.js + out/sw-manifest.json. It precaches the CSS/JS shared by every page, runtime-caches navigations/RSC/static assets, is versioned by version.json, and is registered only in production outside WebDriver. NEXT_PUBLIC_DISABLE_SW=1 disables registration. _headers gives /sw.js and /sw-manifest.json max-age=0, must-revalidate.
- **Headers/cache**: out/_headers has 33 rules. HTML: browser and edge revalidate (`max-age=0, must-revalidate`); RSC `*.txt`: browser 60 s, `s-maxage=0, must-revalidate`; feeds/sitemap/robots/version/SW: revalidate; `/_next/static`, content-hashed image variants and `/og/*`: immutable. There is no post-deploy purge; Workers Builds deploys a new asset version and the revalidation policy makes it visible.
- **Early Hints**: the /* _headers rule adds Link: </_next/static/chunks/<shared>.css>; rel=preload; as=style. The zone Early Hints setting must stay ON (currently ON) to emit 103 responses. Verify with curl --http2 -v https://prologue.dev/.
- **Cloudflare-injected scripts**: production HTML currently includes /.webmcp/bridge.js (~75,756 bytes) and Precursor challenge scripts. These are Cloudflare-side features (WebMCP/Challenges), not site code. They remain enabled for now; disable them in the Cloudflare dashboard if AI-agent tooling/continuous bot verification is not required, then re-check the HTML for both strings.
- **Verification**: yarn lint; yarn export; node scripts/verify-export.mjs; yarn budget:export; yarn test:e2e (50 tests); production browser checks for 0 document navigations after a link click, 320/375/390 table layout, hero eager/preload, mermaid lazy, service-worker registration and offline fallback.

## 2026-11-26 tag partial rendering + Cloudflare audit follow-up

- Tag pages now have a persistent `src/app/tags/layout.js`; a tag-to-tag navigation only swaps the TagHeader title plus the card page segment. The sidebar/navbar/footer remain mounted; a client-only TagPending skeleton covers only the title+card column. No document request is made.
- Full Cloudflare cache/CDN audit: `docs/CLOUDFLARE-AUDIT.md`. Verified: `_headers` cache policy matches production, Early Hints 103 works over HTTP/2 after cache warm, browser cache TTL is Respect Existing Headers, no Cache Rules/Page Rules needed, Worker is assets-only.
- Applied Cloudflare changes: Hotlink Protection off (third-party Referer PNG requests were 403 due RSS images; verified 200 after), HSTS max-age raised to 31536000 to match the preload flag, and a Compression Rule added for the Atom/JSON feed MIME types that Cloudflare does not compress by default.
- Kept deliberately: WebMCP and Precursor Cloudflare-injected scripts (user decision; overhead documented in the audit), min TLS 1.3, security level, Cache Reserve/Argo unavailable on the plan, legacy DNS records left pending confirmation.

## 2026-11-26 Content Signals in robots.txt

- `/robots.txt` is now a static route handler (`src/app/robots.txt/route.js`) instead of MetadataRoute.Robots, because Next's robots metadata API cannot emit a `Content-Signal` directive.
- Every User-Agent group declares `Content-Signal: search=yes, ai-input=yes, ai-train=no`. The chosen policy allows search indexing/short excerpts and AI search/RAG indexing (including Cloudflare AI Search), while disallowing AI training; adjust the constant if the policy changes.
- `e2e/content-signals.spec.js` and `scripts/verify-export.mjs` enforce the directive on every group; the published template inherits the same route through the normal source copy.
- Optional: Cloudflare AI Crawl Control can manage Content Signals in the dashboard, but the static robots.txt is the source of truth here so it works on Cloudflare and Vercel.

## 2026-11-26 Markdown for Agents content negotiation

- Cloudflare's native Markdown for Agents requires Pro+; this Free zone cannot set `content_converter` (API returns `1015 Not allowed to edit zone setting`). The Cloudflare target now deploys a thin `worker/index.js` with an `ASSETS` binding and `run_worker_first: true`: it serves `out/__markdown/**` when `Accept: text/markdown`, otherwise `env.ASSETS.fetch(request)` returns the unchanged static asset.
- `yarn export` now runs `scripts/build-markdown.mjs` between `next-export` and `build-cf-assets`; the Markdown variants are content-only (nav/footer/asides stripped), carry YAML frontmatter and JSON-LD, and are disabled from indexing via `X-Robots-Tag`. Header rules are now 21 (one added `/__markdown/*` plus global `Content-Signal`).
- This is the only non-static runtime layer. If the zone is upgraded to Pro+, enable native Markdown for Agents and remove `main`/`binding`/`run_worker_first` plus the Worker and build-markdown step; no public URL or content-type contract changes.
- Vercel `yarn build` is unchanged and does not implement request-time Markdown negotiation; the generated Markdown files are only in the Cloudflare `export` path.

## 2026-11-26 RFC 9727 API catalog

- `yarn export`/`yarn build`/`yarn dev` now run `scripts/build-api-catalog.mjs` first, generating `public/.well-known/api-catalog`, `openapi.json` and `api-doc.md` for the configured site URL.
- Cloudflare `_headers` (now 24 rules) serves `/.well-known/api-catalog` as `application/linkset+json`, the OpenAPI document as `application/vnd.oai.openapi+json;version=3.1`, and docs as `text/markdown`; the global `Link` header advertises `rel=api-catalog`. The content-negotiation Worker passes these paths through unchanged.
- `vercel.json` carries matching Content-Type/CORS/revalidation rules for the Vercel target. The generated files are gitignored and rebuilt from `data/sitemetadata.js`.
- Validate with `POST https://isitagentready.com/api/scan {"url":"https://prologue.dev"}`; `checks.discovery.apiCatalog` must be `pass`.

## 2026-11-26 homepage Link discovery relations

- The shared `Link` response header (generated in `scripts/build-cf-assets.mjs`) now carries, on one line, the shared CSS preload plus `rel="api-catalog"`, `rel="service-desc"` (OpenAPI), `rel="service-doc"` (Markdown docs), `rel="describedby"` (`/llms.txt`) and `rel="status"` (`/version.json`).
- This satisfies RFC 8288/RFC 9727 Section 3 discovery on the homepage (and all HTML); `HEAD` carries the same relations. Vercel gets the same machine-resource links from `vercel.json`; Cloudflare's `_headers` is the source of truth for the production path.
- `verify-export.mjs` asserts the relations remain in the combined header; the isitagentready `discoverability.linkHeaders` check additionally confirms them from the public response.

## 2026-11-26 Auth.md agent registration discovery

- `scripts/build-api-catalog.mjs` also writes `public/auth.md` from the site metadata before every build. It is gitignored and served as `text/markdown` by `_headers`/`vercel.json`.
- It also writes OAuth discovery for an **anonymous-only** registration flow: `/.well-known/oauth-protected-resource` (resource, authorization_servers, scopes_supported, bearer_methods_supported:["header"]) and `/.well-known/oauth-authorization-server` (issuer matching PRM, token/registration/revocation endpoints, `agent_auth` with `identity_types_supported:["anonymous"]`, `anonymous.credential_types_supported` and `claim_uri`).
- The Cloudflare Worker implements the matching lightweight endpoints: `POST /agent/auth` (ephemeral anonymous bearer credential), `POST /agent/token`, `GET /agent/claim` (not_required), `POST /agent/revoke` and `GET /agent/authorize`. No human account, email, password or persistent credential is created; public content remains unauthenticated.
- The H1 contains the literal `auth.md`; the document states `This service accepts AI agent registrations` and links the OAuth metadata. The H1/markers/PRM/AS/`agent_auth` chain is what satisfies `check.authMd`. The endpoints are Worker routes, so the Vercel target publishes the discovery documents but not the registration runtime.

## 2026-11-26 A2A Agent Card

- `scripts/build-api-catalog.mjs` now also writes `public/.well-known/agent-card.json` (A2A v1 schema): name/version/description, provider, `supportedInterfaces` (`https://prologue.dev/a2a`, JSONRPC, protocolVersion 1.0), capabilities, default modes and two skills with id/name/description/tags/examples.
- The Cloudflare Worker exposes a minimal `/a2a` JSON-RPC endpoint for `message/send`/`SendMessage` (stateless direct message; no streaming, push notifications or extended card) and returns the same read-only discovery guidance; `/a2a` GET returns service info.
- `_headers`/`vercel.json` serve the card as `application/json` with CORS and revalidation; `verify-export.mjs` asserts the card fields and skills. A2A is intentionally read-only and anonymous, consistent with `auth.md`.

## 2026-11-26 MCP Server Card

- `scripts/build-api-catalog.mjs` also writes `public/.well-known/mcp/server-card.json` with `serverInfo` name/version, `transport` `{ type: streamable-http, endpoint: https://prologue.dev/mcp }`, SEP-style `transports`/`remotes`, and `capabilities` for tools/resources/prompts.
- The Worker exposes a stateless MCP Streamable HTTP JSON-RPC endpoint at `/mcp`: initialize, tools/list, tools/call, resources/list, resources/read and prompts/list; it advertises two read-only tools (`site_discovery`, `get_markdown`) and read-only discovery resources. No auth, streaming or session state.
- `_headers`/`vercel.json` serve the card as JSON with CORS/revalidation; `verify-export.mjs` asserts serverInfo, transport endpoint and capabilities. The Cloudflare charset Transform Rule excludes `/mcp` (and `/a2a`, `/agent/`) so JSON responses keep their content type.

## 2026-11-26 Agent Skills discovery index

- `scripts/build-api-catalog.mjs` generates `/.well-known/agent-skills/index.json` (Agent Skills Discovery RFC v0.2.0, `$schema` fixed) and two `skill-md` artifacts: `content-discovery` and `markdown-retrieval`. Each index entry has name/type/description/absolute url and a `sha256:<hex>` digest computed over the exact artifact bytes.
- Cloudflare `_headers`/`vercel.json` serve the index as JSON and each SKILL.md as `text/markdown` with CORS/revalidation; `verify-export.mjs` asserts the schema, name pattern, type, digest format and recomputes every artifact hash.
- The index links the API catalog/OpenAPI/A2A/MCP/auth discovery documents and the feeds; no auth is required.

## 2026-11-26 Web Bot Auth

- `scripts/build-api-catalog.mjs` publishes an Ed25519 JWKS at `/.well-known/http-message-signatures-directory` with `kty`, `crv`, `x` and the RFC 7638 key thumbprint as `kid`; content type is `application/http-message-signatures-directory+json` with CORS and cache headers.
- The public key lives in `data/sitemetadata.js` under `agent.webBotAuthKey`; the build generator computes its RFC 7638 `kid`. The private key is deliberately not committed; it is the verification key for future signed outgoing agent requests. The site itself is read-only and currently has no outbound bot traffic to sign; the directory is the discovery contract Cloudflare Web Bot Auth verifies.
- `verify-export.mjs` asserts the JWKS shape; the directory is generated into `public/.well-known` and copied into the export. If the site later operates an outbound agent, sign requests with `Signature-Input` (`tag="web-bot-auth"`, `keyid` = thumbprint, `created`/`expires`/`nonce`) and `Signature`, plus `Signature-Agent: "https://prologue.dev"`.

## 2026-11-26 DNS for AI Discovery (DNS-AID)

- Cloudflare DNS now publishes three DNSSEC-signed ServiceMode SVCB records under `_agents`:
  - `_index._agents.prologue.dev` → `1 prologue.dev. alpn="h2" port=443 mandatory=alpn,port,key65400 key65400="https://prologue.dev/.well-known/api-catalog"`
  - `_a2a._agents.prologue.dev` → `alpn="a2a"` with `key65400="https://prologue.dev/.well-known/agent-card.json"`
  - `_mcp._agents.prologue.dev` → `alpn="h2"` with `key65400="https://prologue.dev/.well-known/mcp/server-card.json"`
- `key65400` is the numeric experimental SvcParamKey carrying the discovery metadata URL; DNSSEC is active on the zone and Cloudflare DoH returns `AD=true`.
- Verified with Cloudflare DoH: all three records parse as valid ServiceMode, DNSSEC validated, and `checks.discoverability.dnsAid` passes. DNS records are external Cloudflare state, not repository files.

## 2026-11-30 Workers Builds deployment, test Preview, observability

- **Production deploy**: Cloudflare Workers Builds (GitHub integration) on `master`: build `yarn run export`, deploy `npx wrangler deploy`. This replaces the old GitHub Actions deploy workflow, deploy API token, purge token and `DEPLOY_CLOUDFLARE` variable.
- **Demo**: `demo.prologue.dev` is a public Custom Domain on the same `prologue-blog` Worker; it is deployed from `master` with production, replacing the old Vercel demo hostname. It has no separate build. Its `/search` proxy allows the demo origin in the Worker allow-list; AI Search authorized_hosts itself remains limited to production/test/localhost for direct public-endpoint CORS.
- **Test deploy**: branch `test` builds as a Worker Preview at `https://test.prologue.dev`. Preview build command `yarn run export`, Preview command `npx wrangler preview`. The Preview is a Cloudflare Access self-hosted app (one-time PIN, owner email allowlisted) and the Worker adds `X-Robots-Tag: noindex, nofollow` and `Cache-Control: no-store` for that host.
- **Caching**: no post-deploy purge. HTML and RSC revalidate; Workers Assets switches the asset version on deploy; hashed assets stay immutable. This is the deliberate Q2/B choice: rely on cache expiry and Cloudflare's asset/edge layer rather than an API purge token.
- **Observability**: `wrangler.jsonc` enables full observability for production and previews (head sampling 1, invocation logs, persisted logs/traces, issue detection). Issue Detection is enabled through the supported `observability.issues.enabled` field, not a non-schema `issue_detection` key.
- **GitHub secrets**: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_PURGE_TOKEN` and variable `DEPLOY_CLOUDFLARE` are removed. `TEMPLATE_REPO_TOKEN` remains because it publishes the starter template, not because it deploys the site. The account-level global API token used for local Cloudflare administration is not stored in the repo.
- **Test branch workflow**: push to `test` for a full production build in a protected Preview; merge/cherry-pick to `master` only after acceptance. No test content should be merged to master merely to deploy it.

### AI Search search endpoint

- Search UI → same-origin `POST /search` → `worker/index.js` → AI Search public endpoint default host. The Worker allow-list is `prologue.dev`, `www.prologue.dev`, `test.prologue.dev`, `demo.prologue.dev`, `http://localhost:3000`, `http://localhost:3108`; responses are `no-store`.
- The AI Search instance (`search-for-agents-0bf0102de76cab34ef6089be6d6dc95a`) is configured outside the repo: sitemap parser, homepage/`/blog`/`/ui` excluded, tags kept, tag pages indexed through `[data-tag-header="true"]`, posts/pages through `[data-search-content]` (related/author cards/comments excluded), custom metadata `type/published/updated/tags/frontmatter`, trigram keyword tokenizer, 15 results, 6-hour sync, OCR enabled, query rewrite and reranking disabled for latency.
- Search pages expose `<meta name="type|published|updated|tags|frontmatter">`; `frontmatter` is a JSON string and is the only path for arbitrary frontmatter fields because Cloudflare AI Search allows at most five custom metadata fields. Title/description/image are extracted by AI Search from the regular Open Graph/meta tags.
- The dialog folds chunk hits by `item.key`, groups 文章/页面/标签, and sorts by relevance or modified date. Relevance is `chunks[].score` (reranking score when enabled).
- Search is public; direct AI Search endpoint CORS is restricted to the origins above, while the Worker additionally refuses unknown `Origin` headers. There is no AI Search API token in the browser or repository; only the Cloudflare dashboard/API configuration uses the global token.

## 2026-12-17 SEO/GEO remediation, MCP dual-era and IndexNow

- **MCP `/mcp` is now a zero-dependency dual-era stateless Streamable HTTP server.** Modern `2026-07-28` per-request protocol (validated `MCP-Protocol-Version`/`Mcp-Method`/`Mcp-Name`/clientCapabilities, `server/discover`, `resultType: complete`, `ttlMs`/`cacheScope` on cacheable methods, `-32020`/`-32022`/`-32602`, unknown modern method 404 `-32601`) plus legacy `2025-11-25`/`2025-06-18`/`2025-03-26` initialize lane. Non-POST methods incl. GET/DELETE return `405` + `Allow: POST, OPTIONS`; this stops the legacy client reconnect loop that produced ~81.15万 GET `/mcp` requests in 22 days (the WebMCP bridge is POST-only and modern-first). Origin headers are allowlisted; no sessions/prompts/OAuth. Tools `site_discovery`, `list_content` (paginated manifest index) and `get_markdown` return real content: `get_markdown` returns the complete Markdown from `env.ASSETS`; resources `prologue://pages/...` cover all 86 public pages. Input-validation failures are tool results with `isError:true`. The server card lists supported protocol versions and drops the dead `$schema` URL.
- **Accurate Markdown:** `scripts/build-markdown.mjs` now generates 86 public docs from source (raw Markdown for 65 posts; complete `/blog` + 15 tag listings; `/about` + generated projects; `/microblog` YAML; `/links` YAML; clean `/` and `/ui`) and `out/__markdown/manifest.json`. It preserves figures, formulas, Mermaid fences and code language tags; removes comment/related/duplicate-tag noise; excludes `404.md`/`_not-found.md`; fails the build if any doc exceeds 65,536 UTF-8 bytes (Cloudflare WebMCP bridge truncates larger text blocks). `Accept: text/markdown` only matches exact canonical manifest paths (no trailing-slash/.html/percent aliases), removes the inherited `X-Robots-Tag: noindex` for negotiated responses, keeps `Vary: Accept`/`Content-Signal`, and sets `Content-Length` on GET/HEAD. Direct `/__markdown/*` remains noindex. `/404` and `/_not-found` are hard 404s. `_headers` now has 32 rules including `/__markdown/manifest.json` as `application/json` + noindex.
- **Technical SEO fixes:** PostGrid is a server component rendering all published posts on `/blog` and all 15 tag pages (no client-only load-more truncation). AVIF covers keep authored `imageDesc` alt text on OG/Twitter PNG cards. Multiple H1s were removed from two posts; `How-This-Blog-is-Built` now links to the static OG PNG. Root `/favicon.ico` and `/apple-touch-icon.png` 308 to `/static/favicons/*`; `/og` (no path) 308 to `/og/default.png`; legacy `/_next/image?url=` 308s to a verified same-origin asset or returns 410. `/a2a` SendMessage now returns v1 `result.message` with `ROLE_AGENT`; `/search` requires exact JSON content type and wraps non-JSON upstream failures. The `/tags` agent skill example is `/tags/AI`. `/agent/*` pseudo-OAuth metadata is intentionally left as a separate security backlog.
- **IndexNow:** `data/sitemetadata.js#indexNowKey` (empty in the template) makes `scripts/build-cf-assets.mjs` write `out/<key>.txt` (served at `https://prologue.dev/<key>.txt`). Run `node scripts/indexnow.mjs --all` once after deployment (or pass changed canonical URLs; supports `--dry-run`) to POST to `https://api.indexnow.org/indexnow`; it validates same-host https URLs, batches ≤10,000 and honors Retry-After. Not run from export/CI/previews. IndexNow covers Bing/Yandex/Seznam/Naver/Yep, not Google/Baidu.
- **Cloudflare state:** `PUT /zones/.../bot_management {"fight_mode":false}` was applied and verified (`fight_mode:false`, `crawler_protection` still `enabled`). Speed Brain/Speculation Rules, Early Hints, Rocket Loader, Search for Agents, WebMCP bridge (`/.webmcp/bridge.js`), Precursor and Web Analytics remain ON per user preference to maximize free Cloudflare features. Early Hints 504 observations were internal `earlyHintsCache` misses, not visitor errors. Google Search Console / Bing Webmaster / Baidu Search Resource Platform remain user-operated; no credentials were stored or used.
- **Deployment:** Cloudflare Workers Builds API returned no builds in the prior audit, so production was updated manually: commit → `corepack yarn export` → `corepack yarn deploy:cf` → production smoke / `node scripts/indexnow.mjs --all`. Git push updates CI + template publishing as usual.