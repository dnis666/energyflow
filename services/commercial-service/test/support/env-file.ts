import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const ENV_FILE = join(tmpdir(), 'commercial-service-it-env.json');

export interface ItEnv {
  DATABASE_URL: string;
  REDIS_URL: string;
  KAFKA_BROKERS: string;
}
