export interface AppConfig {
  port: number;
  databaseUrl: string;
  redisUrl: string;
  storeDriver: 'prisma' | 'memory';
  counterDriver: 'redis' | 'memory';
  oidcIssuer: string;
  oidcJwksUri: string;
  oidcAudience: string;
  corsOrigins: string[];
  services: { financial: string; trading: string; commercial: string };
  downstreamTimeoutMs: number;
  llm: {
    baseUrl?: string;
    apiKey?: string;
    model: string;
    timeoutMs: number;
    maxRetries: number;
    maxToolRounds: number;
    breakerFailureThreshold: number;
    breakerResetMs: number;
  };
  /** USD per 1M tokens, keyed by model name; `default` applies to unknown models. */
  priceTable: Record<string, { input: number; output: number }>;
  budget: { dailyTokensPerOrg: number; dailyCostUsdPerOrg: number };
  userRateLimitPerMinute: number;
  knowledgeDir: string;
  evalResultsDir: string;
  referenceDate?: string;
  summaryCacheTtlSeconds: number;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

const list = (v: string | undefined, d: string) => (v ?? d).split(',').map((s) => s.trim()).filter(Boolean);

const DEFAULT_PRICES: AppConfig['priceTable'] = {
  default: { input: 1.0, output: 3.0 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4o': { input: 2.5, output: 10.0 },
  local: { input: 0, output: 0 },
};

function parsePrices(raw: string | undefined): AppConfig['priceTable'] {
  if (!raw) return DEFAULT_PRICES;
  try {
    const parsed = JSON.parse(raw) as AppConfig['priceTable'];
    return { ...DEFAULT_PRICES, ...parsed };
  } catch {
    throw new Error('LLM_PRICE_TABLE must be JSON: {"model":{"input":USD_per_1M,"output":USD_per_1M}}');
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    port: Number(env.PORT ?? 8084),
    databaseUrl: env.DATABASE_URL ?? 'postgresql://intelligence:intelligence_local@localhost:55460/energyflow_intelligence',
    redisUrl: env.REDIS_URL ?? 'redis://localhost:56380',
    storeDriver: env.STORE_DRIVER === 'memory' ? 'memory' : 'prisma',
    counterDriver: env.COUNTER_DRIVER === 'memory' ? 'memory' : 'redis',
    oidcIssuer: env.OIDC_ISSUER ?? 'http://localhost:8180/realms/energyflow',
    oidcJwksUri: env.OIDC_JWKS_URI ?? 'http://localhost:8180/realms/energyflow/protocol/openid-connect/certs',
    oidcAudience: env.OIDC_AUDIENCE ?? 'energyflow-api',
    corsOrigins: list(env.CORS_ORIGINS, 'http://localhost:4300,http://localhost:8080'),
    services: {
      financial: (env.FINANCIAL_SERVICE_URL ?? 'http://localhost:8081').replace(/\/$/, ''),
      trading: (env.TRADING_SERVICE_URL ?? 'http://localhost:8082').replace(/\/$/, ''),
      commercial: (env.COMMERCIAL_SERVICE_URL ?? 'http://localhost:8083').replace(/\/$/, ''),
    },
    downstreamTimeoutMs: Number(env.DOWNSTREAM_TIMEOUT_MS ?? 5000),
    llm: {
      baseUrl: env.LLM_BASE_URL ? env.LLM_BASE_URL.replace(/\/$/, '') : undefined,
      apiKey: env.LLM_API_KEY || undefined,
      model: env.LLM_MODEL || 'gpt-4o-mini',
      timeoutMs: Number(env.LLM_TIMEOUT_MS ?? 20000),
      maxRetries: Number(env.LLM_MAX_RETRIES ?? 2),
      maxToolRounds: Number(env.LLM_MAX_TOOL_ROUNDS ?? 4),
      breakerFailureThreshold: Number(env.LLM_BREAKER_FAILURES ?? 5),
      breakerResetMs: Number(env.LLM_BREAKER_RESET_MS ?? 30000),
    },
    priceTable: parsePrices(env.LLM_PRICE_TABLE),
    budget: {
      dailyTokensPerOrg: Number(env.AI_DAILY_TOKENS_PER_ORG ?? 200000),
      dailyCostUsdPerOrg: Number(env.AI_DAILY_COST_USD_PER_ORG ?? 2),
    },
    userRateLimitPerMinute: Number(env.AI_USER_RATE_LIMIT_PER_MINUTE ?? 20),
    knowledgeDir: env.KNOWLEDGE_DIR ?? new URL('../../knowledge', import.meta.url).pathname,
    evalResultsDir: env.EVAL_RESULTS_DIR ?? new URL('../../eval/results', import.meta.url).pathname,
    referenceDate: env.REFERENCE_DATE || undefined,
    summaryCacheTtlSeconds: Number(env.SUMMARY_CACHE_TTL_SECONDS ?? 600),
  };
}
