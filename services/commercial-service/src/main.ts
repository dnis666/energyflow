import 'reflect-metadata';
import cluster from 'node:cluster';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap.js';
import { APP_CONFIG, type AppConfig } from './config/app-config.js';
import { serveClusterMetrics } from './observability/cluster-metrics.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  configureApp(app);
  const config = app.get<AppConfig>(APP_CONFIG);
  await app.listen(config.port);
}

/** Forks CLUSTER_WORKERS processes sharing the HTTP port; restarts a worker that dies unexpectedly. */
function runPrimary(workers: number): void {
  let stopping = false;
  serveClusterMetrics();
  for (let i = 0; i < workers; i++) cluster.fork();
  cluster.on('exit', (worker, code, signal) => {
    if (stopping) {
      if (!Object.keys(cluster.workers ?? {}).length) process.exit(0);
      return;
    }
    console.error(JSON.stringify({ level: 50, msg: `worker ${worker.process.pid} exited (code=${code}, signal=${signal}); restarting` }));
    cluster.fork();
  });
  const stop = () => {
    stopping = true;
    for (const w of Object.values(cluster.workers ?? {})) w?.process.kill('SIGTERM');
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

const workers = Number(process.env.CLUSTER_WORKERS ?? 1);
if (workers > 1 && cluster.isPrimary) runPrimary(workers);
else await bootstrap();
