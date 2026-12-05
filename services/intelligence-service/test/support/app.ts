import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module.js';
import { EXTERNAL_ENGINE } from '../../src/assistant/assistant.service.js';
import { JWKS_KEY_RESOLVER } from '../../src/auth/jwt-verifier.js';
import type { AnswerEngine } from '../../src/llm/engine.js';
import { MemoryStore } from '../../src/store/memory.store.js';
import { STORE } from '../../src/store/store.js';
import { COUNTERS, MemoryCounters } from '../../src/usage/counters.js';
import type { TokenFactory } from './tokens.js';

export interface TestApp {
  app: INestApplication;
  store: MemoryStore;
  counters: MemoryCounters;
}

export async function createTestApp(tokens: TokenFactory, upstreamUrl: string, opts: { external?: AnswerEngine | null; env?: Record<string, string> } = {}): Promise<TestApp> {
  Object.assign(process.env, {
    FINANCIAL_SERVICE_URL: upstreamUrl,
    TRADING_SERVICE_URL: upstreamUrl,
    COMMERCIAL_SERVICE_URL: upstreamUrl,
    REFERENCE_DATE: '2026-12-04',
    LLM_BASE_URL: '',
    LLM_API_KEY: '',
    LOG_LEVEL: 'silent',
    AI_USER_RATE_LIMIT_PER_MINUTE: '1000',
    ...opts.env,
  });
  const store = new MemoryStore();
  const counters = new MemoryCounters();
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(JWKS_KEY_RESOLVER)
    .useValue(tokens.jwks)
    .overrideProvider(STORE)
    .useValue(store)
    .overrideProvider(COUNTERS)
    .useValue(counters);
  if (opts.external !== undefined) builder = builder.overrideProvider(EXTERNAL_ENGINE).useValue(opts.external);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: false });
  await app.init();
  return { app, store, counters };
}
