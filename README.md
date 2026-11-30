<div align="center">

<img src="public/static/favicons/avatar.png" width="88" alt="Prologue Blog" />

# Prologue Blog

**内容优先的 Next.js 16 全静态博客 · Markdown 写作 · AVIF/WebP 图片 · Cloudflare AI Search 全站搜索 · Cloudflare Workers 部署**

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

[**生产**](https://prologue.dev) · [**Demo**](https://demo.prologue.dev) · [**Test**](https://test.prologue.dev) · [**使用模板**](https://github.com/hxlog/prologue-blog-template/generate) · [English](./README.en.md)

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fhxlog%2Fprologue-blog-template)
[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hxlog/prologue-blog-template)

<img src="docs/readme/home-light.webp" width="100%" alt="首页（浅色）" />

</div>

## ✨ 功能介绍

| 能力 | 说明 |
|---|---|
| ✍️ **内容优先** | 仓库内 Markdown/MDX 内容层，无 CMS；frontmatter 校验失败会直接报错 |
| 🖼 **图片最佳实践** | 构建期生成 **AVIF 优先 + WebP 回退** 多尺寸变体；灯箱支持下载当前图/原图 |
| 🔎 **全站搜索** | Cloudflare AI Search（hybrid + rerank + query rewrite）；Worker `/search` 同源代理；按文章/页面/标签分组，相关度与日期双排序，无客户端索引下载 |
| 🌗 **双主题** | 语义化设计变量，自适应暗黑模式 + View Transition 主题切换动画 |
| 🧭 **现代 SEO/GEO** | 静态 OG 卡片、sitemap、robots、RSS/Atom/JSON Feed、llms.txt、JSON-LD |
| 📝 **富内容** | GFM、数学公式、Mermaid、代码高亮、图注、灯箱、目录 |
| ⚡ **全静态交付** | `output: "export"` + Cloudflare Workers Static Assets；Worker 只做 `/search` 代理、Markdown 协商与 Agent 端点，静态请求免费 |
| 🚀 **Cloudflare 部署** | Workers Builds Git 集成：`master` 生产、`test` Preview、`demo` 公网 Demo；GitHub Actions 只跑 CI |

<table>
  <tr>
    <td width="50%"><img src="docs/readme/home-dark.webp" alt="首页（深色）" /></td>
    <td width="50%"><img src="docs/readme/post-light.webp" alt="文章页" /></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/readme/search-light.webp" alt="全文搜索" /></td>
    <td width="50%"><img src="docs/readme/ui-light.webp" alt="设计系统 /ui" /></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/readme/home-mobile.webp" alt="移动端首页" /></td>
    <td width="50%"><b>📱 响应式 & 可访问性</b><br/>移动端、暗黑模式、键盘导航、搜索与灯箱一致可用；Lighthouse A11y 100。</td>
  </tr>
</table>

## 🧱 技术栈

| 层 | 选型 |
|---|---|
| 框架 | Next.js 16 App Router · React 19 · Turbopack |
| 样式 | Tailwind CSS v4 · CSS 设计变量（`/ui` 即规范页） |
| 内容 | 文件系统 Markdown/MDX · unified/remark/rehype · Shiki · MathML · Mermaid |
| 搜索 | Cloudflare AI Search（hybrid / reranker / query rewrite）+ Worker `/search` 代理 |
| 交付 | 全静态导出 → Cloudflare Workers Static Assets；Workers Builds 部署 |
| 测试 | Playwright E2E（搜索请求 mock）+ Lighthouse + W3C Feed Validator |
| CI/CD | GitHub Actions（lint/build/e2e/publish）+ Cloudflare Workers Builds（deploy） |

## 🚀 Getting Started

```bash
corepack enable
yarn install
yarn dev        # http://localhost:3000
```

改内容：编辑 `data/content/**`；改站点信息：`data/sitemetadata.js`；完整说明见 [内容指南](./docs/CONTENT.md)。

## ☁️ 部署

生产、测试与 Demo 全部在 Cloudflare；GitHub Actions 只负责 CI 与模板发布。

