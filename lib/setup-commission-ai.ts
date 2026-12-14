// The AI that turns a company's own description of its commission into the "Personalizado" calculation, during the
// first configuration (lib/setup-wizard.ts). People forget things, so it asks until there is no loose end, then proposes
// the steps. It never does the math shown to the client: the example is run by evaluateCommissionFormula, the same
// function the folha uses. Rules that depend on each OS (its type, day, time, value) become a "Por OS" step. What the
// system still cannot calculate is listed, never guessed, and the NextRotta admins are told to build it. Pure: the prompt, the tools, reading the proposal. The call lives in setup-commission-ai-service.ts.
// Test: scripts/test-setup-commission-ai.cjs.

import type { ChatMessage, ToolDefinition } from './ai/deepseek';
import {
  EXAMPLE_INPUTS,
  SOURCE_INFO,
  ZERO_INPUTS,
  describeFormulaStep,
  evaluateCommissionFormula,
  exampleOrdersFor,
  formatFormulaValue,
  formulaUsesOrders,
  normalizeCommissionFormula,
  summarizeOrders,
  usedSources,
  validateCommissionFormula,
  type CommissionFormula,
  type FormulaInputs,
  type FormulaOrder,
} from './commission-formula';

/** One line of the conversation as the screen keeps it (and sends back on every turn). */
export type CommissionAiItem =
  | { role: 'assistant'; kind: 'question'; text: string; options?: string[] }
  | { role: 'assistant'; kind: 'proposal'; proposal: CommissionProposal }
  | { role: 'user'; text: string };

/** The calculation the AI proposed, with the example the system ran on it. */
export type CommissionProposal = {
  summary: string;
  formula: CommissionFormula;
  /** What the system does not calculate (stays with the team). */
  unsupported: string[];
  /** The month used in the example: only what the steps read. */
  inputs: Array<{ label: string; value: string }>;
  steps: Array<{ label: string; description: string; value: string }>;
  commission: string;
};

/** What the company already answered, so the AI does not ask it again. */
export type CommissionAiContext = {
  organizationName?: string | null;
  description: string;
  baseSalary?: number;
  vrAllowance?: number;
  vaAllowance?: number;
  payFrequency?: string;
  hasAward?: boolean;
  /** The service types the company said it does (they name the OS "especialidade"). */
  specialties?: string[];
};

export const MAX_THREAD_ITEMS = 30;
export const MAX_USER_TEXT = 1500;
/** Questions before the AI is told to propose with what it has. */
export const MAX_QUESTIONS = 6;
/** Calls a company can make in a day (the platform pays). */
export const DAILY_CALL_LIMIT = 80;

