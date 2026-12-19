// Run with: node scripts/test-organization-link.cjs
// The organization's system link (lib/organization-link.ts): a street address typed (or autofilled) in its place is caught.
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
const { looksLikeStreetAddress, slugFromName } = require('../lib/organization-link.ts');

test('a street with a number is an address', () => {
  for (const slug of ['ruagomesleal440', 'rua-gomes-leal-440', 'av-brasil-1200', 'avenidapaulista1000', 'rua10', 'travessa-3', 'estrada-velha-km-5', 'praca-xv-12']) {
    assert.equal(looksLikeStreetAddress(slug), true, slug);
  }
});

test('company names are not addresses', () => {
  for (const slug of ['cadulima', 'cadu-lima', 'ruas-climatizacao', 'avante', 'essencialcentro', 'clima-10', 'rua', 'tec-rua-2', 'esquadria']) {
    assert.equal(looksLikeStreetAddress(slug), false, slug);
  }
});

test('a name that starts like a street and has a number is a known false positive (the screens only warn)', () => {
  assert.equal(looksLikeStreetAddress('avante2'), true);
});

test('slugFromName turns a name into a link', () => {
  assert.equal(slugFromName('Cadu Lima Manutenção'), 'cadu-lima-manutencao');
  assert.equal(slugFromName('  --Ar & Clima--  '), 'ar-clima');
  assert.equal(slugFromName('a'.repeat(70)).length, 63);
});
