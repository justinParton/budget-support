import { Router } from 'express';
import multer from 'multer';
import {
  analyzeStatement, hash, invalid, MAX_FILE_SIZE, previewStatement, readMapping, readStatement, validDate,
} from './statement.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: 1, fields: 1, fieldSize: 64 * 1024, parts: 3 },
}).single('file');
const KINDS = ['purchase', 'credit', 'payment'];

function csvUpload(request, response, next) {
  upload(request, response, (error) => {
    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        return response.status(413).json({ error: 'The CSV exceeds the 10 MB upload limit.' });
      }
      return next(invalid('Send one CSV file and an optional column mapping.'));
    }
    if (error) return next(invalid('Unable to read the file upload.'));
    if (!request.file?.buffer.length) return next(invalid('Choose a CSV file to upload.'));
    return next();
  });
}

function jsonObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Send a JSON object.');
  return body;
}

function textField(value, label, max, optional = false) {
  if (optional && value === null) return null;
  if (typeof value !== 'string' || value.trim().length > max || (!optional && !value.trim())) {
    throw invalid(`${label} must contain ${optional ? 'up to' : '1 to'} ${max} characters.`);
  }
  return value.trim() || null;
}

function integer(value, label, maximum = Number.MAX_SAFE_INTEGER) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number) || number < 1 || number > maximum) {
    throw invalid(`${label} must be a positive integer.`);
  }
  return number;
}

function period(query, required = false) {
  let { from, to } = query;
  if (query.month !== undefined) {
    const { month } = query;
    if (from !== undefined || to !== undefined || typeof month !== 'string'
      || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) {
      throw invalid('Use month in YYYY-MM format or supply a date range.');
    }
    const [year, monthNumber] = month.split('-').map(Number);
    const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    from = month + '-01';
    to = month + '-' + lastDay;
  }
  if ((from !== undefined && !validDate(from)) || (to !== undefined && !validDate(to))
    || (from && to && from > to) || (required && (!from || !to))) {
    throw invalid('Enter a valid date range in YYYY-MM-DD format.');
  }
  return { from, to };
}

const totalsEmpty = {
  opening_balance: 0,
  purchases: 0,
  credits: 0,
  payments: 0,
  activity_count: 0,
  through_count: 0,
  through_payments: 0,
};

