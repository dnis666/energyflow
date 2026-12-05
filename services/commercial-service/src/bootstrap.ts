import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { createValidationPipe } from './common/validation.js';
import { APP_CONFIG, type AppConfig } from './config/app-config.js';

export const BASE_PATH = 'api/v1/commercial';

export function buildOpenApi(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('EnergyFlow commercial-service')
    .setDescription(
      'CRM, Inside Sales Kanban, Growth metrics, Customer Experience and platform admin for the EnergyFlow portfolio (synthetic data). ' +
        'Errors are RFC 7807 application/problem+json. Money/energy values are decimal strings. All data is scoped by the token org_id.',
    )
    .setVersion('1.0.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .addServer('http://localhost:8083', 'direct')
    .addServer('http://localhost:8080', 'gateway')
    .build();
  return SwaggerModule.createDocument(app, config);
}

export function configureApp(app: INestApplication, opts: { openApi?: boolean } = {}): void {
  const config = app.get<AppConfig>(APP_CONFIG);
  app.useLogger(app.get(Logger));
  app.setGlobalPrefix(BASE_PATH, { exclude: ['health', 'health/ready', 'metrics'] });
  const strict = helmet();
  const docs = helmet({ contentSecurityPolicy: { directives: { 'script-src': ["'self'", "'unsafe-inline'"], 'style-src': ["'self'", "'unsafe-inline'"], 'img-src': ["'self'", 'data:'] } } });
  app.use((req: Request, res: Response, next: NextFunction) => (req.path.startsWith(`/${BASE_PATH}/docs`) ? docs(req, res, next) : strict(req, res, next)));
  app.enableCors({
    origin: config.corsOrigins,
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Correlation-Id'],
    exposedHeaders: ['X-Correlation-Id', 'X-Cache', 'Retry-After'],
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  });
  app.useGlobalPipes(createValidationPipe());
  app.enableShutdownHooks();
  if (opts.openApi !== false) {
    const doc = buildOpenApi(app);
    app.getHttpAdapter().get(`/${BASE_PATH}/openapi.json`, (_req: Request, res: Response) => res.json(doc));
    SwaggerModule.setup(`${BASE_PATH}/docs`, app, doc, { jsonDocumentUrl: `${BASE_PATH}/docs-json` });
  }
}
