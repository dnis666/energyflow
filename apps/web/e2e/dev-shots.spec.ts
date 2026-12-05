import { test } from '@playwright/test';
import { login, requireKeycloak } from './support';

// Developer helper: EF_SHOTS="/energia/dashboard,/energia/contratos" EF_USER=admin npx playwright test dev-shots
const paths = (process.env.EF_SHOTS ?? '').split(',').filter(Boolean);
const theme = process.env.EF_THEME ?? 'light';

test('dev screenshots', async ({ page }) => {
  requireKeycloak();
  test.skip(!paths.length, 'EF_SHOTS not set');
  await page.addInitScript((t) => localStorage.setItem('ef-theme', t), theme);
  await login(page, process.env.EF_USER ?? 'admin', paths[0]);
  for (const p of paths) {
    await page.goto(p);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(600);
    const name = p.replace(/^\//, '').replace(/[/]/g, '_') || 'home';
    await page.screenshot({ path: `e2e/screenshots/dev/${name}-${theme}.png`, fullPage: true });
  }
});
