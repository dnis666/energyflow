/**
 * Writes the OpenAPI document to packages/api-contracts/commercial-service.openapi.json without
 * connecting to any infrastructure (providers that touch I/O are lazily connected; Kafka/outbox are disabled).
 */
import 'reflect-metadata';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.KAFKA_ENABLED = 'false';
process.env.OUTBOX_POLL_MS = '3600000';
process.env.OTEL_SDK_DISABLED = 'true';

const { NestFactory } = await import('@nestjs/core');
const { AppModule } = await import('../app.module.js');
const { buildOpenApi, configureApp } = await import('../bootstrap.js');

const app = await NestFactory.create(AppModule, { logger: ['error'], abortOnError: false });
configureApp(app, { openApi: false });
await app.init();
const doc = buildOpenApi(app);
const here = dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] ?? resolve(here, '../../../../packages/api-contracts/commercial-service.openapi.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(doc, null, 2)}\n`);
console.log(`OpenAPI written to ${out} (${Object.keys(doc.paths).length} paths)`);
await app.close();
process.exit(0);
