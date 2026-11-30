<div align="center">

<img src="public/static/favicons/avatar.png" width="88" alt="Prologue Blog" />

# Prologue Blog

**A content-first Next.js 16 static blog · Markdown · AVIF/WebP images · Cloudflare AI Search · deployed on Cloudflare Workers**

[![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![Tailwind](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![Cloudflare](https://img.shields.io/badge/Cloudflare-Workers_Static_Assets-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com)
[![Vercel](https://img.shields.io/badge/Vercel-ready-000000?logo=vercel&logoColor=white)](https://vercel.com)
[![Node](https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Yarn](https://img.shields.io/badge/Yarn-4-2C8EBB?logo=yarn&logoColor=white)](https://yarnpkg.com)
[![Playwright](https://img.shields.io/badge/Playwright-e2e-2EAD33?logo=playwright&logoColor=white)](https://playwright.dev)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![PRs](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](#)

[**Production**](https://prologue.dev) · [**Demo**](https://demo.prologue.dev) · [**Test**](https://test.prologue.dev) · [**Use this template**](https://github.com/hxlog/prologue-blog-template/generate) · [中文](./README.md)

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fhxlog%2Fprologue-blog-template)
[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hxlog/prologue-blog-template)

<img src="docs/readme/home-light.webp" width="100%" alt="Home (light)" />

</div>

## ✨ Features

| Capability | What you get |
|---|---|
| ✍️ **Content-first** | In-repo Markdown/MDX layer, no CMS; loud frontmatter validation |
| 🖼 **Image best practices** | Build-time **AVIF first + WebP fallback** variants; lightbox with original download |
| 🔎 **Site search** | Cloudflare AI Search (hybrid + rerank + query rewrite), same-origin `/search` Worker proxy, grouped results with relevance and date sorting; no client corpus |
| 🌗 **Dual themes** | Semantic design tokens, system dark mode, animated View Transition theme switch |
| 🧭 **SEO / GEO** | Static OG cards, sitemap, robots, RSS/Atom/JSON feeds, llms.txt, JSON-LD |
| 📝 **Rich content** | GFM, math, Mermaid, syntax highlighting, captions, lightbox, TOC |
| ⚡ **All static** | `output: "export"` + Cloudflare Workers Static Assets; the Worker only runs `/search`, Markdown negotiation and agent endpoints |
| 🚀 **Cloudflare deploy** | Workers Builds: `master` production, `test` Preview, `demo` public demo; GitHub Actions runs CI only |

<table>
  <tr>
    <td width="50%"><img src="docs/readme/home-dark.webp" alt="Home (dark)" /></td>
    <td width="50%"><img src="docs/readme/post-light.webp" alt="Post page" /></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/readme/search-light.webp" alt="Full-text search" /></td>
    <td width="50%"><img src="docs/readme/ui-light.webp" alt="Design system /ui" /></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/readme/home-mobile.webp" alt="Mobile home" /></td>
    <td width="50%"><b>📱 Responsive & accessible</b><br/>Mobile, dark mode, keyboard navigation, search and lightbox all work; Lighthouse A11y 100.</td>
  </tr>
</table>

## 🧱 Tech Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 App Router · React 19 · Turbopack |
| Styling | Tailwind CSS v4 · CSS design variables (`/ui` is the living spec) |
| Content | Filesystem Markdown/MDX · unified/remark/rehype · Shiki · MathML · Mermaid |
| Search | Cloudflare AI Search (hybrid / reranker / query rewrite) + Worker `/search` proxy |
| Delivery | Static export → Cloudflare Workers Static Assets; Workers Builds deploy |
| Quality | Playwright E2E (search mocked) + Lighthouse + W3C Feed Validator |
| CI/CD | GitHub Actions (lint/build/e2e/publish) + Cloudflare Workers Builds (deploy) |

## 🚀 Getting Started

```bash
corepack enable
yarn install
yarn dev        # http://localhost:3000
```

Edit content in `data/content/**`; site identity in `data/sitemetadata.js`. Full guide: [docs/CONTENT.md](./docs/CONTENT.md).

## ☁️ Deployment

Production, test and demo all run on Cloudflare; GitHub Actions only runs CI and starter-template publishing.

| Environment | Host | Trigger | Notes |
|---|---|---|---|
| Production | `prologue.dev` / `www.prologue.dev` | `master` → Cloudflare Workers Builds | `yarn export` → `wrangler deploy` |
| Test | `test.prologue.dev` | `test` push → Cloudflare Worker Preview | Cloudflare Access + noindex/no-store |
| Demo | `demo.prologue.dev` | `master` → same Worker custom domain | Public demo, no separate build |
| CI | GitHub Actions | `master` / `test` | lint / build / export / e2e / template publish |

```mermaid
flowchart LR
  md[Markdown / MDX] --> build[Next.js 16]
  build --> static[out/ · HTML + RSC + assets]
  static --> worker[Cloudflare Worker<br/>ASSETS + /search + MCP/A2A]
  worker --> site[prologue.dev / test / demo]
  worker --> ai[Cloudflare AI Search]
```

Local:

```bash
corepack enable
yarn install
yarn dev        # http://localhost:3000
```

Cloudflare Workers Builds deploys this repository; there is no GitHub Actions Cloudflare deploy/purge token. Vercel remains an optional target for the starter template, but this repository's production and demo live on Cloudflare.

Full runbook: [Cloudflare deployment](./docs/DEPLOY-CLOUDFLARE.md).

## ✍️ How to Use

| I want to… | Go to |
|---|---|
| Write posts / pages | `data/content/blog`, `data/content/pages` → [docs/CONTENT.md](./docs/CONTENT.md) |
| Change theme / tokens | `src/app/globals.css` → see [/ui](https://prologue.dev/ui) |
| Manage nav / links / microblog | `data/headerNavLinks.js`, `data/links.yaml`, `data/microblog.yaml` |
| Configure comments | Giscus (see `src/components` and `data/sitemetadata.js`) |
| Switch hosting | [Cloudflare](./docs/DEPLOY-CLOUDFLARE.md) / [Vercel](./docs/DEPLOY-VERCEL.md) |

## 🗂 Project Structure

```text
data/content/      # posts and pages (Markdown)
data/*.yaml|js     # navigation, links, microblog, site metadata
src/app/           # App Router routes (pages/feed/sitemap/robots/llms)
src/components/    # UI and interactions
scripts/           # build pipeline: image variants, OG, static export, discovery files
worker/            # Cloudflare Worker: /search proxy, Markdown negotiation, MCP/A2A
docs/              # deep-dive docs (content/deployment/audits)
```

## 📚 Docs & FAQ

- [Content authoring](./docs/CONTENT.md) · [Cloudflare deploy](./docs/DEPLOY-CLOUDFLARE.md) · [Vercel optional target](./docs/DEPLOY-VERCEL.md)
- Starter template: [hxlog/prologue-blog-template](https://github.com/hxlog/prologue-blog-template) (Cloudflare deploy button)
- AI Search: configure `searchEndpoint` in `data/sitemetadata.js`; this site uses same-origin `/search`; the template leaves it empty until an AI Search instance is attached.

<details>
<summary><b>Why generate AVIF/WebP at build time?</b></summary>

On-demand conversion burns serverless/edge CPU. Build-time variants make the site fully static, put correct srcset/sizes in HTML, and keep LCP stable at zero runtime cost.
</details>

<details>
<summary><b>Why did search move from Fuse.js to Cloudflare AI Search?</b></summary>

Fuse downloaded a 734 KB corpus and only matched literal text. AI Search provides hybrid vector + keyword retrieval, reranking and query rewrite; the Worker proxies same-origin `/search` and folds chunks into page-level results. The Fuse dependency, corpus build and browser index download are gone.
</details>

<details>
<summary><b>Vercel vs Cloudflare?</b></summary>

Same codebase. Cloudflare uses `output: "export"` with a Worker that also serves `/search`, Markdown negotiation and agent endpoints; Vercel uses the native Next.js build. Production and demo now live on Cloudflare; Vercel remains an optional template target and has no `/search` Worker endpoint.
</details>

## License

[MIT](./LICENSE) © 槐序 · Powered by [Next.js](https://nextjs.org) & [Cloudflare](https://cloudflare.com)