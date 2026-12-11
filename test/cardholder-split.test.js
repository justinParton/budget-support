import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import express from 'express';
import { loadPlugins } from '../server/pluginLoader.js';

async function start(database) {
  const child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: '0', BUDGET_DB_PATH: database },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exit = once(child, 'exit');
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const [output] = await Promise.race([
    once(child.stdout, 'data'),
    exit.then(([code]) => { throw new Error('BudgetOS failed to start (' + code + '): ' + stderr); }),
  ]);
  const port = /listening on port (\d+)/.exec(output.toString())?.[1];
  assert.ok(port, output.toString());

  return {
    url: 'http://127.0.0.1:' + port,
    async stop() {
      child.kill('SIGTERM');
      await exit;
    },
  };
}

function api(server) {
  return async (path, { method = 'GET', json, body, status = 200 } = {}) => {
    const response = await fetch(server.url + '/api/cardholder-split' + path, {
      method,
      headers: json ? { 'Content-Type': 'application/json' } : {},
      body: json ? JSON.stringify(json) : body,
    });
    const data = response.status === 204 ? null : await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  };
}

const signed = {
  date: 0, merchant: 1, amount: 2, cardholder: 3, paymentColumn: 4, reference: 5,
  amountMode: 'signed', chargeSign: 'positive', dateFormat: 'mdy',
  paymentValues: ['CARD PAYMENT'], sourceAccount: 'Household card',
};
const primaryCsv = [
  'Transaction date,Description,Amount,Card member,Code,Reference',
  '10/15/2026,Prior purchases,200,J Doe,SALE,R1',
  '11/02/2026,Bookshop,100,J DOE,SALE,R2',
  '11/03/2026,Bookshop,-20, j doe ,CREDIT,R3',
  '11/04/2026,Online payment,-150,J DOE,CARD PAYMENT,R4',
  '11/05/2026,Market,70,XXXX1234,SALE,R5',
  '11/08/2026,Invalid amount,abc,J DOE,SALE,R6',
  '02/30/2026,Impossible date,5,J DOE,SALE,R7',
  '11/09/2026,Positive payment,50,J DOE,CARD PAYMENT,R8',
  '11/10/2026,Short row',
].join('\r\n');

function csvBody(csv, mapping) {
  const body = new FormData();
  body.append('file', new Blob([csv], { type: 'text/csv' }), 'statement.csv');
  if (mapping) body.append('mapping', JSON.stringify(mapping));
  return body;
}

