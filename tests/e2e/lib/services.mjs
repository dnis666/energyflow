import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config, E2E_DIR } from './config.mjs';
import { sleep } from './harness.mjs';

const FIN_PORT = new URL(config.financialDirectUrl).port || '8081';

function listenerPids() {
  try {
    return execFileSync('lsof', ['-nP', `-iTCP:${FIN_PORT}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' })
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .map(Number);
  } catch {
    return [];
  }
}

function command(pid) {
  try {
    return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

/** PIDs of host java processes serving financial-service; never a container port forwarder. */
export function financialPids() {
  const pids = listenerPids();
  const foreign = pids.filter((pid) => !/\bjava\b.*financial/.test(command(pid)));
  if (foreign.length) {
    throw new Error(`:${FIN_PORT} is served by a non-java process (${foreign.map(command).join('; ')}); `
      + 'the outage scenario only supports financial-service running as a host process');
  }
  return pids;
}

export async function financialReady() {
  try {
    const res = await fetch(`${config.financialDirectUrl}/actuator/health/readiness`, { signal: AbortSignal.timeout(2000) });
    return res.status === 200;
  } catch {
    return false;
  }
}

/** Kills the host financial-service process (SIGTERM, then SIGKILL) and waits until the port is closed. */
export async function stopFinancial() {
  const pids = financialPids();
  if (!pids.length) throw new Error(`no process listening on :${FIN_PORT}`);
  for (const pid of pids) process.kill(pid, 'SIGTERM');
  const started = Date.now();
  while (financialPids().length) {
    if (Date.now() - started > 20_000) {
      for (const pid of financialPids()) process.kill(pid, 'SIGKILL');
    }
    await sleep(200);
  }
  return pids;
}

/**
 * Starts financial-service as a detached host process from a copy of the built jar, so a later
 * `mvn verify` rewriting target/ cannot break classes the running process has not loaded yet.
 */
export function startFinancial() {
  const logDir = path.join(E2E_DIR, '.logs');
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, `financial-service-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
  const out = fs.openSync(logFile, 'a');
  const java = path.join(config.javaHome, 'bin', 'java');
  const runJar = path.join(logDir, 'financial-service.run.jar');
  fs.copyFileSync(path.resolve(config.financialDir, config.financialJar), runJar);
  const child = spawn(java, ['-jar', runJar], {
    cwd: config.financialDir,
    env: { ...process.env, JAVA_HOME: config.javaHome },
    detached: true,
    stdio: ['ignore', out, out],
  });
  child.unref();
  return { pid: child.pid, logFile };
}

export async function waitFinancialReady(timeoutMs = config.recoveryTimeoutMs) {
  const started = performance.now();
  while (!(await financialReady())) {
    if (performance.now() - started > timeoutMs) throw new Error(`financial-service not ready after ${timeoutMs} ms`);
    await sleep(250);
  }
  return performance.now() - started;
}

/** Safety net: make sure financial-service is up when the suite ends. */
export async function ensureFinancialRunning() {
  if (await financialReady()) return { restarted: false };
  if (!financialPids().length) {
    const started = startFinancial();
    await waitFinancialReady();
    return { restarted: true, ...started };
  }
  await waitFinancialReady();
  return { restarted: false };
}
