// Run with: node scripts/test-setup-wizard.cjs
// The first configuration of a company (lib/setup-wizard.ts): which questions apply after the earlier answers, how an
// answer is read and checked, and how the finished answers become the company's settings (only what was asked changes).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (mod, filename) => mod._compile(
  ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
  filename,
);
const wizard = require('../lib/setup-wizard.ts');
const { DEFAULT_ORGANIZATION_SETTINGS } = require('../lib/organization-settings.ts');

const ALL = { features: null };
const NO_PORTO = { features: ['finance', 'hours'] };
const question = (id) => wizard.getSetupQuestion(id);

/** A company that answers everything: monthly, excess commission, both vouchers, awards, Porto. */
const FULL = {
  osSources: ['porto', 'own'],
  specialties: ['Hidráulica', 'Elétrica', 'Telhados'],
  teamSize: '6-15',
  payFrequency: 'monthly',
  monthClosing: 'other',
  monthClosingDay: 25,
  competenceSource: 'service_date',
  settlePrevious: 'yes',
  settleDay: 5,
  hasBaseSalary: 'yes',
  baseSalary: 2000,
  commissionMode: 'excess',
  commissionPercentage: 30,
  vr: 'card',
  vrAllowance: 500,
  vrDeducts: 'yes',
  va: 'cash',
  vaAllowance: 300,
  vaDeducts: 'no',
  hasAward: 'yes',
  awardTiers: [{ minServices: 60, amount: 400 }, { minServices: 40, amount: 200 }],
  shift: { start: '07:30', end: '17:30' },
  dailyBreak: '60',
  monthlyHours: '200',
  overtime: '100',
  portoHoursImportTime: '22:30',
  portoLaudoGraceHours: '12',
  portoWarning: 'no',
  portoAlertPhone: '(21) 98888-7777',
  notes: '',
};

test('the first question is where the OS come from, and nothing is complete at the start', () => {
  assert.equal(wizard.nextQuestion({}, ALL).id, 'osSources');
  assert.equal(wizard.setupProgress({}, ALL), 0);
});

test('follow-up questions only appear after the answer that needs them', () => {
  const ids = (answers, context = ALL) => wizard.visibleQuestions(answers, context).map((item) => item.id);
  assert.ok(!ids({ payFrequency: 'monthly' }).includes('cutDays'));
  assert.ok(ids({ payFrequency: 'custom' }).includes('cutDays'));
  assert.ok(!ids({ commissionMode: 'percentage' }).includes('commissionRate'));
  assert.ok(ids({ commissionMode: 'per_hour' }).includes('commissionRate'));
  assert.ok(ids({ commissionMode: 'other' }).includes('commissionOther'));
  // The voucher only asks whether it deducts in the "excess" mode.
  assert.ok(!ids({ vr: 'card', commissionMode: 'percentage' }).includes('vrDeducts'));
  assert.ok(ids({ vr: 'card', commissionMode: 'excess' }).includes('vrDeducts'));
  assert.ok(!ids({ vr: 'no', commissionMode: 'excess' }).includes('vrAllowance'));
});

test('the Porto questions need both the answer and the module', () => {
  const porto = (answers, context) => wizard.visibleQuestions(answers, context).some((item) => item.section === 'porto');
  assert.equal(porto({ osSources: ['own'] }, ALL), false);
  assert.equal(porto({ osSources: ['porto'] }, ALL), true);
  assert.equal(porto({ osSources: ['porto'] }, NO_PORTO), false);
  assert.deepEqual(wizard.activeSections({ osSources: ['own'] }, ALL), ['operation', 'payment', 'hours', 'finish']);
});

test('answers are read the way people type them', () => {
  assert.equal(wizard.readAnswer(question('baseSalary'), '2.500,50').value, 2500.5);
  assert.equal(wizard.readAnswer(question('baseSalary'), '1800').value, 1800);
  assert.deepEqual(wizard.readAnswer(question('cutDays'), '20, 10').value, [10, 20]);
  assert.deepEqual(wizard.readAnswer(question('awardTiers'), [{ minServices: '60', amount: '400' }, { minServices: 40, amount: 200 }]).value, [
    { minServices: 40, amount: 200 },
    { minServices: 60, amount: 400 },
  ]);
  assert.equal(wizard.readAnswer(question('portoAlertPhone'), '').value, '');
});

