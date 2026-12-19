// Run with: node scripts/test-senatran-flow.cjs
// The Senatran tab against the development database, on test companies of their own ("zz-senatran-*"), with a fake provider (no real
// query is made, nothing is billed): the certificate (read, refused with the wrong password, stored encrypted, replaced, removed), what is
// sent to the provider, the cars of the CNPJ brought into Carros, the fines found (new, completed, removed ones left alone, no duplicates),
// the boleto with and without the discount, one search at a time, and isolation between companies. The test companies are removed at the end.
process.loadEnvFile('.env');
process.env.JWT_SECRET ??= 'test';
// The keys only this process uses: the provider's account key and (when the .env has none) the key the certificate is stored with.
process.env.INFOSIMPLES_ENCRYPTION_KEY = 'chave-de-teste-senatran';
process.env.INFOSIMPLES_TOKEN ??= 'token-de-teste';
process.env.PORTO_CREDENTIALS_KEY ??= require('node:crypto').randomBytes(32).toString('base64');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const ts = require('typescript');

require.extensions['.ts'] = (mod, filename) => mod._compile(
  ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText,
  filename,
);

const { sql } = require('../lib/db.ts');
const vehicles = require('../lib/vehicles/store.ts');
const carRules = require('../lib/vehicles/rules.ts');
const senatran = require('../lib/vehicles/senatran.ts');
const { infosimplesDecrypt } = require('../lib/vehicles/senatran-crypto.ts');

const hasDatabase = Boolean(process.env.DATABASE_URL);
const stamp = Date.now();
const CNPJ = '11222333000181';
const orgs = [];
let actor;
let other;
let ana;
let carA;
let carC;
let pfx = null;

/** A self-signed certificate shaped like an e-CNPJ (CN "RAZÃO SOCIAL:CNPJ"), made with openssl; null when openssl is not there. */
function makePfx(password) {
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'senatran-'));
    const key = path.join(dir, 'k.pem');
    const cert = path.join(dir, 'c.pem');
    const out = path.join(dir, 't.pfx');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '400', '-subj', `/C=BR/O=ICP-Brasil/CN=EMPRESA TESTE LTDA:${CNPJ}`], { stdio: 'ignore' });
    execFileSync('openssl', ['pkcs12', '-export', '-out', out, '-inkey', key, '-in', cert, '-passout', `pass:${password}`], { stdio: 'ignore' });
    const bytes = fs.readFileSync(out);
    fs.rmSync(dir, { recursive: true, force: true });
    return bytes;
  } catch {
    return null;
  }
}

/** The fake provider: answers by path and plate from the table given, and remembers every call. */
function fakeProvider(answers) {
  const calls = [];
  const fetcher = async (pathName, params) => {
    calls.push({ path: pathName, params });
    const answer = answers(pathName, params);
    return answer ?? { ok: false, code: 612, transient: false, unavailable: false, message: 'Sem resposta de teste.' };
  };
  return { fetcher, calls };
}
const ok = (data) => ({ ok: true, data });
const far = () => Date.now() + 60_000;
const search = async (organizationId, kind, work) => {
  const runId = await senatran.beginRun(organizationId, kind, null);
  assert.ok(runId, 'a search starts');
  await senatran.runSearch(runId, work);
  return (await sql`SELECT * FROM senatran_runs WHERE id = ${runId}`)[0];
};
const finesOf = async (organizationId) =>
  sql`SELECT * FROM vehicle_fines WHERE organization_id = ${organizationId} ORDER BY ait_number`;

test('setup: two test companies, a technician, two cars', { skip: !hasDatabase }, async () => {
  for (const suffix of ['a', 'b']) {
    const id = (await sql`INSERT INTO organizations (slug, name, status) VALUES (${`zz-senatran-${stamp}${suffix}`}, 'Teste Senatran', 'active') RETURNING id`)[0].id;
    orgs.push(id);
  }
  actor = { organizationId: orgs[0], userId: null, role: 'admin', impersonationId: null };
  other = { organizationId: orgs[1], userId: null, role: 'admin', impersonationId: null };
  ana = (await sql`INSERT INTO technicians (organization_id, name, email, status) VALUES (${orgs[0]}, 'Ana', ${`ana-${stamp}@exemplo.com`}, 'active') RETURNING id`)[0].id;
  carA = await vehicles.createVehicle(actor, carRules.parseVehicleInput({ plate: 'ABC1D23', renavam: '01234567897' }).value, ana);
  carC = await vehicles.createVehicle(actor, carRules.parseVehicleInput({ plate: 'XYZ9A87' }).value, null);
  // Ana had car A since November: the fine of 14/11 is suggested to her.
  await sql`UPDATE vehicle_assignments SET assigned_at = '2026-11-01T00:00:00Z' WHERE vehicle_id = ${carA}`;
  pfx = makePfx('segredo');
});

