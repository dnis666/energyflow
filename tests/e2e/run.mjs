#!/usr/bin/env node
// Cross-service e2e runner. Usage: node run.mjs [--only s1,s3] [--no-results]
import fs from 'node:fs';
import path from 'node:path';
import { config, E2E_DIR } from './lib/config.mjs';
import { Recorder, ScenarioAborted } from './lib/harness.mjs';
import { RUN_ID } from './lib/flows.mjs';
import { gatewayStats } from './lib/http.mjs';
import { ensureFinancialRunning } from './lib/services.mjs';
import * as s1 from './scenarios/s1-lead-to-cash.mjs';
import * as s2 from './scenarios/s2-duplicates.mjs';
import * as s3 from './scenarios/s3-failed-payment.mjs';
import * as s4 from './scenarios/s4-financial-outage.mjs';
import * as s5 from './scenarios/s5-tenant-isolation.mjs';
import * as s6 from './scenarios/s6-roles.mjs';

const ALL = [s1, s2, s3, s4, s5, s6];
const args = process.argv.slice(2);
const onlyIdx = args.indexOf('--only');
const only = onlyIdx >= 0 ? new Set(args[onlyIdx + 1].split(',')) : null;
const writeResults = !args.includes('--no-results');

async function preflight() {
  const checks = [
    ['gateway financial', `${config.gatewayUrl}/api/v1/financial/openapi.json`],
    ['gateway energy', `${config.gatewayUrl}/api/v1/energy/openapi.json`],
    ['gateway commercial', `${config.gatewayUrl}/api/v1/commercial/openapi.json`],
    ['gateway intelligence', `${config.gatewayUrl}/api/v1/intelligence/openapi.json`],
    ['keycloak', `${config.keycloakUrl}/realms/${config.realm}/.well-known/openid-configuration`],
  ];
  const failed = [];
  for (const [name, url] of checks) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (res.status !== 200) failed.push(`${name} HTTP ${res.status}`);
    } catch (e) {
      failed.push(`${name} ${e.cause?.code ?? e.message}`);
    }
  }
  return failed;
}

