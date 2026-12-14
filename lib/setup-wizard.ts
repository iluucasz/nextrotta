// The first configuration of a new company ("Configuração da empresa"): a chat that asks how the company works and, at
// the end, turns the answers into its settings (Configurações → Pagamento, Jornada, Porto). The questions, which ones
// apply after the earlier answers, how an answer is checked and shown, and what it changes all live here; the screen
// only draws (components/setup-wizard/). Dependency-free, relative imports only. Test: scripts/test-setup-wizard.cjs.

import {
  overtimeMultiplierFromPercent,
  parseOrganizationSettingsInput,
  type CommissionMode,
  type OrganizationSettings,
  type ServiceAwardTier,
} from './organization-settings';
import { normalizeCommissionFormula, validateCommissionFormula, type CommissionFormula } from './commission-formula';
import { MAX_CLOSING_DAY, normalizeCutDays } from './pay-calendar';

export type SetupStatus = 'pending' | 'completed' | 'not_required';

export type SetupSection = 'operation' | 'payment' | 'hours' | 'porto' | 'finish';

export const SETUP_SECTIONS: Array<{ key: SetupSection; label: string; intro: string }> = [
  { key: 'operation', label: 'Operação', intro: 'Primeiro, sobre o trabalho de vocês.' },
  { key: 'payment', label: 'Pagamento', intro: 'Agora, como os técnicos recebem.' },
  { key: 'hours', label: 'Jornada', intro: 'Sobre o expediente.' },
  { key: 'porto', label: 'Porto', intro: 'Por fim, o robô do Porto.' },
  { key: 'finish', label: 'Revisão', intro: 'Quase lá.' },
];

/** What the company has on: the plan's features (null = no plan yet, nothing restricted). */
export type SetupContext = { features: string[] | null };

const hasFeature = (context: SetupContext, feature: string) => !context.features || context.features.includes(feature);

export type ShiftAnswer = { start: string; end: string };

/** Commission as the company describes it: one of the modes, or "another way" (the team builds it with them). */
export type SetupCommissionMode = Exclude<CommissionMode, 'custom'> | 'other';

/**
 * The commission built with the AI after "É de outro jeito": the calculation the company confirmed, or skipped (the
 * team builds it). The conversation is kept for the team.
 */
export type CommissionAiAnswer = {
  status: 'confirmed' | 'skipped';
  formula?: CommissionFormula;
  summary?: string;
  /** What the system does not calculate (stays with the team). */
  unsupported?: string[];
  transcript?: Array<{ role: 'assistant' | 'user'; text: string }>;
};

export type SetupAnswers = {
  osSources?: string[];
  specialties?: string[];
  teamSize?: string;
  payFrequency?: 'monthly' | 'fortnightly' | 'custom';
  cutDays?: number[];
  monthClosing?: 'last' | 'other';
  monthClosingDay?: number;
  competenceSource?: 'batch' | 'service_date';
  settlePrevious?: 'no' | 'yes';
  settleDay?: number;
  hasBaseSalary?: 'yes' | 'no';
  baseSalary?: number;
  commissionMode?: SetupCommissionMode;
  commissionPercentage?: number;
  commissionRate?: number;
  commissionOther?: string;
  commissionAi?: CommissionAiAnswer;
  vr?: 'no' | 'card' | 'cash';
  vrAllowance?: number;
  vrDeducts?: 'yes' | 'no';
  va?: 'no' | 'card' | 'cash';
  vaAllowance?: number;
  vaDeducts?: 'yes' | 'no';
  hasAward?: 'yes' | 'no';
  awardTiers?: ServiceAwardTier[];
  shift?: ShiftAnswer;
  dailyBreak?: string;
  monthlyHours?: string;
  monthlyHoursOther?: number;
  overtime?: string;
  overtimeOther?: number;
  portoHoursImportTime?: string;
  portoLaudoGraceHours?: string;
  portoWarning?: 'yes' | 'no';
  /** '' when skipped. */
  portoAlertPhone?: string;
  /** '' when skipped. */
  notes?: string;
};

export type SetupQuestionId = keyof SetupAnswers;

export type QuestionKind = 'single' | 'multi' | 'money' | 'percent' | 'number' | 'days' | 'time' | 'shift' | 'tiers' | 'text' | 'phone' | 'commission-ai';

export type SetupOption = { value: string; label: string; hint?: string };

export type SetupQuestion = {
  id: SetupQuestionId;
  section: SetupSection;
  kind: QuestionKind;
  /** Short name in the summary. */
  label: string;
  /** What the assistant asks (may depend on earlier answers). */
  prompt: (answers: SetupAnswers) => string;
  /** The explanation behind the "?". */
  help?: string;
  options?: SetupOption[];
  /** A multi choice that also takes the company's own items. */
  allowCustom?: boolean;
  /** Can be skipped: the answer is stored as '' (text, phone). */
  optional?: boolean;
  min?: number;
  max?: number;
  /** Unit after a number ("dias", "h"). */
  unit?: string;
  placeholder?: string;
  visible?: (answers: SetupAnswers, context: SetupContext) => boolean;
};

const YES_NO: SetupOption[] = [
  { value: 'yes', label: 'Sim' },
  { value: 'no', label: 'Não' },
];