test('the certificate: wrong password refused, holder and CNPJ read, stored encrypted', { skip: !hasDatabase }, async (t) => {
  if (!pfx) return t.skip('openssl não está disponível para gerar um certificado de teste');
  const info = senatran.readCertificate(pfx, 'segredo');
  assert.equal(info.holderName, 'EMPRESA TESTE LTDA');
  assert.equal(info.cnpj, CNPJ);
  assert.ok(info.validUntil && Date.parse(info.validUntil) > Date.now());

  await assert.rejects(senatran.saveCertificate(actor, { file: pfx, password: 'errada', cnpj: null }), /senha do certificado não confere/);
  await assert.rejects(senatran.saveCertificate(actor, { file: Buffer.from('não é certificado'), password: 'x', cnpj: null }), /não é um certificado A1/);
  await assert.rejects(senatran.saveCertificate(actor, { file: pfx, password: 'segredo', cnpj: '11222333000182' }), /CNPJ/);

  await senatran.saveCertificate(actor, { file: pfx, password: 'segredo', cnpj: null });
  const [row] = await sql`SELECT * FROM senatran_certificates WHERE organization_id = ${actor.organizationId} AND deleted_at IS NULL`;
  assert.equal(row.cnpj, CNPJ);
  assert.equal(row.holder_name, 'EMPRESA TESTE LTDA');
  assert.ok(!row.certificate_enc.includes(pfx.toString('base64').slice(0, 40)), 'the file is not stored in clear');
  assert.notEqual(row.password_enc, 'segredo');

  // Sending again replaces it: one live certificate, the old one archived.
  await senatran.saveCertificate(actor, { file: pfx, password: 'segredo', cnpj: null });
  const all = await sql`SELECT deleted_at FROM senatran_certificates WHERE organization_id = ${actor.organizationId}`;
  assert.equal(all.length, 2);
  assert.equal(all.filter((item) => !item.deleted_at).length, 1);

  const state = await senatran.loadSenatran(actor.organizationId);
  assert.equal(state.certificate.cnpjLabel, '11.222.333/0001-81');
  assert.equal(state.certificate.state, 'ok');
  assert.equal(state.configured, true);
});

test('cars of the CNPJ: every page, what goes to the provider, compared with Carros and brought in', { skip: !hasDatabase }, async (t) => {
  if (!pfx) return t.skip('sem certificado de teste');
  const { fetcher, calls } = fakeProvider((pathName, params) => {
    if (pathName !== 'senatran/meus-veiculos-posse') return null;
    return params.pagina === '1'
      ? ok({ pagina: 1, total_paginas: 2, veiculos: [{ placa: 'ABC1D23', renavam: '1234567897', marca_modelo: 'FIAT/FIORINO' }] })
      : ok({ pagina: 2, total_paginas: 2, veiculos: [{ placa: 'QWE2R34', renavam: '98765432103', marca_modelo: 'VW/GOL' }, { placa: 'XYZ9A87', renavam: '12345678900', marca_modelo: 'FORD/KA' }] });
  });
  const run = await search(actor.organizationId, 'vehicles', () => senatran.searchVehicles(actor.organizationId, fetcher, far()));
  assert.equal(run.status, 'ok');
  assert.equal(run.found, 3);
  assert.deepEqual(calls.map((call) => call.params.pagina), ['1', '2']);

  // The CNPJ goes as it is; the certificate and its password go encrypted with the account's key, and open to the original.
  const sent = calls[0].params;
  assert.equal(sent.cnpj, CNPJ);
  assert.equal(infosimplesDecrypt(sent.pkcs12_cert, process.env.INFOSIMPLES_ENCRYPTION_KEY), pfx.toString('base64'));
  assert.equal(infosimplesDecrypt(sent.pkcs12_pass, process.env.INFOSIMPLES_ENCRYPTION_KEY), 'segredo');

  const state = await senatran.loadSenatran(actor.organizationId);
  assert.deepEqual(
    Object.fromEntries(state.vehicles.list.map((item) => [item.plate, item.fleet])),
    { ABC1D23: 'present', QWE2R34: 'missing', XYZ9A87: 'renavam_missing' },
  );

  assert.deepEqual(await senatran.importVehicles(actor, null), { created: 1, completed: 1 });
  const fleet = await sql`SELECT plate, renavam, brand, model, technician_id FROM vehicles WHERE organization_id = ${actor.organizationId} AND deleted_at IS NULL ORDER BY plate`;
  assert.deepEqual(fleet.map((car) => [car.plate, car.renavam]), [['ABC1D23', '01234567897'], ['QWE2R34', '98765432103'], ['XYZ9A87', '12345678900']]);
  const added = fleet.find((car) => car.plate === 'QWE2R34');
  assert.equal(added.brand, 'VW');
  assert.equal(added.model, 'GOL');
  assert.equal(added.technician_id, null, 'a car brought in waits in the yard');
  assert.deepEqual(await senatran.importVehicles(actor, null), { created: 0, completed: 0 }, 'bringing again changes nothing');
});