export function createRouter(db) {
  const router = Router();
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });

  const listCardholders = db.prepare('SELECT * FROM cardholders ORDER BY name COLLATE NOCASE, id');
  const findCardholder = db.prepare('SELECT * FROM cardholders WHERE id = ?');
  const addCardholder = db.prepare('INSERT INTO cardholders (name, raw_identifier) VALUES (?, ?)');
  const updateCardholder = db.prepare('UPDATE cardholders SET name = ?, raw_identifier = ? WHERE id = ?');
  const deleteCardholder = db.prepare('DELETE FROM cardholders WHERE id = ?');

  router.get('/cardholders', (_request, response) => response.json(listCardholders.all()));
  router.post('/cardholders', (request, response) => {
    const body = jsonObject(request.body);
    const name = textField(body.name, 'Name', 100);
    const identifier = textField(body.raw_identifier ?? null, 'Statement identifier', 120, true);
    const { lastInsertRowid } = addCardholder.run(name, identifier);
    response.status(201).json(findCardholder.get(lastInsertRowid));
  });
  router.patch('/cardholders/:id', (request, response) => {
    const id = integer(request.params.id, 'Cardmember ID');
    const existing = findCardholder.get(id);
    if (!existing) return response.status(404).json({ error: 'Cardmember not found.' });

    const body = jsonObject(request.body);
    const name = Object.hasOwn(body, 'name') ? textField(body.name, 'Name', 100) : existing.name;
    const identifier = Object.hasOwn(body, 'raw_identifier')
      ? textField(body.raw_identifier, 'Statement identifier', 120, true)
      : existing.raw_identifier;
    updateCardholder.run(name, identifier, id);
    return response.json(findCardholder.get(id));
  });
  router.delete('/cardholders/:id', (request, response) => {
    const id = integer(request.params.id, 'Cardmember ID');
    if (!deleteCardholder.run(id).changes) return response.status(404).json({ error: 'Cardmember not found.' });
    return response.status(204).end();
  });

  const findHash = db.prepare('SELECT id FROM transactions WHERE tx_hash = ?');
  const findFingerprint = db.prepare('SELECT id FROM transactions WHERE source_key = ? AND fingerprint = ? LIMIT 1');
  const attachReference = db.prepare('UPDATE transactions SET statement_reference = ?, tx_hash = ? WHERE id = ?');
  const insert = db.prepare(`
    INSERT INTO transactions (
      tx_date, merchant, amount, kind, cardholder_id, source_account, source_key,
      statement_reference, fingerprint, tx_hash
    ) VALUES (
      @tx_date, @merchant, @amount, @kind, @cardholder_id, @source_account, @source_key,
      @statement_reference, @fingerprint, @tx_hash
    )
  `);
  const insertStatement = db.transaction((transactions) => {
    let imported = 0;
    for (const entry of transactions) {
      const { source_key: account, statement_reference: reference, fingerprint } = entry;
      const fallback = hash(account, 'row', fingerprint);
      const tx_hash = reference ? hash(account, 'reference', reference) : fallback;

      if (findHash.get(tx_hash)) continue;

      if (reference) {
        const earlier = findHash.get(fallback);
        if (earlier) {
          attachReference.run(reference, tx_hash, earlier.id);
          continue;
        }
      } else if (findFingerprint.get(account, fingerprint)) {
        continue;
      }

      insert.run({ ...entry, tx_hash });
      imported += 1;
    }
    return { imported, skippedDuplicates: transactions.length - imported };
  });

  function readImport(request) {
    const statement = readStatement(request.file.buffer);
    const mapping = readMapping(request.body?.mapping, statement.headers);
    return analyzeStatement(statement, mapping, listCardholders.all());
  }

  router.post('/preview-csv', csvUpload, (request, response) => {
    if (!Object.hasOwn(request.body, 'mapping')) {
      return response.json(previewStatement(readStatement(request.file.buffer)));
    }
    const { transactions, rejectedRows, stats } = readImport(request);
    return response.json({ stats, rejectedRows, samples: transactions.slice(0, 6).map((entry) => ({
      tx_date: entry.tx_date,
      merchant: entry.merchant,
      amount: entry.amount,
      kind: entry.kind,
      cardholder_id: entry.cardholder_id,
    })) });
  });
  router.post('/upload-csv', csvUpload, (request, response) => {
    const { transactions, rejectedRows } = readImport(request);
    const { imported, skippedDuplicates } = insertStatement.immediate(transactions);
    let from = null;
    let to = null;
    for (const { tx_date } of transactions) {
      if (!from || tx_date < from) from = tx_date;
      if (!to || tx_date > to) to = tx_date;
    }
    response.json({ imported, skippedDuplicates, rejectedRows, from, to });
  });

  const listImports = db.prepare(`
    SELECT source_key,
      MIN(source_account) AS source_account,
      COUNT(*) AS transaction_count,
      MIN(tx_date) AS date_from,
      MAX(tx_date) AS date_to,
      SUM(CASE WHEN kind = 'purchase' THEN 1 ELSE 0 END) AS purchases,
      SUM(CASE WHEN kind = 'credit' THEN 1 ELSE 0 END) AS credits,
      SUM(CASE WHEN kind = 'payment' THEN 1 ELSE 0 END) AS payments
    FROM transactions
    GROUP BY source_key
    ORDER BY date_to DESC, source_account COLLATE NOCASE
  `);
  const findImport = db.prepare(`
    SELECT MIN(source_account) AS source_account, COUNT(*) AS transaction_count
    FROM transactions WHERE source_key = ?
  `);
  const deleteImport = db.prepare('DELETE FROM transactions WHERE source_key = ?');
  const removeImport = db.transaction((sourceKey, expectedCount) => {
    const existing = findImport.get(sourceKey);
    if (!existing.transaction_count) return { status: 'missing' };
    if (existing.transaction_count !== expectedCount) {
      return { status: 'changed', transactionCount: existing.transaction_count };
    }
    return {
      status: 'deleted',
      sourceAccount: existing.source_account,
      deleted: deleteImport.run(sourceKey).changes,
    };
  });

  router.get('/imports', (_request, response) => response.json(listImports.all()));
  router.delete('/imports', (request, response) => {
    const body = jsonObject(request.body);
    const sourceKey = textField(body.source_key, 'Source account key', 120);
    const expectedCount = integer(body.expected_count, 'Expected transaction count', 50_000);
    const result = removeImport.immediate(sourceKey, expectedCount);
    if (result.status === 'missing') {
      return response.status(404).json({ error: 'Imported data not found. Refresh and try again.' });
    }
    if (result.status === 'changed') {
      return response.status(409).json({
        error: `This source account now has ${result.transactionCount.toLocaleString('en-US')} transactions. Refresh before deleting it.`,
      });
    }
    return response.json({ source_account: result.sourceAccount, deleted: result.deleted });
  });

  const fields = 'id, tx_date, merchant, amount, kind, category, cardholder_id, source_account';
  const findTransaction = db.prepare(`SELECT ${fields} FROM transactions WHERE id = ?`);
  const updateTransaction = db.prepare(`
    UPDATE transactions SET kind = ?, cardholder_id = ?, category = ? WHERE id = ?
  `);
  router.get('/transactions', (request, response) => {
    const query = request.query;
    const { from, to } = period(query);
    const page = integer(query.page ?? 1, 'Page', 1_000_000);
    const pageSize = integer(query.pageSize ?? 25, 'Page size', 200);
    const conditions = [];
    const params = {};
    if (from) {
      conditions.push('tx_date >= @from');
      params.from = from;
    }
    if (to) {
      conditions.push('tx_date <= @to');
      params.to = to;
    }
    if (query.kind !== undefined) {
      if (!KINDS.includes(query.kind)) throw invalid('Select a valid transaction type.');
      conditions.push('kind = @kind');
      params.kind = query.kind;
    }
    if (query.unassigned !== undefined && !['true', 'false'].includes(query.unassigned)) {
      throw invalid('Unassigned must be true or false.');
    }
    if (query.unassigned === 'true') {
      if (query.cardholderId !== undefined) throw invalid('Choose a cardmember or Unassigned.');
      conditions.push('cardholder_id IS NULL');
    } else if (query.cardholderId !== undefined) {
      conditions.push('cardholder_id = @cardholder_id');
      params.cardholder_id = integer(query.cardholderId, 'Cardmember ID');
    }
    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const { total } = db.prepare(`SELECT COUNT(*) AS total FROM transactions ${where}`).get(params);
    const transactions = db.prepare(`
      SELECT ${fields} FROM transactions ${where}
      ORDER BY tx_date DESC, id DESC LIMIT @pageSize OFFSET @offset
    `).all({ ...params, pageSize, offset: (page - 1) * pageSize });
    response.json({ transactions, total, page, pageSize });
  });

  router.patch('/transactions/:id', (request, response) => {
    const id = integer(request.params.id, 'Transaction ID');
    const existing = findTransaction.get(id);
    if (!existing) return response.status(404).json({ error: 'Transaction not found.' });

    const body = jsonObject(request.body);
    const kind = Object.hasOwn(body, 'kind') ? body.kind : existing.kind;
    if (!KINDS.includes(kind) || (kind === 'purchase') !== (existing.amount >= 0)) {
      throw invalid('Only negative entries can be classified as payments or credits.');
    }

    let cardholderId = kind === existing.kind ? existing.cardholder_id : null;
    if (Object.hasOwn(body, 'cardholder_id')) {
      cardholderId = body.cardholder_id;
      if (cardholderId !== null && (!Number.isSafeInteger(cardholderId)
        || cardholderId < 1 || !findCardholder.get(cardholderId))) {
        throw invalid('Select an existing cardmember or Unassigned.');
      }
    }
    const category = Object.hasOwn(body, 'category')
      ? textField(body.category, 'Category', 100, true)
      : existing.category;

    updateTransaction.run(kind, cardholderId, category, id);
    return response.json(findTransaction.get(id));
  });

  const summarize = db.prepare(`
    SELECT cardholder_id,
      SUM(CASE WHEN tx_date < @from THEN amount ELSE 0 END) AS opening_balance,
      SUM(CASE WHEN tx_date >= @from AND kind = 'purchase' THEN amount ELSE 0 END) AS purchases,
      SUM(CASE WHEN tx_date >= @from AND kind = 'credit' THEN -amount ELSE 0 END) AS credits,
      SUM(CASE WHEN tx_date >= @from AND kind = 'payment' THEN -amount ELSE 0 END) AS payments,
      SUM(CASE WHEN tx_date >= @from THEN 1 ELSE 0 END) AS activity_count,
      COUNT(*) AS through_count,
      SUM(CASE WHEN kind = 'payment' THEN 1 ELSE 0 END) AS through_payments
    FROM transactions
    WHERE tx_date <= @to
    GROUP BY cardholder_id
  `);
  router.get('/summary', (request, response) => {
    const bounds = period(request.query, true);
    const byCardholder = new Map(summarize.all(bounds).map(({ cardholder_id, ...totals }) => [cardholder_id, totals]));
    const cardholders = listCardholders.all().map(({ id, name }) => {
      const { opening_balance, purchases, credits, payments, activity_count } = byCardholder.get(id) ?? totalsEmpty;
      const closing_balance = opening_balance + purchases - credits - payments;
      return {
        id, name, opening_balance, purchases, credits, payments, activity_count, closing_balance,
        amount_due: Math.max(0, closing_balance),
        credit_carried: Math.max(0, -closing_balance),
      };
    });
    const unassigned = byCardholder.get(null) ?? totalsEmpty;
    response.json({ ...bounds, cardholders, unassigned });
  });

  return router;
}
