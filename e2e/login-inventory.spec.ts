import { expect, test } from "@playwright/test";
import { E2E_STOCK_NAME } from "./fixtures";
import { loginAsManager } from "./helpers";

test("login and inventory", async ({ page }) => {
  await loginAsManager(page);
  await page.getByText("Inventory", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Inventory" })).toBeVisible();

  await page.getByPlaceholder("Search...").fill(E2E_STOCK_NAME);
  await expect(page.getByRole("heading", { name: E2E_STOCK_NAME })).toBeVisible();

  await page.getByRole("button", { name: "Add inventory item" }).click();
  await page.getByRole("menuitem", { name: "New Product" }).click();
  await page.getByLabel("Name").fill("E2E Sauce");
  await page.getByLabel("Qty").fill("6");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  await page.getByPlaceholder("Search...").fill("E2E Sauce");
  await expect(page.getByRole("heading", { name: "E2E Sauce" })).toBeVisible();
  await expect(page.getByText("6 units")).toBeVisible();
});