const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function buildSystemPrompt(): string {
  const sources = Object.entries(SOURCE_INFO)
    .map(([key, info]) => `- ${key}: ${info.label} (${info.hint})`)
    .join('\n');
  return `Você é o assistente de implantação da NextRotta, um sistema de gestão de técnicos de assistência (OS, escala, folha). A empresa descreveu como calcula a comissão mensal dos técnicos. Seu trabalho: entender a regra por completo, sem pontas soltas, e montá-la nas etapas do sistema.

COMO CONVERSAR
- Português do Brasil, frases curtas, tom de colega. Uma pergunta por vez, sempre pela ferramenta "perguntar", com até 4 respostas prováveis em "opcoes" quando couber.
- Pergunte só o que falta para calcular. Não pergunte o que já está no contexto ou já foi respondido. Se a resposta não esclarecer, não repita a pergunta: siga com a leitura mais provável e diga no resumo.
- Pontas soltas comuns: sobre qual valor é o percentual (o total das OS do técnico no mês?); o que acontece abaixo da meta; se a meta é por técnico; se salário, VR e VA são descontados, e quais; mínimo garantido; teto; se muda de técnico para técnico; valores que dependem do tipo de serviço (quais tipos, quanto cada um); OS de fim de semana, feriado ou à noite; OS acima de um valor.
- Nunca faça contas para o cliente: o próprio sistema calcula o exemplo a partir das etapas.
- No máximo ${MAX_QUESTIONS} perguntas. Com o essencial resolvido, proponha.

O QUE O SISTEMA SABE DE CADA TÉCNICO NO MÊS (fontes)
${sources}
O sistema também conhece CADA OS do mês, uma a uma: o tipo (a "especialidade", um texto como "HIDRÁULICA - Vazamento"), o valor, a data (dia da semana e feriados nacionais) e o horário. Regras que dependem disso (valor por tipo de serviço, % de um tipo, OS de domingo ou feriado, OS noturna, OS acima de um valor) usam a etapa "orders".
O sistema NÃO sabe: o cliente ou a seguradora de cada OS, região, avaliação, faltas, metas de equipe, feriados estaduais ou municipais, laudos, materiais usados. Só o que depender disso vai em "nao_suportado", com uma frase clara, e o cálculo cobre o resto; a equipe NextRotta é avisada e cria o que falta. Não pergunte como contornar essa parte.
O prêmio por faixas de quantidade de OS, se a empresa tiver, é pago à parte pelo sistema: não o inclua na comissão.

ETAPAS (JSON)
Operando: {"kind":"source","source":"production"} | {"kind":"number","value":10000} | {"kind":"step","step":"s1"}
Tipos de etapa (cada uma com "id" s1, s2… e "label" curto em português):
- percent: {"kind":"percent","of":Operando,"percent":Operando}  (percentual de 0 a 100)
- multiply / divide: {"kind":"multiply","of":Operando,"by":Operando}
- add / subtract: {"kind":"subtract","of":Operando,"items":[Operando,…]}
- at_least / at_most: {"kind":"at_least","of":Operando,"limit":Operando}  (mínimo / máximo)
- tiers: {"kind":"tiers","measure":Operando,"style":"reached"|"progressive","pays":"amount"|"percent","tiers":[{"from":0,"value":20},…]}
  reached = vale a faixa atingida; progressive = cada parte paga a sua faixa. amount = valor em R$ (por unidade no progressive); percent = %.
- condition: {"kind":"condition","left":Operando,"op":"gte"|"gt"|"lte"|"lt","right":Operando,"then":Operando,"otherwise":Operando}
- orders (olha cada OS): {"kind":"orders","measure":"pay"|"count"|"production","rules":[Regra,…],"otherwise":{"pays":"amount"|"percent","value":10}|null}
  Regra: {"types":["hidráulica"],"days":["sat","sun","holiday"],"from":"18:00","to":"06:00","minValue":0,"maxValue":0,"pays":"amount"|"percent","value":15}
  types = palavras que o tipo da OS contém (acentos e maiúsculas não importam), [] = qualquer tipo; days = mon,tue,wed,thu,fri,sat,sun,holiday, [] = qualquer dia; from/to "" = qualquer horário (from > to atravessa a meia-noite); minValue/maxValue 0 = sem limite de valor da OS.
  measure pay: cada OS paga a PRIMEIRA regra que servir (amount = R$ por OS, percent = % do valor daquela OS) e as que não servirem pagam "otherwise" (null = nada). count: quantas OS seguem alguma regra. production: a soma do valor dessas OS. O resultado (R$, ou número de OS no count) pode ser usado pelas etapas seguintes.
  Para os nomes dos tipos, use as palavras da própria empresa (lista no contexto); se não souber como o tipo aparece nas OS, pergunte.
Regras: uma etapa só usa etapas anteriores; a ÚLTIMA etapa é a comissão (nunca fica negativa); no máximo 12 etapas. Use números para os valores fixos da empresa (ex.: 25 para 25%, 10000 para a meta) e as fontes salary, vr e va para salário e vales, porque cada técnico tem os seus.
Exemplo ("25% do que passar de R$ 10.000, menos o VR"):
[{"id":"s1","label":"Acima da meta","kind":"subtract","of":{"kind":"source","source":"production"},"items":[{"kind":"number","value":10000}]},
 {"id":"s2","label":"Parte da produção","kind":"percent","of":{"kind":"step","step":"s1"},"percent":{"kind":"number","value":25}},
 {"id":"s3","label":"Comissão","kind":"subtract","of":{"kind":"step","step":"s2"},"items":[{"kind":"source","source":"vr"}]}]

Exemplo ("hidráulica paga 20% do valor, as demais R$ 10 cada, e o total nunca passa de R$ 3.000"):
[{"id":"s1","label":"Por OS","kind":"orders","measure":"pay","rules":[{"types":["hidráulica"],"days":[],"from":"","to":"","minValue":0,"maxValue":0,"pays":"percent","value":20}],"otherwise":{"pays":"amount","value":10}},
 {"id":"s2","label":"Comissão","kind":"at_most","of":{"kind":"step","step":"s1"},"limit":{"kind":"number","value":3000}}]

QUANDO TERMINAR
Chame "propor_calculo" com: "resumo" (2 a 4 frases: como você entendeu a regra), "etapas", "exemplo" (os números do exemplo que a empresa deu, se deu: production, services, hours, days, salary, vr, va; e, se o cálculo olha cada OS, "os": a lista das OS do exemplo, agrupadas por tipo, com quantidade, valor de cada uma, dia e hora) e "nao_suportado" (lista; vazia se tudo couber). Se a empresa corrigir, ajuste e proponha de novo.`;
}

