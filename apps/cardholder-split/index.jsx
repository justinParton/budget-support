import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownLeft, ArrowRight, CalendarDays, ChevronLeft, ChevronRight, CircleDollarSign, Database,
  ClipboardList, FileSpreadsheet, ListFilter, Plus, Upload, UsersRound, X,
} from 'lucide-react';
import CardmemberManager from './CardmemberManager.jsx';
import CsvImporter from './CsvImporter.jsx';
import ImportedDataManager from './ImportedDataManager.jsx';
import { calendarDate, currentMonth, kindLabels, money, moveMonth, periodLabel, request, save } from './clientApi.js';
import './styles.css';

function PeriodControl({ period, onChange }) {
  const [showRange, setShowRange] = useState(false);
  const [draft, setDraft] = useState({ from: '', to: '' });

  function showDateRange() {
    if (period.from) setDraft({ from: period.from, to: period.to });
    setShowRange((open) => !open);
  }

  return (
    <div className="period-controls">
      <div className="date-controls">
        {period.month ? (
          <div className="month-control">
            <button type="button" aria-label="Previous month" disabled={period.month === '1000-01'}
              onClick={() => onChange({ month: moveMonth(period.month, -1) })}><ChevronLeft size={17} /></button>
            <label>
              <input type="month" aria-label="Statement month" min="1000-01" max="9999-12" value={period.month}
                onChange={(event) => {
                  if (/^[1-9]\d{3}-\d{2}$/.test(event.target.value)) onChange({ month: event.target.value });
                }} />
            </label>
            <button type="button" aria-label="Next month" disabled={period.month === '9999-12'}
              onClick={() => onChange({ month: moveMonth(period.month, 1) })}><ChevronRight size={17} /></button>
          </div>
        ) : (
          <button className="button" type="button" onClick={() => onChange({ month: currentMonth() })}>
            <CalendarDays size={16} /> Current month
          </button>
        )}
        <button className="button" type="button" aria-expanded={showRange} onClick={showDateRange}>Date range</button>
        {!period.month && <span className="range-label">{periodLabel(period)}</span>}
      </div>
      {showRange && <form className="date-range-form" onSubmit={(event) => {
        event.preventDefault();
        if (draft.from && draft.to && draft.from <= draft.to) {
          onChange(draft);
          setShowRange(false);
        }
      }}>
        <label className="field"><span>From</span><input type="date" required value={draft.from} min="1000-01-01" max={draft.to || '9999-12-31'}
          onChange={(event) => setDraft({ ...draft, from: event.target.value })} /></label>
        <label className="field"><span>Through</span><input type="date" required value={draft.to} min={draft.from || '1000-01-01'} max="9999-12-31"
          onChange={(event) => setDraft({ ...draft, to: event.target.value })} /></label>
        <button className="button button-primary" type="submit">Apply dates</button>
      </form>}
    </div>
  );
}

function Overview({ summary, error, period, onMembers, onReview }) {
  const members = summary?.cardholders ?? [];
  const totalDue = members.reduce((total, member) => total + member.amount_due, 0);
  const purchases = members.reduce((total, member) => total + member.purchases, 0);
  const payments = members.reduce((total, member) => total + member.payments, 0);
  const credits = members.reduce((total, member) => total + member.credits, 0);
  const unassigned = summary?.unassigned;

  return (
    <section className="overview-grid" aria-label="Balance overview" aria-busy={!summary && !error}>
      <div className="balance-overview">
        <div className="balance-total">
          <div>
            <h2>Amount due</h2>
            <div className="total-figure numeric">{summary ? money(totalDue) : '—'}</div>
            <p>Based on assigned activity through {summary ? calendarDate(summary.to, true) : periodLabel(period)}.</p>
          </div>
          <CircleDollarSign size={24} strokeWidth={1.5} aria-hidden="true" />
        </div>
        <div className="period-metrics">
          <div><span>Period purchases</span><strong className="numeric">{summary ? money(purchases) : '—'}</strong></div>
          <div><span>Period payments</span><strong className="numeric">{summary ? money(payments) : '—'}</strong></div>
          <div><span>Period credits</span><strong className="numeric">{summary ? money(credits) : '—'}</strong></div>
        </div>
      </div>

      <div className="assignment-overview">
        <div className="assignment-title">
          <ClipboardList size={19} />
          <h2>Needs assignment</h2>
          {unassigned && <span className="queue-count numeric">{unassigned.through_count}</span>}
        </div>
        {unassigned?.through_count > 0 ? <>
          <p>{unassigned.through_payments} {unassigned.through_payments === 1 ? 'payment' : 'payments'} and {
            unassigned.through_count - unassigned.through_payments
          } other entries through {calendarDate(summary.to)}.</p>
          <div className="assignment-detail numeric">
            <span>Unassigned period purchases</span><strong>{money(unassigned.purchases)}</strong>
          </div>
          <button className="text-action" type="button" onClick={onReview}>Review transactions <ArrowRight size={16} /></button>
        </> : <p>{summary ? 'No transactions need assignment through this period.' : error ? 'Assignment counts are unavailable.' : 'Checking for unassigned transactions…'}</p>}
      </div>

      {!!summary && <section className="member-section" aria-labelledby="member-balance-title">
        <div className="section-heading">
          <h2 id="member-balance-title">By cardmember</h2>
          {!members.length && <button className="text-action" type="button" onClick={onMembers}><Plus size={17} /> Add a cardmember</button>}
        </div>
        {members.length ? <div className="member-grid">
          {members.map((member) => <article key={member.id} className="member-card">
            <div className="member-heading">
              <span className="member-icon" aria-hidden="true">{member.name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join('').toUpperCase()}</span>
              <h3>{member.name}</h3>
            </div>
            <div className="member-due numeric"><span>Amount due</span><strong>{money(member.amount_due)}</strong></div>
            {!!member.credit_carried && <p className="carry-credit"><ArrowDownLeft size={15} /> {money(member.credit_carried)} credit carried forward</p>}
            <dl className="member-metrics numeric">
              <div><dt>Opening balance</dt><dd>{money(member.opening_balance)}</dd></div>
              <div><dt>Purchases</dt><dd>{money(member.purchases)}</dd></div>
              <div><dt>Payments</dt><dd>{money(member.payments)}</dd></div>
              <div><dt>Credits</dt><dd>{money(member.credits)}</dd></div>
            </dl>
          </article>)}
        </div> : <p className="member-empty">Add cardmembers and their statement identifiers to track who owes what.</p>}
      </section>}
    </section>
  );
}

