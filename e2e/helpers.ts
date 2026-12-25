import type { Page } from "@playwright/test";
import { E2E_PASSWORD, E2E_USERNAME } from "./fixtures";

export async function loginAsManager(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Username / Email").fill(E2E_USERNAME);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();
  await page.getByText("Inventory", { exact: true }).waitFor();
}
