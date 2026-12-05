import http from 'k6/http';

const KC = __ENV.KEYCLOAK_URL || 'http://host.docker.internal:8180';

export function token(username, password = 'energyflow-demo') {
  const res = http.post(`${KC}/realms/energyflow/protocol/openid-connect/token`, {
    client_id: 'energyflow-web', grant_type: 'password', username, password, scope: 'openid',
  }, { tags: { name: 'keycloak_token' }, responseType: 'text' });
  if (res.status !== 200) throw new Error(`token for ${username}: ${res.status} ${res.body}`);
  return res.json('access_token');
}

export function headers(tok, extra = {}) {
  return { headers: { Authorization: `Bearer ${tok}`, 'X-Correlation-Id': `k6-${typeof __VU === 'undefined' ? 0 : __VU}-${typeof __ITER === 'undefined' ? 'setup' : __ITER}-${Date.now()}`, ...extra } };
}