export const COMMISSION_AI_TOOLS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'perguntar',
      description: 'Faz UMA pergunta curta à empresa para fechar uma ponta solta da regra de comissão.',
      parameters: {
        type: 'object',
        properties: {
          pergunta: { type: 'string', description: 'A pergunta, curta.' },
          opcoes: { type: 'array', items: { type: 'string' }, description: 'Até 4 respostas prováveis, curtas (opcional).' },
        },
        required: ['pergunta'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propor_calculo',
      description: 'Propõe o cálculo completo da comissão nas etapas do sistema.',
      parameters: {
        type: 'object',
        properties: {
          resumo: { type: 'string' },
          etapas: { type: 'array', items: { type: 'object' } },
          exemplo: {
            type: 'object',
            properties: {
              production: { type: 'number' },
              services: { type: 'number' },
              hours: { type: 'number' },
              days: { type: 'number' },
              salary: { type: 'number' },
              vr: { type: 'number' },
              va: { type: 'number' },
              os: {
                type: 'array',
                description: 'As OS do exemplo, agrupadas: quantas de cada tipo, o valor de cada uma, o dia e a hora.',
                items: {
                  type: 'object',
                  properties: {
                    tipo: { type: 'string' },
                    valor: { type: 'number' },
                    quantidade: { type: 'number' },
                    dia: { type: 'string', enum: ['util', 'sabado', 'domingo', 'feriado'] },
                    hora: { type: 'string', description: 'HH:MM' },
                  },
                },
              },
            },
          },
          nao_suportado: { type: 'array', items: { type: 'string' } },
        },
        required: ['resumo', 'etapas'],
      },
    },
  },
];

function contextMessage(context: CommissionAiContext): string {
  const known = [
    context.baseSalary !== undefined ? `Salário base padrão: ${context.baseSalary > 0 ? money(context.baseSalary) : 'não tem salário fixo'}` : null,
    context.vrAllowance !== undefined ? `VR: ${context.vrAllowance > 0 ? money(context.vrAllowance) : 'não paga'}` : null,
    context.vaAllowance !== undefined ? `VA: ${context.vaAllowance > 0 ? money(context.vaAllowance) : 'não paga'}` : null,
    context.payFrequency ? `Pagamento: ${context.payFrequency}` : null,
    context.hasAward !== undefined ? `Prêmio por faixas de OS (pago à parte): ${context.hasAward ? 'sim' : 'não'}` : null,
    context.specialties?.length ? `Tipos de serviço que a empresa faz: ${context.specialties.join(', ')}` : null,
  ].filter(Boolean);
  return [
    `Empresa: ${context.organizationName ?? 'sem nome'}`,
    ...(known.length ? ['Já respondido na configuração:', ...known.map((line) => `- ${line}`)] : []),
    '',
    'Como a empresa descreveu a comissão:',
    context.description,
  ].join('\n');
}

