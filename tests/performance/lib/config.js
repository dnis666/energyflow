const MODE = __ENV.MODE || 'direct';
const TARGET = __ENV.TARGET || 'compose';
const HOST = __ENV.TARGET_HOST || 'energyflow-host';

const DIRECT = TARGET === 'compose'
  ? {
      financial: 'http://financial-service:8081',
      energy: 'http://energy-trading-service:8082',
      commercial: 'http://commercial-service:8083',
      intelligence: 'http://intelligence-service:8084',
      gateway: 'http://api-gateway:8080',
    }
  : {
      financial: `http://${HOST}:8081`,
      energy: `http://${HOST}:8082`,
      commercial: `http://${HOST}:8083`,
      intelligence: `http://${HOST}:8084`,
      gateway: `http://${HOST}:8080`,
    };

export function base(service) {
  return MODE === 'gateway' ? DIRECT.gateway : DIRECT[service];
}

export function pick(weighted) {
  const total = weighted.reduce((s, w) => s + w.weight, 0);
  let r = Math.random() * total;
  for (const w of weighted) {
    r -= w.weight;
    if (r <= 0) return w;
  }
  return weighted[weighted.length - 1];
}

export function int(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

export function perEndpointThresholds(names, p95) {
  const t = {};
  for (const n of names) t[`http_req_duration{name:${n}}`] = [`p(95)<${p95}`];
  return t;
}

export const RUN = { mode: MODE, target: TARGET };
