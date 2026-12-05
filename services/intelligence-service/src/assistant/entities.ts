import { normalize } from '../common/text.js';

export interface Entities {
  limit?: number;
  competence?: string;
  relativeMonth?: 'current' | 'previous';
  cnpj?: string;
  orgIdMentioned?: string;
}

const MONTHS: Record<string, string> = {
  janeiro: '01', fevereiro: '02', marco: '03', abril: '04', maio: '05', junho: '06',
  julho: '07', agosto: '08', setembro: '09', outubro: '10', novembro: '11', dezembro: '12',
};

const NUMBER_WORDS: Record<string, number> = { tres: 3, cinco: 5, dez: 10, quinze: 15, vinte: 20 };

export function extractEntities(question: string, referenceYear = 2026): Entities {
  const q = normalize(question);
  const e: Entities = {};

  const limit =
    /\btop\s*(\d{1,2})\b/.exec(q) ??
    /\b(\d{1,2})\s+(?:maiores|principais|primeir[ao]s|clientes|contratos|faturas|oportunidades|piores|melhores)\b/.exec(q) ??
    /\b(?:os|as)\s+(\d{1,2})\b/.exec(q);
  if (limit) e.limit = Math.min(50, Math.max(1, Number(limit[1])));
  else {
    const word = /\b(tres|cinco|dez|quinze|vinte)\s+(?:maiores|principais|clientes|contratos|faturas|oportunidades)\b/.exec(q);
    if (word) e.limit = NUMBER_WORDS[word[1]];
  }

  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])\b/.exec(q) ?? /\b(0[1-9]|1[0-2])\/(20\d{2})\b/.exec(q);
  if (iso) e.competence = iso[1].length === 4 ? `${iso[1]}-${iso[2]}` : `${iso[2]}-${iso[1]}`;
  else {
    const named = new RegExp(`\\b(${Object.keys(MONTHS).join('|')})(?:\\s+de)?(?:\\s+(20\\d{2}))?\\b`).exec(q);
    if (named) e.competence = `${named[2] ?? referenceYear}-${MONTHS[named[1]]}`;
  }
  if (!e.competence) {
    if (/\b(mes passado|mes anterior|ultimo mes)\b/.test(q)) e.relativeMonth = 'previous';
    else if (/\b(este mes|esse mes|neste mes|nesse mes|mes atual|no mes|deste mes)\b/.test(q)) e.relativeMonth = 'current';
  }

  const cnpj = /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/.exec(question);
  if (cnpj) e.cnpj = cnpj[0];
  const uuid = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i.exec(question);
  if (uuid) e.orgIdMentioned = uuid[0].toLowerCase();
  return e;
}
