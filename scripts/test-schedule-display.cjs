// Run with: node scripts/test-schedule-display.cjs
// How a schedule day is labeled (lib/schedule-display.ts): a Porto unavailability reads "Justificado", not "Folga".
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
const { getScheduleDisplayLabel, getScheduleObservation, isPortoJustifiedDay, getPortoReason } = require('../lib/schedule-display.ts');

const day = (status, notes) => ({ id: '1', technician_id: 't', date: '2026-12-11', start_time: '00:00', end_time: '00:00', status, notes });

test('a Porto unavailability is justified, unless the Porto says FOLGA', () => {
  for (const reason of ['TREINAMENTO', 'indisponibilidade', 'ATESTADO', 'FOLGADO EM TREINAMENTO']) {
    const entry = day('cancelled', `Importado do Porto: ${reason}`);
    assert.equal(isPortoJustifiedDay(entry), true);
    assert.equal(getScheduleDisplayLabel(entry), 'Justificado');
    assert.equal(getPortoReason(entry), reason.toUpperCase());
  }
});

test('a Porto reason with the word FOLGA stays "Folga"', () => {
  for (const reason of ['FOLGA · FOLGA', 'folga', 'Folga compensatória', 'BANCO DE HORAS - FOLGA']) {
    const entry = day('cancelled', `Importado do Porto: ${reason}`);
    assert.equal(isPortoJustifiedDay(entry), false, reason);
    assert.equal(getScheduleDisplayLabel(entry), 'Folga', reason);
  }
});

test('a day off from the escala itself stays "Folga"; a Porto working day stays "Escalado"', () => {
  assert.equal(getScheduleDisplayLabel(day('cancelled', null)), 'Folga');
  assert.equal(getScheduleDisplayLabel(day('cancelled', 'Dia livre')), 'Folga');
  assert.equal(getScheduleDisplayLabel(day('scheduled', 'Importado do Porto: escala normal')), 'Escalado');
  assert.equal(isPortoJustifiedDay(day('scheduled', 'Importado do Porto: escala normal')), false);
});

test('a manual apontamento wins over the Porto import', () => {
  assert.equal(getScheduleDisplayLabel(day('cancelled', 'Apontamento manual: falta; previsto=08:00-17:00')), 'Faltou');
});

test('a manual "justificado" and a Porto unavailability share one label', () => {
  assert.equal(getScheduleDisplayLabel(day('scheduled', 'Apontamento manual: justificado; previsto=08:00-17:00; obs=ATESTADO')), 'Justificado');
  assert.equal(getScheduleDisplayLabel(day('cancelled', 'Importado do Porto: ATESTADO')), 'Justificado');
});

test('Porto reasons are shown in upper case, old lower-case records included', () => {
  const entry = day('cancelled', 'Importado do Porto: indisponibilidade');
  assert.equal(getPortoReason(entry), 'INDISPONIBILIDADE');
  assert.equal(getScheduleObservation(entry), 'Importado do Porto: INDISPONIBILIDADE');
  assert.equal(getScheduleObservation(day('cancelled', 'Dia combinado')), 'Dia combinado');
});
