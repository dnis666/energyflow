import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer } from '@testcontainers/redis';
import { Kafka, logLevel } from 'kafkajs';
import { GenericContainer, Wait } from 'testcontainers';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Loaded natively by Node (type stripping), so no local relative imports here; keep in sync with env-file.ts.
const ENV_FILE = join(tmpdir(), 'commercial-service-it-env.json');

const TOPICS = [
  'energy.contract.activated.v1',
  'financial.invoice.issued.v1',
  'financial.payment.confirmed.v1',
  'financial.payment.failed.v1',
  'financial.invoice.overdue.v1',
  'commercial.opportunity.won.v1',
];

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

/** Starts Postgres, Redis and a single-node KRaft Kafka (apache/kafka image) for the integration project. */
export default async function globalSetup(): Promise<void> {
  const kafkaPort = await freePort();
  const [pg, redis, kafka] = await Promise.all([
    new PostgreSqlContainer('postgres:17.6-alpine').withDatabase('commercial_it').withUsername('it').withPassword('it').start(),
    new RedisContainer('redis:7.4.12').start(),
    new GenericContainer('apache/kafka:4.4.0')
      .withExposedPorts({ container: kafkaPort, host: kafkaPort })
      .withEnvironment({
        KAFKA_NODE_ID: '1',
        KAFKA_PROCESS_ROLES: 'broker,controller',
        KAFKA_LISTENERS: `PLAINTEXT://:${kafkaPort},CONTROLLER://:9093`,
        KAFKA_ADVERTISED_LISTENERS: `PLAINTEXT://localhost:${kafkaPort}`,
        KAFKA_LISTENER_SECURITY_PROTOCOL_MAP: 'CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT',
        KAFKA_CONTROLLER_LISTENER_NAMES: 'CONTROLLER',
        KAFKA_INTER_BROKER_LISTENER_NAME: 'PLAINTEXT',
        KAFKA_CONTROLLER_QUORUM_VOTERS: '1@localhost:9093',
        KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: '1',
        KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR: '1',
        KAFKA_TRANSACTION_STATE_LOG_MIN_ISR: '1',
        KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS: '0',
        KAFKA_AUTO_CREATE_TOPICS_ENABLE: 'false',
        KAFKA_NUM_PARTITIONS: '1',
      })
      .withWaitStrategy(Wait.forLogMessage(/Kafka Server started/))
      .withStartupTimeout(120_000)
      .start(),
  ]);

  const env = {
    DATABASE_URL: pg.getConnectionUri(),
    REDIS_URL: redis.getConnectionUrl(),
    KAFKA_BROKERS: `localhost:${kafkaPort}`,
  };

  execSync('npx prisma migrate deploy', { cwd: new URL('../..', import.meta.url).pathname, env: { ...process.env, DATABASE_URL: env.DATABASE_URL }, stdio: 'pipe' });

  const admin = new Kafka({ clientId: 'it-admin', brokers: [env.KAFKA_BROKERS], logLevel: logLevel.NOTHING }).admin();
  await admin.connect();
  await admin.createTopics({ waitForLeaders: true, topics: TOPICS.flatMap((t) => [t, `${t}.dlq`]).map((topic) => ({ topic, numPartitions: 1, replicationFactor: 1 })) });
  await admin.disconnect();

  writeFileSync(ENV_FILE, JSON.stringify(env));
  (globalThis as any).__COMMERCIAL_IT__ = { pg, redis, kafka };
}