function renderMarkdown(result) {
  const lines = [];
  lines.push(`# EnergyFlow e2e run ${result.runId}`, '');
  lines.push(`- Started: ${result.startedAt}`);
  lines.push(`- Finished: ${result.finishedAt} (${(result.durationMs / 1000).toFixed(1)} s)`);
  lines.push(`- Gateway: ${result.gatewayUrl}`);
  lines.push(`- Node: ${process.version}`);
  lines.push(`- Result: **${result.passed}/${result.total} scenarios passed**, ${result.stepsPassed}/${result.stepsTotal} steps passed, ${result.stepsWarned} soft warnings, ${result.stepsFailed} failed`, '');
  lines.push('| Scenario | Status | Steps | Duration |', '|---|---|---|---|');
  for (const s of result.scenarios) {
    const ok = s.steps.filter((x) => x.status === 'pass').length;
    lines.push(`| ${s.id} ${s.title} | ${s.status.toUpperCase()} | ${ok}/${s.steps.length} | ${(s.ms / 1000).toFixed(1)} s |`);
  }
  lines.push('', '## Propagation latencies', '');
  lines.push('Measured by polling the downstream public API every ' + `${config.pollIntervalMs} ms` + ' from the moment the triggering call returned (so each value includes up to one poll interval plus request time).', '');
  lines.push('| Hop | Samples | p50 (ms) | max (ms) |', '|---|---|---|---|');
  for (const l of result.latencySummary) lines.push(`| ${l.hop} | ${l.samples} | ${l.p50} | ${l.max} |`);
  for (const s of result.scenarios) {
    lines.push('', `## ${s.id} — ${s.title} (${s.status.toUpperCase()})`, '');
    lines.push('| # | Step | Status | ms | Detail |', '|---|---|---|---|---|');
    s.steps.forEach((st, i) => {
      const detail = (st.error ?? st.detail ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
      lines.push(`| ${i + 1} | ${st.name.replace(/\|/g, '\\|')} | ${st.status.toUpperCase()} | ${st.ms} | ${detail.length > 700 ? `${detail.slice(0, 700)}…` : detail} |`);
    });
    if (s.notes.length) {
      lines.push('', 'Notes:', '');
      for (const n of s.notes) lines.push(`- ${n}`);
    }
  }
  if (result.findings.length) {
    lines.push('', '## Findings (bugs / contract mismatches observed)', '');
    for (const f of result.findings) lines.push(`- [${f.scenario}] **${f.title}** — ${f.detail}`);
  }
  lines.push('', '## Gateway retries', '', `- 502 retried: ${result.gatewayRetries.retried502.length}; 429 (ai zone) retried: ${result.gatewayRetries.retried429.length}`);
  if (result.teardown) lines.push('', '## Teardown', '', `- ${JSON.stringify(result.teardown)}`);
  return `${lines.join('\n')}\n`;
}

async function main() {
  const startedAt = new Date();
  console.log(`EnergyFlow e2e run ${RUN_ID} against ${config.gatewayUrl}`);
  const pre = await preflight();
  if (pre.length) {
    console.error(`preflight failed: ${pre.join('; ')}`);
    process.exit(2);
  }
  const rec = new Recorder();
  const shared = {};
  for (const mod of ALL) {
    if (only && !only.has(mod.id)) continue;
    console.log(`\n▶ ${mod.id} ${mod.title}`);
    const sc = rec.scenario(mod.id, mod.title);
    try {
      await mod.run(sc, shared);
    } catch (err) {
      sc.data.status = 'fail';
      if (!(err instanceof ScenarioAborted)) {
        sc.data.steps.push({ name: 'unexpected error', status: 'fail', ms: 0, error: `${err?.stack ?? err}` });
        console.error(err);
      }
    } finally {
      sc.finish();
    }
    console.log(`  ${sc.data.status === 'pass' ? '✔' : '✘'} ${mod.id} ${sc.data.status.toUpperCase()} (${(sc.data.ms / 1000).toFixed(1)} s)`);
  }
  let teardown;
  try {
    teardown = await ensureFinancialRunning();
  } catch (e) {
    teardown = { error: String(e) };
  }
  if (gatewayStats.retried502.length) {
    rec.findings.push({
      scenario: 'gateway',
      title: `gateway answered ${gatewayStats.retried502.length} spurious 502 for healthy upstreams (retried by the client)`,
      detail: `nginx resolves host.docker.internal to an IPv4 and an unreachable IPv6 peer; every request routed to the IPv6 peer fails with "Network unreachable", and with the default max_fails=1/fail_timeout=10s and no zone (per-worker state) a worker can end up with "no live upstreams" and answer 502 without contacting the healthy IPv4 peer; non-idempotent POSTs are not retried by proxy_next_upstream. Requests: ${gatewayStats.retried502.map((r) => `${r.method} ${r.path} @${r.at}`).join(', ')}`,
    });
  }
  const finishedAt = new Date();
  const steps = rec.scenarios.flatMap((s) => s.steps);
  const result = {
    runId: RUN_ID,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt - startedAt,
    gatewayUrl: config.gatewayUrl,
    pollIntervalMs: config.pollIntervalMs,
    total: rec.scenarios.length,
    passed: rec.scenarios.filter((s) => s.status === 'pass').length,
    stepsTotal: steps.length,
    stepsPassed: steps.filter((s) => s.status === 'pass').length,
    stepsWarned: steps.filter((s) => s.status === 'warn').length,
    stepsFailed: steps.filter((s) => s.status === 'fail').length,
    scenarios: rec.scenarios,
    latencies: rec.latencies,
    latencySummary: rec.latencySummary(),
    findings: rec.findings,
    gatewayRetries: gatewayStats,
    shared,
    teardown,
  };
  console.log('\nPropagation latencies (ms):');
  for (const l of result.latencySummary) console.log(`  ${l.hop}: n=${l.samples} p50=${l.p50} max=${l.max}`);
  console.log(`\n${result.passed}/${result.total} scenarios passed, ${result.stepsPassed}/${result.stepsTotal} steps passed, ${result.stepsWarned} warnings, ${result.stepsFailed} failed`);
  if (writeResults) {
    const dir = path.join(E2E_DIR, 'results');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${RUN_ID}.json`), `${JSON.stringify(result, null, 2)}\n`);
    fs.writeFileSync(path.join(dir, `${RUN_ID}.md`), renderMarkdown(result));
    console.log(`results: results/${RUN_ID}.md and .json`);
  }
  process.exit(result.passed === result.total ? 0 : 1);
}

main();
