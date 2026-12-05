import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';

export function buildOpenApi(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('EnergyFlow intelligence-service')
    .setDescription(
      'AI assistant over the EnergyFlow domain services. Read-only tools called with the caller token; deterministic local engine by default, OpenAI-compatible provider when configured. Errors are RFC 7807 problem+json.',
    )
    .setVersion('0.1.0')
    .addBearerAuth()
    .addServer('http://localhost:8084')
    .build();
  return SwaggerModule.createDocument(app, config);
}
