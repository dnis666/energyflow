import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedCall {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
}

export type Route = (url: URL, headers: IncomingHttpHeaders) => { status?: number; body: unknown } | undefined;

/** Minimal stand-in for the domain services: routes by path, records every call. */
export class FakeUpstream {
  readonly calls: RecordedCall[] = [];
  private server!: Server;
  routes = new Map<string, Route>();

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      this.calls.push({ method: req.method ?? 'GET', url: req.url ?? '/', headers: req.headers });
      const url = new URL(req.url ?? '/', 'http://fake');
      const route = this.routes.get(url.pathname);
      const out = route?.(url, req.headers);
      if (!out) {
        res.writeHead(404, { 'content-type': 'application/problem+json' }).end(JSON.stringify({ status: 404, title: 'Not found' }));
        return;
      }
      res.writeHead(out.status ?? 200, { 'content-type': 'application/json' }).end(JSON.stringify(out.body));
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', () => r()));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  reset(): void {
    this.calls.length = 0;
  }

  async stop(): Promise<void> {
    await new Promise<void>((r) => this.server.close(() => r()));
  }
}

export const page = (items: unknown[]) => ({ items, page: 0, size: 200, total: items.length });
