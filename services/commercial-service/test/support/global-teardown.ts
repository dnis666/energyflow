import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ENV_FILE = join(tmpdir(), 'commercial-service-it-env.json');

export default async function globalTeardown(): Promise<void> {
  const c = (globalThis as any).__COMMERCIAL_IT__;
  if (c) await Promise.allSettled([c.pg.stop(), c.redis.stop(), c.kafka.stop()]);
  rmSync(ENV_FILE, { force: true });
}
