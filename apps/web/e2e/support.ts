import { Page, expect, test } from '@playwright/test';

export const DEMO_PASSWORD = process.env.EF_DEMO_PASSWORD ?? 'energyflow-demo';

export function requireKeycloak(): void {
  test.skip(process.env.EF_KEYCLOAK_UP !== '1', 'Keycloak (http://localhost:8180) is not reachable; start the stack with docker compose.');
}

/** Logs in through the real Keycloak form (Authorization Code + PKCE). */
export async function login(page: Page, username: string, path = '/'): Promise<void> {
  await page.goto(path);
  await page.waitForURL(/\/realms\/energyflow\/protocol\/openid-connect\/auth/, { timeout: 30_000 });
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(DEMO_PASSWORD);
  await page.locator('#kc-login').click();
  await page.waitForURL((u) => !u.href.includes('/realms/'), { timeout: 30_000 });
  await expect(page.locator('ef-shell')).toBeVisible();
}