test('wrong answers are refused with a message', () => {
  assert.ok(wizard.readAnswer(question('cutDays'), '10, 10').error);
  assert.ok(wizard.readAnswer(question('cutDays'), '30').error);
  assert.ok(wizard.readAnswer(question('monthClosingDay'), 28).error);
  assert.ok(wizard.readAnswer(question('commissionPercentage'), 120).error);
  assert.ok(wizard.readAnswer(question('shift'), { start: '18:00', end: '08:00' }).error);
  assert.ok(wizard.readAnswer(question('awardTiers'), [{ minServices: 40, amount: 0 }]).error);
  assert.ok(wizard.readAnswer(question('awardTiers'), [{ minServices: 40, amount: 1 }, { minServices: 40, amount: 2 }]).error);
  assert.ok(wizard.readAnswer(question('teamSize'), 'muitos').error);
  assert.ok(wizard.readAnswer(question('portoAlertPhone'), '1234').error);
  assert.ok(wizard.readAnswer(question('commissionOther'), '').error);
});

test('a draft keeps only known, valid answers', () => {
  const clean = wizard.sanitizeSetupAnswers({ teamSize: '6-15', baseSalary: -5, hacker: 'x', payFrequency: 'weekly', notes: null });
  assert.deepEqual(clean, { teamSize: '6-15' });
  assert.deepEqual(wizard.sanitizeSetupAnswers('nope'), {});
});

test('the full answers become the settings, and nothing that was not asked changes', () => {
  assert.equal(wizard.nextQuestion(FULL, ALL), null);
  const result = wizard.applySetupAnswers(DEFAULT_ORGANIZATION_SETTINGS, FULL, ALL);
  assert.equal(result.error, undefined);
  const s = result.settings;
  assert.deepEqual(s.periodCutDays, []);
  assert.equal(s.monthClosingDay, 25);
  assert.equal(s.competenceSource, 'service_date');
  assert.equal(s.settlePreviousMonthUntilDay, 5);
  assert.equal(s.baseSalary, 2000);
  assert.equal(s.commissionMode, 'excess');
  assert.equal(s.commissionPercentage, 30);
  assert.equal(s.vrAllowance, 500);
  assert.equal(s.vrDeductsFromCommission, true);
  assert.equal(s.vrPayment, 'card');
  assert.equal(s.vaAllowance, 300);
  assert.equal(s.vaDeductsFromCommission, false);
  assert.equal(s.vaPayment, 'cash');
  assert.deepEqual(s.serviceAwardTiers, [{ minServices: 40, amount: 200 }, { minServices: 60, amount: 400 }]);
  assert.equal(s.defaultShiftStart, '07:30');
  assert.equal(s.defaultShiftEnd, '17:30');
  assert.equal(s.dailyBreakMinutes, 60);
  assert.equal(s.monthlyHours, 200);
  assert.equal(s.monthlyHoursWarningFloor, 182);
  assert.equal(s.overtimeMultiplier, 2);
  assert.equal(s.portoHoursImportTime, '22:30');
  assert.equal(s.portoLaudoGraceHours, 12);
  assert.equal(s.portoWarningEnabled, false);
  assert.equal(s.portoAlertPhone, '(21) 98888-7777');
  // Not asked: kept.
  assert.equal(s.portoScheduleImportTime, DEFAULT_ORGANIZATION_SETTINGS.portoScheduleImportTime);
  assert.deepEqual(s.financeCategories, DEFAULT_ORGANIZATION_SETTINGS.financeCategories);
  assert.equal(s.commissionRate, DEFAULT_ORGANIZATION_SETTINGS.commissionRate);
});

