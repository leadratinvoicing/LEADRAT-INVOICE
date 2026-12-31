import { Fragment, useEffect, useMemo, useState } from 'react';
import { useApp } from '../AppContext';
import { BRANCHES, SUBTYPE_OPTIONS } from '../constants';
import {
  adjustmentOf, assigneeLabel, fyLabelOf, branchLabel, dataScopeOf, filterByDateRange, fmtDate, fmtMoneyForRegion, MONEY_EPS,
  isUaeBranch, parseDateValue, payableOf, pendingOf, proformaState, receivedOf, regionOf, sameEmail, statusBadgeOf, visibleDocsFor
} from '../utils';
import ColumnPicker, { loadColumnPrefs } from './ColumnPicker';
import ExportMenu from './ExportMenu';
import DateRangeFilter from './DateRangeFilter';
import { PdfIcon, WordIcon } from './FileIcons';
import SortableTh, { sortRows, useSort } from './SortableTh';

/** Every line item of a document; older documents carry only top-level fields. */
function itemsOf(d) {
  return Array.isArray(d.items) && d.items.length ? d.items : [d];
}

/**
 * The line shown in the Description column. A document with several items
 * shows its renewal line first, since that is what the deal is about.
 */
function mainItemOf(d) {
  const items = itemsOf(d);
  const sub = (it) => String(it.subType || '').trim().toLowerCase();
  return items.find((it) => sub(it) === 'renewal') ||
    items.find((it) => sub(it).includes('renewal')) ||
    items[0];
}

/**
 * The branch filter also offers the two regions, so a dashboard card opened from
 * the India or Dubai tab lands on exactly that region's documents.
 */
const BRANCH_FILTERS = [
  { value: 'india', label: '🇮🇳 India (Pune + Bengaluru)' },
  { value: 'uae', label: '🇦🇪 UAE (Dubai + Abu Dhabi)' },
  ...BRANCHES.map((b) => ({ value: b.value, label: b.label }))
];