const VOUCHER_OPTIONS: SetupOption[] = [
  { value: 'no', label: 'Não pagamos' },
  { value: 'card', label: 'Sim, no cartão' },
  { value: 'cash', label: 'Sim, em dinheiro' },
];

export const COMMISSION_MODE_OPTIONS: Array<SetupOption & { value: SetupCommissionMode }> = [
  { value: 'excess', label: 'Sobre o excedente', hint: 'Paga o que passa do fixo' },
  { value: 'percentage', label: 'Percentual da produção', hint: '% do valor das OS' },
  { value: 'per_service', label: 'Valor fixo por OS', hint: 'R$ por serviço feito' },
  { value: 'per_hour', label: 'Valor por hora', hint: 'R$ por hora trabalhada' },
  { value: 'per_day', label: 'Diária', hint: 'R$ por dia trabalhado' },
  { value: 'none', label: 'Sem comissão', hint: 'Só salário e extras' },
  { value: 'other', label: 'É de outro jeito', hint: 'Eu explico' },
];

const RATE_UNIT: Partial<Record<SetupCommissionMode, string>> = {
  per_service: 'por OS',
  per_hour: 'por hora',
  per_day: 'por dia',
};

const paysVoucher = (value: SetupAnswers['vr']) => value === 'card' || value === 'cash';
const usesPorto = (answers: SetupAnswers, context: SetupContext) => Boolean(answers.osSources?.includes('porto')) && hasFeature(context, 'porto');

