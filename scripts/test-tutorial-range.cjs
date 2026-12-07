// Run with: node scripts/test-tutorial-range.cjs
// The byte range asked of the Blob store for a tutorial video (lib/tutorial-files.ts): never more than one piece.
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
const { tutorialRange, TUTORIAL_CHUNK_BYTES: C, TUTORIAL_FILES } = require('../lib/tutorial-files.ts');

test('no header or a broken one starts from the beginning, one piece', () => {
  assert.equal(tutorialRange(null), `bytes=0-${C - 1}`);
  assert.equal(tutorialRange('bytes=-'), `bytes=0-${C - 1}`);
  assert.equal(tutorialRange('items=0-10'), `bytes=0-${C - 1}`);
  assert.equal(tutorialRange('bytes=0-10,20-30'), `bytes=0-${C - 1}`);
});

test('an open range is capped at one piece', () => {
  assert.equal(tutorialRange('bytes=0-'), `bytes=0-${C - 1}`);
  assert.equal(tutorialRange('bytes=5000000-'), `bytes=5000000-${5000000 + C - 1}`);
});

test('a closed range is kept when small and capped when large', () => {
  assert.equal(tutorialRange('bytes=100-199'), 'bytes=100-199');
  assert.equal(tutorialRange('bytes=0-99999999'), `bytes=0-${C - 1}`);
});

test('the last bytes of the file (suffix) are capped too', () => {
  assert.equal(tutorialRange('bytes=-500'), 'bytes=-500');
  assert.equal(tutorialRange('bytes=-99999999'), `bytes=-${C}`);
});

test('an end before the start becomes one piece from the start', () => {
  assert.equal(tutorialRange('bytes=300-100'), `bytes=300-${300 + C - 1}`);
});

test('every listed video is an mp4 under tutorials/', () => {
  for (const pathname of Object.values(TUTORIAL_FILES)) assert.match(pathname, /^tutorials\/[a-z0-9-]+\.mp4$/);
});
