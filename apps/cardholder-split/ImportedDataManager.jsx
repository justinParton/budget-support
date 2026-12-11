import { useEffect, useState } from 'react';
import { Database, RefreshCw, Trash2 } from 'lucide-react';
import { calendarDate, request, save } from './clientApi.js';

const number = new Intl.NumberFormat('en-US');

export default function ImportedDataManager({ onChanged }) {
  const [imports, setImports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [removing, setRemoving] = useState(null);
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function load(signal) {
    setLoading(true);
    setError('');
    try {
      setImports(await request('/imports', { signal }));
    } catch (cause) {
      if (!signal?.aborted) setError(cause.message);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, []);

  function prepare(item) {
    setRemoving(item.source_key);
    setConfirmation('');
    setError('');
    setSuccess('');
  }

  async function remove(item) {
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const result = await save('/imports', 'DELETE', {
        source_key: item.source_key,
        expected_count: item.transaction_count,
      });
      setImports((items) => items.filter(({ source_key }) => source_key !== item.source_key));
      setRemoving(null);
      setConfirmation('');
      setSuccess(`${number.format(result.deleted)} transactions from ${result.source_account} were deleted.`);
      onChanged();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="manager-body imported-data-manager">
      <div className="data-manager-intro">
        <div>
          <strong>Source accounts</strong>
          <p>Deleting a source account permanently removes every transaction imported with that label.</p>
        </div>
        <button className="button" type="button" onClick={() => load()} disabled={busy}>
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      {error && <p className="message message-error" role="alert">{error}</p>}
      {success && <p className="message message-success" role="status">{success}</p>}
      {loading ? <p className="manager-empty" role="status">Loading imported data…</p>
        : imports.length === 0 ? <div className="manager-empty" role="status">
          <Database size={24} />
          <strong>No imported transactions</strong>
          <span>Imported source accounts will appear here.</span>
        </div>
        : <ul className="import-list">
          {imports.map((item) => {
            const isRemoving = removing === item.source_key;
            return <li key={item.source_key}>
              <div className="import-summary">
                <span className="member-icon"><Database size={17} /></span>
                <div>
                  <strong>{item.source_account}</strong>
                  <span>{calendarDate(item.date_from, true)} – {calendarDate(item.date_to, true)}</span>
                </div>
                <div className="import-count numeric">
                  <strong>{number.format(item.transaction_count)}</strong>
                  <span>{item.transaction_count === 1 ? 'transaction' : 'transactions'}</span>
                </div>
              </div>
              <div className="import-breakdown numeric">
                <span>{number.format(item.purchases)} purchases</span>
                <span>{number.format(item.credits)} credits</span>
                <span>{number.format(item.payments)} payments</span>
              </div>
              {isRemoving ? <div className="import-confirm">
                <div>
                  <strong>Delete all {number.format(item.transaction_count)} transactions?</strong>
                  <p>This cannot be undone. Type <b>DELETE</b> to confirm.</p>
                </div>
                <label className="field">
                  <span>Confirmation</span>
                  <input value={confirmation} autoFocus autoComplete="off" placeholder="DELETE"
                    onChange={(event) => setConfirmation(event.target.value)} disabled={busy} />
                </label>
                <div className="action-group">
                  <button className="button button-danger danger-solid" type="button"
                    onClick={() => remove(item)} disabled={busy || confirmation !== 'DELETE'}>
                    <Trash2 size={15} /> {busy ? 'Deleting…' : 'Delete transactions'}
                  </button>
                  <button className="button" type="button" onClick={() => {
                    setRemoving(null);
                    setConfirmation('');
                    setError('');
                  }} disabled={busy}>Cancel</button>
                </div>
              </div> : <button className="button button-danger" type="button" onClick={() => prepare(item)} disabled={busy}>
                <Trash2 size={15} /> Delete imported data
              </button>}
            </li>;
          })}
        </ul>}
    </div>
  );
}
