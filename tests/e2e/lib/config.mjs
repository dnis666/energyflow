import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));

export const E2E_DIR = path.resolve(here, '..');
export const REPO_ROOT = path.resolve(E2E_DIR, '..', '..');

export const config = {
  gatewayUrl: process.env.GATEWAY_URL ?? 'http://localhost:8080',
  keycloakUrl: process.env.KEYCLOAK_URL ?? 'http://localhost:8180',
  realm: process.env.KEYCLOAK_REALM ?? 'energyflow',
  clientId: process.env.KEYCLOAK_CLIENT_ID ?? 'energyflow-web',
  // Local-only demo password documented in CONTRIBUTING.md / infrastructure/keycloak/energyflow-realm.json.
  demoPassword: process.env.DEMO_PASSWORD ?? 'energyflow-demo',
  // Local default from services/financial-service/src/main/resources/application.yml.
  webhookSecret: process.env.PAYMENT_PROVIDER_WEBHOOK_SECRET ?? 'local-dev-webhook-secret-change-me',
  financialDirectUrl: process.env.FINANCIAL_DIRECT_URL ?? 'http://localhost:8081',
  financialDir: path.join(REPO_ROOT, 'services', 'financial-service'),
  financialJar: 'target/financial-service-0.1.0-SNAPSHOT.jar',
  javaHome: process.env.JAVA_HOME_21 ?? process.env.JAVA_HOME ?? '/opt/homebrew/Cellar/openjdk@21/21.0.7/libexec/openjdk.jdk/Contents/Home',
  pollTimeoutMs: Number(process.env.E2E_POLL_TIMEOUT_MS ?? 60_000),
  pollIntervalMs: Number(process.env.E2E_POLL_INTERVAL_MS ?? 100),
  // how long financial-service stays down in s4 (lets the consumer group session expire like a real outage)
  outageHoldMs: Number(process.env.E2E_OUTAGE_HOLD_MS ?? 15_000),
  recoveryTimeoutMs: Number(process.env.E2E_RECOVERY_TIMEOUT_MS ?? 180_000),
};