export const SETUP_QUESTIONS: SetupQuestion[] = [
  // Operation: what the company does. Stored for the team (the OS types and the size are not settings).
  {
    id: 'osSources',
    section: 'operation',
    kind: 'multi',
    label: 'Origem das OS',
    prompt: () => 'De onde vêm as suas ordens de serviço?',
    help: 'Pode marcar mais de uma. Se vierem do Portal do Prestador da Porto Seguro, o robô do sistema busca as horas e a escala sozinho.',
    options: [
      { value: 'porto', label: 'Porto Seguro (Portal do Prestador)' },
      { value: 'insurers', label: 'Outras seguradoras ou assistências' },
      { value: 'own', label: 'Clientes próprios' },
    ],
  },
  {
    id: 'specialties',
    section: 'operation',
    kind: 'multi',
    label: 'Tipos de serviço',
    prompt: () => 'Quais tipos de serviço vocês atendem?',
    help: 'É a "especialidade" de cada OS. Marque os que vocês fazem e acrescente os que faltarem.',
    allowCustom: true,
    options: [
      { value: 'Hidráulica', label: 'Hidráulica' },
      { value: 'Elétrica', label: 'Elétrica' },
      { value: 'Desentupimento', label: 'Desentupimento' },
      { value: 'Chaveiro', label: 'Chaveiro' },
      { value: 'Vidraçaria', label: 'Vidraçaria' },
      { value: 'Instalações e fixação', label: 'Instalações e fixação' },
      { value: 'Eletrodomésticos', label: 'Eletrodomésticos' },
      { value: 'Ar-condicionado', label: 'Ar-condicionado' },
      { value: 'Pequenos reparos', label: 'Pequenos reparos' },
    ],
  },
  {
    id: 'teamSize',
    section: 'operation',
    kind: 'single',
    label: 'Técnicos',
    prompt: () => 'Quantos técnicos trabalham com vocês hoje?',
    options: [
      { value: '1-5', label: 'Até 5' },
      { value: '6-15', label: '6 a 15' },
      { value: '16-30', label: '16 a 30' },
      { value: '30+', label: 'Mais de 30' },
    ],
  },

  // Payment calendar.
  {
    id: 'payFrequency',
    section: 'payment',
    kind: 'single',
    label: 'Frequência',
    prompt: () => 'Com que frequência os técnicos recebem?',
    help: 'Quinzenal separa as OS em Q1 (até o dia 15) e Q2 (depois). Mensal mostra só o mês. Em "Outros dias" você escolhe os dias que cortam o mês.',
    options: [
      { value: 'monthly', label: 'Uma vez por mês' },
      { value: 'fortnightly', label: 'Quinzenal' },
      { value: 'custom', label: 'Em outros dias' },
    ],
  },
  {
    id: 'cutDays',
    section: 'payment',
    kind: 'days',
    label: 'Dias de corte',
    prompt: () => 'Em quais dias o mês é cortado?',
    help: 'Exemplo: com 10 e 20, o mês vira três períodos: 1 a 10, 11 a 20 e 21 ao fim do mês. Dias de 1 a 27.',
    placeholder: '10, 20',
    visible: (answers) => answers.payFrequency === 'custom',
  },
  {
    id: 'monthClosing',
    section: 'payment',
    kind: 'single',
    label: 'Fechamento do mês',
    prompt: () => 'O mês de pagamento fecha no último dia do mês?',
    help: 'Algumas empresas fecham num dia fixo: com o dia 25, o mês de novembro vai de 26/10 a 25/11. OS, horas e folha seguem esse fechamento.',
    options: [
      { value: 'last', label: 'Sim, no último dia' },
      { value: 'other', label: 'Não, em outro dia' },
    ],
  },
  {
    id: 'monthClosingDay',
    section: 'payment',
    kind: 'number',
    label: 'Dia do fechamento',
    prompt: () => 'Em que dia o mês fecha?',
    min: 1,
    max: MAX_CLOSING_DAY,
    placeholder: '25',
    visible: (answers) => answers.monthClosing === 'other',
  },
  {
    id: 'competenceSource',
    section: 'payment',
    kind: 'single',
    label: 'Mês de cada OS',
    prompt: () => 'Quando vocês importam uma planilha de OS, cada OS conta em qual mês?',
    help: 'No mês da planilha: a planilha inteira entra no mês que você escolher ao importar. Pela data: cada OS vai para o mês em que o serviço foi feito, mesmo que a planilha misture meses.',
    options: [
      { value: 'batch', label: 'No mês da planilha' },
      { value: 'service_date', label: 'No mês da data do serviço' },
    ],
  },
  {
    id: 'settlePrevious',
    section: 'payment',
    kind: 'single',
    label: 'Acerto do mês anterior',
    prompt: () => 'Nos primeiros dias do mês vocês ainda fecham o pagamento do mês anterior?',
    help: 'Se sim, até o dia escolhido as telas abrem no mês anterior, que é o que vocês ainda estão pagando.',
    options: YES_NO,
  },
  {
    id: 'settleDay',
    section: 'payment',
    kind: 'number',
    label: 'Acerto até o dia',
    prompt: () => 'Até que dia do mês?',
    min: 1,
    max: 28,
    placeholder: '5',
    visible: (answers) => answers.settlePrevious === 'yes',
  },

  // How the technician is paid.
  {
    id: 'hasBaseSalary',
    section: 'payment',
    kind: 'single',
    label: 'Salário fixo',
    prompt: () => 'Os técnicos têm salário fixo?',
    options: YES_NO,
  },
  {
    id: 'baseSalary',
    section: 'payment',
    kind: 'money',
    label: 'Salário base',
    prompt: () => 'Qual é o salário base padrão?',
    help: 'Vale para quem não tiver um valor próprio no cadastro do técnico. Cada técnico pode ter o seu.',
    visible: (answers) => answers.hasBaseSalary === 'yes',
  },
  {
    id: 'commissionMode',
    section: 'payment',
    kind: 'single',
    label: 'Comissão',
    prompt: () => 'Como vocês calculam a comissão?',
    help: 'Toque no "?" de cada opção para ver um exemplo com números. Se for diferente de todas, escolha "É de outro jeito".',
    options: COMMISSION_MODE_OPTIONS,
  },
  {
    id: 'commissionPercentage',
    section: 'payment',
    kind: 'percent',
    label: 'Percentual',
    prompt: () => 'Qual percentual sobre o total das OS?',
    help: 'O padrão da empresa. Cada técnico pode ter o seu no cadastro.',
    min: 0,
    max: 100,
    visible: (answers) => answers.commissionMode === 'excess' || answers.commissionMode === 'percentage',
  },
  {
    id: 'commissionRate',
    section: 'payment',
    kind: 'money',
    label: 'Valor da comissão',
    prompt: (answers) => `Quanto o técnico recebe ${RATE_UNIT[answers.commissionMode ?? 'per_service'] ?? 'por OS'}?`,
    help: 'O padrão da empresa. Cada técnico pode ter o seu no cadastro.',
    visible: (answers) => answers.commissionMode === 'per_service' || answers.commissionMode === 'per_hour' || answers.commissionMode === 'per_day',
  },
  {
    id: 'commissionOther',
    section: 'payment',
    kind: 'text',
    label: 'Como é a comissão',
    prompt: () => 'Conte como vocês calculam, de preferência com um exemplo de um técnico.',
    help: 'Em seguida, a IA faz algumas perguntas para não ficar nada de fora e monta o cálculo. Você confere com um exemplo antes de aplicar.',
    placeholder: 'Ex.: 30% das OS acima de R$ 8.000, mais R$ 10 por OS de desentupimento…',
    visible: (answers) => answers.commissionMode === 'other',
  },
  {
    id: 'commissionAi',
    section: 'payment',
    kind: 'commission-ai',
    label: 'Cálculo da comissão',
    prompt: () => 'Vou fazer algumas perguntas para montar esse cálculo no sistema.',
    help: 'A IA pergunta o que faltar e monta as etapas do modo Personalizado. O sistema calcula um exemplo para você conferir. O que ele não souber calcular fica com a equipe NextRotta.',
    optional: true,
    visible: (answers) => answers.commissionMode === 'other' && Boolean(answers.commissionOther),
  },
  {
    id: 'vr',
    section: 'payment',
    kind: 'single',
    label: 'Vale-refeição',
    prompt: () => 'Vocês pagam vale-refeição (VR)?',
    options: VOUCHER_OPTIONS,
  },
  {
    id: 'vrAllowance',
    section: 'payment',
    kind: 'money',
    label: 'Valor do VR',
    prompt: () => 'Qual o valor do VR no mês?',
    visible: (answers) => paysVoucher(answers.vr),
  },
  {
    id: 'vrDeducts',
    section: 'payment',
    kind: 'single',
    label: 'VR abate da comissão',
    prompt: () => 'O VR é descontado da comissão?',
    help: 'Na comissão sobre o excedente, o fixo do técnico é o salário mais os vales que abatem. Exemplo: 30% de R$ 10.000 = R$ 3.000; menos salário R$ 2.000 e VR R$ 500 = R$ 500 de comissão.',
    options: YES_NO,
    visible: (answers) => paysVoucher(answers.vr) && answers.commissionMode === 'excess',
  },
  {
    id: 'va',
    section: 'payment',
    kind: 'single',
    label: 'Vale-alimentação',
    prompt: () => 'E vale-alimentação (VA)?',
    options: VOUCHER_OPTIONS,
  },
  {
    id: 'vaAllowance',
    section: 'payment',
    kind: 'money',
    label: 'Valor do VA',
    prompt: () => 'Qual o valor do VA no mês?',
    visible: (answers) => paysVoucher(answers.va),
  },
  {
    id: 'vaDeducts',
    section: 'payment',
    kind: 'single',
    label: 'VA abate da comissão',
    prompt: () => 'O VA é descontado da comissão?',
    help: 'Igual ao VR: se abate, ele entra no fixo que é descontado antes da comissão.',
    options: YES_NO,
    visible: (answers) => paysVoucher(answers.va) && answers.commissionMode === 'excess',
  },
  {
    id: 'hasAward',
    section: 'payment',
    kind: 'single',
    label: 'Prêmio por produção',
    prompt: () => 'Vocês pagam prêmio por quantidade de OS no mês?',
    help: 'Exemplo: 40 OS no mês = R$ 200; 60 OS = R$ 400. O técnico recebe o valor da maior faixa que atingir, e as faixas viram as metas dele.',
    options: YES_NO,
  },
  {
    id: 'awardTiers',
    section: 'payment',
    kind: 'tiers',
    label: 'Faixas de prêmio',
    prompt: () => 'Quais são as faixas?',
    visible: (answers) => answers.hasAward === 'yes',
  },

  // Workday.
  {
    id: 'shift',
    section: 'hours',
    kind: 'shift',
    label: 'Expediente',
    prompt: () => 'Qual o horário padrão do expediente?',
    help: 'Usado nas escalas novas e no fim do expediente. Cada escala pode ter o seu horário.',
  },
  {
    id: 'dailyBreak',
    section: 'hours',
    kind: 'single',
    label: 'Intervalo',
    prompt: () => 'Quanto tempo de intervalo por dia?',
    help: 'Esse tempo é descontado das horas de cada dia trabalhado.',
    options: [
      { value: '0', label: 'Sem intervalo' },
      { value: '30', label: '30 min' },
      { value: '60', label: '1 hora' },
      { value: '90', label: '1h30' },
      { value: '120', label: '2 horas' },
    ],
  },
  {
    id: 'monthlyHours',
    section: 'hours',
    kind: 'single',
    label: 'Jornada mensal',
    prompt: () => 'Qual a jornada do mês?',
    help: 'É a meta do banco de horas e a base da hora extra: o que passar disso é hora extra.',
    options: [
      { value: '220', label: '220 h', hint: '44 h por semana' },
      { value: '200', label: '200 h', hint: '40 h por semana' },
      { value: '180', label: '180 h', hint: '36 h por semana' },
      { value: 'other', label: 'Outra' },
    ],
  },
  {
    id: 'monthlyHoursOther',
    section: 'hours',
    kind: 'number',
    label: 'Horas no mês',
    prompt: () => 'Quantas horas no mês?',
    min: 1,
    max: 744,
    unit: 'h',
    visible: (answers) => answers.monthlyHours === 'other',
  },
  {
    id: 'overtime',
    section: 'hours',
    kind: 'single',
    label: 'Hora extra',
    prompt: () => 'Quanto a hora extra paga a mais?',
    help: 'Hora extra = horas acima da jornada × (salário ÷ jornada) × o adicional. Exemplo com 50%: a hora de R$ 10 vira R$ 15.',
    options: [
      { value: '50', label: '50%' },
      { value: '100', label: '100%' },
      { value: '0', label: 'Sem adicional', hint: 'Paga a hora normal' },
      { value: 'other', label: 'Outro' },
    ],
  },
  {
    id: 'overtimeOther',
    section: 'hours',
    kind: 'percent',
    label: 'Adicional',
    prompt: () => 'Qual o adicional da hora extra?',
    min: 0,
    max: 400,
    visible: (answers) => answers.overtime === 'other',
  },

  // Porto robot: only for a company that works for the Porto and has the module.
  {
    id: 'portoHoursImportTime',
    section: 'porto',
    kind: 'time',
    label: 'Horário do robô',
    prompt: () => 'A que horas o robô deve buscar as horas do dia no Portal?',
    help: 'Horário de Brasília. Depois do fim do expediente, para pegar o dia inteiro.',
    visible: usesPorto,
  },
  {
    id: 'portoLaudoGraceHours',
    section: 'porto',
    kind: 'single',
    label: 'Prazo do laudo',
    prompt: () => 'Quanto tempo o técnico tem para preencher o laudo depois de concluir o serviço?',
    help: 'Dentro do prazo o dia fica como "laudo pendente" e é recalculado; vencido o prazo sem laudo, vira advertência.',
    options: [
      { value: '2', label: '2 horas' },
      { value: '6', label: '6 horas' },
      { value: '12', label: '12 horas' },
      { value: '24', label: '24 horas' },
    ],
    visible: usesPorto,
  },
  {
    id: 'portoWarning',
    section: 'porto',
    kind: 'single',
    label: 'Advertência do laudo',
    prompt: () => 'Registrar advertência quando o laudo não for preenchido no prazo?',
    help: 'A advertência fica anotada no dia do técnico, com o código do serviço.',
    options: YES_NO,
    visible: usesPorto,
  },
  {
    id: 'portoAlertPhone',
    section: 'porto',
    kind: 'phone',
    label: 'WhatsApp de alertas',
    prompt: () => 'Qual WhatsApp avisamos se o robô falhar?',
    help: 'Uma mensagem curta quando a importação automática não der certo. Pode pular e definir depois.',
    optional: true,
    placeholder: '(21) 99999-9999',
    visible: usesPorto,
  },

  {
    id: 'notes',
    section: 'finish',
    kind: 'text',
    label: 'Observações',
    prompt: () => 'Tem mais alguma coisa sobre como vocês trabalham que a gente deva saber?',
    optional: true,
    placeholder: 'Escreva aqui ou pule',
  },
];