test('issuer-neutral statements, payment allocation, balances and persistence', { timeout: 20_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'budgetos-test-'));
  const path = join(directory, 'test.db');
  let server;
  try {
    server = await start(path);
    const request = api(server);
    const [jordan, alex, ambiguity] = await Promise.all([
      request('/cardholders', { method: 'POST', json: { name: 'Jordan', raw_identifier: 'J DOE' }, status: 201 }),
      request('/cardholders', { method: 'POST', json: { name: 'Alex', raw_identifier: '1234' }, status: 201 }),
      request('/cardholders', { method: 'POST', json: { name: 'Avery', raw_identifier: ' xXXX1234 ' }, status: 201 }),
    ]);

    const preview = await request('/preview-csv', { method: 'POST', body: csvBody(primaryCsv) });
    assert.deepEqual(preview.headers, ['Transaction date', 'Description', 'Amount', 'Card member', 'Code', 'Reference']);
    assert.ok(preview.options[4].includes('CARD PAYMENT'));
    const { stats } = await request('/preview-csv', { method: 'POST', body: csvBody(primaryCsv, signed) });
    assert.deepEqual(stats, { purchase: 3, credit: 1, payment: 1 });
    assert.equal((await request('/transactions')).total, 0);

    const first = await request('/upload-csv', { method: 'POST', body: csvBody(primaryCsv, signed) });
    assert.equal(first.imported, 5);
    assert.deepEqual(first.rejectedRows.map(({ line }) => line), [7, 8, 9, 10]);
    const queue = await request('/transactions?unassigned=true&to=2026-11-30');
    assert.equal(queue.total, 2);
    const payment = queue.transactions.find((entry) => entry.kind === 'payment');
    const purchase = queue.transactions.find((entry) => entry.kind === 'purchase');
    assert.equal(payment.amount, -15_000);
    assert.equal(purchase.merchant, 'Market');
    assert.equal((await request('/summary?month=2026-11')).cardholders.find(({ id }) => id === jordan.id).amount_due, 28_000);

    await request('/cardholders/' + ambiguity.id, { method: 'DELETE', status: 204 });
    await request('/transactions/' + purchase.id, { method: 'PATCH', json: { cardholder_id: alex.id } });
    await request('/transactions/' + payment.id, { method: 'PATCH', json: { cardholder_id: jordan.id, category: 'Household' } });
    const balance = await request('/summary?from=2026-11-01&to=2026-11-30');
    assert.deepEqual(balance.cardholders.find(({ id }) => id === jordan.id), {
      id: jordan.id, name: 'Jordan', opening_balance: 20_000, purchases: 10_000, credits: 2_000,
      payments: 15_000, activity_count: 3, closing_balance: 13_000, amount_due: 13_000, credit_carried: 0,
    });

    const retry = await request('/upload-csv', { method: 'POST', body: csvBody(primaryCsv, signed) });
    assert.equal(retry.imported, 0);
    assert.equal(retry.skippedDuplicates, 5);
    await request('/transactions/' + payment.id, { method: 'PATCH', json: { cardholder_id: alex.id } });

    const afterMove = await request('/summary?month=2026-12');
    assert.equal(afterMove.cardholders.find(({ id }) => id === jordan.id).amount_due, 28_000);
    assert.equal(afterMove.cardholders.find(({ id }) => id === alex.id).credit_carried, 8_000);
    assert.equal(afterMove.cardholders.find(({ id }) => id === alex.id).amount_due, 0);
    const corrected = await request('/transactions/' + payment.id, { method: 'PATCH', json: { kind: 'credit' } });
    assert.equal(corrected.cardholder_id, null);
    assert.equal(corrected.category, 'Household');
    await request('/transactions/' + payment.id, { method: 'PATCH', json: { kind: 'payment', cardholder_id: jordan.id } });

    const otherMapping = {
      date: 0, merchant: 1, charge: 2, credit: 3, cardholder: 4, reference: 5, paymentColumn: 6,
      amountMode: 'separate', dateFormat: 'dmy', sourceAccount: 'Another account', paymentValues: ['PAYMENT'],
    };
    const otherCsv = [
      'Posted,Details,Charges,Credits,User,ID,Type',
      '02/11/2026,Bookshop,100,,J DOE,X1,Purchase',
      '02/11/2026,Bookshop,100,,J DOE,X2,Purchase',
      '30/11/2026,Transfer,,30,1234,X3,Payment',
    ].join('\n');
    const second = await request('/upload-csv', { method: 'POST', body: csvBody(otherCsv, otherMapping) });
    assert.equal(second.imported, 3);
    const repeated = await request('/transactions?month=2026-11&kind=purchase&cardholderId=' + jordan.id + '&pageSize=2');
    assert.equal(repeated.total, 3);
    assert.equal(repeated.transactions.length, 2);
    assert.ok(repeated.transactions.every((entry) => entry.tx_date === '2026-11-02'));

    const referenceFree = 'Date,Merchant,Amount,Member,Type,Reference\n11/14/2026,Train,40,J DOE,SALE,';
    const third = await request('/upload-csv', { method: 'POST', body: csvBody(referenceFree, signed) });
    assert.equal(third.imported, 1);
    const train = (await request('/transactions?from=2026-11-14&to=2026-11-14')).transactions[0];
    await request('/transactions/' + train.id, { method: 'PATCH', json: { category: 'Travel' } });
    const referenced = await request('/upload-csv', { method: 'POST', body: csvBody(referenceFree + 'R9', signed) });
    assert.equal(referenced.skippedDuplicates, 1);
    assert.equal((await request('/transactions?from=2026-11-14&to=2026-11-14')).transactions[0].category, 'Travel');

    await request('/upload-csv', {
      method: 'POST', status: 400, body: csvBody(primaryCsv + '\n"unterminated', signed),
    });
    await request('/summary?from=2026-02-30&to=2026-05-01', { status: 400 });

    await server.stop();
    server = null;
    server = await start(path);
    const restored = await api(server)('/transactions?kind=payment');
    assert.equal(restored.total, 2);
    assert.equal(restored.transactions.find(({ id }) => id === payment.id).category, 'Household');

    await api(server)('/cardholders/' + jordan.id, { method: 'DELETE', status: 204 });
    const unassigned = await api(server)('/transactions?unassigned=true&kind=payment');
    assert.equal(unassigned.total, 2);
  } finally {
    await server?.stop();
    await rm(directory, { force: true, recursive: true });
  }
});

