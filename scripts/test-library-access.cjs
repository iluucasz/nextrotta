// Run with: node scripts/test-library-access.cjs
// Who sees what in the Biblioteca (lib/library/access.ts): folders pass their access down, a technician only gets what
// is theirs or the whole team's, and what they may open is never hidden behind a folder they may not.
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
const lib = require('../lib/library/access.ts');
const { libraryColor, LIBRARY_COLORS } = require('../lib/library/palette.ts');

const A = 'tech-a';
const B = 'tech-b';
const folder = (id, parentId, audience = 'Pasta', sharedWith = []) => ({ id, parentId, name: id, color: 'violet', audience, sharedWith, createdBy: null, createdAt: '', updatedAt: '' });
const file = (id, folderId, audience = 'Pasta', sharedWith = []) => ({ id, title: id, category: 'RH', folderId, audience, sharedWith, type: 'PDF', size: 1, createdAt: '', updatedAt: '', uploadedBy: null, url: '' });

const asA = { role: 'technician', technicianId: A };
const asB = { role: 'technician', technicianId: B };
const ids = (items) => items.map((item) => item.id).sort();

test('the older words still map to the same audiences (rows written before the folders)', () => {
  assert.equal(lib.normalizeAudience('Global'), 'Global');
  assert.equal(lib.normalizeAudience('Individual'), 'Individual');
  assert.equal(lib.normalizeAudience('Administrativo'), 'Administrativo');
  assert.equal(lib.normalizeAudience('técnico'), 'Individual');
  assert.equal(lib.normalizeAudience('Pasta'), 'Pasta');
  assert.equal(lib.normalizeAudience(''), 'Global');
});

test('existing documents keep exactly who sees them', () => {
  const files = [file('global', null, 'Global'), file('mine', null, 'Individual', [A]), file('theirs', null, 'Individual', [B]), file('admin', null, 'Administrativo')];
  assert.deepEqual(ids(lib.viewFor(asA, [], files).files), ['global', 'mine']);
  assert.deepEqual(ids(lib.viewFor(asB, [], files).files), ['global', 'theirs']);
  assert.equal(lib.viewFor({ role: 'admin' }, [], files).files.length, 4);
});

test('"igual à pasta" follows the folder, through several levels', () => {
  const folders = [folder('rh', null, 'Individual', [A]), folder('holerites', 'rh'), folder('2026', 'holerites')];
  const map = lib.folderMap(folders);
  const access = lib.resolveAccess(file('x', '2026'), '2026', map);
  assert.equal(access.audience, 'Individual');
  assert.deepEqual(access.sharedWith, [A]);
  assert.equal(access.inheritedFrom, 'rh');
  assert.deepEqual(ids(lib.viewFor(asA, folders, [file('x', '2026')]).files), ['x']);
  assert.deepEqual(lib.viewFor(asB, folders, [file('x', '2026')]).files, []);
  assert.deepEqual(lib.viewFor(asB, folders, []).folders, [], 'B does not even see the folders');
});

test('at the top level "igual à pasta" is the whole team', () => {
  assert.equal(lib.resolveAccess(file('x', null), null, new Map()).audience, 'Global');
});

test('a folder that is gone makes the item admins-only, never wider', () => {
  const access = lib.resolveAccess(file('x', 'missing'), 'missing', new Map());
  assert.equal(access.audience, 'Administrativo');
  assert.deepEqual(lib.viewFor(asA, [], [file('x', 'missing')]).files, []);
});

test('a file set on its own overrides the folder, both ways', () => {
  const folders = [folder('admin', null, 'Administrativo'), folder('team', null, 'Global')];
  const files = [file('open', 'admin', 'Individual', [A]), file('closed', 'team', 'Administrativo')];
  const view = lib.viewFor(asA, folders, files);
  assert.deepEqual(ids(view.files), ['open']);
  assert.equal(view.files[0].folderId, null, 'shown at the top, since A cannot open the admin folder');
  assert.deepEqual(ids(view.folders), ['team']);
});

test('a visible file inside a hidden folder lands in the nearest visible folder above', () => {
  const folders = [folder('team', null, 'Global'), folder('private', 'team', 'Individual', [B]), folder('deep', 'private')];
  const files = [file('for-a', 'deep', 'Individual', [A])];
  const view = lib.viewFor(asA, folders, files);
  assert.deepEqual(ids(view.folders), ['team']);
  assert.equal(view.files[0].folderId, 'team');
});

test('a folder shared with several technicians reaches each of them', () => {
  const folders = [folder('crew', null, 'Individual', [A, B])];
  assert.deepEqual(ids(lib.viewFor(asA, folders, []).folders), ['crew']);
  assert.deepEqual(ids(lib.viewFor(asB, folders, []).folders), ['crew']);
  assert.deepEqual(lib.viewFor({ role: 'technician', technicianId: 'c' }, folders, []).folders, []);
});

