import { test, expect } from "@playwright/test";

import { mockSearch } from "./search-mock.js";

const POST = "/blog/evaluating-ai-data-labeling-accuracy";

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
