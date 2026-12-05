// Copies the project's business-rule documents into ./knowledge so the service image is self-contained.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const service = resolve(here, '..');
const repo = resolve(service, '../..');
const out = join(service, 'knowledge');

if (!existsSync(join(repo, 'ARCHITECTURE.md'))) {
  console.log('sync-knowledge: repository root not found, keeping bundled knowledge/');
  process.exit(0);
}

const sources = ['PROJECT_CONTEXT.md', 'ARCHITECTURE.md'];
for (const svc of readdirSync(join(repo, 'services'))) {
  sources.push(`services/${svc}/README.md`);
  const docs = join(repo, 'services', svc, 'docs');
  if (existsSync(docs)) for (const f of readdirSync(docs)) if (f.endsWith('.md')) sources.push(`services/${svc}/docs/${f}`);
}
for (const dir of ['docs/adr', 'docs/business', 'docs/architecture']) {
  const abs = join(repo, dir);
  if (existsSync(abs)) for (const f of readdirSync(abs)) if (f.endsWith('.md')) sources.push(`${dir}/${f}`);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const copied = [];
for (const rel of sources) {
  const abs = join(repo, rel);
  if (!existsSync(abs)) continue;
  const dest = join(out, rel);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(abs, dest);
  copied.push(relative(out, dest));
}
writeFileSync(join(out, 'MANIFEST.txt'), `${copied.sort().join('\n')}\n`);
console.log(`sync-knowledge: ${copied.length} documents -> knowledge/`);
