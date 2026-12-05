import { config } from './config.mjs';
import { describe } from './http.mjs';

export class AssertionError extends Error {}

export function assert(cond, message) {
  if (!cond) throw new AssertionError(message);
}

export function expectStatus(res, expected, what) {
  const list = Array.isArray(expected) ? expected : [expected];
  if (!list.includes(res.status)) throw new AssertionError(`${what}: expected HTTP ${list.join('|')}, got ${describe(res)}`);
  return res.body;
}

export function eq(actual, expected, what) {
  if (actual !== expected) throw new AssertionError(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Polls `probe` until it returns a truthy value. Returns { value, ms, attempts }.
 * `ms` is measured from `since` (default: call time), so a caller can time a hop from the action that triggered it.
 */
export async function poll(what, probe, { timeoutMs = config.pollTimeoutMs, intervalMs = config.pollIntervalMs, since } = {}) {
  const start = since ?? performance.now();
  let attempts = 0;
  let last;
  while (true) {
    attempts += 1;
    try {
      last = await probe();
    } catch (err) {
      last = undefined;
      if (err instanceof AssertionError) throw err;
    }
    if (last) return { value: last, ms: performance.now() - start, attempts };
    if (performance.now() - start > timeoutMs) throw new AssertionError(`timeout after ${timeoutMs} ms waiting for: ${what}`);
    await sleep(intervalMs);
  }
}

export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

/** Collects steps, latencies and notes for one suite run. */
export class Recorder {
  constructor() {
    this.scenarios = [];
    this.latencies = [];
    this.findings = [];
  }

  scenario(id, title) {
    const sc = { id, title, status: 'pass', steps: [], notes: [], startedAt: new Date().toISOString(), ms: 0 };
    this.scenarios.push(sc);
    const recorder = this;
    const t0 = performance.now();
    return {
      data: sc,
      /** Runs a step; a failure aborts the scenario. A `soft` step records WARN and never fails the scenario. */
      async step(name, fn, { soft = false } = {}) {
        const s0 = performance.now();
        const entry = { name, status: 'pass', ms: 0 };
        sc.steps.push(entry);
        process.stdout.write(`  · ${name} … `);
        try {
          const detail = await fn();
          entry.ms = Math.round(performance.now() - s0);
          if (detail !== undefined && detail !== null) entry.detail = typeof detail === 'string' ? detail : JSON.stringify(detail);
          process.stdout.write(`ok (${entry.ms} ms)${entry.detail ? ` — ${entry.detail}` : ''}\n`);
          return detail;
        } catch (err) {
          entry.ms = Math.round(performance.now() - s0);
          entry.status = soft ? 'warn' : 'fail';
          entry.error = err instanceof AssertionError ? err.message : `${err?.name ?? 'Error'}: ${err?.message ?? err}`;
          if (!soft) sc.status = 'fail';
          process.stdout.write(`${soft ? 'WARN' : 'FAIL'} (${entry.ms} ms)\n      ${entry.error}\n`);
          if (!soft) throw new ScenarioAborted(name, err);
          return undefined;
        }
      },
      latency(hop, ms, extra = {}) {
        recorder.latencies.push({ scenario: id, hop, ms: Math.round(ms), ...extra });
      },
      note(text) {
        sc.notes.push(text);
      },
      finding(f) {
        recorder.findings.push({ scenario: id, ...f });
      },
      finish() {
        sc.ms = Math.round(performance.now() - t0);
      },
    };
  }

  latencySummary() {
    const byHop = new Map();
    for (const l of this.latencies) {
      if (!byHop.has(l.hop)) byHop.set(l.hop, []);
      byHop.get(l.hop).push(l.ms);
    }
    return [...byHop.entries()].map(([hop, values]) => ({
      hop,
      samples: values.length,
      p50: percentile(values, 50),
      max: Math.max(...values),
      min: Math.min(...values),
    }));
  }
}

export class ScenarioAborted extends Error {
  constructor(step, cause) {
    super(`aborted at step "${step}"`);
    this.cause = cause;
  }
}