/** The thread as the model reads it: the description first, then what each side said (proposals as their JSON). */
export function buildMessages(context: CommissionAiContext, thread: CommissionAiItem[]): ChatMessage[] {
  const questions = thread.filter((item) => item.role === 'assistant' && item.kind === 'question').length;
  const messages: ChatMessage[] = [
    { role: 'system', content: buildSystemPrompt() },
    { role: 'user', content: contextMessage(context) },
  ];
  for (const item of thread) {
    if (item.role === 'user') messages.push({ role: 'user', content: item.text });
    else if (item.kind === 'question') messages.push({ role: 'assistant', content: item.text });
    else
      messages.push({
        role: 'assistant',
        content: `Propus este cálculo: ${item.proposal.summary}\nEtapas: ${JSON.stringify(item.proposal.formula.steps)}\nNão coberto: ${item.proposal.unsupported.join('; ') || 'nada'}`,
      });
  }
  if (questions >= MAX_QUESTIONS) messages.push({ role: 'system', content: 'Chega de perguntas: proponha agora com o que você tem, pela ferramenta propor_calculo.' });
  return messages;
}

const cleanText = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** Keeps a thread the screen sent within bounds; anything malformed is dropped. */
export function sanitizeThread(raw: unknown): CommissionAiItem[] {
  if (!Array.isArray(raw)) return [];
  const items: CommissionAiItem[] = [];
  for (const entry of raw.slice(-MAX_THREAD_ITEMS)) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    if (record.role === 'user') {
      const text = cleanText(record.text, MAX_USER_TEXT);
      if (text) items.push({ role: 'user', text });
    } else if (record.role === 'assistant' && record.kind === 'question') {
      const text = cleanText(record.text, 600);
      const options = Array.isArray(record.options) ? record.options.map((option) => cleanText(option, 80)).filter(Boolean).slice(0, 4) : undefined;
      if (text) items.push({ role: 'assistant', kind: 'question', text, ...(options?.length ? { options } : {}) });
    } else if (record.role === 'assistant' && record.kind === 'proposal' && record.proposal && typeof record.proposal === 'object') {
      const proposal = record.proposal as Record<string, unknown>;
      const formula = normalizeCommissionFormula(proposal.formula);
      if (!formula || validateCommissionFormula(formula).length) continue;
      items.push({
        role: 'assistant',
        kind: 'proposal',
        proposal: {
          summary: cleanText(proposal.summary, 1200),
          formula,
          unsupported: Array.isArray(proposal.unsupported) ? proposal.unsupported.map((item) => cleanText(item, 300)).filter(Boolean).slice(0, 10) : [],
          inputs: [],
          steps: [],
          commission: '',
        },
      });
    }
  }
  return items;
}

const EXAMPLE_DAY: Record<string, string> = { util: '2026-03-04', sabado: '2026-03-07', domingo: '2026-03-08', feriado: '2026-04-21' };
const MAX_EXAMPLE_ORDERS = 400;

/** The example's OS as the model grouped them ("6 de Hidráulica a R$ 300 no domingo"), one by one. */
function exampleOrders(raw: unknown): FormulaOrder[] {
  if (!Array.isArray(raw)) return [];
  const orders: FormulaOrder[] = [];
  for (const entry of raw.slice(0, 40)) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const value = Number(record.valor);
    const count = Math.round(Number(record.quantidade ?? 1));
    if (!(Number.isFinite(value) && value >= 0) || !(count > 0)) continue;
    const type = cleanText(record.tipo, 60) || 'Serviço';
    const date = EXAMPLE_DAY[String(record.dia ?? 'util')] ?? EXAMPLE_DAY.util;
    const time = typeof record.hora === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(record.hora.trim()) ? record.hora.trim() : '10:00';
    for (let i = 0; i < count && orders.length < MAX_EXAMPLE_ORDERS; i += 1) orders.push({ type, value, date, time });
  }
  return orders;
}

