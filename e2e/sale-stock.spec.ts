import { expect, test } from "@playwright/test";
import {
  E2E_BUNS_PER_BURGER,
  E2E_DISH_CATEGORY,
  E2E_DISH_NAME,
  E2E_STOCK_NAME,
  E2E_STOCK_START,
} from "./fixtures";
import { loginAsManager } from "./helpers";

test("a sale deducts stock", async ({ page }) => {
  await loginAsManager(page);
  await page.getByText("Sales Register").click();
  await expect(page.getByRole("heading", { name: "Sales & Analytics" })).toBeVisible();

  await page.getByText(E2E_DISH_CATEGORY, { exact: true }).click();
  const dish = page.locator("div.bg-card").filter({ hasText: E2E_DISH_NAME });
  await dish.getByRole("button").nth(1).click();
  await page.getByRole("button", { name: "Save Sales" }).click();
  await expect(page.getByText("Sales Recorded", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByText("Inventory", { exact: true }).click();
  await page.getByPlaceholder("Search...").fill(E2E_STOCK_NAME);
  const remaining = E2E_STOCK_START - E2E_BUNS_PER_BURGER;
  await expect(page.getByText(`${remaining} units`)).toBeVisible();
});
