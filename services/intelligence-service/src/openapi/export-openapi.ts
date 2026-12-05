import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { AppModule } from '../app.module.js';
import { buildOpenApi } from './swagger.js';

process.env.STORE_DRIVER = 'memory';
process.env.COUNTER_DRIVER = 'memory';

const app = await NestFactory.create(AppModule, { logger: false });
const doc = buildOpenApi(app);
const target = resolve(process.argv[2] ?? new URL('../../../../packages/api-contracts/intelligence-service.openapi.json', import.meta.url).pathname);
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, `${JSON.stringify(doc, null, 2)}\n`);
console.log(`OpenAPI written to ${target}`);
await app.close();
