import cluster from 'node:cluster';
import { randomUUID } from 'node:crypto';
import { AggregatorRegistry } from 'prom-client';

const REQUEST = 'energyflow:metrics:request';
const RESPONSE = 'energyflow:metrics:response';

type Message = { type?: string; id?: string; metrics?: string; error?: string };

/** Primary side: answers worker scrape requests with metrics aggregated across all workers. */
export function serveClusterMetrics(): void {
  const aggregator = new AggregatorRegistry();
  cluster.on('message', (worker, msg: Message) => {
    if (msg?.type !== REQUEST) return;
    aggregator.clusterMetrics().then(
      (metrics) => worker.send({ type: RESPONSE, id: msg.id, metrics }),
      (e: Error) => worker.send({ type: RESPONSE, id: msg.id, error: e.message }),
    );
  });
}

const pending = new Map<string, { resolve: (m: string) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
let listening = false;

/** Worker side: asks the primary for the aggregated metrics of every worker. */
export function requestClusterMetrics(timeoutMs = 5000): Promise<string> {
  if (!listening) {
    process.on('message', (msg: Message) => {
      if (msg?.type !== RESPONSE || !msg.id) return;
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error));
      else p.resolve(msg.metrics ?? '');
    });
    listening = true;
  }
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('cluster metrics request timed out'));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    process.send!({ type: REQUEST, id });
  });
}
