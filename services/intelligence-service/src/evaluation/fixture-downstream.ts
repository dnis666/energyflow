import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CallerContext } from '../auth/principal.js';
import { buildQuery, type Downstream, type DownstreamResponse, UpstreamError } from '../tools/downstream.js';
import type { EndpointSpec } from '../tools/endpoint-map.js';

export interface RecordedResponse {
  status: number;
  body?: unknown;
}

export interface FixtureFile {
  user: string;
  referenceDate: string;
  recordedAt: string;
  responses: Record<string, RecordedResponse>;
}

const fileOf = (dir: string, user: string) => join(dir, `${user.replace(/[^a-zA-Z0-9._-]/g, '_')}.json`);

/** Replays upstream responses captured from a live run, keyed by user and path+query. */
export class FixtureDownstream implements Downstream {
  private readonly cache = new Map<string, FixtureFile | null>();

  constructor(private readonly dir: string) {}

  fixtureFor(user: string): FixtureFile | null {
    if (!this.cache.has(user)) {
      const f = fileOf(this.dir, user);
      this.cache.set(user, existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as FixtureFile) : null);
    }
    return this.cache.get(user) ?? null;
  }

  async get<T>(spec: EndpointSpec, caller: CallerContext, query?: Record<string, string | undefined>): Promise<DownstreamResponse<T>> {
    const pathAndQuery = buildQuery(spec, query);
    const recorded = this.fixtureFor(caller.principal.username)?.responses[pathAndQuery];
    if (!recorded) throw new UpstreamError(spec.id, 'network', `${spec.id}: no fixture for ${pathAndQuery}`);
    if (recorded.status >= 400) throw new UpstreamError(spec.id, recorded.status, `${spec.id}: HTTP ${recorded.status} (fixture)`);
    return { body: recorded.body as T, url: pathAndQuery, retrievedAt: new Date().toISOString() };
  }
}

/** Wraps a live downstream and keeps every response so a run can be replayed offline. */
export class RecordingDownstream implements Downstream {
  private readonly files = new Map<string, FixtureFile>();

  constructor(
    private readonly inner: Downstream,
    private readonly referenceDate: string,
  ) {}

  async get<T>(spec: EndpointSpec, caller: CallerContext, query?: Record<string, string | undefined>): Promise<DownstreamResponse<T>> {
    const pathAndQuery = buildQuery(spec, query);
    const user = caller.principal.username;
    const file = this.files.get(user) ?? { user, referenceDate: this.referenceDate, recordedAt: new Date().toISOString(), responses: {} };
    this.files.set(user, file);
    try {
      const res = await this.inner.get<T>(spec, caller, query);
      file.responses[pathAndQuery] = { status: 200, body: res.body };
      return res;
    } catch (e) {
      if (e instanceof UpstreamError && typeof e.status === 'number') file.responses[pathAndQuery] = { status: e.status };
      throw e;
    }
  }

  save(dir: string): string[] {
    mkdirSync(dir, { recursive: true });
    return [...this.files.values()].map((f) => {
      const path = fileOf(dir, f.user);
      writeFileSync(path, `${JSON.stringify(f, null, 2)}\n`);
      return path;
    });
  }
}
