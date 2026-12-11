const siteName = "Prologue";
// No trailing slash: sitemap.js and robots.txt concatenate this value directly.
const siteUrl = "https://prologue-blog-demo.prologue.dev";
const siteHost = new URL(siteUrl).hostname;

/** Shared agent metadata; derived names keep site identity out of worker/code. */
const agent = {
  mcpClientName: "my_blog",
  mcpServerName: siteName + " MCP Content Server",
  a2aName: siteName + " Content Agent",
  apiTitle: siteName + " content API",
  mcpServerSlug: siteHost.split(".").reverse().join(".") + "/content-agent",
  credentialType:
    "urn:" +
    siteHost.replace(/[^a-z0-9]+/gi, "-").toLowerCase() +
    ":anonymous-agent-credential",
  // Placeholder public key. Replace with the key whose private half signs
  // outbound requests; the private key must never be committed.
  webBotAuthKey: {
    kty: "OKP",
    crv: "Ed25519",
    x: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  },
};

const siteMetadata = {
  siteName,
  author: "Your Name",
  authorDesc: "Write a short bio here",
  headerTitle: "What's past is prologue",
  description: "A content-first blog built on Next.js App Router and Markdown.",
  language: "en-US",
  keywords: ["blog", "nextjs", "markdown"],
  siteUrl,
  testUrl: "https://test.example.com",
  // Empty disables browser search until the template owner creates an AI Search instance.
  searchEndpoint: "",
  // Same-origin is always accepted; add hostnames here only if a browser posts
  // to /search from a different origin than the page it is on.
  searchOrigins: [],
  siteRepo: "my-blog",
  // Giscus comments. Create the repo's Discussions, install the Giscus app,
  // then copy both IDs from https://giscus.app. Leave them as-is to disable.
  repoid: "REPLACE_WITH_GISCUS_REPO_ID",
  categoryid: "REPLACE_WITH_GISCUS_CATEGORY_ID",
  // Icons live under public/static/favicons; src/app has no icon files, so a
  // starter changes its icon by replacing these files, not by editing code.
  favicon: "/static/favicons/favicon.svg",
  appleIcon: "",
  avatar: "/static/favicons/avatar-template.svg",
  cover: "/static/favicons/cover-template.svg",
  email: "hello@example.com",
  github: "your-github-id",
  zhihu: "",
  // Consumed by the RSS/email modal's subscription list. Empty hides the row's
  // URL; keep the key so the named export below stays defined.
  wechatofficialaccount: "",
  copyright: "CC BY-NC-SA 4.0",
  copyrightUrl: "https://creativecommons.org/licenses/by-nc-sa/4.0/",
  hosting: { label: "Vercel", href: "https://vercel.com/" },
  feedEmail: "hello@example.com",
  feedGenerator: "Prologue feed pipeline",
  blogLabel: "Blog",
  microblogFeedGenerator: "Prologue microblog feed",
  agent,
  tenYears: null,

  pages: {
    archive: {
      title: "Archive",
      description: "All posts in one place.",
    },
    microblog: {
      title: "Microblog",
      heading: "Microblog",
      description: "Short notes, images and everyday fragments.",
    },
    links: {
      title: "Friend Links",
      heading: "Friend Links",
      description: "A small collection of sites worth reading.",
    },
    ui: {
      title: "UI Standard",
      heading: "Design system and UI standard",
      description:
        "The site color, type, shape, motion and component standard, read directly from the running CSS.",
      projects: [
        {
          name: "Example Project",
          description: "Replace this with your own open-source project.",
          repo: "example/project",
          stars: "0",
          forks: "0",
        },
      ],
    },
    llms: {
      description:
        "A content-first blog built on Next.js App Router and Markdown.",
    },
  },
};

export const siteRepo = siteMetadata.siteRepo;
export const wechatofficialaccount = siteMetadata.wechatofficialaccount;
export default siteMetadata;