test('fines: new ones registered with the deadline, known ones completed, removed ones left alone, no duplicates', { skip: !hasDatabase }, async (t) => {
  if (!pfx) return t.skip('sem certificado de teste');
  // A fine the company typed (no deadline yet) and one it removed: both are on the Senatran too.
  await sql`INSERT INTO vehicle_fines (organization_id, vehicle_id, ait_number, infraction_at, description, amount) VALUES (${actor.organizationId}, ${carC}, 'a-999', '2026-10-01T12:00:00Z', 'Estacionar em local proibido', 195.23)`;
  await sql`INSERT INTO vehicle_fines (organization_id, vehicle_id, ait_number, infraction_at, description, amount, deleted_at) VALUES (${actor.organizationId}, ${carC}, 'R555', '2026-09-01T12:00:00Z', 'Já tratada', 88.38, NOW())`;

  const { fetcher, calls } = fakeProvider((pathName, params) => {
    if (pathName === 'senatran/infracoes') {
      if (params.placa === 'ABC1D23') {
        return ok({ infracoes: [{ placa: 'ABC1D23', auto_infracao: 'E 123.456-7', chave_infracao: 'K1', descricao: 'Velocidade até 20%', valor_total: 130.16, data_vencimento: '10/01/2027', situacao: 'NAO_PAGAS_A_VENCER' }] });
      }
      if (params.placa === 'XYZ9A87') {
        return ok({
          infracoes: [
            { placa: 'XYZ9A87', auto_infracao: 'A999', chave_infracao: 'K2', descricao: 'Estacionar em local proibido', valor_total: 195.23, data_vencimento: '01/02/2027', situacao: 'NAO_PAGAS_A_VENCER' },
            { placa: 'XYZ9A87', auto_infracao: 'R555', chave_infracao: 'K3', descricao: 'Já tratada', valor_total: 88.38, situacao: 'NAO_PAGAS_VENCIDAS' },
          ],
        });
      }
      return { ok: false, code: 620, transient: false, unavailable: false, message: 'Veículo não pertence ao CNPJ (código 620).' };
    }
    if (pathName === 'senatran/download-infracao') {
      const day = params.chave_infracao === 'K1' ? '05/01/2027' : '20/01/2027';
      return ok({
        autuacao: { orgao_autuador: 'DER-SP', data_notificacao: '20/12/2026', data_limite_indicacao_infrator: day },
        infracao: { descricao: 'Transitar em velocidade superior à máxima permitida em até 20%', valor_multa: '130,16' },
        local_data_hora: { local_infracao: 'SP-280 KM 32', data_infracao: '14/11/2026', hora_infracao: '08:15', municipio: 'Barueri', uf: 'SP' },
      });
    }
    return null;
  });

  const run = await search(actor.organizationId, 'fines', () => senatran.searchFines(actor.organizationId, fetcher, far(), '2026-12-19'));
  assert.equal(run.status, 'partial', 'one car was refused');
  assert.equal(run.cars, 2);
  assert.equal(run.found, 3);
  assert.equal(run.created, 1);
  assert.equal(run.updated, 1);
  assert.equal(run.failed, 1);
  assert.match(run.message, /não pertence ao CNPJ/);

  const window = calls.find((call) => call.path === 'senatran/infracoes').params;
  assert.equal(window.data_inicio, '2025-12-20');
  assert.equal(window.data_fim, '2026-12-19');
  assert.equal(calls.filter((call) => call.params.chave_infracao === 'K3').length, 0, 'nothing is asked about a fine the company removed');

  const rows = await finesOf(actor.organizationId);
  const found = rows.find((row) => row.ait_number === 'E1234567');
  assert.equal(found.source, 'senatran');
  assert.equal(found.senatran_key, 'K1');
  assert.equal(found.senatran_status, 'NAO_PAGAS_A_VENCER');
  assert.equal(found.technician_id, ana, 'the driver is suggested from who had the car');
  assert.equal(found.authority, 'DER-SP');
  assert.equal(found.location, 'SP-280 KM 32 - Barueri/SP');
  assert.equal(new Date(found.infraction_at).toISOString(), '2026-11-14T11:15:00.000Z');
  assert.equal(Number(found.amount), 130.16);
  const day = (value) => (value ? new Date(value).toISOString().slice(0, 10) : null);
  assert.equal(day(found.indication_deadline), '2027-01-05');
  assert.equal(day(found.received_on), '2026-12-20');
  assert.equal(day(found.payment_due), '2027-01-10');

  const typed = rows.find((row) => row.ait_number === 'a-999');
  assert.equal(typed.source, 'manual', 'the fine the company typed stays its own');
  assert.equal(typed.senatran_key, 'K2');
  assert.equal(day(typed.indication_deadline), '2027-01-20', 'its empty deadline is filled');
  assert.equal(rows.filter((row) => row.ait_number === 'R555').length, 1, 'the removed fine does not come back');

  const [notice] = await sql`SELECT title FROM notifications WHERE organization_id = ${actor.organizationId} AND dedupe_key LIKE 'fleet:senatran:%'`;
  assert.equal(notice.title, 'Multa nova encontrada na Senatran');
  const [refused] = await sql`SELECT senatran_message FROM vehicles WHERE organization_id = ${actor.organizationId} AND plate = 'QWE2R34'`;
  assert.match(refused.senatran_message, /não pertence/);

  // Again: nothing new, and the refused car is asked first this time (it was never answered).
  const { fetcher: again, calls: againCalls } = fakeProvider((pathName, params) =>
    pathName === 'senatran/infracoes' && params.placa === 'ABC1D23'
      ? ok({ infracoes: [{ placa: 'ABC1D23', auto_infracao: 'E1234567', chave_infracao: 'K1', descricao: 'Velocidade até 20%', valor_total: 130.16, situacao: 'NAO_PAGAS_VENCIDAS' }] })
      : pathName === 'senatran/infracoes'
        ? ok({ infracoes: [] })
        : null,
  );
  const second = await search(actor.organizationId, 'fines', () => senatran.searchFines(actor.organizationId, again, far(), '2026-12-19'));
  assert.equal(second.created, 0);
  assert.equal(second.status, 'ok');
  assert.equal(againCalls[0].params.placa, 'QWE2R34');
  assert.equal(againCalls.filter((call) => call.path === 'senatran/download-infracao').length, 0, 'a fine with its deadline is not asked about again');
  assert.equal((await finesOf(actor.organizationId)).find((row) => row.ait_number === 'E1234567').senatran_status, 'NAO_PAGAS_VENCIDAS', 'the situation follows the Senatran');

  const state = await senatran.loadSenatran(actor.organizationId);
  assert.deepEqual(state.fines.map((fine) => fine.plate).sort(), ['ABC1D23', 'XYZ9A87']);
  assert.deepEqual(state.cars, { total: 3, checked: 3, lastCheckedAt: state.cars.lastCheckedAt });
});

