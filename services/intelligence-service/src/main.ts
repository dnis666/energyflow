import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { APP_CONFIG, type AppConfig } from './config/app-config.js';
import { buildOpenApi } from './openapi/swagger.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  const config = app.get<AppConfig>(APP_CONFIG);
  app.use(helmet());
  app.enableCors({ origin: config.corsOrigins, exposedHeaders: ['X-Correlation-Id', 'Retry-After'] });
  app.enableShutdownHooks();
  const doc = buildOpenApi(app);
  app.getHttpAdapter().get('/api/v1/intelligence/openapi.json', (_req: unknown, res: { json: (b: unknown) => void }) => res.json(doc));
  await app.listen(config.port);
}

void bootstrap();
