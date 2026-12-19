// Run with: node scripts/test-senatran-rules.cjs
// The Senatran tab without a database: the certificate's holder and validity, the CNPJ, the search window, the reading of the provider's
// answers (shapes from its documentation), the comparison with Carros, the sentence at the top, and the encryption the provider asks for.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (mod, filename) => mod._compile(
  ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText,
  filename,
);

const rules = require('../lib/vehicles/senatran-rules.ts');
const { infosimplesEncrypt, infosimplesDecrypt } = require('../lib/vehicles/senatran-crypto.ts');

test('CNPJ: check digits', () => {
  assert.equal(rules.isValidCnpj('11.222.333/0001-81'), true);
  assert.equal(rules.isValidCnpj('11222333000182'), false);
  assert.equal(rules.isValidCnpj('11111111111111'), false);
  assert.equal(rules.isValidCnpj('123'), false);
  assert.equal(rules.formatCnpj('11222333000181'), '11.222.333/0001-81');
});

test('the holder of an ICP-Brasil certificate comes from its CN', () => {
  assert.deepEqual(rules.certificateHolder('C=BR\nO=ICP-Brasil\nCN=EMPRESA TESTE LTDA:11222333000181'), { name: 'EMPRESA TESTE LTDA', cnpj: '11222333000181', cpf: null });
  assert.deepEqual(rules.certificateHolder('CN=MARIA DA SILVA:12345678901'), { name: 'MARIA DA SILVA', cnpj: null, cpf: '12345678901' });
  assert.deepEqual(rules.certificateHolder('CN=Sem documento'), { name: 'Sem documento', cnpj: null, cpf: null });
});

test('certificate validity: ok, close (30 days), expired, unknown', () => {
  const now = new Date('2026-12-19T12:00:00Z');
  assert.equal(rules.certificateState('2027-06-01T00:00:00Z', now), 'ok');
  assert.equal(rules.certificateState('2027-01-10T00:00:00Z', now), 'soon');
  assert.equal(rules.certificateState('2026-12-01T00:00:00Z', now), 'expired');
  assert.equal(rules.certificateState(null, now), 'unknown');
});

test('the search window is the last 12 months up to today', () => {
  assert.deepEqual(rules.lookupWindow('2026-12-19'), { start: '2025-12-20', end: '2026-12-19' });
});

test('the auto de infração is compared without punctuation', () => {
  assert.equal(rules.normalizeAit('e 123.456-7'), 'E1234567');
});

test('cars of the CNPJ: plate, Renavam (padded and checked), brand and model', () => {
  const page = rules.parseVehiclesPage({
    pagina: 1,
    total_paginas: 2,
    total_registros: '3',
    veiculos: [
      { placa: 'abc-1d23', renavam: '1234567897', marca_modelo: 'FIAT/FIORINO ENDURANCE' },
      { placa: 'XYZ9A87', renavam: '12345678901', marca_modelo: 'GOL' },
      { placa: '', renavam: '1', marca_modelo: 'sem placa' },
    ],
  });
  assert.equal(page.page, 1);
  assert.equal(page.totalPages, 2);
  assert.equal(page.vehicles.length, 2);
  assert.deepEqual(page.vehicles[0], { plate: 'ABC1D23', renavam: '01234567897', brand: 'FIAT', model: 'FIORINO ENDURANCE', label: 'FIAT/FIORINO ENDURANCE' });
  // A Renavam with a wrong check digit is dropped instead of stored.
  assert.equal(page.vehicles[1].renavam, null);
  assert.equal(page.vehicles[1].model, 'GOL');
});

test('fines of a car: the documented fields', () => {
  const list = rules.parseInfractions({
    infracoes: [
      {
        placa: 'ABC1D23',
        codigo_orgao_autuador: '271070',
        auto_infracao: 'E 123.456-7',
        codigo_infracao: '7455',
        descricao: 'Transitar em velocidade superior à máxima permitida em até 20%',
        valor_total: 130.16,
        data_vencimento: '10/01/2027',
        chave_infracao: '987654321',
        situacao: 'NAO_PAGAS_A_VENCER',
      },
      { auto_infracao: '', descricao: 'sem auto' },
    ],
    total_infracoes: 2,
  });
  assert.equal(list.length, 1);
  assert.deepEqual(list[0], {
    ait: 'E1234567',
    key: '987654321',
    plate: 'ABC1D23',
    description: 'Transitar em velocidade superior à máxima permitida em até 20%',
    amount: 130.16,
    due: '2027-01-10',
    status: 'NAO_PAGAS_A_VENCER',
  });
  assert.equal(rules.parseInfractions({ infracoes: [{ auto_infracao: 'X1', valor_total: 'R$ 1.234,56', data_vencimento: '2027-02-01' }] })[0].amount, 1234.56);
});

test('the notification: deadline to name the driver, when, where, who fined', () => {
  const detail = rules.parseDetail({
    autuacao: {
      orgao_autuador: 'DER-SP',
      numero_ait: 'E1234567',
      data_notificacao: '20/12/2026',
      data_limite_defesa: '20/01/2027',
      data_limite_indicacao_infrator: '05/01/2027',
    },
    infracao: { descricao: 'Velocidade até 20%', valor_multa: '130,16' },
    local_data_hora: { local_infracao: 'SP-280 KM 32', data_infracao: '14/11/2026', hora_infracao: '08:15', municipio: 'Barueri', uf: 'SP' },
  });
  assert.deepEqual(detail, {
    authority: 'DER-SP',
    notifiedOn: '2026-12-20',
    defenseDeadline: '2027-01-20',
    indicationDeadline: '2027-01-05',
    infractionAt: '2026-11-14T11:15:00.000Z',
    location: 'SP-280 KM 32 - Barueri/SP',
    description: 'Velocidade até 20%',
    amount: 130.16,
  });
  assert.equal(rules.parseDetail({}).indicationDeadline, null);
});

