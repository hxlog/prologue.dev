import { test, expect } from "@playwright/test";
import { mockSearch } from "./search-mock.js";

test.describe("lazy navigation overlays", () => {
  test("search dialog opens, searches and closes", async ({ page }) => {
    await mockSearch(page);
    await page.goto("/");
    await page.getByRole("button", { name: /搜索全站/ }).click();
    const panel = page.locator(".search-dialog-panel");
    await expect(panel).toBeVisible();
    await panel.locator("#site-search").fill("经济");
    await expect(panel.getByRole("option").first()).toBeVisible();
    await expect(panel.locator(".search-result-score").first()).toBeVisible();
    await expect(panel.getByRole("button", { name: /排序/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
  });

  test("search clears its query after Ctrl/Cmd+K close", async ({ page }) => {
    await mockSearch(page);
    await page.goto("/");
    const trigger = page.getByRole("button", { name: /搜索全站/ });
    await trigger.click();
    const panel = page.locator(".search-dialog-panel");
    await panel.locator("#site-search").fill("经济");
    await page.keyboard.press("Control+K");
    await expect(panel).toBeHidden();
    await trigger.click();
    await expect(panel.locator("#site-search")).toHaveValue("");
  });

  test("RSS modal opens from the toolbar", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "RSS 订阅" }).click();
    await expect(page.getByText("订阅更新")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByText("订阅更新")).toBeHidden();
  });

  test("Agent entry opens MCP/A2A panel from the toolbar", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Agent 接入（MCP / A2A）" }).click();
    const panel = page.locator(".modal-panel");
    await expect(panel).toBeVisible();
    await expect(panel.getByText("prologue_blog")).toBeVisible();
    await page.getByRole("tab", { name: "A2A" }).click();
    await expect(panel.getByText("A2A Agent Card")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
  });

  test("Agent entry sits between search and RSS on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const order = await page.locator("header button.btn-icon").evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute("aria-label"))
    );
    const search = order.indexOf("搜索全站（⌘K）");
    const agent = order.indexOf("Agent 接入（MCP / A2A）");
    const rss = order.indexOf("RSS 订阅");
    expect(search).toBeGreaterThanOrEqual(0);
    expect(agent).toBe(search + 1);
    expect(rss).toBe(agent + 1);
  });

  test("email modal opens from the footer", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Email" }).click();
    await expect(page.getByText("联系我")).toBeVisible();
  });

  test("mobile menu does not scroll the page", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/blog");
    await page.evaluate(() => window.scrollTo(0, 700));
    const before = await page.evaluate(() => window.scrollY);
    const trigger = page.getByRole("button", { name: "Navigation" });
    const box = await trigger.boundingBox();
    // Use a real pointer click at the sticky button's viewport position:
    // locator.click() scrolls the element into view itself and would make this
    // test measure Playwright, not the app.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(before);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(menu).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(before);
  });

  test("tag labels keep breathing room from their counts", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/blog");
    const gap = await page.evaluate(() => {
      const link = document.querySelector('nav[aria-label="标签"] a');
      const spans = [...link.querySelectorAll("span")].map((span) =>
        span.getBoundingClientRect()
      );
      return spans[1].left - spans[0].right;
    });
    expect(gap).toBeGreaterThanOrEqual(3.5);
  });

  test("footer exposes the configured Zhihu profile", async ({ page }) => {
    await page.goto("/");
    const zhihu = page.getByRole("link", { name: "知乎" });
    await expect(zhihu).toBeVisible();
    await expect(zhihu).toHaveAttribute(
      "href",
      "https://www.zhihu.com/people/xingyu7"
    );
  });

  test("mobile menu manages focus, arrows and Escape", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const trigger = page.getByRole("button", { name: "Navigation" });
    await trigger.click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(page.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem").nth(1)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("mobile menu traps Tab and navigates", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.getByRole("button", { name: "Navigation" }).click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await expect(page.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("menuitem").last()).toBeFocused();
    await page.getByRole("menuitem", { name: "归档" }).click();
    await page.waitForURL((url) => url.pathname === "/blog");
    await expect(page.locator("main h1:visible")).toContainText("归档");
  });
});
