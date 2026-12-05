import { createHash } from 'node:crypto';
import { parse } from 'csv-parse/sync';

export const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_ROWS = 50_000;
const MAX_COLUMNS = 100;
const MAX_TEXT_LENGTH = 500;
const PAYMENT_WORD = /\b(?:payment|paymt|pmt|autopay)\b/i;

export function invalid(message) {
  return Object.assign(new Error(message), { status: 400 });
}

export function normalize(value) {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function hash(...values) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

export function validDate(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseDate(value, dateFormat) {
  const yearFirst = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value);
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value);
  let date;

  if (yearFirst) {
    const [, year, month, day] = yearFirst;
    date = year + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0');
  } else if (local && dateFormat !== 'ymd') {
    const [, first, second, year] = local;
    const [month, day] = dateFormat === 'dmy' ? [second, first] : [first, second];
    date = year + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0');
  }

  if (!validDate(date)) throw invalid('Invalid date for the selected date format.');
  return date;
}

function parseAmount(value) {
  const amount = /^([+\-])?\$?([+\-])?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(
    value.trim().replace(/^\(\s*(.*?)\s*\)$/, '-$1'),
  );
  if (!amount || (amount[1] && amount[2])) throw invalid('Invalid USD amount.');

  const cents = Number(amount[3].replaceAll(',', '')) * 100 + Number((amount[4] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents > 9_999_999_999) {
    throw invalid('Amount exceeds the supported range.');
  }
  return amount[1] === '-' || amount[2] === '-' ? -cents : cents;
}

function readAmount(cell, mapping) {
  if (mapping.amountMode === 'signed') {
    return parseAmount(cell(mapping.amount)) * (mapping.chargeSign === 'negative' ? -1 : 1);
  }

  const charge = cell(mapping.charge) ? Math.abs(parseAmount(cell(mapping.charge))) : 0;
  const credit = cell(mapping.credit) ? Math.abs(parseAmount(cell(mapping.credit))) : 0;
  if (charge && credit) throw invalid('The charge and credit columns both contain an amount.');
  if (!cell(mapping.charge) && !cell(mapping.credit)) throw invalid('No amount was supplied.');
  return charge - credit;
}

export function readStatement(buffer) {
  let rows;
  try {
    rows = parse(buffer, {
      bom: true,
      skip_empty_lines: true,
      relax_column_count: true,
      info: true,
      max_record_size: 65_536,
      to: MAX_ROWS + 2,
    });
  } catch (error) {
    const line = Number.isInteger(error.lines) ? ` (near line ${error.lines})` : '';
    throw invalid('Unable to read this CSV' + line + '. Check the delimiter and quotation marks.');
  }

  if (!rows.length) throw invalid('The CSV is empty.');
  const headers = rows.shift().record.map((header) => header.trim());
  if (headers.length < 3 || headers.length > MAX_COLUMNS) {
    throw invalid(`The CSV header must contain between 3 and ${MAX_COLUMNS} comma-separated columns.`);
  }
  if (rows.length > MAX_ROWS) throw invalid(`This CSV exceeds the ${MAX_ROWS.toLocaleString('en-US')}-row limit.`);
  return { headers, rows };
}

export function previewStatement({ headers, rows }) {
  const options = headers.map((_header, column) => {
    const values = new Map();
    for (const { record } of rows) {
      const label = record[column]?.trim() ?? '';
      if (label && label.length <= MAX_TEXT_LENGTH) {
        const existing = values.get(normalize(label));
        if (existing) existing.count += 1;
        else values.set(normalize(label), { label, count: 1 });
      }
    }

    return [...values.values()]
      .sort((first, second) => Number(PAYMENT_WORD.test(second.label)) - Number(PAYMENT_WORD.test(first.label))
        || second.count - first.count || first.label.localeCompare(second.label))
      .slice(0, 20)
      .map(({ label }) => label);
  });

  return {
    headers,
    options,
    rowCount: rows.length,
    samples: rows.slice(0, 4).map(({ record }) => record.map((value) => value.slice(0, 160))),
  };
}

export function readMapping(serialized, headers) {
  let input;
  try {
    input = JSON.parse(serialized);
  } catch {
    throw invalid('A column mapping is required.');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('A column mapping is required.');
  }

  const column = (key, label, optional = false) => {
    const value = input[key];
    if (optional && (value === null || value === undefined)) return null;
    if (!Number.isInteger(value) || value < 0 || value >= headers.length) {
      throw invalid(`Select a valid ${label} column.`);
    }
    return value;
  };
  if (!['signed', 'separate'].includes(input.amountMode)) throw invalid('Select an amount layout.');
  if (!['ymd', 'mdy', 'dmy'].includes(input.dateFormat)) throw invalid('Select a date format.');
  if (input.amountMode === 'signed' && !['positive', 'negative'].includes(input.chargeSign)) {
    throw invalid('Select the charge sign.');
  }
  const sourceAccount = typeof input.sourceAccount === 'string' ? input.sourceAccount.trim() : '';
  if (!sourceAccount || sourceAccount.length > 120) {
    throw invalid('Enter a source account label of 1 to 120 characters.');
  }
  const paymentValues = input.paymentValues ?? [];
  if (!Array.isArray(paymentValues) || paymentValues.length > 100 || paymentValues.some(
    (value) => typeof value !== 'string' || !value.trim() || value.length > MAX_TEXT_LENGTH,
  )) {
    throw invalid('Payment rules must contain up to 100 nonempty values.');
  }
  const paymentColumn = column('paymentColumn', 'payment rule', paymentValues.length === 0);

  const mapping = {
    amountMode: input.amountMode,
    chargeSign: input.chargeSign,
    dateFormat: input.dateFormat,
    date: column('date', 'date'),
    merchant: column('merchant', 'description'),
    cardholder: column('cardholder', 'cardmember', true),
    reference: column('reference', 'reference', true),
    paymentColumn,
    paymentValues: new Set(paymentValues.map(normalize)),
    sourceAccount,
    sourceKey: normalize(sourceAccount),
  };

  if (mapping.amountMode === 'signed') {
    mapping.amount = column('amount', 'amount');
  } else {
    mapping.charge = column('charge', 'charge');
    mapping.credit = column('credit', 'credit');
  }

  const distinctColumns = [
    mapping.date, mapping.merchant, mapping.cardholder, mapping.reference,
    mapping.amount, mapping.charge, mapping.credit,
  ].filter(Number.isInteger);
  if (new Set(distinctColumns).size !== distinctColumns.length) {
    throw invalid('Use a different column for each mapped transaction field.');
  }
  return mapping;
}

function matchCardholder(raw, rules) {
  const identifier = normalize(raw);
  if (!identifier) return null;
  const lastFour = /(?:^|\D)(\d{4})$/.exec(identifier)?.[1]
    ?? /^(?:[x*\d -]+)(\d{4})$/i.exec(identifier)?.[1];
  const matches = rules.filter((rule) => rule.identifier === identifier
    || (lastFour && rule.identifier === lastFour));
  return matches.length === 1 ? matches[0].id : null;
}

export function analyzeStatement({ headers, rows }, mapping, cardholders) {
  const rules = cardholders.filter((cardholder) => cardholder.raw_identifier)
    .map(({ id, raw_identifier }) => ({ id, identifier: normalize(raw_identifier) }));
  const stats = { purchase: 0, credit: 0, payment: 0 };
  const transactions = [];
  const rejectedRows = [];

  for (const { record, info } of rows) {
    const cell = (column) => record[column]?.trim() ?? '';
    try {
      if (record.length !== headers.length) throw invalid('The number of cells differs from the header.');
      const date = parseDate(cell(mapping.date), mapping.dateFormat);
      const merchant = cell(mapping.merchant);
      if (!merchant || merchant.length > MAX_TEXT_LENGTH) {
        throw invalid('Description must contain 1 to 500 characters.');
      }
      const amount = readAmount(cell, mapping);
      const matchesPayment = mapping.paymentValues.has(normalize(cell(mapping.paymentColumn)));
      if (matchesPayment && amount >= 0) {
        throw invalid('The payment rule matched a charge. Check the rule and amount layout.');
      }
      const kind = matchesPayment ? 'payment' : amount < 0 ? 'credit' : 'purchase';
      const reference = cell(mapping.reference) || null;
      if (reference && reference.length > MAX_TEXT_LENGTH) throw invalid('Transaction reference is too long.');

      transactions.push({
        tx_date: date,
        merchant,
        amount,
        kind,
        cardholder_id: kind === 'payment' ? null : matchCardholder(cell(mapping.cardholder), rules),
        source_account: mapping.sourceAccount,
        source_key: mapping.sourceKey,
        statement_reference: reference,
        fingerprint: hash(date, normalize(merchant), amount),
      });
      stats[kind] += 1;
    } catch (error) {
      if (error.status !== 400) throw error;
      rejectedRows.push({ line: info.lines, reason: error.message });
    }
  }

  return { transactions, rejectedRows, stats };
}