test('a search out of time leaves the rest for the next one; a query not enabled stops the search', { skip: !hasDatabase }, async (t) => {
  if (!pfx) return t.skip('sem certificado de teste');
  const { fetcher } = fakeProvider(() => ok({ infracoes: [] }));
  const late = await search(actor.organizationId, 'fines', () => senatran.searchFines(actor.organizationId, fetcher, Date.now() - 1, '2026-12-19'));
  assert.equal(late.status, 'partial');
  assert.match(late.message, /3 carros ficaram para a próxima busca/);

  const { fetcher: closed, calls } = fakeProvider(() => ({ ok: false, code: 603, transient: false, unavailable: true, message: 'A consulta da Senatran ainda não foi habilitada pelo NextRotta.' }));
  const blocked = await search(actor.organizationId, 'fines', () => senatran.searchFines(actor.organizationId, closed, far(), '2026-12-19'));
  assert.equal(blocked.status, 'error');
  assert.equal(calls.length, 1, 'it stops at the first refusal instead of asking every car');
  assert.match(blocked.message, /ainda não foi habilitada/);
});

test('one search at a time per company; a dead one stops holding the turn', { skip: !hasDatabase }, async () => {
  const first = await senatran.beginRun(actor.organizationId, 'fines', null);
  assert.ok(first);
  assert.equal(await senatran.beginRun(actor.organizationId, 'vehicles', null), null);
  assert.ok(await senatran.beginRun(other.organizationId, 'fines', null), 'another company is not held up');
  await sql`UPDATE senatran_runs SET started_at = NOW() - INTERVAL '20 minutes' WHERE id = ${first}`;
  const next = await senatran.beginRun(actor.organizationId, 'fines', null);
  assert.ok(next, 'the stale search is closed and a new one starts');
  const [dead] = await sql`SELECT status, message FROM senatran_runs WHERE id = ${first}`;
  assert.equal(dead.status, 'error');
  await senatran.runSearch(next, async () => ({ status: 'ok' }));
  await sql`UPDATE senatran_runs SET status = 'ok' WHERE organization_id = ${other.organizationId}`;
});