const QUESTION_BY_ID = new Map(SETUP_QUESTIONS.map((question) => [question.id, question]));

export function getSetupQuestion(id: SetupQuestionId): SetupQuestion | undefined {
  return QUESTION_BY_ID.get(id);
}

export function visibleQuestions(answers: SetupAnswers, context: SetupContext): SetupQuestion[] {
  return SETUP_QUESTIONS.filter((question) => !question.visible || question.visible(answers, context));
}

export const isAnswered = (answers: SetupAnswers, id: SetupQuestionId) => answers[id] !== undefined;

/** The first question still waiting for an answer, or null when everything that applies was answered. */
export function nextQuestion(answers: SetupAnswers, context: SetupContext): SetupQuestion | null {
  return visibleQuestions(answers, context).find((question) => !isAnswered(answers, question.id)) ?? null;
}

/** The sections that have at least one question for this company (Porto only when it applies). */
export function activeSections(answers: SetupAnswers, context: SetupContext): SetupSection[] {
  const present = new Set(visibleQuestions(answers, context).map((question) => question.section));
  return SETUP_SECTIONS.map((section) => section.key).filter((key) => present.has(key));
}

/** How far it went: answered ÷ questions that apply now. */
export function setupProgress(answers: SetupAnswers, context: SetupContext): number {
  const questions = visibleQuestions(answers, context);
  if (!questions.length) return 1;
  return questions.filter((question) => isAnswered(answers, question.id)).length / questions.length;
}

