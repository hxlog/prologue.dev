/**
 * Deterministic /search response for the static-export e2e server, which has
 * no Cloudflare Worker and therefore no AI Search proxy. The live endpoint is
 * exercised separately by the production smoke test.
 */
export async function mockSearch(page) {
  await page.route("**/search", async (route) => {
    let query = "";
    try {
      query = JSON.parse(route.request().postData() || "{}").messages?.[0]?.content || "";
    } catch {
      query = "";
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        result: {
          query_kind: "text",
          search_query: query,
          chunks: [
            {
              id: "e2e-chunk",
              type: "text",
              score: 0.93,
              text: "经济 测试片段的正文内容。",
              item: {
                key: "https://prologue.dev/blog/economics-test",
                timestamp: Date.now(),
                metadata: {
                  type: "post",
                  title: "经济测试文章 - 槐序的序章",
                  description: "测试搜索描述",
                  published: "2026-01-02T00:00:00.000Z",
                  tags: "Economics,Finance",
                  frontmatter: JSON.stringify({
                    title: "经济测试文章",
                    publishDate: "2026-01-02",
                    readingTime: { minutes: 3 },
                  }),
                },
              },
              scoring_details: { reranking_score: 0.93 },
            },
          ],
        },
      }),
    });
  });
}