test('a technician without id sees nothing individual', () => {
  assert.deepEqual(lib.viewFor({ role: 'technician', technicianId: '' }, [], [file('x', null, 'Individual', [''])]).files.length, 0);
});

test('breadcrumb, descendants and moves that would make a loop', () => {
  const folders = [folder('a', null), folder('b', 'a'), folder('c', 'b'), folder('d', null)];
  assert.deepEqual(lib.folderPath('c', lib.folderMap(folders)).map((f) => f.id), ['a', 'b', 'c']);
  assert.deepEqual([...lib.descendantFolderIds('a', folders)].sort(), ['b', 'c']);
  assert.equal(lib.canMoveFolder('a', 'c', folders), false);
  assert.equal(lib.canMoveFolder('a', 'a', folders), false);
  assert.equal(lib.canMoveFolder('c', 'd', folders), true);
  assert.equal(lib.canMoveFolder('b', null, folders), true);
});

test('a parent loop in the data never hangs', () => {
  const folders = [folder('x', 'y'), folder('y', 'x')];
  assert.equal(lib.resolveAccess(file('f', 'x'), 'x', lib.folderMap(folders)).audience, 'Administrativo');
  assert.ok(lib.folderPath('x', lib.folderMap(folders)).length <= 2);
});

test('labels of who sees', () => {
  const names = { a: 'Nilson', b: 'Lucas', c: 'Ana', d: 'Rui' };
  const label = (audience, sharedWith) => lib.accessLabel({ audience, sharedWith, inheritedFrom: null }, (id) => names[id]);
  assert.equal(label('Global', []), 'Toda a equipe');
  assert.equal(label('Administrativo', []), 'Só administradores');
  assert.equal(label('Individual', ['a']), 'Nilson');
  assert.equal(label('Individual', ['a', 'b']), 'Nilson e Lucas');
  assert.equal(label('Individual', ['a', 'b', 'c', 'd']), 'Nilson, Lucas e mais 2');
  assert.equal(label('Individual', ['zz']), 'Técnico removido');
});

test('categories: the created ones and the ones in use, counted, without duplicates', () => {
  const merged = lib.mergeCategories([{ name: 'Holerite', color: 'blue' }, { name: 'Vazia', color: 'rose' }], [
    { category: 'HOLERITE' }, { category: 'Holerite' }, { category: 'Vale' }, { category: '' },
  ]);
  assert.deepEqual(merged.map((c) => [c.name, c.count, c.color]), [['Holerite', 2, 'blue'], ['Não classificado', 1, null], ['Vale', 1, null], ['Vazia', 0, 'rose']]);
});

test('an uncolored category keeps the same color every time', () => {
  assert.equal(libraryColor(null, 'DECIMO').key, libraryColor(null, 'DECIMO').key);
  assert.equal(libraryColor('blue', 'x').key, 'blue');
  assert.ok(LIBRARY_COLORS.some((color) => color.key === libraryColor('nope', 'Vale').key));
});

const { guessTechnician } = require('../lib/library/match.ts');
const CREW = [
  { id: 'n', name: 'Nilson Pereira', qra: null },
  { id: 'ls', name: 'Lucas Silva', qra: null },
  { id: 'lt', name: 'Lucas Santos', qra: null },
  { id: 'r', name: 'José Ribeiro', qra: 'ZÉ' },
  { id: 'q', name: 'Marcos Aurélio', qra: 'MK7' },
];

test('"cada arquivo para um técnico": the name on the file finds the technician', () => {
  assert.equal(guessTechnician('NILSON PRIMEIRA PARCELA DÉCIMO TERCEIRO 2026.jpeg', CREW), 'n');
  assert.equal(guessTechnician('NILSON 13o. Adiantamento 26.png', CREW), 'n');
  assert.equal(guessTechnician('LUCAS SILVA PRIMEIRA PARCELA.jpeg', CREW), 'ls', 'the surname breaks the tie');
  assert.equal(guessTechnician('holerite-jose-ribeiro.pdf', CREW), 'r', 'accents do not matter');
  assert.equal(guessTechnician('vale MK7 novembro.pdf', CREW), 'q', 'the QRA counts');
});

test('no guess when nobody matches or two people tie', () => {
  assert.equal(guessTechnician('LUCAS vale.jpeg', CREW), null);
  assert.equal(guessTechnician('manual-da-operacao.pdf', CREW), null);
  assert.equal(guessTechnician('pereira.pdf', CREW), null, 'a surname alone is not enough');
});
