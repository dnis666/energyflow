#!/usr/bin/env node
// Validates every example event against the envelope and its payload schema without external deps.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'packages', 'event-contracts');
const load = (p) => JSON.parse(readFileSync(p, 'utf8'));
const schemas = Object.fromEntries(readdirSync(join(root, 'schemas')).map((f) => [f.replace('.schema.json', ''), load(join(root, 'schemas', f))]));

function validate(schema, value, path = '$') {
  const errors = [];
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path}: ${JSON.stringify(value)} not in enum`);
  const types = [].concat(schema.type ?? []);
  if (types.length) {
    const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value;
    const ok = types.some((t) => t === actual || (t === 'number' && actual === 'integer'));
    if (!ok) return [`${path}: expected ${types.join('|')}, got ${actual}`];
  }
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${path}: "${value}" does not match ${schema.pattern}`);
    if (schema.format === 'uuid' && !/^[0-9a-f-]{36}$/i.test(value)) errors.push(`${path}: invalid uuid`);
    if (schema.format === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) errors.push(`${path}: invalid date`);
    if (schema.format === 'date-time' && Number.isNaN(Date.parse(value))) errors.push(`${path}: invalid date-time`);
  }
  if (typeof value === 'number' && schema.minimum !== undefined && value < schema.minimum) errors.push(`${path}: below minimum`);
  if (schema.type === 'object' && value && typeof value === 'object') {
    for (const req of schema.required ?? []) if (!(req in value)) errors.push(`${path}.${req}: required`);
    for (const [k, sub] of Object.entries(schema.properties ?? {})) if (k in value) errors.push(...validate(sub, value[k], `${path}.${k}`));
  }
  return errors;
}

let failures = 0;
for (const file of readdirSync(join(root, 'examples'))) {
  const event = load(join(root, 'examples', file));
  const topic = file.replace('.json', '');
  const payloadSchema = schemas[topic];
  const errs = [...validate(schemas.envelope, event), ...(payloadSchema ? validate(payloadSchema, event.payload, '$.payload') : [`no schema for ${topic}`])];
  if (`${event.eventType}.v${event.schemaVersion}` !== topic) errs.push(`eventType/schemaVersion do not match topic ${topic}`);
  console.log(`${errs.length ? 'FAIL' : 'ok  '} ${file}`);
  errs.forEach((e) => console.log(`     ${e}`));
  failures += errs.length;
}
for (const name of Object.keys(schemas).filter((n) => n !== 'envelope')) {
  if (!readdirSync(join(root, 'examples')).includes(`${name}.json`)) console.log(`warn no example for ${name}`);
}
process.exit(failures ? 1 : 0);
