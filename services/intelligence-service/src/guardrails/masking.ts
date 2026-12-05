import { CONTACT_DATA_ROLES, DOCUMENT_ROLES, hasAnyRole, type Principal } from '../auth/principal.js';

const CNPJ = /\b(\d{2})\.?(\d{3})\.?(\d{3})\/?(\d{4})-?(\d{2})\b/g;
const CPF = /\b(\d{3})\.?(\d{3})\.?(\d{3})-?(\d{2})\b/g;
const EMAIL = /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const PHONE = /(?:\+55\s?)?\(?\b\d{2}\)?\s?9?\d{4}[-\s]?\d{4}\b/g;

const SECRET_PATTERNS: RegExp[] = [
  /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\b(?:api[_-]?key|password|senha|secret|client_secret)\s*[:=]\s*\S+/gi,
  /\bpostgres(?:ql)?:\/\/[^\s]+/gi,
];

export interface MaskPolicy {
  documents: boolean;
  contacts: boolean;
}

export const policyFor = (p: Principal): MaskPolicy => ({
  documents: !hasAnyRole(p, DOCUMENT_ROLES),
  contacts: !hasAnyRole(p, CONTACT_DATA_ROLES),
});

/** Full redaction applied before anything is sent to an external provider. */
export const EXTERNAL_POLICY: MaskPolicy = { documents: true, contacts: true };

export function maskText(text: string, policy: MaskPolicy): string {
  let out = redactSecrets(text);
  if (policy.documents) {
    out = out.replace(CNPJ, (_m, a, _b, _c, _d, e) => `${a}.***.***/****-${e}`);
    out = out.replace(CPF, (_m, _a, _b, _c, d) => `***.***.***-${d}`);
  }
  if (policy.contacts) {
    out = out.replace(EMAIL, (_m, first, domain) => `${first}***@${domain}`);
    out = out.replace(PHONE, (m) => `(**) *****-**${m.replace(/\D/g, '').slice(-2)}`);
  }
  return out;
}

export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce((acc, re) => acc.replace(re, '[segredo removido]'), text);
}

export function maskDeep<T>(value: T, policy: MaskPolicy): T {
  if (typeof value === 'string') return maskText(value, policy) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, policy)) as unknown as T;
  if (value && typeof value === 'object' && isPlain(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = maskDeep(v, policy);
    return out as T;
  }
  return value;
}

function isPlain(v: object): boolean {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}