// ---------------------------------------------------------------------------------------------------------------------
// Checking and showing one answer.

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const MAX_TEXT = 2000;
const MAX_ITEMS = 40;

function asNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Number(value.trim().replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

/** Turns what the screen sends into the stored shape (numbers as numbers, trimmed text), or undefined when unusable. */
export function coerceAnswer(question: SetupQuestion, value: unknown): unknown {
  switch (question.kind) {
    case 'single':
      return typeof value === 'string' ? value : undefined;
    case 'multi':
      return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean))] : undefined;
    case 'money':
    case 'percent':
    case 'number': {
      const number = asNumber(value);
      return number === null ? undefined : number;
    }
    case 'days': {
      const items = Array.isArray(value) ? value.map((item) => asNumber(item)) : typeof value === 'string' ? value.split(/[^\d]+/).filter(Boolean).map(Number) : null;
      return items ? items.filter((item): item is number => item !== null).sort((a, b) => a - b) : undefined;
    }
    case 'time':
      return typeof value === 'string' ? value.trim() : undefined;
    case 'shift': {
      if (!value || typeof value !== 'object') return undefined;
      const record = value as Record<string, unknown>;
      return { start: String(record.start ?? '').trim(), end: String(record.end ?? '').trim() };
    }
    case 'tiers': {
      if (!Array.isArray(value)) return undefined;
      return value.map((item) => {
        const record = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
        return { minServices: asNumber(record.minServices) ?? NaN, amount: asNumber(record.amount) ?? NaN };
      });
    }
    case 'text':
    case 'phone':
      return typeof value === 'string' ? value.trim() : undefined;
    case 'commission-ai':
      return coerceCommissionAi(value);
  }
}

const MAX_TRANSCRIPT = 40;

function coerceCommissionAi(value: unknown): CommissionAiAnswer | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const text = (item: unknown, max: number) => (typeof item === 'string' ? item.trim().slice(0, max) : '');
  const transcript = Array.isArray(record.transcript)
    ? record.transcript
        .slice(-MAX_TRANSCRIPT)
        .map((line) => {
          const entry = line && typeof line === 'object' ? (line as Record<string, unknown>) : {};
          return { role: entry.role === 'user' ? ('user' as const) : ('assistant' as const), text: text(entry.text, 1500) };
        })
        .filter((line) => line.text)
    : [];
  if (record.status === 'skipped') return { status: 'skipped', transcript };
  if (record.status !== 'confirmed') return { status: record.status as CommissionAiAnswer['status'] };
  const formula = normalizeCommissionFormula(record.formula);
  return {
    status: 'confirmed',
    ...(formula ? { formula } : {}),
    summary: text(record.summary, 1200),
    unsupported: Array.isArray(record.unsupported) ? record.unsupported.map((item) => text(item, 300)).filter(Boolean).slice(0, 10) : [],
    transcript,
  };
}