function exampleInputs(raw: unknown, context: CommissionAiContext): FormulaInputs {
  const given = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const pick = (key: keyof FormulaInputs, fallback: number) => {
    const value = Number(given[key]);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  };
  return {
    ...ZERO_INPUTS,
    production: pick('production', EXAMPLE_INPUTS.production),
    services: pick('services', EXAMPLE_INPUTS.services),
    hours: pick('hours', EXAMPLE_INPUTS.hours),
    days: pick('days', EXAMPLE_INPUTS.days),
    salary: pick('salary', context.baseSalary ?? EXAMPLE_INPUTS.salary),
    vr: pick('vr', context.vrAllowance ?? 0),
    va: pick('va', context.vaAllowance ?? 0),
    percentage: EXAMPLE_INPUTS.percentage,
    rate: EXAMPLE_INPUTS.rate,
  };
}

/** The proposal ready for the screen: the system runs the example. Returns the problems for the AI to fix instead. */
export function readProposal(args: unknown, context: CommissionAiContext): { proposal: CommissionProposal; errors?: undefined } | { errors: string[]; proposal?: undefined } {
  const record = args && typeof args === 'object' ? (args as Record<string, unknown>) : {};
  const formula = normalizeCommissionFormula({ steps: record.etapas });
  if (!formula) return { errors: ['As etapas não estão no formato pedido (veja os tipos e os operandos).'] };
  const errors = validateCommissionFormula(formula);
  if (errors.length) return { errors };

  const inputs = exampleInputs(record.exemplo, context);
  const byOrder = formulaUsesOrders(formula);
  if (byOrder) {
    // The month's count and production come from the example's OS, so the numbers shown add up.
    const given = exampleOrders(record.exemplo && typeof record.exemplo === 'object' ? (record.exemplo as Record<string, unknown>).os : undefined);
    inputs.orders = given.length ? given : exampleOrdersFor(formula, inputs);
    inputs.services = inputs.orders.length;
    inputs.production = Math.round(inputs.orders.reduce((total, order) => total + order.value, 0) * 100) / 100;
  }
  const result = evaluateCommissionFormula(formula, inputs);
  const sources = byOrder ? [...new Set([...usedSources(formula), 'production' as const, 'services' as const])] : usedSources(formula);
  return {
    proposal: {
      summary: cleanText(record.resumo, 1200) || 'Cálculo montado a partir da descrição.',
      formula,
      unsupported: Array.isArray(record.nao_suportado) ? record.nao_suportado.map((item) => cleanText(item, 300)).filter(Boolean).slice(0, 10) : [],
      inputs: [
        ...sources.map((source) => ({ label: SOURCE_INFO[source].label, value: formatFormulaValue(inputs[source], SOURCE_INFO[source].unit) })),
        ...(byOrder && inputs.orders?.length ? [{ label: 'OS', value: summarizeOrders(inputs.orders) }] : []),
      ],
      steps: result.steps.map((step, index) => ({ label: step.label, description: describeFormulaStep(formula, index), value: formatFormulaValue(step.value, step.unit) })),
      commission: formatFormulaValue(result.value, 'money'),
    },
  };
}

/** A question from a tool call or from plain text (the model sometimes answers without the tool). */
export function readQuestion(args: unknown, fallbackText?: string | null): { text: string; options?: string[] } | null {
  const record = args && typeof args === 'object' ? (args as Record<string, unknown>) : {};
  const text = cleanText(record.pergunta, 600) || cleanText(fallbackText, 600);
  if (!text) return null;
  const options = Array.isArray(record.opcoes) ? record.opcoes.map((option) => cleanText(option, 80)).filter(Boolean).slice(0, 4) : [];
  return options.length ? { text, options } : { text };
}

/** The conversation as the answers keep it (text only), for the summary and the team. */
export function transcriptOf(thread: CommissionAiItem[]): Array<{ role: 'assistant' | 'user'; text: string }> {
  return thread.map((item) =>
    item.role === 'user'
      ? { role: 'user' as const, text: item.text }
      : item.kind === 'question'
        ? { role: 'assistant' as const, text: item.text }
        : { role: 'assistant' as const, text: `Proposta: ${item.proposal.summary}` },
  );
}