test('the boleto: with the discount when it is on offer, else the full one; only for Senatran fines', { skip: !hasDatabase }, async (t) => {
  if (!pfx) return t.skip('sem certificado de teste');
  const [fine] = await sql`SELECT id FROM vehicle_fines WHERE organization_id = ${actor.organizationId} AND ait_number = 'E1234567'`;
  const discounted = fakeProvider((pathName, params) =>
    pathName === 'senatran/boleto-infracao' && params.obter_desconto === '1'
      ? ok({ codigo_barras: '85690000001 1', normalizado_valor: 130.16, normalizado_valor_a_pagar: 78.1, vencimento_data: '10/01/2027' })
      : null,
  );
  const boleto = await senatran.fetchBoleto(actor, String(fine.id), discounted.fetcher);
  assert.deepEqual(boleto, { barcode: '85690000001 1', amount: 130.16, amountToPay: 78.1, due: '2027-01-10', discounted: true });
  assert.equal(discounted.calls[0].params.chave_infracao, 'K1');
  assert.equal(discounted.calls[0].params.placa, 'ABC1D23');

  const full = fakeProvider((pathName, params) =>
    params.obter_desconto === '0' ? ok({ codigo_barras: '85690000002', normalizado_valor: 130.16, normalizado_valor_a_pagar: 130.16, vencimento_data: '10/01/2027' }) : null,
  );
  const plain = await senatran.fetchBoleto(actor, String(fine.id), full.fetcher);
  assert.equal(plain.discounted, false);
  assert.deepEqual(full.calls.map((call) => call.params.obter_desconto), ['1', '0']);

  const [typedOnly] = await sql`
    INSERT INTO vehicle_fines (organization_id, vehicle_id, ait_number, infraction_at, description, amount)
    VALUES (${actor.organizationId}, ${carA}, 'MANUAL1', NOW(), 'Digitada', 10) RETURNING id`;
  await assert.rejects(senatran.fetchBoleto(actor, String(typedOnly.id), full.fetcher), /só sai para multas encontradas na Senatran/);
  await assert.rejects(senatran.fetchBoleto(other, String(fine.id), full.fetcher), /Multa não encontrada/, 'another company cannot ask for it');
});

test('another company sees nothing; removing the certificate stops the searches', { skip: !hasDatabase }, async (t) => {
  const state = await senatran.loadSenatran(other.organizationId);
  assert.equal(state.certificate, null);
  assert.deepEqual(state.fines, []);
  assert.equal(state.vehicles, null);
  await assert.rejects(senatran.importVehicles(other, null), /Busque os carros na Senatran primeiro/);
  if (!pfx) return t.skip('sem certificado de teste');

  await senatran.removeCertificate(actor);
  const [left] = await sql`SELECT COUNT(*)::int AS live FROM senatran_certificates WHERE organization_id = ${actor.organizationId} AND deleted_at IS NULL`;
  assert.equal(left.live, 0);
  const { fetcher } = fakeProvider(() => ok({}));
  const run = await search(actor.organizationId, 'fines', () => senatran.searchFines(actor.organizationId, fetcher, far(), '2026-12-19'));
  assert.equal(run.status, 'error');
  assert.match(run.message, /Cadastre o certificado/);
  await assert.rejects(senatran.removeCertificate(actor), /Não há certificado/);
});

after(async () => {
  if (!orgs.length) return;
  for (const table of ['audit_events', 'notifications', 'senatran_runs', 'senatran_certificates', 'vehicle_fines', 'vehicle_assignments', 'vehicles', 'technicians']) {
    await sql.query(`DELETE FROM ${table} WHERE organization_id = ANY($1::uuid[])`, [orgs]);
  }
  await sql`DELETE FROM organizations WHERE id = ANY(${orgs}::uuid[])`;
});