/** The message for an answer that cannot be taken, or null. The value is already coerced. */
export function validateAnswer(question: SetupQuestion, value: unknown): string | null {
  switch (question.kind) {
    case 'single':
      return question.options?.some((option) => option.value === value) ? null : 'Escolha uma das opções.';
    case 'multi': {
      const items = value as string[];
      if (!items.length) return 'Marque ao menos uma opção.';
      if (items.length > MAX_ITEMS || items.some((item) => item.length > 80)) return 'Itens demais ou muito longos.';
      return question.allowCustom || items.every((item) => question.options?.some((option) => option.value === item)) ? null : 'Escolha entre as opções.';
    }
    case 'money': {
      const number = value as number;
      return number >= 0 && number <= 10_000_000 ? null : 'Informe um valor válido.';
    }
    case 'percent':
    case 'number': {
      const number = value as number;
      const min = question.min ?? 0;
      const max = question.max ?? Number.MAX_SAFE_INTEGER;
      if (question.kind === 'number' && !Number.isInteger(number)) return 'Use um número inteiro.';
      return number >= min && number <= max ? null : `Informe um número de ${min} a ${max}.`;
    }
    case 'days':
      return normalizeCutDays(value) && (value as number[]).length > 0 ? null : 'Informe dias de 1 a 27, sem repetir, separados por vírgula.';
    case 'time':
      return TIME.test(String(value)) ? null : 'Use o formato HH:MM.';
    case 'shift': {
      const shift = value as ShiftAnswer;
      if (!TIME.test(shift.start) || !TIME.test(shift.end)) return 'Informe o início e o fim no formato HH:MM.';
      return minutesOf(shift.end) > minutesOf(shift.start) ? null : 'O fim do expediente precisa ser depois do início.';
    }
    case 'tiers': {
      const tiers = value as ServiceAwardTier[];
      if (!tiers.length) return 'Informe ao menos uma faixa.';
      if (tiers.length > 20) return 'No máximo 20 faixas.';
      if (tiers.some((tier) => !Number.isInteger(tier.minServices) || !(tier.minServices > 0) || !(tier.amount > 0))) {
        return 'Cada faixa precisa de quantidade de OS e valor maiores que zero.';
      }
      return new Set(tiers.map((tier) => tier.minServices)).size === tiers.length ? null : 'Duas faixas não podem ter a mesma quantidade de OS.';
    }
    case 'text': {
      const text = value as string;
      if (text.length > MAX_TEXT) return `Escreva até ${MAX_TEXT} caracteres.`;
      return text || question.optional ? null : 'Escreva sua resposta.';
    }
    case 'phone': {
      const digits = String(value).replace(/\D/g, '');
      if (!digits) return question.optional ? null : 'Informe o WhatsApp.';
      return digits.length >= 10 && digits.length <= 13 ? null : 'Informe o WhatsApp com DDD.';
    }
    case 'commission-ai': {
      const answer = value as CommissionAiAnswer;
      if (answer.status === 'skipped') return null;
      if (answer.status !== 'confirmed' || !answer.formula) return 'Confirme o cálculo ou continue sem a IA.';
      return validateCommissionFormula(answer.formula).length ? 'O cálculo montado não está completo.' : null;
    }
  }
}

/** Coerces and checks: the value to store, or the message. */
export function readAnswer(question: SetupQuestion, raw: unknown): { value: unknown; error?: undefined } | { error: string; value?: undefined } {
  const value = coerceAnswer(question, raw);
  if (value === undefined) return { error: 'Resposta inválida.' };
  const error = validateAnswer(question, value);
  if (error) return { error };
  if (question.kind === 'tiers') return { value: [...(value as ServiceAwardTier[])].sort((a, b) => a.minServices - b.minServices) };
  return { value };
}

/** Keeps only the known answers that are still valid: what comes from the screen (a draft) or from the database. */
export function sanitizeSetupAnswers(raw: unknown): SetupAnswers {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const answers: Record<string, unknown> = {};
  for (const question of SETUP_QUESTIONS) {
    if (source[question.id] === undefined || source[question.id] === null) continue;
    const read = readAnswer(question, source[question.id]);
    if (read.error === undefined) answers[question.id] = read.value;
  }
  return answers as SetupAnswers;
}

const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: value % 1 ? 2 : 0 });

