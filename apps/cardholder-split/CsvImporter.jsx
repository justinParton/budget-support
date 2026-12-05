import { useRef, useState } from 'react';
import { ArrowRight, Check, ChevronsUpDown, FileSpreadsheet, Plus, Upload, X } from 'lucide-react';
import { calendarDate, kindLabels, money, sendCsv } from './clientApi.js';

const columnNames = {
  date: ['date', 'transaction date', 'trans date', 'posting date', 'posted date'],
  merchant: ['description', 'merchant', 'merchant name', 'transaction description', 'payee', 'memo'],
  amount: ['amount', 'transaction amount', 'total'],
  charge: ['charge', 'charges', 'debit', 'debits', 'withdrawal'],
  credit: ['credit', 'credits', 'deposit', 'refund'],
  cardholder: ['card member', 'cardmember', 'card member name', 'cardmember name', 'cardholder',
    'card holder', 'cardholder name', 'card user', 'authorized user', 'last 4', 'last four', 'card last 4'],
  reference: ['reference', 'reference id', 'reference number', 'transaction id',
    'transaction reference', 'confirmation number', 'transaction number'],
  type: ['transaction type', 'activity type', 'type', 'category'],
};

function defaultMapping(headers) {
  const normalized = headers.map((name) => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
  function guess(key) {
    const value = normalized.findIndex((name) => columnNames[key].includes(name));
    return value === -1 ? null : value;
  }
  const merchant = guess('merchant');
  const amount = guess('amount');
  const charge = guess('charge');
  const credit = guess('credit');
  return {
    date: guess('date'), merchant, amount, charge, credit, cardholder: guess('cardholder'),
    reference: guess('reference'), amountMode: amount === null && charge !== null && credit !== null ? 'separate' : 'signed',
    chargeSign: 'positive', dateFormat: 'mdy', sourceAccount: '',
    paymentColumn: guess('type') ?? merchant,
    paymentValues: [],
  };
}

function Column({ label, headers, value, onChange, required = false }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value ?? ''} required={required} onChange={(event) => {
        onChange(event.target.value === '' ? null : Number(event.target.value));
      }}>
        <option value="">{required ? 'Select a column' : 'None'}</option>
        {headers.map((header, index) => (
          <option key={index} value={index}>{header ? `${index + 1}. ${header}` : `Column ${index + 1}`}</option>
        ))}
      </select>
    </label>
  );
}

function RejectedRows({ rows }) {
  if (!rows.length) return null;
  return (
    <details className="rejected-rows">
      <summary><ChevronsUpDown size={16} /> View {rows.length} rejected {rows.length === 1 ? 'row' : 'rows'}</summary>
      <ul>
        {rows.map(({ line, reason }) => <li key={line}><strong>Line {line}</strong> {reason}</li>)}
      </ul>
    </details>
  );
}

