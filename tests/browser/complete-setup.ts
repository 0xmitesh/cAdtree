import type { Locator, Page } from "@playwright/test";

/** Finishes home setup. A test home folder is often named differently from the address typed for it, and the
 * app then asks the user to check the address before using it. */
export async function completeSetup(scope: Page | Locator) {
  await scope.getByRole("button", { name: "Complete setup", exact: true }).click();
  const confirm = scope.getByRole("button", { name: "Use this address", exact: true });
  if (await confirm.isVisible()) await confirm.click();
}