function formatPhone(value: string): string {
  const digits = value.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (digits.length === 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  if (digits.length === 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return value;
}

/** The answer as the person reads it (their chat bubble and the summary). */
export function formatAnswer(question: SetupQuestion, value: unknown): string {
  if (value === undefined || value === null) return '';
  const optionLabel = (item: string) => question.options?.find((option) => option.value === item)?.label ?? item;
  switch (question.kind) {
    case 'single':
      return optionLabel(String(value));
    case 'multi':
      return (value as string[]).map(optionLabel).join(', ');
    case 'money':
      return money(value as number);
    case 'percent':
      return `${String(value).replace('.', ',')}%`;
    case 'number':
      return question.id === 'monthClosingDay' || question.id === 'settleDay' ? `Dia ${value}` : `${value}${question.unit ? ` ${question.unit}` : ''}`;
    case 'days':
      return (value as number[]).map((day) => `dia ${day}`).join(', ');
    case 'time':
      return String(value);
    case 'shift': {
      const shift = value as ShiftAnswer;
      return `${shift.start} às ${shift.end}`;
    }
    case 'tiers':
      return (value as ServiceAwardTier[]).map((tier) => `${tier.minServices} OS = ${money(tier.amount)}`).join(' · ');
    case 'text':
      return String(value) || 'Pulei';
    case 'phone':
      return value ? formatPhone(String(value)) : 'Pulei';
    case 'commission-ai': {
      const answer = value as CommissionAiAnswer;
      return answer.status === 'confirmed' ? answer.summary || 'Montado com a IA' : 'Sem a IA: a equipe NextRotta monta com você';
    }
  }
}

/**
 * The answers after one of them changes: what depended on the old value goes away. A new description or another
 * commission mode makes the calculation built with the AI outdated.
 */
export function withAnswer(answers: SetupAnswers, id: SetupQuestionId, value: unknown): SetupAnswers {
  const next = { ...answers, [id]: value } as SetupAnswers;
  const changed = JSON.stringify(answers[id]) !== JSON.stringify(value);
  if (changed && (id === 'commissionMode' || id === 'commissionOther')) delete next.commissionAi;
  return next;
}

/** The calculation the company confirmed with the AI, if any. */
export function confirmedCommissionAi(answers: SetupAnswers): CommissionAiAnswer | null {
  const answer = answers.commissionAi;
  return answers.commissionMode === 'other' && answer?.status === 'confirmed' && answer.formula ? answer : null;
}

/** Whether the team has commission work left: no calculation, or parts the system does not calculate. */
export function commissionNeedsTeam(answers: SetupAnswers): boolean {
  if (answers.commissionMode !== 'other') return false;
  const built = confirmedCommissionAi(answers);
  return !built || Boolean(built.unsupported?.length);
}

// ---------------------------------------------------------------------------------------------------------------------
// From the answers to the settings.

/** What an input starts with, from the current settings (so a company created as "Mensal" already sees its values). */
export function suggestedValue(question: SetupQuestion, settings: OrganizationSettings): unknown {
  switch (question.id) {
    case 'baseSalary':
      return settings.baseSalary || undefined;
    case 'commissionPercentage':
      return settings.commissionPercentage;
    case 'commissionRate':
      return settings.commissionRate || undefined;
    case 'vrAllowance':
      return settings.vrAllowance || undefined;
    case 'vaAllowance':
      return settings.vaAllowance || undefined;
    case 'awardTiers':
      return settings.serviceAwardTiers.length ? settings.serviceAwardTiers : undefined;
    case 'shift':
      return { start: settings.defaultShiftStart, end: settings.defaultShiftEnd };
    case 'portoHoursImportTime':
      return settings.portoHoursImportTime;
    case 'portoAlertPhone':
      return settings.portoAlertPhone || undefined;
    case 'cutDays':
      return settings.periodCutDays.length ? settings.periodCutDays.join(', ') : undefined;
    default:
      return undefined;
  }
}

/**
 * The settings after the answers: only what was asked changes, everything else stays as it is. Returns the first
 * question that is missing or the message of the settings check.
 */
export function applySetupAnswers(
  current: OrganizationSettings,
  rawAnswers: SetupAnswers,
  context: SetupContext,
): { settings: OrganizationSettings; error?: undefined; questionId?: undefined } | { error: string; questionId?: SetupQuestionId; settings?: undefined } {
  const answers = sanitizeSetupAnswers(rawAnswers);
  const missing = nextQuestion(answers, context);
  if (missing) return { error: `Falta responder: ${missing.label}.`, questionId: missing.id };

  const next: OrganizationSettings = { ...current };

  next.periodCutDays = answers.payFrequency === 'monthly' ? [] : answers.payFrequency === 'fortnightly' ? [15] : [...(answers.cutDays ?? [])];
  next.monthClosingDay = answers.monthClosing === 'other' ? answers.monthClosingDay ?? 0 : 0;
  next.competenceSource = answers.competenceSource ?? current.competenceSource;
  next.settlePreviousMonthUntilDay = answers.settlePrevious === 'yes' ? answers.settleDay ?? 0 : 0;

  next.baseSalary = answers.hasBaseSalary === 'yes' ? answers.baseSalary ?? 0 : 0;
  const mode = answers.commissionMode ?? 'excess';
  // "Another way": the calculation the company confirmed with the AI; without it, no commission is invented until the
  // team builds it with them.
  const built = confirmedCommissionAi(answers);
  next.commissionMode = mode === 'other' ? (built ? 'custom' : 'none') : mode;
  if (built?.formula) next.commissionFormula = built.formula;
  if (mode === 'excess' || mode === 'percentage') next.commissionPercentage = answers.commissionPercentage ?? current.commissionPercentage;
  if (mode === 'per_service' || mode === 'per_hour' || mode === 'per_day') next.commissionRate = answers.commissionRate ?? current.commissionRate;

  const voucher = (kind: 'vr' | 'va') => {
    const paid = paysVoucher(answers[kind]);
    const allowance = paid ? answers[kind === 'vr' ? 'vrAllowance' : 'vaAllowance'] ?? 0 : 0;
    const deducts = mode === 'excess' && paid ? answers[kind === 'vr' ? 'vrDeducts' : 'vaDeducts'] === 'yes' : current[kind === 'vr' ? 'vrDeductsFromCommission' : 'vaDeductsFromCommission'];
    const payment = paid ? (answers[kind] as 'card' | 'cash') : current[kind === 'vr' ? 'vrPayment' : 'vaPayment'];
    return { allowance, deducts, payment };
  };
  const vr = voucher('vr');
  const va = voucher('va');
  next.vrAllowance = vr.allowance;
  next.vrDeductsFromCommission = vr.deducts;
  next.vrPayment = vr.payment;
  next.vaAllowance = va.allowance;
  next.vaDeductsFromCommission = va.deducts;
  next.vaPayment = va.payment;

  next.serviceAwardTiers = answers.hasAward === 'yes' ? [...(answers.awardTiers ?? [])] : [];

  if (answers.shift) {
    next.defaultShiftStart = answers.shift.start;
    next.defaultShiftEnd = answers.shift.end;
  }
  next.dailyBreakMinutes = Number(answers.dailyBreak ?? current.dailyBreakMinutes);
  next.monthlyHours = answers.monthlyHours === 'other' ? answers.monthlyHoursOther ?? current.monthlyHours : Number(answers.monthlyHours ?? current.monthlyHours);
  // The red line of the hours card keeps its distance from the target (200 of 220 → 182 of 200).
  if (next.monthlyHours !== current.monthlyHours) {
    const share = current.monthlyHours > 0 ? current.monthlyHoursWarningFloor / current.monthlyHours : 200 / 220;
    next.monthlyHoursWarningFloor = Math.min(next.monthlyHours, Math.round(next.monthlyHours * share));
  }
  const overtimePercent = answers.overtime === 'other' ? answers.overtimeOther ?? 50 : Number(answers.overtime ?? 50);
  next.overtimeMultiplier = overtimeMultiplierFromPercent(overtimePercent);

  if (usesPorto(answers, context)) {
    next.portoHoursImportTime = answers.portoHoursImportTime ?? current.portoHoursImportTime;
    next.portoLaudoGraceHours = Number(answers.portoLaudoGraceHours ?? current.portoLaudoGraceHours);
    next.portoWarningEnabled = answers.portoWarning === 'yes';
    next.portoAlertPhone = (answers.portoAlertPhone ?? '').replace(/\D/g, '') ? String(answers.portoAlertPhone) : current.portoAlertPhone;
  }

  const parsed = parseOrganizationSettingsInput(next);
  if (parsed.error !== undefined) return { error: parsed.error };
  return { settings: parsed.settings };
}

/** The summary, section by section, as it is shown before applying and sent to the NextRotta team. */
export function summarizeSetup(rawAnswers: SetupAnswers, context: SetupContext): Array<{ section: SetupSection; label: string; items: Array<{ id: SetupQuestionId; label: string; value: string }> }> {
  const answers = sanitizeSetupAnswers(rawAnswers);
  const questions = visibleQuestions(answers, context).filter((question) => isAnswered(answers, question.id));
  return SETUP_SECTIONS.map((section) => ({
    section: section.key,
    // The last stop of the route is "Revisão"; in the summary it only holds the notes.
    label: section.key === 'finish' ? 'Outros' : section.label,
    items: questions
      .filter((question) => question.section === section.key)
      .map((question) => ({ id: question.id, label: question.label, value: formatAnswer(question, answers[question.id]) })),
  })).filter((group) => group.items.length > 0);
}

/** What the team still has to do by hand after the company finished. */
export function setupFollowUps(answers: SetupAnswers, context: SetupContext): string[] {
  const items: string[] = [];
  if (answers.commissionMode === 'other') {
    const built = confirmedCommissionAi(answers);
    if (!built) items.push('Montar o cálculo da comissão (a empresa descreveu como é).');
    else {
      items.push('Conferir o cálculo da comissão montado com a IA (Personalizado).');
      for (const item of built.unsupported ?? []) items.push(`Comissão, o sistema não calcula: ${item}`);
    }
  }
  if (answers.osSources?.includes('porto') && !hasFeature(context, 'porto')) items.push('A empresa trabalha para a Porto, mas o plano não tem o robô do Porto.');
  if (usesPorto(answers, context)) items.push('Conectar o login do Portal do Prestador (Config. Porto).');
  if (answers.notes) items.push('Ler as observações da empresa.');
  return items;
}

/** One block of text for the team's notice: the main answers and what is left to do. */
export function setupNoticeBody(answers: SetupAnswers, context: SetupContext): string {
  const lines = summarizeSetup(answers, context).flatMap((group) => group.items.filter((item) => item.value !== 'Pulei').map((item) => `${item.label}: ${item.value}`));
  const followUps = setupFollowUps(answers, context);
  return [...lines, ...(followUps.length ? ['', 'A fazer:', ...followUps.map((item) => `• ${item}`)] : [])].join('\n');
}