export default function InvoiceListPage({
  docType, initialStatus, initialRegion, initialClientId, initialRange, initialProformaIds, onNavigate, onNew, onEdit, onDelete, onPreview, onDownload,
  onDownloadPdf, onExport, onConvert, onAssign, can, editingId, editor
}) {
  const { invoices, clients, users, currentUser } = useApp();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState(initialStatus || '');
  const [branch, setBranch] = useState(initialRegion || '');
  // Invoice-date window — both bounds optional, empty means all time.
  const [range, setRange] = useState(initialRange || { from: '', to: '' });
  // Set when a proforma total card opens the tax invoices raised from those proformas.
  const [proformaIds, setProformaIds] = useState(initialProformaIds || null);
  // 'mine' / 'assigned' narrow further inside whatever the user can already see.
  const [ownership, setOwnership] = useState('');
  const [descFilter, setDescFilter] = useState('');
  // Financial year: India runs April–March, the UAE closes on 31 December.
  const [fyFilter, setFyFilter] = useState('');
  // Set when the Clients page deep-links into this list for one client.
  const [clientFilter, setClientFilter] = useState(initialClientId || '');
  // Newest first by default, matching how the list behaved before sorting existed.
  const { sort, toggle, setDir } = useSort('invoiceDate', 'desc');

  const isInvoice = docType === 'invoice';
  // Only render the controls this user may actually use. MainApp re-checks each
  // one when it fires, so this is presentation, not the enforcement itself.
  const mod = isInvoice ? 'invoices' : 'proforma';
  const may = (action) => (can ? can(mod, action) : true);
  const mayCreateInvoice = can ? can('invoices', 'create') : true;
  // Users on the narrow scope are told why the list is shorter than they expect.
  const narrowScope = dataScopeOf(currentUser) === 'own';

  // Pending amounts and payment states are derived from the whole document set —
  // a proforma's pending amount depends on the tax invoices raised from it.
  const accessors = useMemo(() => ({
    invoiceNo: (d) => d.invoiceNo || '',
    clientName: (d) => d.clientName || '',
    clientGstin: (d) => d.clientGstin || '',
    branch: (d) => branchLabel(d.branch),
    invoiceDate: (d) => parseDateValue(d.invoiceDate),
    description: (d) => { const m = mainItemOf(d); return (m.description || '') + (m.subType ? ' ' + m.subType : ''); },
    totalAmount: (d) => +d.totalAmount || 0,
    pending: (d) => pendingOf(d, invoices),
    status: (d) => statusBadgeOf(d, invoices).label,
    createdBy: (d) => d.createdBy || '',
    createdAt: (d) => parseDateValue(d.createdAt) || 0,
    assignedTo: (d) => assigneeLabel(d, users) || '',
    dueDate: (d) => parseDateValue(d.dueDate || d.invoiceDate)
  }), [invoices, users]);

  /**
   * Every column this table can show, each carrying its own cell renderer so a
   * hidden column takes its cells with it. `ctx` holds the per-row figures the
   * renderers share, computed once below.
   */
  const allColumns = useMemo(() => {
    const cols = [
      {
        key: 'invoiceNo',
        label: isInvoice ? 'Invoice No' : 'Proforma No',
        locked: true, // the row's identity — never hideable
        render: (d, ctx) => (
          <td>
            <strong>{d.invoiceNo}</strong>
            {isInvoice && d.sourceProformaNo && (
              <div style={{ fontSize: 8.3, color: 'var(--muted)' }} title="Raised against this proforma">
                ← {d.sourceProformaNo}
              </div>
            )}
            {!isInvoice && ctx.linkedNos && (
              <div style={{ fontSize: 8.3, color: 'var(--muted)' }} title="Tax invoice raised from this proforma">
                → {ctx.linkedNos}
              </div>
            )}
          </td>
        )
      },
      { key: 'clientName', label: 'Client', render: (d) => <td>{d.clientName || ''}</td> },
      {
        key: 'clientGstin',
        label: isInvoice ? 'GSTIN / TRN' : 'GSTIN / TRN',
        render: (d) => <td style={{ fontSize: 9.1, color: 'var(--muted)' }}>{d.clientGstin || '-'}</td>
      },
      { key: 'branch', label: 'Branch', render: (d) => <td style={{ fontSize: 10 }}>{branchLabel(d.branch)}</td> },
      { key: 'invoiceDate', label: 'Date', render: (d) => <td>{fmtDate(d.invoiceDate)}</td> },
      {
        key: 'description',
        label: 'Description',
        render: (d) => {
          const m = mainItemOf(d);
          const more = itemsOf(d).length - 1;
          return (
            <td title={more > 0 ? itemsOf(d).map((it) => (it.description || '') + (it.subType ? ' (' + it.subType + ')' : '')).join('\n') : undefined}>
              {m.description || ''}{' '}
              {m.subType && <span style={{ color: 'var(--muted)', fontSize: 9.1 }}>({m.subType})</span>}
              {more > 0 && <div style={{ color: 'var(--muted)', fontSize: 8.3 }}>+{more} more item{more === 1 ? '' : 's'}</div>}
            </td>
          );
        }
      },
      { key: 'totalAmount', label: 'Total', render: (d, ctx) => <td><strong>{ctx.money(d.totalAmount)}</strong></td> },
      {
        key: 'pending',
        label: 'Pending',
        render: (d, ctx) => (
          <td
            style={{ color: ctx.pending > MONEY_EPS ? '#991B1B' : 'var(--muted)', fontWeight: ctx.pending > MONEY_EPS ? 600 : 400 }}
            title={ctx.pending > MONEY_EPS ? ctx.money(ctx.pending) + ' still to be received' : 'Fully received'}
          >
            {ctx.money(ctx.pending)}
          </td>
        )
      },
      {
        key: 'status',
        label: 'Status',
        render: (d, ctx) => (
          <td><span className={'badge ' + ctx.badge.cls} title={ctx.statusTitle}>{ctx.badge.label}</span></td>
        )
      }
    ];
    if (!isInvoice) {
      cols.push({ key: 'dueDate', label: 'Due Date', render: (d) => <td>{fmtDate(d.dueDate || d.invoiceDate)}</td> });
    }
    cols.push({
      key: 'createdBy',
      label: 'Created By',
      render: (d) => (
        <td
          style={{ fontSize: 10 }}
          title={(d.createdByEmail || '') +
            (d.updatedBy && d.updatedBy !== d.createdBy ? ' · last edited by ' + d.updatedBy : '')}
        >
          {d.createdBy || '—'}
        </td>
      )
    });
    cols.push({
      key: 'createdAt',
      label: 'Created On',
      // Introduced after people had already saved column choices, so it surfaces
      // itself once for them rather than staying invisible forever.
      isNew: true,
      // When the record was actually raised in the system, as distinct from
      // the Date column, which is the invoice date printed on the document —
      // the two differ whenever a document is back-dated.
      render: (d) => {
        const t = d.createdAt ? new Date(d.createdAt) : null;
        if (!t || isNaN(t.getTime())) return <td style={{ fontSize: 10, color: 'var(--muted)' }}>—</td>;
        return (
          <td style={{ fontSize: 10, whiteSpace: 'nowrap' }} title={t.toLocaleString('en-GB')}>
            <div>{t.toLocaleDateString('en-GB')}</div>
            <div style={{ fontSize: 9, color: 'var(--muted)' }}>
              {t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
            </div>
          </td>
        );
      }
    });
    cols.push({
      key: 'assignedTo',
      label: 'Assigned To',
      render: (d) => (
        <td style={{ fontSize: 10 }} title={d.assignmentNote || undefined}>
          {d.assignedTo
            ? <span className="badge badge-invoice">{assigneeLabel(d, users)}</span>
            : <span style={{ color: 'var(--muted)' }}>—</span>}
        </td>
      )
    });
    return cols;
  }, [isInvoice, users]);

  // Which of them this person has chosen to see, remembered per user per table.
  const tableId = isInvoice ? 'invoices' : 'proforma';
  const [visibleCols, setVisibleCols] = useState(() => loadColumnPrefs(tableId, currentUser, allColumns));
  useEffect(() => {
    setVisibleCols(loadColumnPrefs(tableId, currentUser, allColumns));
  }, [tableId, currentUser, allColumns]);

  const columns = allColumns.filter((c) => c.locked || visibleCols.has(c.key));

  // Dashboard cards deep-link here with a status and/or a region pre-applied.
  useEffect(() => { setStatus(initialStatus || ''); }, [initialStatus]);
  useEffect(() => { setBranch(initialRegion || ''); }, [initialRegion]);
  useEffect(() => { setClientFilter(initialClientId || ''); }, [initialClientId]);
  useEffect(() => { setRange(initialRange || { from: '', to: '' }); }, [initialRange]);
  useEffect(() => { setProformaIds(initialProformaIds || null); }, [initialProformaIds]);

  // Description choices: the standard sub-types plus any others already used.
  const descOptions = useMemo(() => {
    const used = new Set();
    for (const d of visibleDocsFor(invoices, currentUser)) {
      if (d.docType !== docType) continue;
      for (const it of itemsOf(d)) if ((it.subType || '').trim()) used.add(it.subType.trim());
    }
    const known = SUBTYPE_OPTIONS.filter((o) => o !== 'Others' && used.has(o));
    const extra = [...used].filter((o) => !SUBTYPE_OPTIONS.includes(o)).sort();
    return [...known, ...extra];
  }, [invoices, currentUser, docType]);

  // Financial years that have documents, newest first, plus the current one.
  const fyOptions = useMemo(() => {
    const set = new Set([fyLabelOf('pune', null), fyLabelOf('dubai', null)]);
    for (const d of visibleDocsFor(invoices, currentUser)) {
      if (d.docType === docType && d.invoiceDate) set.add(fyLabelOf(d.branch, d.invoiceDate));
    }
    return [...set].sort().reverse();
  }, [invoices, currentUser, docType]);

  const s = search.toLowerCase();
  // Start from the documents this user is allowed to see (based on branchAccess)
  let list = visibleDocsFor(invoices, currentUser).filter((d) => d.docType === docType);
  if (s) {
    list = list.filter((d) =>
      (d.invoiceNo || '').toLowerCase().includes(s) ||
      (d.clientName || '').toLowerCase().includes(s) ||
      (d.clientGstin || '').toLowerCase().includes(s) ||
      (d.createdBy || '').toLowerCase().includes(s)
    );
  }
  if (status) {
    // 'due' keeps its original meaning — anything still carrying a balance —
    // so the dashboard's Outstanding card lands on part-paid invoices too.
    list = list.filter((d) => {
      const key = statusBadgeOf(d, invoices).key;
      if (status === 'due') return key === 'due' || key === 'partial';
      // Proformas with money still to come in, invoiced or not.
      if (status === 'open') return key !== 'invoiced';
      return key === status;
    });
  }
  // 'india' is the two Indian branches together; anything else is a single branch.
  if (proformaIds) {
    const ids = new Set(proformaIds);
    list = list.filter((d) => ids.has(d.sourceProformaId));
  }
  if (branch === 'india') list = list.filter((d) => !isUaeBranch(d.branch));
  else if (branch === 'uae') list = list.filter((d) => isUaeBranch(d.branch));
  else if (branch) list = list.filter((d) => d.branch === branch);
  if (clientFilter) {
    const named = (clients.find((c) => c.id === clientFilter) || {}).name || '';
    const namedKey = named.trim().toLowerCase();
    list = list.filter((d) => d.clientId === clientFilter ||
      (!d.clientId && namedKey && (d.clientName || '').trim().toLowerCase() === namedKey));
  }
  if (fyFilter) list = list.filter((d) => fyLabelOf(d.branch, d.invoiceDate) === fyFilter);
  if (descFilter) list = list.filter((d) => itemsOf(d).some((it) => (it.subType || '').trim() === descFilter));
  if (ownership === 'mine') list = list.filter((d) => sameEmail(d.createdByEmail, currentUser && currentUser.email));
  else if (ownership === 'assigned') list = list.filter((d) => sameEmail(d.assignedTo, currentUser && currentUser.email));
  else if (ownership === 'unassigned') list = list.filter((d) => !d.assignedTo);
  list = filterByDateRange(list, range.from, range.to);
  list = sortRows(list, sort, accessors);

  // How many documents of this type the user can see in total, for the chip.
  const allForType = visibleDocsFor(invoices, currentUser).filter((d) => d.docType === docType).length;

  // Headline figures for whatever the filters currently select, kept apart per
  // currency so rupees and dirhams are never added together.
  const rangeActive = !!(range.from || range.to);
  const regionTotals = [
    { key: 'india', label: '🇮🇳 India · INR' },
    { key: 'dubai', label: '🇦🇪 Dubai · AED' }
  ].map((r) => {
    const docs = list.filter((d) => regionOf(d.branch) === r.key);
    const sumOf = (fn) => docs.reduce((acc, d) => acc + (+fn(d) || 0), 0);
    const total = sumOf((d) => d.totalAmount);
    return {
      ...r,
      count: docs.length,
      total,
      deduction: isInvoice ? 0 : sumOf((d) => adjustmentOf(d).amount),
      net: isInvoice ? total : sumOf(payableOf),
      received: isInvoice ? sumOf(receivedOf) : sumOf((d) => proformaState(d, invoices).received),
      pending: sumOf((d) => pendingOf(d, invoices)),
      money: (n) => fmtMoneyForRegion(n, r.key)
    };
  });
  const billedText = regionTotals
    .map((r) => (r.key === 'india' ? 'INR' : 'AED') + ': ' + r.count + ' · ' + r.money(r.total))
    .join('  |  ');

  return (
    <div className="page show">
      <div className="page-header">
        <div>
          <div className="page-title">{isInvoice ? 'Tax Invoices' : 'Proforma Invoices'}</div>
          <div className="page-subtitle">{isInvoice ? 'Manage all tax invoices' : 'Generate and manage proforma invoices'}</div>
        </div>
        <div className="page-actions">
          {may('export') && (
            <span data-tour="export">
              <ExportMenu
                count={list.length}
                disabled={list.length === 0}
                onExport={(fmt) => onExport(docType, fmt, list)}
              />
            </span>
          )}
          {may('create') && (
            <button className="btn btn-primary" data-tour="new-doc" onClick={() => onNew(docType)}>+ New {isInvoice ? 'Invoice' : 'Proforma'}</button>
          )}
        </div>
      </div>

      <div className="filter-bar">
        <input
          type="text" className="form-input search-input"
          placeholder={isInvoice ? 'Search invoice no, client, GSTIN, creator...' : 'Search proforma no, client, creator...'}
          value={search} onChange={(e) => setSearch(e.target.value)}
        />
        <select className="form-input" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All Statuses</option>
          {isInvoice ? (
            <>
              <option value="paid">Cleared</option>
              <option value="partial">Part Paid</option>
              <option value="due">Due (incl. part paid)</option>
            </>
          ) : (
            <>
              <option value="pending">Pending</option>
              <option value="partial">Part Invoiced</option>
              <option value="awaiting">Awaiting Payment</option>
              <option value="invoiced">Invoiced</option>
              <option value="open">Payment still due</option>
            </>
          )}
        </select>
        <select className="form-input" value={branch} onChange={(e) => setBranch(e.target.value)}>
          <option value="">All Branches</option>
          {BRANCH_FILTERS.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
        </select>
        <select className="form-input" value={fyFilter} onChange={(e) => setFyFilter(e.target.value)}
          title="India: 1 April – 31 March · UAE: 1 January – 31 December">
          <option value="">All Financial Years</option>
          {fyOptions.map((fy) => <option key={fy} value={fy}>FY {fy}</option>)}
        </select>
        <select className="form-input" value={descFilter} onChange={(e) => setDescFilter(e.target.value)}>
          <option value="">All Descriptions</option>
          {descOptions.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <select className="form-input" value={ownership} onChange={(e) => setOwnership(e.target.value)}>
          <option value="">Anyone</option>
          <option value="mine">Raised by me</option>
          <option value="assigned">Assigned to me</option>
          <option value="unassigned">Unassigned</option>
        </select>
        <ColumnPicker
          tableId={tableId}
          user={currentUser}
          allColumns={allColumns}
          visible={visibleCols}
          onChange={setVisibleCols}
        />
      </div>

      {proformaIds && (
        <div className="client-filter-chip">
          <span>
            Showing the tax invoices raised from <strong>{proformaIds.length}</strong> selected proforma{proformaIds.length === 1 ? '' : 's'}
            {' '}· {list.length} invoice{list.length === 1 ? '' : 's'}
          </span>
          <button type="button" onClick={() => setProformaIds(null)}>✕ Show all</button>
        </div>
      )}

      {clientFilter && (
        <div className="client-filter-chip">
          <span>
            Showing only {isInvoice ? 'tax invoices' : 'proformas'} for{' '}
            <strong>{(clients.find((c) => c.id === clientFilter) || {}).name || 'this client'}</strong>
            {' '}· {list.length} of {allForType} {isInvoice ? 'invoice' : 'proforma'}{allForType === 1 ? '' : 's'}
          </span>
          <button type="button" onClick={() => setClientFilter('')}>✕ Show all</button>
        </div>
      )}

      {narrowScope && (
        <div style={{ background: 'var(--brand-light)', border: '1px solid #BFE7E1', borderRadius: 8, padding: '8px 12px', marginBottom: 12, fontSize: 10, color: 'var(--brand-dark)' }}>
          🔒 You are seeing the {isInvoice ? 'invoices' : 'proformas'} you raised, plus anything assigned to you.
        </div>
      )}

      <DateRangeFilter
        from={range.from} to={range.to} onChange={setRange}
        label="Invoice date"
        count={list.length}
        noun={(isInvoice ? 'tax invoice' : 'proforma') + (list.length === 1 ? '' : 's') +
          ' raised · ' + billedText}
      />

      {rangeActive && regionTotals.map((r) => {
        // Each card narrows the list to what it counts; Received on proformas
        // opens the tax invoices that brought that money in.
        const regionValue = r.key === 'india' ? 'india' : 'uae';
        const showHere = (nextStatus) => { setBranch(regionValue); setStatus(nextStatus); };
        const openReceived = () => {
          if (isInvoice) return showHere('paid');
          if (!onNavigate) return;
          const ids = list.filter((d) => regionOf(d.branch) === r.key).map((d) => d.id);
          onNavigate('invoices', '', regionValue, '', { proformaIds: ids });
        };
        const Card = ({ cls, label, value, onClick, title }) => (
          <button type="button" className={'range-total clickable' + (cls ? ' ' + cls : '')} onClick={onClick} title={title}>
            <span>{label}</span>
            <strong>{value}</strong>
          </button>
        );
        return (
          <div className="range-totals" key={r.key}>
            <Card cls="region" label={r.label}
              value={r.count + ' ' + (isInvoice ? 'invoice' : 'proforma') + (r.count === 1 ? '' : 's')}
              onClick={() => showHere('')} title={'Show only ' + r.label + ' ' + (isInvoice ? 'tax invoices' : 'proformas')} />
            <Card label="Total Value" value={r.money(r.total)} onClick={() => showHere('')}
              title={'Show only ' + r.label + ' ' + (isInvoice ? 'tax invoices' : 'proformas')} />
            {r.deduction > MONEY_EPS && (
              <>
                <Card label="Discounts / Deductions" value={'− ' + r.money(r.deduction)} onClick={() => showHere('')} />
                <Card label="Net Amount Due" value={r.money(r.net)} onClick={() => showHere('')} />
              </>
            )}
            <Card cls="good" label="Received" value={r.money(r.received)} onClick={openReceived}
              title={isInvoice ? 'Show cleared tax invoices' : 'Open the tax invoices raised from these proformas'} />
            <Card cls="warn" label="Pending" value={r.money(r.pending)}
              onClick={() => showHere(isInvoice ? 'due' : 'open')}
              title={isInvoice ? 'Show invoices with a balance due' : 'Show proformas with payment still due'} />
          </div>
        );
      })}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {columns.map((c) => (
                <SortableTh key={c.key} label={c.label} sortKey={c.key} sort={sort} onSort={toggle} onSetDir={setDir} />
              ))}
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 ? (
              <tr><td colSpan={columns.length + 1}>
                <div className="empty-state">
                  <div className="empty-state-icon">📋</div>
                  <div className="empty-state-title">No {isInvoice ? 'invoices' : 'proformas'} found</div>
                  <div className="empty-state-text">Click &quot;+ New&quot; to create one.</div>
                </div>
              </td></tr>
            ) : list.map((d) => {
              const region = regionOf(d.branch);
              const money = (n) => fmtMoneyForRegion(n, region);
              const pending = pendingOf(d, invoices);
              const badge = statusBadgeOf(d, invoices);
              const isEditingRow = editingId === d.id && !!editor;

              // Proforma rows carry their reconciliation trail: which tax invoices
              // were raised from them, how much they covered and what came in.
              const pro = isInvoice ? null : proformaState(d, invoices);
              const linkedNos = pro ? pro.linked.map((x) => x.invoiceNo).join(', ') : '';
              const statusTitle = isInvoice
                ? (money(receivedOf(d)) + ' received' + (pending > MONEY_EPS ? ' · ' + money(pending) + ' outstanding' : ''))
                : (pro.invoiced > MONEY_EPS
                  ? money(pro.invoiced) + ' invoiced' + (linkedNos ? ' (' + linkedNos + ')' : '') +
                    ' · ' + money(pro.received) + ' received' +
                    (pro.pending > MONEY_EPS ? ' · ' + money(pro.pending) + ' still to be received' : '')
                  : 'No tax invoice raised yet');

              // Everything the column renderers need, worked out once per row.
              const rowCtx = { money, pending, badge, statusTitle, linkedNos, pro };

              return (
                <Fragment key={d.id}>
                <tr className={isEditingRow ? 'row-editing' : undefined}>
                  {columns.map((c) => (
                    <Fragment key={c.key}>{c.render(d, rowCtx)}</Fragment>
                  ))}
                  <td>
                    <div className="actions-cell" data-tour="row-actions">
                      {!isInvoice && mayCreateInvoice && (
                        pro.unbilled > MONEY_EPS ? (
                          <button
                            className="action-btn convert" onClick={() => onConvert(d.id)}
                            title={(pro.invoiced > MONEY_EPS ? 'Convert balance — raise' : 'Convert — raise') +
                              ' a tax invoice for ' + money(pro.unbilled) + ' not yet invoiced on this proforma'}
                          >
                            <span className="ab-icon">🔄</span>
                            <span className="ab-label">{pro.invoiced > MONEY_EPS ? 'Balance' : 'Convert'}</span>
                          </button>
                        ) : (
                          <span className="action-btn done" title={'Fully invoiced · reconciled to ' + (linkedNos || '—')}>
                            <span className="ab-icon">✓</span>
                            <span className="ab-label">Invoiced</span>
                          </span>
                        )
                      )}
                      {may('assign') && (
                        <button
                          className={'action-btn' + (d.assignedTo ? ' assigned' : '')}
                          onClick={() => onAssign(d.id)}
                          title={d.assignedTo ? 'Assigned to ' + assigneeLabel(d, users) + ' — click to change' : 'Assign to a user'}
                        >
                          <span className="ab-icon">👤</span>
                          <span className="ab-label">Assign</span>
                        </button>
                      )}
                      <button className="action-btn preview" onClick={() => onPreview(d.id)}
                        title="Preview before downloading">
                        <span className="ab-icon">👁</span>
                        <span className="ab-label">Preview</span>
                      </button>
                      {may('generatePdf') && (<>
                      <button className="action-btn word" onClick={() => onDownload(d.id)}
                        title="Download as a Word document">
                        <span className="ab-icon"><WordIcon /></span>
                        <span className="ab-label">Word</span>
                      </button>
                      <button className="action-btn pdf" onClick={() => onDownloadPdf(d.id)}
                        title="Download as a PDF document">
                        <span className="ab-icon"><PdfIcon /></span>
                        <span className="ab-label">PDF</span>
                      </button>
                      </>)}
                      {may('edit') && (
                      <button className="action-btn edit" onClick={() => onEdit(d.id)}
                        title={isEditingRow ? 'Close editor' : 'Edit this document'}>
                        <span className="ab-icon">✏️</span>
                        <span className="ab-label">{isEditingRow ? 'Close' : 'Edit'}</span>
                      </button>
                      )}
                      {may('delete') && (
                      <button className="action-btn delete" onClick={() => onDelete(d.id)} title="Delete this document">
                        <span className="ab-icon">🗑</span>
                        <span className="ab-label">Delete</span>
                      </button>
                      )}
                    </div>
                  </td>
                </tr>
                {isEditingRow && (
                  <tr className="editor-row">
                    <td colSpan={columns.length + 1}>{editor}</td>
                  </tr>
                )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
