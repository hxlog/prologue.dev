import { test, expect } from "@playwright/test";

function jsonLdBlocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(
    (match) => JSON.parse(match[1])
  );
}

function firstJsonLd(html, type) {
  return jsonLdBlocks(html).find((entry) => entry["@type"] === type);
}

function metaContent(html, attribute, key) {
  const match = html.match(new RegExp(`<meta ${attribute}="${key}" content="([^"]*)"`));
  return match?.[1];
}

function postLinks(html) {
  return new Set(
    [...html.matchAll(/href="(\/blog\/[^"?#]+)"/g)].map((match) => match[1]),
  );
}

test.describe("SEO output", () => {
  test("sitemap URLs are 200, canonical, indexable and have exactly one h1", async ({ request }) => {
    const sitemap = await request.get("/sitemap.xml");
    expect(sitemap.status()).toBe(200);
    const xml = await sitemap.text();
    const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
    expect(urls.length).toBeGreaterThan(70);

    for (const url of urls) {
      const path = new URL(url).pathname || "/";
      const response = await request.get(path);
      expect(response.status(), path).toBe(200);
      const html = await response.text();
      expect(html, path).toContain('<link rel="canonical" href="' + url + '"');
      expect(html, path).not.toMatch(/<meta[^>]+name="robots"[^>]+content="[^"]*noindex/i);
      expect(html, path).toMatch(/<title[^>]*>[^<]+<\/title>/);
      expect((html.match(/<h1(?:\s[^>]*)?>/g) || []).length, path).toBe(1);
      expect(jsonLdBlocks(html).length, path).toBeGreaterThan(0);
    }
  });

  test("archive and every tag page server-render all matching post links", async ({ request }) => {
    const sitemap = await request.get("/sitemap.xml");
    expect(sitemap.status()).toBe(200);
    const paths = [...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(
      (match) => new URL(match[1]).pathname || "/",
    );
    const postPaths = paths.filter((path) => path.startsWith("/blog/"));
    const tagPaths = paths.filter((path) => path.startsWith("/tags/"));
    expect(postPaths.length).toBeGreaterThan(0);
    expect(tagPaths.length).toBeGreaterThan(0);

    // Derive each tag's expected membership from the posts' own article:tag
    // metadata, not from a duplicated fixture list.
    const postsByTag = new Map(tagPaths.map((path) => [path, []]));
    for (const postPath of postPaths) {
      const response = await request.get(postPath);
      expect(response.status(), postPath).toBe(200);
      const html = await response.text();
      const tags = [
        ...html.matchAll(/<meta property="article:tag" content="([^"]+)"/g),
      ].map((match) => match[1]);
      expect(tags.length, postPath).toBeGreaterThan(0);
      for (const tag of tags) {
        const tagPath = `/tags/${tag}`;
        expect(
          postsByTag.has(tagPath),
          `${postPath} references unknown tag ${tag}`,
        ).toBe(true);
        postsByTag.get(tagPath).push(postPath);
      }
    }

    // /blog is the complete index: raw HTML (no JavaScript) must link every
    // published post instead of only the first client-side page of cards.
    const blogResponse = await request.get("/blog");
    expect(blogResponse.status()).toBe(200);
    const blogHtml = await blogResponse.text();
    const blogLinks = postLinks(blogHtml);
    expect(blogLinks.size).toBe(postPaths.length);
    for (const postPath of postPaths) {
      expect(blogLinks.has(postPath), `/blog missing ${postPath}`).toBe(true);
    }
    expect(blogHtml).not.toContain("加载更多");

    for (const [tagPath, expected] of postsByTag) {
      const uniqueExpected = [...new Set(expected)];
      expect(uniqueExpected.length, tagPath).toBeGreaterThan(0);
      const response = await request.get(tagPath);
      expect(response.status(), tagPath).toBe(200);
      const html = await response.text();
      const links = postLinks(html);
      expect(links.size, tagPath).toBe(uniqueExpected.length);
      for (const postPath of uniqueExpected) {
        expect(links.has(postPath), `${tagPath} missing ${postPath}`).toBe(true);
      }
      expect(html, tagPath).not.toContain("加载更多");
    }
  });

  test("generated OG cards for AVIF covers keep the authored alt text", async ({ request }) => {
    const cases = [
      {
        path: "/blog/2025-summary",
        card: "/og/post-2025-summary.png",
        alt: "2025年10月7日摄于于东江边",
      },
      {
        path: "/blog/2026-how-do-i-use-deepseek-harness",
        card: "/og/post-2026-how-do-i-use-deepseek-harness.png",
        alt: "半个月烧了一百亿Token",
      },
      {
        path: "/blog/a-brief-discussion-of-the-risk-parity-model",
        card: "/og/post-a-brief-discussion-of-the-risk-parity-model.png",
        alt: "中国大陆版风险平价模型选取的16个大类资产对应的收益率情况",
      },
    ];

    for (const { path, card, alt } of cases) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(200);
      const html = await response.text();
      const ogImage = metaContent(html, "property", "og:image");
      const ogAlt = metaContent(html, "property", "og:image:alt");
      const twitterImage = metaContent(html, "name", "twitter:image");
      const twitterAlt = metaContent(html, "name", "twitter:image:alt");

      expect(ogImage, path).toContain(card);
      expect(twitterImage, path).toBe(ogImage);
      expect(ogAlt, path).toBe(alt);
      expect(twitterAlt, path).toBe(alt);
      for (const value of [ogAlt, twitterAlt]) {
        expect(value, path).not.toContain("undefined");
        expect(value, path).not.toBe("槐序的序章 · 槐序的序章");
      }

      const cardResponse = await request.get(new URL(ogImage).pathname);
      expect(cardResponse.status(), path).toBe(200);
      expect(cardResponse.headers()["content-type"], path).toContain("image/png");
    }
  });

  test("unknown, legacy and dotted dynamic paths are hard 404s", async ({ request }) => {
    for (const path of [
      "/blog/does-not-exist",
      "/tags/NotATag",
      "/blog/page/2",
      "/tags/Web3",
      "/missing-page",
      "/foo.txt",
      "/blog/foo.bar",
    ]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(404);
    }
  });

  test("llms discovery files expose the intended public content", async ({ request }) => {
    const index = await request.get("/llms.txt");
    expect(index.status()).toBe(200);
    expect(index.headers()["content-type"]).toContain("text/plain");
    const indexText = await index.text();
    expect(indexText).toContain("## Posts");
    expect(indexText).toContain("/llms-full.txt");

    const full = await request.get("/llms-full.txt");
    expect(full.status()).toBe(200);
    expect(full.headers()["content-type"]).toContain("text/plain");
    const fullText = await full.text();
    expect(fullText).toContain("2025 Q1经济杂谈");
    expect(fullText).toContain("## Microblog");
  });

  test("person JSON-LD includes the configured Zhihu profile", async ({ request }) => {
    const html = await (await request.get("/")).text();
    const graph = jsonLdBlocks(html).find((entry) => entry["@graph"])?.["@graph"];
    const person = graph?.find((entry) => entry["@type"] === "Person");
    expect(person?.sameAs).toContain("https://www.zhihu.com/people/xingyu7");
  });

  test("collection pages expose ItemList JSON-LD except tag pages", async ({ request }) => {
    for (const path of ["/blog", "/microblog", "/links"]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(200);
      const page = firstJsonLd(await response.text(), "CollectionPage");
      expect(page, path).toBeTruthy();
      expect(page.mainEntity?.["@type"], path).toBe("ItemList");
      expect(page.mainEntity?.numberOfItems, path).toBeGreaterThan(0);
    }

    // Tag pages intentionally omit the article ItemList: AI Search appends
    // every page's JSON-LD to its index chunk, and a tag must be searchable as
    // a tag, not as a second copy of the articles filed under it.
    const response = await request.get("/tags/Economics");
    expect(response.status()).toBe(200);
    const tagPage = firstJsonLd(await response.text(), "CollectionPage");
    expect(tagPage).toBeTruthy();
    expect(tagPage.mainEntity).toBeUndefined();
  });

  test("robots and feed discovery stay valid", async ({ request }) => {
    const robots = await request.get("/robots.txt");
    const robotsText = await robots.text();
    expect(robotsText).toContain("Sitemap: https://prologue.dev/sitemap.xml");
    expect(robotsText).not.toContain("Disallow: /og");
    expect(robotsText).toMatch(
      /User-Agent: GPTBot\nContent-Signal: search=yes, ai-input=yes, ai-train=no\nDisallow: \//,
    );
    expect(robotsText).toMatch(
      /User-Agent: ChatGPT-User\nContent-Signal: search=yes, ai-input=yes, ai-train=no\nAllow: \//,
    );

    for (const [path, type] of [
      ["/rss", "application/rss+xml"],
      ["/atomfeed", "application/atom+xml"],
      ["/jsonfeed", "application/feed+json"],
      ["/microblog/rss", "application/rss+xml"],
    ]) {
      const response = await request.get(path);
      expect(response.headers()["content-type"], path).toContain(type);
      expect(response.status(), path).toBe(200);
    }
  });


});
