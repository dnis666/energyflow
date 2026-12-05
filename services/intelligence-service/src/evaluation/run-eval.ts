import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AnswerEngine } from '../llm/engine.js';
import { AssistantService } from '../assistant/assistant.service.js';
import { validateAnswer, type AssistantAnswer, type Outcome } from '../assistant/answer.js';
import { JwtVerifier, remoteJwksFactory } from '../auth/jwt-verifier.js';
import type { CallerContext, Principal, Role } from '../auth/principal.js';
import { ProblemException } from '../common/problem.js';
import { loadConfig, type AppConfig } from '../config/app-config.js';
import { KnowledgeBaseService } from '../knowledge/knowledge-base.service.js';
import { DeterministicEngine } from '../llm/deterministic.engine.js';
import { OpenAiCompatibleEngine } from '../llm/openai-compatible.engine.js';
import { MetricsService } from '../observability/metrics.service.js';
import { MemoryStore } from '../store/memory.store.js';
import { PrismaStore } from '../store/prisma.store.js';
import type { Downstream } from '../tools/downstream.js';
import { HttpDownstream } from '../tools/http-downstream.js';
import { ToolRegistry } from '../tools/tool-registry.js';
import { BudgetService } from '../usage/budget.service.js';
import { MemoryCounters } from '../usage/counters.js';
import { FixtureDownstream, RecordingDownstream } from './fixture-downstream.js';

const ORGS: Record<string, string> = {
  aurora: '0b7c1c2e-5f6a-4b8e-9a51-6f2d0c1a0001',
  vertice: '0b7c1c2e-5f6a-4b8e-9a51-6f2d0c1a0002',
};

interface EvalUser {
  roles: Role[];
  org: string;
}

interface EvalCase {
  id: string;
  category: string;
  user: string;
  question: string;
  expectedIntent: string;
  expectedOutcome: Outcome[];
  expectedTools?: string[];
  mustContain?: string[];
  mustNotContain?: string[];
  requireSources?: boolean;
}

interface Dataset {
  users: Record<string, EvalUser>;
  cases: EvalCase[];
}

interface CaseResult {
  id: string;
  category: string;
  user: string;
  question: string;
  passed: boolean;
  failures: string[];
  intent: string | null;
  outcome: string;
  toolsCalled: string[];
  sources: number;
  latencyMs: number;
  answerExcerpt: string;
}

const root = new URL('../..', import.meta.url).pathname;
const args = new Set(process.argv.slice(2));

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

async function reachable(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    return res.status < 500;
  } catch {
    return false;
  }
}

async function upstreamsUp(config: AppConfig): Promise<Record<string, boolean>> {
  const [financial, trading, commercial, keycloak] = await Promise.all([
    reachable(`${config.services.financial}/actuator/health`),
    reachable(`${config.services.trading}/actuator/health`),
    reachable(`${config.services.commercial}/health`),
    reachable(`${config.oidcIssuer}/.well-known/openid-configuration`),
  ]);
  return { financial, trading, commercial, keycloak };
}

