export interface AppConfig {
  port: number;
  databaseUrl: string;
  redisUrl: string;
  kafkaBrokers: string[];
  kafkaEnabled: boolean;
  kafkaClientId: string;
  kafkaGroupId: string;
  outboxPollMs: number;
  oidcIssuer: string;
  oidcJwksUri: string;
  oidcAudience: string;
  corsOrigins: string[];
  rateLimitPerMinute: number;
  growthCacheTtlSeconds: number;
  grossMarginPct: string;
  referenceDate?: string;
  consumerMaxRetries: number;
  consumerBaseBackoffMs: number;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

const list = (v: string | undefined, d: string) => (v ?? d).split(',').map((s) => s.trim()).filter(Boolean);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    port: Number(env.PORT ?? 8083),
    databaseUrl: env.DATABASE_URL ?? 'postgresql://commercial:commercial_local@localhost:55460/energyflow_commercial',
    redisUrl: env.REDIS_URL ?? 'redis://localhost:56380',
    kafkaBrokers: list(env.KAFKA_BROKERS, 'localhost:59092'),
    kafkaEnabled: (env.KAFKA_ENABLED ?? 'true') !== 'false',
    kafkaClientId: env.KAFKA_CLIENT_ID ?? 'commercial-service',
    kafkaGroupId: env.KAFKA_GROUP_ID ?? 'commercial-service',
    outboxPollMs: Number(env.OUTBOX_POLL_MS ?? 1000),
    oidcIssuer: env.OIDC_ISSUER ?? 'http://localhost:8180/realms/energyflow',
    oidcJwksUri: env.OIDC_JWKS_URI ?? 'http://localhost:8180/realms/energyflow/protocol/openid-connect/certs',
    oidcAudience: env.OIDC_AUDIENCE ?? 'energyflow-api',
    corsOrigins: list(env.CORS_ORIGINS, 'http://localhost:4300,http://localhost:8080'),
    rateLimitPerMinute: Number(env.RATE_LIMIT_PER_MINUTE ?? 600),
    growthCacheTtlSeconds: Number(env.GROWTH_CACHE_TTL_SECONDS ?? 300),
    grossMarginPct: env.GROSS_MARGIN_PCT ?? '0.15',
    referenceDate: env.REFERENCE_DATE || undefined,
    consumerMaxRetries: Number(env.CONSUMER_MAX_RETRIES ?? 3),
    consumerBaseBackoffMs: Number(env.CONSUMER_BASE_BACKOFF_MS ?? 200),
  };
}
