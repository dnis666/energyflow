import AxeBuilder from '@axe-core/playwright';
import { Page, expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { login, requireKeycloak } from './support';

/**
 * Smoke: real Keycloak login (code + PKCE), every route, no uncaught errors, axe (WCAG 2 A/AA).
 * Skips when Keycloak is down. Writes screenshots and an axe report to e2e/screenshots/.
 */

const ROUTES = [
  '/executivo',
  '/energia/dashboard',
  '/energia/contratos',
  '/energia/consumo',
  '/financeiro/dashboard',
  '/financeiro/faturas',
  '/financeiro/contas-a-receber',
  '/financeiro/contas-a-pagar',
  '/financeiro/fluxo-de-caixa',
  '/financeiro/conciliacao',
  '/comercial/crm',
  '/comercial/pipeline',
  '/comercial/growth',
  '/comercial/customer-experience',
  '/inteligencia/assistente',
  '/inteligencia/relatorios',
  '/admin/auditoria',
  '/admin/usuarios',
  '/admin/organizacao',
];

const SHOTS = 'e2e/screenshots';

interface AxeSummary {
  route: string;
  violations: { id: string; impact: string | null | undefined; help: string; nodes: number; targets: string[] }[];
}

/** Ids of the first record of a few collections, read with the logged-in user's token through the dev proxy. */
async function detailRoutes(page: Page): Promise<string[]> {
  const token = await page.evaluate(() => sessionStorage.getItem('access_token') ?? localStorage.getItem('access_token'));
  if (!token) return [];
  const headers = { Authorization: `Bearer ${token}` };
  const first = async (url: string): Promise<string | null> => {
    const res = await page.request.get(url, { headers, failOnStatusCode: false });
    if (!res.ok()) return null;
    const body = (await res.json()) as { items?: { id?: string }[] };
    return body.items?.[0]?.id ?? null;
  };
  const out: string[] = [];
  const contract = await first('/api/v1/energy/contracts?size=1');
  if (contract) out.push(`/energia/contratos/${contract}`);
  const invoice = await first('/api/v1/financial/invoices?size=1');
  if (invoice) out.push(`/financeiro/faturas/${invoice}`);
  const customer = await first('/api/v1/commercial/customers?size=1');
  if (customer) out.push(`/comercial/crm/clientes/${customer}`);
  return out;
}

async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 45_000 }).catch(() => undefined);
  // Skeletons disappear when every resource settled (success, empty or error state).
  await expect(page.locator('ef-skeleton')).toHaveCount(0, { timeout: 45_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
}

for (const theme of ['light', 'dark'] as const) {
  test(`smoke: every route renders without uncaught errors (${theme})`, async ({ page }) => {
    requireKeycloak();
    test.setTimeout(10 * 60_000);
    mkdirSync(`${SHOTS}/${theme}`, { recursive: true });

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    let current = '';
    page.on('pageerror', (e) => pageErrors.push(`${current}: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const text = m.text();
      // HTTP failures are rendered as explicit error states by the app and are reported separately.
      if (text.startsWith('Failed to load resource')) return;
      consoleErrors.push(`${current}: ${text}`);
    });
    const httpFailures: string[] = [];
    page.on('response', (r) => {
      if (r.url().includes('/api/') && r.status() >= 400) httpFailures.push(`${current}: ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
    });

    await page.addInitScript((t) => localStorage.setItem('ef-theme', t), theme);
    await login(page, process.env.EF_USER ?? 'admin', '/executivo');

    const routes = [...ROUTES, ...(await detailRoutes(page))];
    const axe: AxeSummary[] = [];

    for (const route of routes) {
      current = route;
      await page.goto(route);
      await expect(page.locator('ef-shell')).toBeVisible();
      await expect(page.locator('h1').first()).toBeVisible({ timeout: 30_000 });
      await settle(page);
      const name = route.replace(/^\//, '').replace(/\//g, '_').replace(/[0-9a-f-]{36}/, 'detail');
      await page.screenshot({ path: `${SHOTS}/${theme}/${name}.png`, fullPage: true });

      const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).exclude('ngx-echarts, [echarts] canvas').analyze();
      axe.push({
        route,
        violations: result.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          nodes: v.nodes.length,
          targets: v.nodes.slice(0, 5).map((n) => n.target.join(' ')),
        })),
      });
    }

    writeFileSync(`${SHOTS}/axe-${theme}.json`, JSON.stringify({ generatedAt: new Date().toISOString(), axe, httpFailures, consoleErrors, pageErrors }, null, 2));

    const blocking = axe.flatMap((a) => a.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => `${a.route}: ${v.id} (${v.impact}, ${v.nodes} nós) — ${v.help}`));
    if (httpFailures.length) test.info().annotations.push({ type: 'http-failures', description: httpFailures.join('\n') });

    expect(pageErrors, 'uncaught page errors').toEqual([]);
    expect(consoleErrors, 'console errors').toEqual([]);
    expect(blocking, 'serious/critical axe violations').toEqual([]);
  });
}

test('assistant: asks a question and renders a structured, sourced answer', async ({ page }) => {
  requireKeycloak();
  await login(page, process.env.EF_USER ?? 'admin', '/inteligencia/assistente');
  await page.getByLabel('Pergunta').fill('Quais faturas exigem atenção imediata?');
  await page.getByRole('button', { name: 'Enviar' }).click();
  const answer = page.locator('ef-answer-view').last();
  await expect(answer).toBeVisible({ timeout: 60_000 });
  await expect(answer.getByRole('heading', { name: 'Fontes' })).toBeVisible();
  await expect(answer.locator('.chip').first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/assistant-answer.png`, fullPage: true });
});
