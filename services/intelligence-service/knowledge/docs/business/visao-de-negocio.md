# Visão de negócio — EnergyFlow

> Projeto independente de portfólio com dados sintéticos. Não há integração com CCEE, distribuidoras,
> bancos ou provedores de pagamento, e nenhuma regra aqui substitui as regras oficiais do mercado
> ou a legislação tributária.

## A empresa fictícia

Uma comercializadora no Ambiente de Contratação Livre compra energia de geradores (contratos de
compra) e vende para consumidores corporativos (contratos de venda). Ela ganha na diferença entre o
preço de venda e o custo médio de aquisição e assume o risco da exposição ao PLD quando o consumo
real se afasta do contratado.

## Fluxo lead-to-cash

| Etapa | Contexto | O que acontece |
|---|---|---|
| Lead → oportunidade | Comercial | Lead qualificado vira oportunidade; o funil tem probabilidades por estágio (5% a 100%) |
| Contrato assinado | Comercial → Energia | Oportunidade ganha publica `commercial.opportunity.won`; Energia cria um contrato de venda em `PENDING_APPROVAL` |
| Aprovação | Energia | Regra de quatro olhos: quem criou não aprova. Acima de R$ 5 milhões, só `EXECUTIVE` ou `ADMIN` |
| Ativação | Energia → Financeiro | `energy.contract.activated` gera o cronograma mensal de faturamento (venda) ou de pagamentos a fornecedor (compra) |
| Medição | Energia → Financeiro | Medição mensal publica `energy.consumption.measured`; o Financeiro emite a fatura |
| Cobrança e pagamento | Financeiro | PIX ou boleto no provedor simulado; webhook assinado confirma ou recusa |
| Conciliação e razão | Financeiro | Extrato simulado conciliado com os pagamentos; todo fato gera lançamento de partidas dobradas |
| Pós-venda | Comercial | Linha do tempo do cliente, health score, risco de churn e renovações |

Detalhes de cada evento: [packages/event-contracts](../../packages/event-contracts) e
[ADR 0003](../adr/0003-choreographed-saga-for-lead-to-cash.md).

## Regras principais

| Regra | Definição | Onde está |
|---|---|---|
| Banda de flexibilidade | Volume faturável = medido limitado a contratado × (1 ± flex%); flex entre 0% e 30% | `services/energy-trading-service/README.md` |
| Fatura | Volume faturável × preço do contrato; vencimento = emissão + prazo do contrato | `services/financial-service/README.md` |
| Exposição | (comprado − vendido) × PLD por submercado; positivo = comprado, negativo = vendido | trading README |
| Margem bruta | Receita − volume faturável × preço médio de compra (WAPP) | trading README |
| Reajuste IPCA | Fator = produto de (1 + IPCA mensal) nos 12 meses anteriores; novo preço arredondado a 2 casas | trading README |
| Multa e juros | 2% de multa + 1% ao mês pro rata die sobre o saldo em aberto | financial README |
| Parcelamento | Faturas vencidas de um cliente + encargos em N parcelas; a última absorve o arredondamento | financial README |
| Inadimplência | Fatura vencida e não paga vira `OVERDUE` uma única vez e publica `financial.invoice.overdue` | financial README |
| Dinheiro | Nunca ponto flutuante; 2 casas, arredondamento bancário (HALF_EVEN) | `CONTRIBUTING.md` |

## Indicadores

| Indicador | Fonte |
|---|---|
| Receita reconhecida, recebida, contas a receber, DSO, inadimplência, posição de caixa | `GET /api/v1/financial/dashboard` (financial README) |
| Aging de recebíveis, exposição de crédito por cliente | financial README |
| Posição líquida, exposição por submercado, margem por contrato | `GET /api/v1/energy/dashboard`, `/analytics/portfolio` (trading README) |
| Funil, conversão, CAC (só marketing), LTV (margem bruta configurada, não medida), previsão de receita recorrente + pipeline ponderado | [services/commercial-service/docs/METRICS.md](../../services/commercial-service/docs/METRICS.md) |
| Health score, risco de churn, SLA de tickets, NPS/CSAT | METRICS.md |

## Simplificações conhecidas

- Sem ICMS, PIS/COFINS, NF-e ou numeração fiscal; números de fatura são internos.
- PLD, IPCA e liquidação são simulados; não há sazonalização, modulação nem garantias financeiras
  além do limite de crédito.
- O provedor de pagamento é um simulador no próprio serviço financeiro; nenhum dinheiro real é movimentado.