test('fortnightly, custom cuts and the rate modes', () => {
  const base = { ...FULL, osSources: ['own'] };
  assert.deepEqual(wizard.applySetupAnswers(DEFAULT_ORGANIZATION_SETTINGS, { ...base, payFrequency: 'fortnightly' }, ALL).settings.periodCutDays, [15]);
  assert.deepEqual(wizard.applySetupAnswers(DEFAULT_ORGANIZATION_SETTINGS, { ...base, payFrequency: 'custom', cutDays: [10, 20] }, ALL).settings.periodCutDays, [10, 20]);
  const perService = wizard.applySetupAnswers(DEFAULT_ORGANIZATION_SETTINGS, { ...base, commissionMode: 'per_service', commissionRate: 30 }, ALL).settings;
  assert.equal(perService.commissionMode, 'per_service');
  assert.equal(perService.commissionRate, 30);
  // Out of the excess mode the "deducts" answers are not asked: the stored choice stays.
  assert.equal(perService.vaDeductsFromCommission, DEFAULT_ORGANIZATION_SETTINGS.vaDeductsFromCommission);
});

test('no vouchers, no salary, no awards: all zero', () => {
  const s = wizard.applySetupAnswers(
    { ...DEFAULT_ORGANIZATION_SETTINGS, baseSalary: 1500, vrAllowance: 400, serviceAwardTiers: [{ minServices: 10, amount: 50 }] },
    { ...FULL, osSources: ['own'], hasBaseSalary: 'no', vr: 'no', va: 'no', hasAward: 'no', overtime: '0' },
    ALL,
  ).settings;
  assert.equal(s.baseSalary, 0);
  assert.equal(s.vrAllowance, 0);
  assert.equal(s.vaAllowance, 0);
  assert.deepEqual(s.serviceAwardTiers, []);
  assert.equal(s.overtimeMultiplier, 1);
});

test('"another way" of commission invents nothing and is left for the team', () => {
  const answers = { ...FULL, commissionMode: 'other', commissionOther: '30% acima de 8 mil', commissionAi: { status: 'skipped' } };
  const s = wizard.applySetupAnswers(DEFAULT_ORGANIZATION_SETTINGS, answers, ALL).settings;
  assert.equal(s.commissionMode, 'none');
  assert.ok(wizard.setupFollowUps(answers, ALL).some((item) => item.includes('comissão')));
});

test('the Porto answers are ignored when the plan has no Porto, and the team is told', () => {
  const s = wizard.applySetupAnswers(DEFAULT_ORGANIZATION_SETTINGS, FULL, NO_PORTO).settings;
  assert.equal(s.portoHoursImportTime, DEFAULT_ORGANIZATION_SETTINGS.portoHoursImportTime);
  assert.equal(s.portoWarningEnabled, DEFAULT_ORGANIZATION_SETTINGS.portoWarningEnabled);
  assert.ok(wizard.setupFollowUps(FULL, NO_PORTO).some((item) => item.includes('plano não tem')));
});

test('a skipped alert phone keeps the one already set', () => {
  const s = wizard.applySetupAnswers({ ...DEFAULT_ORGANIZATION_SETTINGS, portoAlertPhone: '21999990000' }, { ...FULL, portoAlertPhone: '' }, ALL).settings;
  assert.equal(s.portoAlertPhone, '21999990000');
});

test('applying with a question left refuses and points to it', () => {
  const { shift, ...partial } = FULL;
  const result = wizard.applySetupAnswers(DEFAULT_ORGANIZATION_SETTINGS, partial, ALL);
  assert.equal(result.questionId, 'shift');
  assert.match(result.error, /Expediente/);
});

test('the summary and the team notice read like the answers', () => {
  const groups = wizard.summarizeSetup(FULL, ALL);
  assert.deepEqual(groups.map((group) => group.section), ['operation', 'payment', 'hours', 'porto', 'finish']);
  const body = wizard.setupNoticeBody(FULL, ALL);
  assert.match(body, /Tipos de serviço: Hidráulica, Elétrica, Telhados/);
  assert.match(body, /Comissão: Sobre o excedente/);
  assert.match(body, /Salário base: R\$\s?2\.000/);
  assert.match(body, /Faixas de prêmio: 40 OS = R\$\s?200 · 60 OS = R\$\s?400/);
  assert.match(body, /Conectar o login do Portal/);
});