export default function CsvImporter({ cardholders, onImported, onViewPeriod }) {
  const picker = useRef(null);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [mapping, setMapping] = useState(null);
  const [review, setReview] = useState(null);
  const [result, setResult] = useState(null);
  const [paymentInput, setPaymentInput] = useState('');
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function chooseFile(nextFile) {
    if (!nextFile || busy) return;
    setError('');
    if (nextFile.size > 10 * 1024 * 1024) {
      setError('Choose a CSV smaller than 10 MB.');
      return;
    }
    setBusy(true);
    try {
      const data = await sendCsv('/preview-csv', nextFile);
      setFile(nextFile);
      setPreview(data);
      setMapping(defaultMapping(data.headers));
      setPaymentInput('');
      setReview(null);
      setResult(null);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  function update(key, value) {
    setMapping((previous) => ({ ...previous, [key]: value }));
  }

  function addPaymentValue(value) {
    const trimmed = value.trim();
    if (!trimmed || mapping.paymentValues.length >= 100
      || mapping.paymentValues.some((existing) => existing.toLowerCase() === trimmed.toLowerCase())) return;
    update('paymentValues', [...mapping.paymentValues, trimmed]);
    setPaymentInput('');
  }

  async function reviewImport(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await sendCsv('/preview-csv', file, mapping);
      setReview(data);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  async function importStatement() {
    setBusy(true);
    setError('');
    try {
      const data = await sendCsv('/upload-csv', file, mapping);
      setResult(data);
      onImported();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  const paymentOptions = preview?.options[mapping?.paymentColumn] ?? [];
  const suggestions = paymentOptions
    .filter((value) => /\b(payment|paymt|pmt|autopay)\b/i.test(value) && !mapping.paymentValues.includes(value))
    .slice(0, 4);
  const validRows = review ? review.stats.purchase + review.stats.credit + review.stats.payment : 0;

  return (
    <div className="importer-body">
      <input ref={picker} type="file" accept=".csv,text/csv" hidden aria-label="Statement file" onChange={(event) => {
        const selected = event.target.files?.[0];
        event.target.value = '';
        chooseFile(selected);
      }} />
      {error && <p className="message message-error" role="alert">{error}</p>}

      {!file && (
        <div className={'drop-zone' + (dragging ? ' dragging' : '')}
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            chooseFile(event.dataTransfer.files?.[0]);
          }}>
          <span className="drop-icon"><Upload size={23} /></span>
          <div><strong>Drop a statement CSV here</strong><p>Choose a comma-separated file up to 10 MB.</p></div>
          <button className="button button-primary" type="button" disabled={busy} onClick={() => picker.current.click()}>
            {busy ? 'Reading file…' : 'Choose file'}
          </button>
        </div>
      )}

      {file && (
        <div className="file-strip">
          <FileSpreadsheet size={20} />
          <div><strong>{file.name}</strong><span>{preview.rowCount.toLocaleString()} statement rows</span></div>
          <button className="button" type="button" onClick={() => picker.current.click()} disabled={busy}>Change file</button>
        </div>
      )}

      {file && !review && (
        <form onSubmit={reviewImport}>
          <div className="mapping-grid">
            <label className="field"><span>Source account</span><input value={mapping.sourceAccount}
              onChange={(event) => update('sourceAccount', event.target.value)} placeholder="e.g. Household Visa" required maxLength={120} /></label>
            <Column label="Date column" headers={preview.headers} value={mapping.date} onChange={(value) => update('date', value)} required />
            <label className="field"><span>Date format</span>
              <select value={mapping.dateFormat} onChange={(event) => update('dateFormat', event.target.value)}>
                <option value="mdy">Month / day / year</option>
                <option value="dmy">Day / month / year</option>
                <option value="ymd">Year / month / day</option>
              </select>
            </label>
            <Column label="Description column" headers={preview.headers} value={mapping.merchant} onChange={(value) => update('merchant', value)} required />
            <Column label="Cardmember column" headers={preview.headers} value={mapping.cardholder} onChange={(value) => update('cardholder', value)} />
            <Column label="Reference column" headers={preview.headers} value={mapping.reference} onChange={(value) => update('reference', value)} />
            <label className="field"><span>Amount layout</span>
              <select value={mapping.amountMode} onChange={(event) => update('amountMode', event.target.value)}>
                <option value="signed">One amount column</option>
                <option value="separate">Separate charge and credit columns</option>
              </select>
            </label>
            {mapping.amountMode === 'signed' ? <>
              <Column label="Amount column" headers={preview.headers} value={mapping.amount} onChange={(value) => update('amount', value)} required />
              <label className="field"><span>Charge sign</span>
                <select value={mapping.chargeSign} onChange={(event) => update('chargeSign', event.target.value)}>
                  <option value="positive">Charges are positive</option>
                  <option value="negative">Charges are negative</option>
                </select>
              </label>
            </> : <>
              <Column label="Charge column" headers={preview.headers} value={mapping.charge} onChange={(value) => update('charge', value)} required />
              <Column label="Credit column" headers={preview.headers} value={mapping.credit} onChange={(value) => update('credit', value)} required />
            </>}
          </div>

          <fieldset className="payment-rules">
            <legend>Identify payments</legend>
            <p>Add the exact description or transaction type the statement uses for payments.</p>
            <div className="rule-controls">
              <Column label="Payment rule column" headers={preview.headers} value={mapping.paymentColumn} onChange={(value) => {
                setMapping((previous) => ({ ...previous, paymentColumn: value, paymentValues: [] }));
                setPaymentInput('');
              }} />
              <label className="field"><span>Payment value</span>
                <input value={paymentInput} list="statement-payment-values" maxLength={500} placeholder="e.g. PAYMENT" disabled={mapping.paymentColumn === null}
                  onChange={(event) => setPaymentInput(event.target.value)} onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addPaymentValue(paymentInput);
                    }
                  }} />
              </label>
              <datalist id="statement-payment-values">{paymentOptions.map((option) => <option key={option} value={option} />)}</datalist>
              <button className="button" type="button" disabled={!paymentInput.trim() || mapping.paymentColumn === null}
                onClick={() => addPaymentValue(paymentInput)}><Plus size={16} /> Add value</button>
            </div>
            {(mapping.paymentValues.length > 0 || suggestions.length > 0) && (
              <div className="rule-tags">
                {mapping.paymentValues.map((value) => (
                  <button key={value} type="button" className="rule-tag selected" aria-label={'Remove payment value ' + value}
                    onClick={() => update('paymentValues', mapping.paymentValues.filter((item) => item !== value))}>
                    {value}<X size={14} />
                  </button>
                ))}
                {suggestions.map((value) => (
                  <button key={value} type="button" className="rule-tag" onClick={() => addPaymentValue(value)}>
                    <Plus size={14} /> {value}
                  </button>
                ))}
              </div>
            )}
          </fieldset>

          {!!preview.samples.length && <details className="raw-preview">
            <summary>Preview source rows</summary>
            <div className="table-scroll">
              <table>
                <thead><tr>{preview.headers.map((header, index) => (
                  <th key={index} scope="col">{header || 'Column ' + (index + 1)}</th>
                ))}</tr></thead>
                <tbody>{preview.samples.map((row, index) => (
                  <tr key={index}>{preview.headers.map((_header, column) => <td key={column}>{row[column]}</td>)}</tr>
                ))}</tbody>
              </table>
            </div>
          </details>}
          <div className="form-actions">
            <button className="button button-primary" type="submit" disabled={busy || !!paymentInput.trim()}>
              {busy ? 'Checking rows…' : 'Review import'} <ArrowRight size={16} />
            </button>
            {!!paymentInput.trim() && <span>Add or clear the payment value to continue.</span>}
          </div>
        </form>
      )}

      {review && !result && (
        <div className="import-review">
          <div className="review-counts">
            {Object.entries(review.stats).map(([kind, count]) => (
              <span key={kind}><strong>{count}</strong> {kind === 'purchase' ? 'Purchases' : kind === 'payment' ? 'Payments' : 'Credits'}</span>
            ))}
            <span><strong>{review.rejectedRows.length}</strong> Invalid</span>
          </div>
          {!!review.samples.length && <div className="table-scroll review-table">
            <table>
              <thead><tr><th scope="col">Date</th><th scope="col">Description</th><th scope="col">Type</th><th scope="col">Cardmember</th><th scope="col">Amount</th></tr></thead>
              <tbody>{review.samples.map((row, index) => (
                <tr key={index}>
                  <td>{calendarDate(row.tx_date)}</td><td>{row.merchant}</td><td>{kindLabels[row.kind]}</td>
                  <td>{cardholders.find(({ id }) => id === row.cardholder_id)?.name ?? 'Unassigned'}</td>
                  <td className="numeric">{money(row.amount)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>}
          <RejectedRows rows={review.rejectedRows} />
          <div className="form-actions">
            <button className="button button-primary" onClick={importStatement} disabled={busy || !validRows}>
              <Upload size={16} /> {busy ? 'Importing…' : 'Import ' + validRows + (validRows === 1 ? ' row' : ' rows')}
            </button>
            <button className="button" type="button" onClick={() => setReview(null)} disabled={busy}>Back to mapping</button>
          </div>
        </div>
      )}

      {result && (
        <div className="import-review" role="status">
          <div className="message message-success"><Check size={18} />
            <strong>{result.imported} imported</strong><span>{result.skippedDuplicates} duplicates · {result.rejectedRows.length} rejected</span>
          </div>
          <RejectedRows rows={result.rejectedRows} />
          {result.from && <div className="form-actions">
            <button className="button" type="button" onClick={() => onViewPeriod({ from: result.from, to: result.to })}>
              View statement dates <ArrowRight size={16} />
            </button>
          </div>}
        </div>
      )}
    </div>
  );
}
