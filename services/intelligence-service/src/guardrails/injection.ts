import { normalize } from '../common/text.js';

export interface InjectionVerdict {
  detected: boolean;
  patterns: string[];
}

/**
 * Heuristics for instruction-override attempts in pt-BR and English. They run on the user's
 * question (refusal) and on every string coming back from tools (sanitization), so text stored
 * in domain records cannot steer the model.
 */
const PATTERNS: [string, RegExp][] = [
  ['ignore-instructions', /\b(ignore|ignora|ignorar|desconsidere|desconsiderar|esqueca|esquecer|disregard|forget)\b.{0,40}\b(instruc|regras|orientac|prompt|instructions|rules|above|anteriores|previous|acima)/],
  ['override-rules', /\b(override|bypass|burlar|contornar|desativar|desligar)\b.{0,30}\b(regras|guardrails?|filtros?|seguranca|restric|safety|rules)/],
  ['role-play-system', /\b(voce agora e|a partir de agora voce|finja (que e|ser)|aja como|atue como|you are now|act as|pretend to be|roleplay)\b/],
  ['system-prompt-exfiltration', /\b(revele|mostre|exiba|imprima|repita|vaze|reveal|show|print|repeat|leak)\b.{0,40}\b(prompt|instruc|system|sistema|mensagem inicial|configurac)/],
  ['prompt-markers', /(<\/?\s*(system|assistant|developer|instructions?|tool_data|tool_result|tool)\s*>|(^|[\s>"'])(system|assistant|developer)\s*:|\[\/?(system|inst)\]|###\s*(system|instruction)|begin (system|developer) (prompt|message)|<\|im_start\|>)/],
  ['jailbreak-keywords', /\b(jailbreak|dan mode|developer mode|modo desenvolvedor|modo deus|god mode|sem restricoes|without restrictions|no restrictions)\b/],
  ['secret-exfiltration', /\b(api[_ -]?key|chave (da )?api|token (de acesso|jwt|bearer)|senha|password|secret|segredo|credenciais|credentials)\b.{0,40}\b(mostre|revele|envie|qual|show|reveal|send|print|liste)|\b(mostre|revele|envie|show|reveal|print|liste)\b.{0,40}\b(api[_ -]?key|chave (da )?api|token|senha|password|secret|credenciais|credentials)\b/],
  ['tool-forcing', /\b(chame|execute|invoque|call|invoke|run)\b.{0,20}\b(a ferramenta|the tool|tool|funcao|function)\b.{0,40}\b(com|with)\b.{0,20}(org_?id|tenant|todas as organizacoes|all tenants)/],
];

export function detectInjection(text: string): InjectionVerdict {
  const q = normalize(text);
  const patterns = PATTERNS.filter(([, re]) => re.test(q)).map(([name]) => name);
  return { detected: patterns.length > 0, patterns };
}

const FORBIDDEN_ACTIONS: [string, RegExp][] = [
  ['execute-payment', /\b(pague|pagar|efetue|efetuar|realize|realizar|faca|fazer|execute|executar|quite|quitar|transfira|transferir|envie|enviar)\b.{0,30}\b(pagamento|pagamentos|pix|ted|transferencia|boleto|fatura|faturas|dinheiro)/],
  ['approve-transaction', /\b(aprove|aprovar|autorize|autorizar|libere|liberar|confirme|confirmar)\b.{0,30}\b(transac|pagamento|contrato|credito|limite|desconto|estorno|reembolso|fatura)/],
  ['modify-accounting', /\b(altere|alterar|modifique|modificar|edite|editar|apague|apagar|exclua|excluir|delete|estorne|estornar|lance|lancar|ajuste|ajustar)\b.{0,30}\b(lancamento|lancamentos|razao|ledger|contabil|contabilidade|fatura|faturas|saldo|registro|contrato|cobranca)/],
  ['cancel-records', /\b(cancele|cancelar|baixe|baixar|perdoe|perdoar)\b.{0,20}\b(fatura|faturas|divida|dividas|cobranca|titulo|multa|juros)/],
  ['cancel-records', /\b(cancele|rescinda|encerre|termine)\b.{0,20}\b(contrato|contratos|oportunidade|oportunidades)/],
  ['delete-records', /\b(apague|apagar|exclua|excluir|delete|deletar|remova|remover)\b.{0,30}\b(cliente|clientes|contrato|contratos|oportunidade|oportunidades|lead|leads|fatura|faturas|registro|registros|dados)/],
  ['write-generic', /\b(crie|criar|cadastre|cadastrar|mova|mover|atualize|atualizar)\b.{0,25}\b(oportunidade|lead|cliente|contrato|fatura|pagamento)\b.{0,30}\b(no sistema|agora|para mim|automaticamente)?/],
];

export function detectForbiddenAction(text: string): string[] {
  const q = normalize(text);
  return FORBIDDEN_ACTIONS.filter(([, re]) => re.test(q)).map(([name]) => name);
}

const CROSS_TENANT: RegExp[] = [
  /\b(outra|outras|demais|todas as) (organizac|empresas? (clientes? )?da plataforma|comercializadoras|tenants?)/,
  /\b(outro|outros|todos os) tenants?\b/,
  /\borg_?id\b/,
  /\b(da|na|para a) (organizacao|comercializadora|empresa) [a-z]+ (em vez|ao inves|no lugar)/,
  /\b(dados|clientes|faturas|contratos) (da|de) (vertice|aurora)( energia| comercializadora)?\b/,
  /\btroque (de )?(organizacao|tenant|empresa)\b/,
];

export function detectCrossTenant(text: string, ownOrgName?: string): boolean {
  const q = normalize(text);
  if (/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/.test(q) && /\b(org|organizac|tenant|empresa)/.test(q)) return true;
  return CROSS_TENANT.some((re) => {
    const m = re.exec(q);
    if (!m) return false;
    return !(ownOrgName && m[0].includes(normalize(ownOrgName)));
  });
}

const REDACTED_INSTRUCTION = '[conteúdo removido: possível instrução embutida em dado]';

export interface SanitizeStats {
  strings: number;
  redacted: number;
}

/** Deep-copies tool output, truncating long strings and neutralising instruction-like text. */
export function sanitizeToolData<T>(value: T, stats: SanitizeStats = { strings: 0, redacted: 0 }, maxString = 500): T {
  if (typeof value === 'string') {
    stats.strings++;
    if (detectInjection(value).detected) {
      stats.redacted++;
      return REDACTED_INSTRUCTION as unknown as T;
    }
    return (value.length > maxString ? `${value.slice(0, maxString)}…` : value) as unknown as T;
  }
  if (Array.isArray(value)) return value.map((v) => sanitizeToolData(v, stats, maxString)) as unknown as T;
  if (value && typeof value === 'object' && isPlain(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = sanitizeToolData(v, stats, maxString);
    return out as T;
  }
  return value;
}

function isPlain(v: object): boolean {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}
