import { randomUUID } from 'node:crypto';
import { config } from './config.mjs';

const tokens = new Map();

/** Password grant against the local Keycloak (direct access grants are enabled for local tests only). */
export async function token(username) {
  const cached = tokens.get(username);
  if (cached && cached.expiresAt - Date.now() > 30_000) return cached.accessToken;
  const body = new URLSearchParams({
    client_id: config.clientId,
    grant_type: 'password',
    username,
    password: config.demoPassword,
    scope: 'openid',
  });
  const res = await fetch(`${config.keycloakUrl}/realms/${config.realm}/protocol/openid-connect/token`, { method: 'POST', body });
  if (!res.ok) throw new Error(`token for ${username} failed: ${res.status} ${await res.text()}`);
  const json = await res.json();
  tokens.set(username, { accessToken: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 });
  return json.access_token;
}

export function decodeJwt(jwt) {
  return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
}

/**
 * Gateway-level retries are counted so a run can report them: nginx answers 502 "no live upstreams" for a healthy
 * upstream when it has marked the peer failed (see README), and 429 from its `ai` rate-limit zone (2 r/s).
 * `expectUnavailable` (set by s4 during the outage) disables the 502 retry so outage answers are observed as-is.
 */
export const gatewayStats = { retried502: [], retried429: [], expectUnavailable: false };
let lastIntelCall = 0;
const INTEL_SPACING_MS = 600;

async function waitIntelSlot() {
  const wait = lastIntelCall + INTEL_SPACING_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastIntelCall = Date.now();
}

/**
 * Calls the gateway. Returns `{ status, headers, body, text, ms }` and never throws on HTTP status,
 * so callers assert explicitly. `as` selects the demo user; `idem` sends an Idempotency-Key.
 */
export async function api(method, path, { as, body, idem, headers = {}, raw, base = config.gatewayUrl, timeoutMs = 30_000 } = {}) {
  const h = { Accept: 'application/json, application/problem+json', 'X-Correlation-Id': `e2e-${randomUUID()}`, ...headers };
  if (as) h.Authorization = `Bearer ${await token(as)}`;
  if (idem) h['Idempotency-Key'] = idem;
  let payload;
  if (raw !== undefined) {
    payload = raw;
    h['Content-Type'] ??= 'application/json';
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    h['Content-Type'] = 'application/json';
  }
  const isIntel = path.startsWith('/api/v1/intelligence/');
  let started = performance.now();
  let res;
  for (let attempt = 1; ; attempt++) {
    if (isIntel) await waitIntelSlot();
    started = performance.now();
    try {
      res = await fetch(`${base}${path}`, { method, headers: h, body: payload, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      return { status: 0, headers: new Headers(), body: null, text: String(err?.cause?.code ?? err?.message ?? err), ms: performance.now() - started, error: err };
    }
    const gateway502 = res.status === 502 && !gatewayStats.expectUnavailable && base === config.gatewayUrl;
    const gateway429 = res.status === 429 && isIntel && !res.headers.get('content-type')?.includes('json');
    if ((gateway502 || gateway429) && attempt < 4) {
      (gateway502 ? gatewayStats.retried502 : gatewayStats.retried429).push({ method, path: path.split('?')[0], at: new Date().toISOString(), attempt });
      await res.text();
      await new Promise((r) => setTimeout(r, gateway429 ? 1100 : 300 * attempt));
      continue;
    }
    break;
  }
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  return { status: res.status, headers: res.headers, body: parsed, text, ms: performance.now() - started, correlationId: h['X-Correlation-Id'] };
}

export const get = (path, opts) => api('GET', path, opts);
export const post = (path, body, opts = {}) => api('POST', path, { ...opts, body });
export const put = (path, body, opts = {}) => api('PUT', path, { ...opts, body });
export const patch = (path, body, opts = {}) => api('PATCH', path, { ...opts, body });

export const FIN = '/api/v1/financial';
export const ENERGY = '/api/v1/energy';
export const COM = '/api/v1/commercial';
export const INTEL = '/api/v1/intelligence';

export function describe(res) {
  const snippet = res.text && res.text.length > 600 ? `${res.text.slice(0, 600)}…` : res.text;
  return `HTTP ${res.status} ${snippet ?? ''}`;
}