test('the boleto: line, value and value to pay', () => {
  assert.deepEqual(
    rules.parseBoleto({ codigo_barras: '8569 0000', normalizado_valor: 195.23, normalizado_valor_a_pagar: 117.14, valor: 'R$ 195,23', vencimento_data: '10/01/2027' }),
    { barcode: '8569 0000', amount: 195.23, amountToPay: 117.14, due: '2027-01-10' },
  );
  assert.deepEqual(rules.parseBoleto({ valor: 'R$ 260,32', valor_a_pagar: 'R$ 260,32' }), { barcode: null, amount: 260.32, amountToPay: 260.32, due: null });
});

test('the Senatran situation in words', () => {
  assert.equal(rules.statusLabel('NAO_PAGAS_A_VENCER'), 'A vencer');
  assert.equal(rules.statusLabel('NAO_PAGAS_VENCIDAS'), 'Vencida');
  assert.equal(rules.statusLabel('EM_RECURSO'), 'Em recurso');
  assert.equal(rules.statusLabel(null), '—');
});

test('the cars of the Senatran against Carros, by plate', () => {
  const vehicles = [
    { plate: 'AAA1111', renavam: '01234567890', brand: null, model: 'A', label: 'A' },
    { plate: 'BBB2222', renavam: '01234567890', brand: null, model: 'B', label: 'B' },
    { plate: 'CCC3333', renavam: '01234567890', brand: null, model: 'C', label: 'C' },
    { plate: 'DDD4444', renavam: '01234567890', brand: null, model: 'D', label: 'D' },
  ];
  const cars = [
    { id: 'b', plate: 'BBB2222', renavam: '1234567890' },
    { id: 'c', plate: 'CCC3333', renavam: null },
    { id: 'd', plate: 'DDD4444', renavam: '99999999999' },
  ];
  const result = Object.fromEntries(rules.matchFleet(vehicles, cars).map((item) => [item.plate, [item.fleet, item.carId]]));
  assert.deepEqual(result, {
    AAA1111: ['missing', null],
    BBB2222: ['present', 'b'],
    CCC3333: ['renavam_missing', 'c'],
    DDD4444: ['renavam_differs', 'd'],
  });
});

test('the sentence at the top of the tab', () => {
  const base = { configured: true, certificate: { state: 'ok', validUntil: '2027-12-01T00:00:00Z' }, running: null, lastFines: null, cars: { total: 4, checked: 0 } };
  assert.match(rules.senatranHero({ ...base, configured: false }).headline, /ainda não está pronta/);
  assert.match(rules.senatranHero({ ...base, certificate: null }).headline, /Envie o certificado/);
  assert.equal(rules.senatranHero({ ...base, certificate: { state: 'expired', validUntil: '2026-01-01T00:00:00Z' } }).tone, 'danger');
  assert.match(rules.senatranHero({ ...base, running: 'fines' }).headline, /Buscando as multas/);
  assert.equal(rules.senatranHero(base).headline, 'Certificado pronto');
  const done = rules.senatranHero({ ...base, lastFines: { startedAt: '2026-12-19T13:00:00Z', status: 'ok', created: 2 }, cars: { total: 4, checked: 4 } });
  assert.equal(done.tone, 'success');
  assert.equal(done.headline, 'Última busca em 19/12/2026: 2 multas novas');
  assert.equal(done.detail, '4 de 4 carros consultados.');
  const soon = rules.senatranHero({ ...base, certificate: { state: 'soon', validUntil: '2027-01-10T12:00:00Z' }, lastFines: { startedAt: '2026-12-19T13:00:00Z', status: 'ok', created: 0 } });
  assert.equal(soon.tone, 'warning');
  assert.match(soon.detail, /vence em 10\/01\/2027/);
  assert.equal(rules.senatranHero({ ...base, lastFines: { startedAt: '2026-12-19T13:00:00Z', status: 'error', created: 0 } }).tone, 'danger');
});

// The same algorithm as aes-bridge's encryptGcm/decryptGcm (its src/gcm.js), written with WebCrypto: an independent implementation.
async function bridgeKey(password, salt) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), { name: 'PBKDF2' }, false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function bridgeEncrypt(plaintext, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, await bridgeKey(password, salt), new TextEncoder().encode(plaintext)));
  return Buffer.concat([salt, nonce, body]).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function bridgeDecrypt(cryptogram, password) {
  const raw = Buffer.from(cryptogram.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(16, 28), tagLength: 128 }, await bridgeKey(password, raw.subarray(0, 16)), raw.subarray(28));
  return new TextDecoder().decode(plain);
}

test('the encryption the provider asks for: AesBridge GCM, URL-safe, both ways', async () => {
  const key = 'chave-da-conta-123';
  const certificate = Buffer.from(Array.from({ length: 3000 }, (_, index) => index % 256)).toString('base64');
  const ours = infosimplesEncrypt(certificate, key);
  assert.match(ours, /^[A-Za-z0-9_-]+$/, 'URL-safe, no padding');
  assert.equal(await bridgeDecrypt(ours, key), certificate, 'the AesBridge algorithm opens what we encrypt');
  assert.equal(infosimplesDecrypt(await bridgeEncrypt('senha@123', key), key), 'senha@123', 'and we open what it encrypts');
  assert.notEqual(infosimplesEncrypt('x', key), infosimplesEncrypt('x', key), 'a new salt and nonce every time');
  assert.throws(() => infosimplesDecrypt(ours, 'outra-chave'));
});