function CategoryInput({ transaction, disabled, onChange }) {
  const [value, setValue] = useState(transaction.category ?? '');
  useEffect(() => {
    setValue(transaction.category ?? '');
  }, [transaction.category]);

  return <input className="category-input" aria-label={'Category for ' + transaction.merchant} value={value} placeholder="Add category"
    maxLength={100} disabled={disabled} onChange={(event) => setValue(event.target.value)}
    onBlur={() => {
      const next = value.trim();
      if (next !== (transaction.category ?? '')) onChange({ category: next || null });
    }}
    onKeyDown={(event) => {
      if (event.key === 'Enter') event.currentTarget.blur();
      if (event.key === 'Escape') setValue(transaction.category ?? '');
    }} />;
}

function TransactionTable({ cardholders, data, loading, error, queue, member, kind, page, pending, patchError,
  onQueue, onMember, onKind, onPage, onPatch, onImport, onRetry }) {
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 25)));

  return (
    <section className="transaction-panel" aria-labelledby="transactions-title">
      <div className="table-heading">
        <div className="section-heading">
          <h2 id="transactions-title">Transactions</h2>
          {data && <span className="table-count numeric">{data.total}</span>}
        </div>
        <div className="transaction-filters">
          <div className="segmented" aria-label="Transaction view">
            <button type="button" aria-pressed={!queue} onClick={() => onQueue(false)}>Period activity</button>
            <button type="button" aria-pressed={queue} onClick={() => onQueue(true)}>Needs assignment</button>
          </div>
          <div className="filter-fields">
            <ListFilter size={16} aria-hidden="true" />
            {!queue && <select aria-label="Filter by cardmember" value={member} onChange={(event) => onMember(event.target.value)}>
              <option value="all">All cardmembers</option><option value="unassigned">Unassigned</option>
              {cardholders.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>}
            <select aria-label="Filter by transaction type" value={kind} onChange={(event) => onKind(event.target.value)}>
              <option value="all">All types</option>
              {Object.entries(kindLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
        </div>
      </div>

      {patchError && <p className="message message-error table-message" role="alert">{patchError}</p>}
      {error ? <div className="table-empty" role="alert">
        <strong>Couldn’t load transactions</strong><p>{error}</p><button type="button" className="button" onClick={onRetry}>Try again</button>
      </div> : !data ? <div className="table-empty" role="status"><p>Loading transactions…</p></div>
        : !data.transactions.length ? <div className="table-empty">
          <span className="drop-icon"><FileSpreadsheet size={23} /></span>
          <div>
            <strong>{queue ? 'No matching unassigned transactions' : 'No transactions in this view'}</strong>
            <p>{queue ? 'Payments and unmatched rows appear here until you assign them.'
              : member === 'all' && kind === 'all' ? 'Import a CSV statement or choose another date range.'
              : 'Change the cardmember or transaction type filter to see more activity.'}</p>
          </div>
          {!queue && <button className="button" type="button" onClick={onImport}><Upload size={16} /> Import CSV</button>}
        </div> : <div className="table-scroll transaction-scroll" aria-busy={loading}>
          <table className="transaction-table">
            <thead><tr>
              <th scope="col">Date</th><th scope="col">Description</th><th scope="col">Type</th>
              <th scope="col" className="amount-cell">Amount</th><th scope="col">Assigned to</th><th scope="col">Category</th>
            </tr></thead>
            <tbody>{data.transactions.map((transaction) => {
              const disabled = pending.has(transaction.id);
              const assignLabel = transaction.kind === 'payment' ? 'Paid for' : 'Cardmember';
              return (
                <tr key={transaction.id} className="transaction-row">
                  <td className="date-cell"><time dateTime={transaction.tx_date} title={calendarDate(transaction.tx_date, true)}>{calendarDate(transaction.tx_date)}</time></td>
                  <td className="description-cell"><strong>{transaction.merchant}</strong><span>{transaction.source_account}</span></td>
                  <td className="kind-cell">
                    {transaction.kind === 'purchase' ? <span className="type-tag purchase">Purchase</span>
                      : <select className={'type-tag ' + transaction.kind} aria-label={'Transaction type for ' + transaction.merchant}
                        value={transaction.kind} disabled={disabled}
                        onChange={(event) => onPatch(transaction.id, { kind: event.target.value })}>
                        <option value="payment">Payment</option><option value="credit">Credit</option>
                      </select>}
                  </td>
                  <td className={'amount-cell numeric' + (transaction.amount < 0 ? ' credit-amount' : '')}>{money(transaction.amount)}</td>
                  <td className="assignment-cell">
                    <label>
                      <span className={transaction.kind === 'payment' ? 'assignment-caption' : 'mobile-label'}>{assignLabel}</span>
                      <select className={transaction.cardholder_id === null ? 'is-unassigned' : ''} value={transaction.cardholder_id ?? ''}
                        disabled={disabled} aria-label={assignLabel + ' (' + transaction.merchant + ')'}
                        onChange={(event) => onPatch(transaction.id, { cardholder_id: event.target.value ? Number(event.target.value) : null })}>
                        <option value="">Unassigned</option>
                        {cardholders.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                      </select>
                    </label>
                  </td>
                  <td className="category-cell">
                    <span className="mobile-label">Category</span>
                    <CategoryInput transaction={transaction} disabled={disabled} onChange={(changes) => onPatch(transaction.id, changes)} />
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>}
      {data?.total > data?.pageSize && <div className="pagination">
        <span>Page {page} of {pageCount}</span>
        <div className="action-group">
          <button className="button icon-button" type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={17} /></button>
          <button className="button icon-button" type="button" aria-label="Next page" disabled={page >= pageCount} onClick={() => onPage(page + 1)}><ChevronRight size={17} /></button>
        </div>
      </div>}
    </section>
  );
}

export default function CardholderSplit() {
  const [period, setPeriod] = useState(() => ({ month: currentMonth() }));
  const [panel, setPanel] = useState(null);
  const [overview, setOverview] = useState({ query: '', summary: null, cardholders: [], error: '' });
  const [list, setList] = useState({ query: '', data: null, error: '', loading: true });
  const [revision, setRevision] = useState(0);
  const [queue, setQueue] = useState(false);
  const [member, setMember] = useState('all');
  const [kind, setKind] = useState('all');
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState(new Set());
  const [patchError, setPatchError] = useState('');
  const panelRef = useRef(null);
  const tableRef = useRef(null);
  const periodQuery = new URLSearchParams(period).toString();
  const cutoff = period.to ?? new Date(Date.UTC(Number(period.month?.slice(0, 4)), Number(period.month?.slice(5)), 0))
    .toISOString().slice(0, 10);
  const search = new URLSearchParams(queue ? { to: cutoff } : period);
  search.set('page', page);
  if (queue || member === 'unassigned') search.set('unassigned', 'true');
  else if (member !== 'all') search.set('cardholderId', member);
  if (kind !== 'all') search.set('kind', kind);
  const listQuery = search.toString();

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    Promise.all([request('/summary?' + periodQuery, options), request('/cardholders', options)])
      .then(([summary, cardholders]) => setOverview({ query: periodQuery, summary, cardholders, error: '' }))
      .catch((error) => {
        if (controller.signal.aborted) return;
        setOverview((previous) => ({ ...previous, query: periodQuery, summary: null, error: error.message }));
      });
    return () => controller.abort();
  }, [periodQuery, revision]);

  useEffect(() => {
    const controller = new AbortController();
    setList((previous) => ({ ...previous, loading: true, error: '' }));
    request('/transactions?' + listQuery, { signal: controller.signal })
      .then((data) => {
        const maximum = Math.max(1, Math.ceil(data.total / data.pageSize));
        if (data.page > maximum) setPage(maximum);
        else setList({ query: listQuery, data, error: '', loading: false });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setList({ query: listQuery, data: null, error: error.message, loading: false });
      });
    return () => controller.abort();
  }, [listQuery, revision]);

  useEffect(() => {
    if (panel) panelRef.current?.focus();
  }, [panel]);

  function refresh() {
    setRevision((value) => value + 1);
  }

  function viewQueue(enabled, scroll = false) {
    setQueue(enabled);
    setPage(1);
    if (scroll) tableRef.current?.scrollIntoView({ block: 'start' });
  }

  function changePeriod(value) {
    setPeriod(value);
    setPage(1);
  }

  async function patch(id, changes) {
    setPending((items) => new Set(items).add(id));
    setPatchError('');
    try {
      const transaction = await save('/transactions/' + id, 'PATCH', changes);
      setList((previous) => previous.data ? {
        ...previous,
        data: { ...previous.data, transactions: previous.data.transactions.map((row) => row.id === id ? transaction : row) },
      } : previous);
      refresh();
    } catch (error) {
      setPatchError(error.message);
    } finally {
      setPending((items) => {
        const next = new Set(items);
        next.delete(id);
        return next;
      });
    }
  }

  const summary = overview.query === periodQuery ? overview.summary : null;
  const overviewError = overview.query === periodQuery ? overview.error : '';
  const visibleList = list.query === listQuery ? list.data : null;
  const openImport = () => setPanel('import');
  const openMembers = () => setPanel('members');
  const panelCopy = panel === 'import'
    ? { title: 'Import a statement', description: 'Map the columns from your card statement.' }
    : panel === 'members'
      ? { title: 'Manage cardmembers', description: 'Match names or last-four digits from your statements.' }
      : { title: 'Manage imported data', description: 'Review and remove transactions by source account.' };

  return (
    <div className="organizer">
      <header className="dashboard-header">
        <div>
          <h1>Cardmember balances</h1>
          <p>Organize purchases, assign payments, and see what each cardmember owes.</p>
        </div>
        <div className="action-group">
          <button className="button" type="button" aria-expanded={panel === 'members'} onClick={() => setPanel(panel === 'members' ? null : 'members')}>
            <UsersRound size={17} /> Cardmembers
          </button>
          <button className="button" type="button" aria-expanded={panel === 'data'} onClick={() => setPanel(panel === 'data' ? null : 'data')}>
            <Database size={17} /> Imported data
          </button>
          <button className="button button-primary" type="button" aria-expanded={panel === 'import'} onClick={() => setPanel(panel === 'import' ? null : 'import')}>
            <Upload size={17} /> Import CSV
          </button>
        </div>
      </header>

      {panel && <section className="tool-panel" ref={panelRef} tabIndex={-1} aria-labelledby="tool-title">
        <header>
          <div>
            <h2 id="tool-title">{panelCopy.title}</h2>
            <p>{panelCopy.description}</p>
          </div>
          <button className="button icon-button" type="button" aria-label="Close panel" onClick={() => setPanel(null)}><X size={18} /></button>
        </header>
        {panel === 'import' ? <CsvImporter cardholders={overview.cardholders} onImported={refresh} onViewPeriod={(value) => {
          changePeriod(value);
          setQueue(false);
          setMember('all');
          setKind('all');
          setPanel(null);
        }} /> : panel === 'members' ? <CardmemberManager cardholders={overview.cardholders} onChanged={() => {
          setMember('all');
          setPage(1);
          refresh();
        }} /> : <ImportedDataManager onChanged={() => {
          setMember('all');
          setPage(1);
          refresh();
        }} />}
      </section>}

      <PeriodControl period={period} onChange={changePeriod} />
      {overviewError && <div className="message message-error" role="alert">
        <span>Couldn’t load balances. {overviewError}</span><button type="button" className="button" onClick={refresh}>Try again</button>
      </div>}
      <Overview summary={summary} error={overviewError} period={period} onMembers={openMembers} onReview={() => viewQueue(true, true)} />
      <div ref={tableRef}>
        <TransactionTable cardholders={overview.cardholders} data={visibleList} loading={list.loading} error={list.query === listQuery ? list.error : ''}
          queue={queue} member={member} kind={kind} page={page} pending={pending} patchError={patchError} onQueue={viewQueue}
          onMember={(value) => { setMember(value); setPage(1); }}
          onKind={(value) => { setKind(value); setPage(1); }}
          onPage={setPage} onPatch={patch} onImport={openImport} onRetry={refresh} />
      </div>
    </div>
  );
}