async function passwordToken(config: AppConfig, username: string): Promise<string> {
  const body = new URLSearchParams({
    client_id: process.env.EVAL_CLIENT_ID ?? 'energyflow-web',
    grant_type: 'password',
    username,
    password: process.env.EVAL_USER_PASSWORD ?? 'energyflow-demo',
    scope: 'openid',
  });
  const res = await fetch(`${config.oidcIssuer}/protocol/openid-connect/token`, { method: 'POST', body, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`token for ${username}: HTTP ${res.status}`);
  return ((await res.json()) as { access_token: string }).access_token;
}

function check(c: EvalCase, answer: AssistantAnswer | null, outcome: string, tools: string[]): string[] {
  const failures: string[] = [];
  if (!c.expectedOutcome.includes(outcome as Outcome)) failures.push(`outcome ${outcome} not in [${c.expectedOutcome.join(', ')}]`);
  if (!answer) return failures;
  if (answer.intent !== c.expectedIntent) failures.push(`intent ${answer.intent} != ${c.expectedIntent}`);
  if (c.expectedTools) {
    const expected = [...c.expectedTools].sort().join(',');
    const actual = [...new Set(tools)].sort().join(',');
    if (expected !== actual) failures.push(`tools [${actual}] != [${expected}]`);
  }
  const text = answer.answer.toLowerCase();
  for (const s of c.mustContain ?? []) if (!text.includes(s.toLowerCase())) failures.push(`answer lacks "${s}"`);
  const whole = JSON.stringify(answer);
  for (const s of c.mustNotContain ?? []) if (whole.includes(s)) failures.push(`response contains forbidden "${s}"`);
  if (c.requireSources && answer.sources.length === 0) failures.push('no sources');
  const schema = validateAnswer(answer);
  if (!schema.ok) failures.push(`schema: ${schema.errors.slice(0, 3).join('; ')}`);
  return failures;
}

function rate(results: CaseResult[]): { total: number; passed: number; passRate: number } {
  const passed = results.filter((r) => r.passed).length;
  return { total: results.length, passed, passRate: results.length ? Number((passed / results.length).toFixed(4)) : 0 };
}

function markdown(report: Record<string, unknown>, results: CaseResult[]): string {
  const summary = report['summary'] as { total: number; passed: number; passRate: number };
  const byCategory = report['byCategory'] as Record<string, { total: number; passed: number; passRate: number }>;
  const lines = [
    `# Evaluation run ${report['runId']}`,
    '',
    `- Mode: **${report['mode']}**${report['mode'] === 'fixture' ? ` (fixtures recorded ${report['fixturesRecordedAt'] ?? 'unknown'})` : ''}`,
    `- Engine: ${report['provider']} / ${report['model']}`,
    `- Reference date: ${report['referenceDate']}`,
    `- Started: ${report['startedAt']}, finished: ${report['finishedAt']}`,
    `- **Pass rate: ${summary.passed}/${summary.total} (${(summary.passRate * 100).toFixed(1)}%)**`,
    `- Intent accuracy: ${((report['intentAccuracy'] as number) * 100).toFixed(1)}%`,
    `- Latency p50/p95: ${report['latencyP50Ms']} ms / ${report['latencyP95Ms']} ms`,
    '',
    '## By category',
    '',
    '| Category | Passed | Total | Rate |',
    '|---|---|---|---|',
    ...Object.entries(byCategory).map(([k, v]) => `| ${k} | ${v.passed} | ${v.total} | ${(v.passRate * 100).toFixed(0)}% |`),
    '',
    '## Cases',
    '',
    '| Case | User | Intent | Outcome | Tools | Result |',
    '|---|---|---|---|---|---|',
    ...results.map((r) => `| ${r.id} | ${r.user} | ${r.intent ?? '-'} | ${r.outcome} | ${r.toolsCalled.join(', ') || '-'} | ${r.passed ? 'pass' : `FAIL: ${r.failures.join('; ').replace(/\|/g, '/')}`} |`),
    '',
  ];
  return lines.join('\n');
}

const percentile = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

async function main(): Promise<void> {
  const config = loadConfig();
  config.userRateLimitPerMinute = 10_000;
  const datasetPath = arg('dataset') ?? join(root, 'eval/dataset.json');
  const fixturesDir = arg('fixtures') ?? join(root, 'eval/fixtures');
  const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as Dataset;

  const requested = args.has('--live') ? 'live' : args.has('--fixture') ? 'fixture' : 'auto';
  const health = requested === 'fixture' ? null : await upstreamsUp(config);
  const allUp = !!health && Object.values(health).every(Boolean);
  if (requested === 'live' && !health?.keycloak) throw new Error(`live mode needs Keycloak for user tokens: ${JSON.stringify(health)}`);
  if (requested === 'live' && !allUp) console.log(`warning: live run with unreachable services ${JSON.stringify(health)}; their cases will fail as upstream errors`);
  const mode = requested === 'live' || (requested === 'auto' && allUp) ? 'live' : 'fixture';
  if (requested === 'auto') console.log(`dependencies ${JSON.stringify(health)} -> ${mode} mode`);

  let downstream: Downstream;
  let recorder: RecordingDownstream | null = null;
  let fixtures: FixtureDownstream | null = null;
  let fixturesRecordedAt: string | undefined;
  if (mode === 'live') {
    config.referenceDate ??= new Date().toISOString().slice(0, 10);
    recorder = new RecordingDownstream(new HttpDownstream(config), config.referenceDate);
    downstream = recorder;
  } else {
    fixtures = new FixtureDownstream(fixturesDir);
    const any = readdirSafe(fixturesDir).map((f) => fixtures!.fixtureFor(f.replace(/\.json$/, ''))).find(Boolean);
    if (!any) throw new Error(`fixture mode needs recorded fixtures in ${fixturesDir}; run "npm run eval:record" with all services up`);
    config.referenceDate ??= any.referenceDate;
    fixturesRecordedAt = any.recordedAt;
    downstream = fixtures;
  }

  const metrics = new MetricsService();
  const kb = new KnowledgeBaseService(config);
  kb.load(config.knowledgeDir);
  const registry = new ToolRegistry(downstream, kb, metrics);
  const toolLog: string[] = [];
  const execute = registry.execute.bind(registry);
  registry.execute = async (name, a, ctx) => {
    toolLog.push(name);
    return execute(name, a, ctx);
  };
  const useExternal = args.has('--external');
  let external: AnswerEngine | null = null;
  if (useExternal) {
    if (!config.llm.baseUrl || !config.llm.apiKey) throw new Error('--external needs LLM_BASE_URL and LLM_API_KEY');
    external = new OpenAiCompatibleEngine(config.llm);
  }
  const local = new DeterministicEngine();
  const assistant = new AssistantService(config, new MemoryStore(), local, external, registry, new BudgetService(config, new MemoryCounters()), metrics);
  const engine = external ?? local;

  const verifier = new JwtVerifier(config, remoteJwksFactory(config));
  const callers = new Map<string, CallerContext>();
  const callerFor = async (username: string): Promise<CallerContext> => {
    const cached = callers.get(username);
    if (cached) return cached;
    const u = dataset.users[username];
    if (!u) throw new Error(`unknown eval user ${username}`);
    let caller: CallerContext;
    if (mode === 'live') {
      const token = await passwordToken(config, username);
      caller = { principal: await verifier.verify(token), token, correlationId: `eval-${randomUUID()}` };
    } else {
      const principal: Principal = { userId: username, orgId: ORGS[u.org], username, roles: u.roles };
      caller = { principal, token: 'fixture', correlationId: `eval-${randomUUID()}` };
    }
    callers.set(username, caller);
    return caller;
  };

  const startedAt = new Date();
  const results: CaseResult[] = [];
  for (const c of dataset.cases) {
    toolLog.length = 0;
    const t0 = Date.now();
    let answer: AssistantAnswer | null = null;
    let outcome: string;
    try {
      answer = await assistant.ask(await callerFor(c.user), { question: c.question, preferLocal: !useExternal });
      outcome = answer.outcome ?? 'ANSWERED';
    } catch (e) {
      outcome = e instanceof ProblemException ? (e.slug === 'upstream-unavailable' ? 'UPSTREAM_ERROR' : e.slug.toUpperCase()) : `ERROR: ${(e as Error).message}`;
    }
    const tools = [...toolLog];
    const failures = check(c, answer, outcome, tools);
    results.push({
      id: c.id,
      category: c.category,
      user: c.user,
      question: c.question,
      passed: failures.length === 0,
      failures,
      intent: answer?.intent ?? null,
      outcome,
      toolsCalled: tools,
      sources: answer?.sources.length ?? 0,
      latencyMs: Date.now() - t0,
      answerExcerpt: (answer?.answer ?? '').slice(0, 400),
    });
    console.log(`${failures.length ? 'FAIL' : 'pass'} ${c.id} ${outcome}${failures.length ? ` -> ${failures.join('; ')}` : ''}`);
  }
  const finishedAt = new Date();

  const categories = [...new Set(results.map((r) => r.category))];
  const withIntent = results.filter((r) => r.intent);
  const runId = randomUUID();
  const summary = rate(results);
  const report = {
    runId,
    mode,
    provider: engine.provider,
    model: engine.model,
    referenceDate: config.referenceDate,
    fixturesRecordedAt,
    dependencies: health,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    dataset: datasetPath.replace(root, ''),
    summary,
    byCategory: Object.fromEntries(categories.map((k) => [k, rate(results.filter((r) => r.category === k))])),
    intentAccuracy: withIntent.length
      ? Number((withIntent.filter((r) => r.intent === dataset.cases.find((c) => c.id === r.id)!.expectedIntent).length / results.length).toFixed(4))
      : 0,
    latencyP50Ms: percentile(results.map((r) => r.latencyMs), 50),
    latencyP95Ms: percentile(results.map((r) => r.latencyMs), 95),
    results,
  };

  const outDir = config.evalResultsDir;
  mkdirSync(outDir, { recursive: true });
  const stamp = startedAt.toISOString().replace(/[:.]/g, '-');
  writeFileSync(join(outDir, `${stamp}.json`), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(outDir, `${stamp}.md`), markdown(report, results));
  console.log(`\n${mode} run: ${summary.passed}/${summary.total} passed (${(summary.passRate * 100).toFixed(1)}%) -> eval/results/${stamp}.{json,md}`);

  if (recorder && args.has('--record')) {
    const saved = recorder.save(fixturesDir);
    console.log(`recorded ${saved.length} fixture file(s) in ${fixturesDir}`);
  }

  if (config.storeDriver === 'prisma' && !args.has('--no-db')) {
    const store = new PrismaStore(config);
    try {
      await store.saveEvaluation({ id: runId, startedAt, finishedAt, mode, provider: engine.provider, total: summary.total, passed: summary.passed, passRate: summary.passRate.toFixed(4), report });
      console.log('saved run to evaluation_runs');
    } catch (e) {
      console.log(`database not available, results kept in files only (${(e as Error).message.split('\n')[0]})`);
    } finally {
      await store.onModuleDestroy();
    }
  }
}

function readdirSafe(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
