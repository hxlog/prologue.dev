import { test, expect } from "@playwright/test";

import { mockSearch } from "./search-mock.js";

const POST = "/blog/evaluating-ai-data-labeling-accuracy";

async function armSkeleton(page, href, attrs = {}) {
  await page.evaluate(
    ({ href, attrs }) => {
      const anchor = document.createElement("a");
      anchor.href = href;
      for (const [key, value] of Object.entries(attrs)) {
        if (value) anchor.setAttribute(key, value);
      }
      anchor.addEventListener("click", (event) => event.preventDefault());
      document.body.appendChild(anchor);
      anchor.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          button: 0,
          view: window,
        })
      );
      anchor.remove();
    },
    { href, attrs }
  );
}

async function boxOf(page, selector) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error("missing box for " + selector);
  return box;
}

test.describe("layout-aware loading", () => {
  test("route skeleton mirrors the destination archive layout", async ({ page }) => {
    await page.goto("/");
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const anchor = document.createElement("a");
      anchor.href = "/blog";
      anchor.addEventListener("click", (event) => event.preventDefault());
      document.body.appendChild(anchor);
      anchor.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          button: 0,
          view: window,
        })
      );
      anchor.remove();
    });

    const skeleton = page.locator("[data-nav-skeleton]");
    await expect(skeleton).toHaveCount(1, { timeout: 3000 });
    await expect(skeleton.locator('[data-skel-anchor="aside"]')).toBeVisible();
    const card = skeleton.locator('[data-skel-anchor="card"]').first();
    await expect(card).toHaveClass(/card/);
    const shadow = await card.evaluate((element) => getComputedStyle(element).boxShadow);
    expect(shadow).toContain("inset");
  });

  test("article and page skeletons follow the real prose measure at all breakpoints", async ({ page }) => {
    for (const width of [390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await page.waitForTimeout(250);
      await armSkeleton(page, POST);
      await expect(page.locator("[data-nav-skeleton] [data-skel-article]")).toBeVisible();
      const skeleton = await boxOf(page, "[data-nav-skeleton] [data-skel-article]");
      const media = page.locator("[data-nav-skeleton] [data-skel-block=media]").first();
      await expect(media).toHaveCount(1);
      const mediaShadow = await media.evaluate((element) => getComputedStyle(element).boxShadow);
      expect(mediaShadow).toContain("inset");

      await page.goto(POST);
      const real = await boxOf(page, "main article");
      expect(Math.abs(skeleton.x - real.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(skeleton.width - real.width)).toBeLessThanOrEqual(2);
      await expect(page.locator("main article").first()).toBeVisible();
    }

    for (const width of [390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await page.waitForTimeout(250);
      await armSkeleton(page, "/about");
      const skeleton = await boxOf(page, "[data-nav-skeleton] [data-skel-page]");
      await page.goto("/about");
      const real = await boxOf(page, "main article");
      expect(Math.abs(skeleton.x - real.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(skeleton.width - real.width)).toBeLessThanOrEqual(2);
      await expect(page.locator("[data-nav-skeleton]")).toHaveCount(0);
    }
  });

  test("article skeleton decodes the clicked card's block profile", async ({ page }) => {
    await page.goto("/blog");
    const card = page.locator('a[href="' + POST + '"]').first();
    await expect(card).toBeVisible();
    const attrs = await card.evaluate((element) => ({
      "data-skel-shape": element.getAttribute("data-skel-shape") || "",
      "data-skel-hero": element.getAttribute("data-skel-hero") || "",
    }));
    expect(attrs["data-skel-shape"]).toContain("q");

    await page.goto("/");
    await page.waitForTimeout(250);
    await armSkeleton(page, POST, attrs);
    const skeleton = page.locator("[data-nav-skeleton]");
    await expect(skeleton.locator('[data-skel-block="quote"]')).toHaveCount(1);
    await expect(skeleton.locator('[data-skel-block="code"]')).toHaveCount(1);
    await expect(skeleton.locator('[data-skel-block="p"]').first()).toBeVisible();

    await page.goto("/blog");
    const heroCard = page.locator('a[data-skel-hero="true"]').first();
    await expect(heroCard).toHaveCount(1);
    const heroAttrs = await heroCard.evaluate((element) => ({
      "data-skel-shape": element.getAttribute("data-skel-shape") || "",
      "data-skel-hero": "true",
    }));
    const heroHref = await heroCard.getAttribute("href");
    await page.goto("/");
    await page.waitForTimeout(250);
    await armSkeleton(page, heroHref, heroAttrs);
    await expect(
      page.locator('[data-nav-skeleton] [data-skel-block="media"][data-skel-hero="true"]')
    ).toHaveCount(1);
  });

  test("archive tag rail changes direction by breakpoint", async ({ page }) => {
    for (const width of [390, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await page.waitForTimeout(250);
      await armSkeleton(page, "/blog");
      const items = page.locator("[data-nav-skeleton] [data-skel-anchor=aside] nav > div");
      await expect(items).toHaveCount(15);
      const first = await boxOf(page, "[data-nav-skeleton] [data-skel-anchor=aside] nav > div");
      expect(first.width).toBeLessThan(120);
      const aside = await boxOf(page, "[data-nav-skeleton] [data-skel-anchor=aside]");
      expect(aside.height).toBeLessThan(260);
    }

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");
    await page.waitForTimeout(250);
    await armSkeleton(page, "/blog");
    const wide = await boxOf(page, "[data-nav-skeleton] [data-skel-anchor=aside] nav > div");
    expect(wide.width).toBeGreaterThan(150);
  });

  test("microblog skeleton keeps the real timeline grid", async ({ page }) => {
    for (const width of [390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await page.waitForTimeout(250);
      await armSkeleton(page, "/microblog");
      const skeleton = await boxOf(page, "[data-nav-skeleton] .microblog-card");
      await page.goto("/microblog");
      const real = await boxOf(page, "main .microblog-card");
      expect(Math.abs(skeleton.x - real.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(skeleton.width - real.width)).toBeLessThanOrEqual(2);
    }
  });

  test("image skeleton stops when the bitmap has decoded", async ({ page }) => {
    await page.goto(POST);
    const image = page.locator("main img.img-skeleton").first();
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute("data-img-ready", "true", { timeout: 5000 });
    const animation = await image.evaluate((element) => getComputedStyle(element).animationName);
    expect(animation).toBe("none");
  });

  test("lightbox opens fitted to the stage", async ({ page }) => {
    await page.goto(POST);
    await page.locator(".lightbox-trigger").first().click();
    await page.locator(".lightbox-media").first().waitFor({ state: "visible" });
    // Let the opening animation and the fit re-measure settle before measuring.
    await page.waitForTimeout(700);

    const data = await page.evaluate(() => {
      const stage = document.querySelector(".lightbox-stage").getBoundingClientRect();
      const img = document.querySelector(".lightbox-img--base").getBoundingClientRect();
      return {
        stage: { width: stage.width, height: stage.height },
        image: { width: img.width, height: img.height },
      };
    });

    // Contain: one axis touches the stage, neither axis overflows it.
    expect(data.image.width).toBeLessThanOrEqual(data.stage.width + 2);
    expect(data.image.height).toBeLessThanOrEqual(data.stage.height + 2);
    const fillsWidth = Math.abs(data.image.width - data.stage.width) <= 2;
    const fillsHeight = Math.abs(data.image.height - data.stage.height) <= 2;
    expect(fillsWidth || fillsHeight).toBe(true);
  });

  test("lightbox fit stays inside a phone stage", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(POST);
    await page.locator(".lightbox-trigger").first().click();
    await page.locator(".lightbox-media").first().waitFor({ state: "visible" });
    await page.waitForTimeout(900);
    const data = await page.evaluate(() => {
      const stage = document.querySelector(".lightbox-stage").getBoundingClientRect();
      const img = document.querySelector(".lightbox-img--base").getBoundingClientRect();
      return { stage: { width: stage.width, height: stage.height }, image: { width: img.width, height: img.height } };
    });
    expect(data.image.width).toBeLessThanOrEqual(data.stage.width + 2);
    expect(data.image.height).toBeLessThanOrEqual(data.stage.height + 2);
    expect(data.image.width > data.stage.width * 0.6 || data.image.height > data.stage.height * 0.6).toBe(true);
  });

  test("search combobox points at the active option", async ({ page }) => {
    await mockSearch(page);
    await page.goto("/");
    await page.getByRole("button", { name: /搜索全站/ }).click();
    const input = page.locator("#site-search");
    await input.fill("经济");
    await expect(page.locator('[role="option"]').first()).toBeVisible();
    await expect(input).toHaveAttribute("aria-activedescendant", /^search-option-/);
    await page.keyboard.press("ArrowDown");
    const id = await input.getAttribute("aria-activedescendant");
    expect(id).toMatch(/^search-option-\d+$/);
  });
});
