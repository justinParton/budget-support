import { useState } from 'react';
import { Pencil, Plus, Trash2, UserRound } from 'lucide-react';
import { request, save } from './clientApi.js';

export default function CardmemberManager({ cardholders, onChanged }) {
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function edit(cardholder) {
    setEditing(cardholder?.id ?? null);
    setName(cardholder?.name ?? '');
    setIdentifier(cardholder?.raw_identifier ?? '');
    setError('');
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const target = editing ? '/cardholders/' + editing : '/cardholders';
      await save(target, editing ? 'PATCH' : 'POST', { name, raw_identifier: identifier || null });
      edit(null);
      onChanged();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id) {
    setBusy(true);
    setError('');
    try {
      await request('/cardholders/' + id, { method: 'DELETE' });
      if (editing === id) edit(null);
      setRemoving(null);
      onChanged();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="manager-body">
      <form className="manager-form" onSubmit={submit}>
        <label className="field">
          <span>Cardmember name</span>
          <input value={name} placeholder="e.g. Jordan Lee" onChange={(event) => setName(event.target.value)} required maxLength={100} />
        </label>
        <label className="field">
          <span>Statement identifier <span className="optional">Optional</span></span>
          <input value={identifier} placeholder="e.g. J LEE or 1234" onChange={(event) => setIdentifier(event.target.value)} maxLength={120} />
        </label>
        <div className="action-group">
          <button className="button button-primary" type="submit" disabled={busy || !name.trim()}>
            {editing ? <Pencil size={15} /> : <Plus size={17} />}
            {editing ? 'Save changes' : 'Add cardmember'}
          </button>
          {editing && <button className="button" type="button" onClick={() => edit(null)} disabled={busy}>Cancel edit</button>}
        </div>
      </form>
      {error && <p className="message message-error" role="alert">{error}</p>}
      {cardholders.length > 0 && (
        <ul className="manager-list">
          {cardholders.map((cardholder) => (
            <li key={cardholder.id}>
              <span className="member-icon"><UserRound size={17} /></span>
              <div className="manager-person">
                <strong>{cardholder.name}</strong>
                <span>{cardholder.raw_identifier || 'Manual assignment'}</span>
              </div>
              {removing === cardholder.id ? (
                <div className="manager-confirm">
                  <span>Move this cardmember’s transactions to Unassigned?</span>
                  <div className="action-group">
                    <button className="button button-danger" type="button" onClick={() => remove(cardholder.id)} disabled={busy}>Remove</button>
                    <button className="button" type="button" onClick={() => setRemoving(null)} disabled={busy}>Cancel</button>
                  </div>
                </div>
              ) : (
                <div className="action-group">
                  <button className="button icon-button" type="button" aria-label={'Edit ' + cardholder.name} onClick={() => edit(cardholder)} disabled={busy}><Pencil size={15} /></button>
                  <button className="button icon-button button-danger" type="button" aria-label={'Remove ' + cardholder.name} onClick={() => setRemoving(cardholder.id)} disabled={busy}><Trash2 size={16} /></button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