| 环境 | 域 | 触发 | 说明 |
|---|---|---|---|
| 生产 | `prologue.dev` / `www.prologue.dev` | `master` → Cloudflare Workers Builds | `yarn export` → `wrangler deploy` |
| 测试 | `test.prologue.dev` | 推送 `test` → Cloudflare Worker Preview | Cloudflare Access + noindex/no-store |
| Demo | `demo.prologue.dev` | `master` → 同一 Worker 的 Demo Custom Domain | 公网演示，无独立构建 |
| CI | GitHub Actions | `master` / `test` | lint / build / export / e2e / 模板发布 |

```mermaid
flowchart LR
  md[Markdown / MDX] --> build[Next.js 16]
  build --> static[out/ · HTML + RSC + assets]
  static --> worker[Cloudflare Worker<br/>ASSETS + /search + MCP/A2A]
  worker --> site[prologue.dev / test / demo]
  worker --> ai[Cloudflare AI Search]
```

本地：

```bash
corepack enable
yarn install
yarn dev        # http://localhost:3000
```

部署到 Cloudflare 由 Workers Builds 自动完成，不再需要 GitHub Actions 的 Cloudflare deploy/purge token。Vercel 仍可作为模板的可选构建目标，但本仓库的 Demo 与生产均在 Cloudflare。

完整部署步骤：[Cloudflare](./docs/DEPLOY-CLOUDFLARE.md)。

## ✍️ 如何使用

| 我想… | 去哪里 |
|---|---|
| 写文章 / 改页面 | `data/content/blog`、`data/content/pages` → [docs/CONTENT.md](./docs/CONTENT.md) |
| 改主题 / 设计变量 | `src/app/globals.css` → 打开 [/ui](https://prologue.dev/ui) 查看实时规范 |
| 管理导航 / 友链 / 微博 | `data/headerNavLinks.js`、`data/links.yaml`、`data/microblog.yaml` |
| 配置评论 | Giscus（见 `src/components` 与 `data/sitemetadata.js`） |
| 换部署平台 | [Cloudflare](./docs/DEPLOY-CLOUDFLARE.md) / [Vercel](./docs/DEPLOY-VERCEL.md) |

## 🗂 项目结构

```text
data/content/      # 文章与页面（Markdown）
data/*.yaml|js     # 导航、友链、微博、站点元信息
src/app/           # App Router 路由（页面/feed/sitemap/robots/llms）
src/components/    # UI 组件与交互
scripts/           # 构建流水线：图片变体、OG、静态导出、SEO/API 目录
worker/            # Cloudflare Worker：/search 代理、Markdown 协商、MCP/A2A
docs/              # 深度文档（内容/部署/审计）
```

## 📚 文档与 FAQ

- [内容写作](./docs/CONTENT.md) · [Cloudflare 部署](./docs/DEPLOY-CLOUDFLARE.md) · [Vercel 可选目标](./docs/DEPLOY-VERCEL.md)
- 模板仓库：[hxlog/prologue-blog-template](https://github.com/hxlog/prologue-blog-template)（Cloudflare 一键部署按钮指向模板）
- AI Search：`data/sitemetadata.js` 的 `searchEndpoint`（本仓库为同源 `/search`）；模板默认留空，搜索 UI 会显示未配置错误，部署后按需接入自己的 AI Search 实例。

<details>
<summary><b>为什么图片要在构建期生成 AVIF/WebP？</b></summary>

请求时生成会占用服务端/边缘 CPU；构建期生成可以完全静态化，并把正确的 srcset/尺寸写进 HTML，LCP 更稳、成本为 0。
</details>

<details>
<summary><b>搜索为什么从 Fuse.js 换成了 Cloudflare AI Search？</b></summary>

Fuse 需要下载 734 KB 全量索引，只有字面匹配；现在由 AI Search 做 hybrid vector + keyword 检索、reranker 和 query rewrite，Worker 只代理同源 `/search` 并把 chunk 聚合为页面级结果。旧索引生成、Fuse 依赖和浏览器索引下载已删除。
</details>

<details>
<summary><b>Vercel 与 Cloudflare 的差异？</b></summary>

两者跑的是同一份站点代码；Cloudflare 走 `output: "export"` 的 Worker（含 `/search` 代理、Markdown 协商与 Agent 端点），Vercel 走原生 Next 构建。生产与 Demo 已统一部署在 Cloudflare；Vercel 仅保留为模板的可选构建目标，且没有 Cloudflare Worker 的 `/search` 端点。
</details>

## License

[MIT](./LICENSE) © 槐序 · Powered by [Next.js](https://nextjs.org) & [Cloudflare](https://cloudflare.com)