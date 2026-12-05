// Dev-server proxy. Modes (env EF_API_PROXY):
//   gateway (default) — every /api request goes to the Nginx gateway (EF_GATEWAY_URL, default http://localhost:8080)
//   direct            — route by prefix straight to each service (EF_FINANCIAL_URL, EF_ENERGY_URL, EF_COMMERCIAL_URL, EF_INTELLIGENCE_URL)
const mode = process.env.EF_API_PROXY ?? 'gateway';
const gateway = process.env.EF_GATEWAY_URL ?? 'http://localhost:8080';
const direct = {
  '/api/v1/financial': process.env.EF_FINANCIAL_URL ?? 'http://localhost:8081',
  '/api/v1/energy': process.env.EF_ENERGY_URL ?? 'http://localhost:8082',
  '/api/v1/commercial': process.env.EF_COMMERCIAL_URL ?? 'http://localhost:8083',
  '/api/v1/intelligence': process.env.EF_INTELLIGENCE_URL ?? 'http://localhost:8084',
};

const entry = (target) => ({ target, secure: false, changeOrigin: true, logLevel: 'warn' });

const config =
  mode === 'direct'
    ? Object.fromEntries(Object.entries(direct).map(([prefix, target]) => [prefix, entry(target)]))
    : { '/api': entry(gateway) };

console.log(`[proxy] mode=${mode}`, Object.fromEntries(Object.entries(config).map(([k, v]) => [k, v.target])));

export default config;