test('imported data can be listed and deleted safely by source account', { timeout: 20_000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'budgetos-import-delete-'));
  const path = join(directory, 'test.db');
  let server;
  try {
    server = await start(path);
    const request = api(server);
    const oldCsv = [
      'Date,Merchant,Amount,Member,Type,Reference',
      '11/01/2026,Coffee,5,,SALE,OLD1',
      '11/02/2026,Groceries,40,,SALE,OLD2',
    ].join('\n');
    const keepCsv = [
      'Date,Merchant,Amount,Member,Type,Reference',
      '12/01/2026,Train,25,,SALE,KEEP1',
    ].join('\n');
    await request('/upload-csv', {
      method: 'POST',
      body: csvBody(oldCsv, { ...signed, sourceAccount: 'Old import' }),
    });
    await request('/upload-csv', {
      method: 'POST',
      body: csvBody(keepCsv, { ...signed, sourceAccount: 'Keep import' }),
    });

    const imports = await request('/imports');
    assert.deepEqual(imports.map(({ source_account, transaction_count }) => [source_account, transaction_count]), [
      ['Keep import', 1],
      ['Old import', 2],
    ]);
    assert.deepEqual(imports.find(({ source_account }) => source_account === 'Old import'), {
      source_key: 'old import',
      source_account: 'Old import',
      transaction_count: 2,
      date_from: '2026-11-01',
      date_to: '2026-11-02',
      purchases: 2,
      credits: 0,
      payments: 0,
    });

    await request('/imports', {
      method: 'DELETE',
      json: { source_key: 'old import', expected_count: 1 },
      status: 409,
    });
    assert.equal((await request('/transactions')).total, 3);

    const deleted = await request('/imports', {
      method: 'DELETE',
      json: { source_key: 'old import', expected_count: 2 },
    });
    assert.deepEqual(deleted, { source_account: 'Old import', deleted: 2 });
    assert.equal((await request('/transactions')).total, 1);
    assert.deepEqual((await request('/imports')).map(({ source_account }) => source_account), ['Keep import']);

    await request('/imports', {
      method: 'DELETE',
      json: { source_key: 'old import', expected_count: 2 },
      status: 404,
    });
  } finally {
    await server?.stop();
    await rm(directory, { force: true, recursive: true });
  }
});

test('a second plugin registers its schema and API from its directory', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'budgetos-plugin-'));
  const plugin = join(directory, 'example');
  await mkdir(plugin);
  const db = new Database(':memory:');
  try {
    await Promise.all([
      writeFile(join(directory, 'package.json'), '{"type":"module"}'),
      writeFile(join(plugin, 'manifest.json'), '{"id":"example","name":"Example"}'),
      writeFile(join(plugin, 'schema.sql'), 'CREATE TABLE IF NOT EXISTS example (id INTEGER PRIMARY KEY);'),
      writeFile(join(plugin, 'api.js'), `
        import express from ${JSON.stringify(import.meta.resolve('express'))};
        export function createRouter(db) {
          const router = express.Router();
          router.get('/', (_request, response) => response.json(db.prepare('SELECT COUNT(*) AS total FROM example').get()));
          return router;
        }
      `),
    ]);
    const app = express();
    assert.deepEqual(await loadPlugins(app, db, directory), ['example']);
    await loadPlugins(express(), db, directory);
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/example');
      assert.deepEqual(await response.json(), { total: 0 });
    } finally {
      server.close();
      await once(server, 'close');
    }
  } finally {
    db.close();
    await rm(directory, { force: true, recursive: true });
  }
});
