import { useMemo, useRef, useState } from 'react';
import { useApp } from '../AppContext';
import DateRangeFilter from './DateRangeFilter';
import { exportFilingSheet, pickCol, readSheetRows, sheetDateToIso } from '../excelOps';
import { filterByDateRange, fmtDate, fmtMoneyForRegion, isUaeBranch, MONEY_EPS, visibleDocsFor } from '../utils';

/**
 * Tax Filing — three trackers over tax invoices:
 *   VAT Filed     UAE invoices, VAT declared to the FTA or not
 *   GST Filed     India invoices, GST returned or not
 *   TDS Received  India invoices, the TDS certificate amount received or not
 *
 * VAT and GST share one field (`taxFiledDate`, empty = not filed) because an
 * invoice is only ever one or the other. TDS reuses the existing tdsStatus /
 * tdsReceivedDate fields, so the TDS manager and this page stay in step.
 */
const TABS = [
  { key: 'vat', label: 'VAT Filed', region: 'dubai' },
  { key: 'gst', label: 'GST Filed', region: 'india' },
  { key: 'tds', label: 'TDS Received', region: 'india' }
];

const today = () => new Date().toISOString().slice(0, 10);
const taxOf = (d) => (+d.igst || 0) + (+d.cgst || 0) + (+d.sgst || 0);
const tdsOf = (d) => +d.tdsAmount || ((+d.netAmount || 0) * (+d.tdsRate || 0) / 100);

export default function FilingPage({ onSave, canEdit, initialTab }) {
  const { invoices, currentUser, showToast } = useApp();
  const [tab, setTab] = useState(TABS.some((t) => t.key === initialTab) ? initialTab : 'vat');
  const fileRef = useRef(null);
  const [range, setRange] = useState({ from: '', to: '' });
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(new Set());
  const [actionDate, setActionDate] = useState(today());
  const [saving, setSaving] = useState(false);

  const def = TABS.find((t) => t.key === tab);
  const money = (n) => fmtMoneyForRegion(n, def.region);
  const isTds = tab === 'tds';

  // Each row carries the figures and state this tab tracks.
  const rows = useMemo(() => visibleDocsFor(invoices, currentUser)
    .filter((d) => d.docType === 'invoice' && (def.region === 'dubai' ? isUaeBranch(d.branch) : !isUaeBranch(d.branch)))
    .map((d) => {
      if (isTds) {
        const st = d.tdsStatus || 'pending';
        return { d, amount: tdsOf(d), state: st, date: st === 'received' ? d.tdsReceivedDate || '' : '' };
      }
      return { d, amount: taxOf(d), state: d.taxFiledDate ? 'filed' : 'not_filed', date: d.taxFiledDate || '' };
    })
    // GST tab: invoices with no GST on them have nothing to file.
    .filter((r) => isTds || r.amount > MONEY_EPS), [invoices, currentUser, def.region, isTds]);

  const s = search.trim().toLowerCase();
  let list = rows.filter((r) => {
    if (status && r.state !== status) return false;
    if (s && !((r.d.invoiceNo || '').toLowerCase().includes(s) || (r.d.clientName || '').toLowerCase().includes(s))) return false;
    return true;
  });
  list = filterByDateRange(list.map((r) => ({ ...r, invoiceDate: r.d.invoiceDate })), range.from, range.to);
  list.sort((a, b) => String(b.d.invoiceDate || '').localeCompare(String(a.d.invoiceDate || '')));

  const sum = (fn) => list.filter(fn).reduce((acc, r) => acc + r.amount, 0);
  const count = (fn) => list.filter(fn).length;
  const doneKey = isTds ? 'received' : 'filed';
  const openKey = isTds ? 'pending' : 'not_filed';

  const cards = isTds
    ? [
      { label: 'Invoices', value: list.length },
      { label: 'TDS Expected', value: money(sum(() => true)) },
      { label: 'Received (' + count((r) => r.state === 'received') + ')', value: money(sum((r) => r.state === 'received')), cls: 'good', status: 'received' },
      { label: 'Pending (' + count((r) => r.state === 'pending') + ')', value: money(sum((r) => r.state === 'pending')), cls: 'warn', status: 'pending' }
    ]
    : [
      { label: 'Invoices', value: list.length },
      { label: (tab === 'vat' ? 'VAT' : 'GST') + ' Amount', value: money(sum(() => true)) },
      { label: 'Filed (' + count((r) => r.state === 'filed') + ')', value: money(sum((r) => r.state === 'filed')), cls: 'good', status: 'filed' },
      { label: 'Not Filed (' + count((r) => r.state === 'not_filed') + ')', value: money(sum((r) => r.state === 'not_filed')), cls: 'warn', status: 'not_filed' }
    ];

  function switchTab(key) {
    setTab(key); setStatus(''); setSearch(''); setPicked(new Set());
  }

  function toggle(id) {
    setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }
  const allPicked = list.length > 0 && list.every((r) => picked.has(r.d.id));
  function toggleAll() {
    setPicked(allPicked ? new Set() : new Set(list.map((r) => r.d.id)));
  }

  /** What one invoice becomes when moved to `nextState` on `date`. */
  function changeFor(nextState, date) {
    if (isTds) {
      return nextState === 'received'
        ? { tdsStatus: 'received', tdsReceivedDate: date }
        : { tdsStatus: nextState, tdsReceivedDate: '' };
    }
    return nextState === 'filed'
      ? { taxFiledDate: date, taxFiledBy: (currentUser && (currentUser.name || currentUser.email)) || '' }
      : { taxFiledDate: '', taxFiledBy: '' };
  }

  /** A date picked in one row files (or receives) just that invoice; clearing it undoes it. */
  async function setRowDate(id, date) {
    setSaving(true);
    try {
      await onSave({ [id]: changeFor(date ? doneKey : openKey, date) }, def.label);
    } finally {
      setSaving(false);
    }
  }

  async function apply(nextState) {
    if (!picked.size) return;
    const changes = {};
    for (const id of picked) {
      changes[id] = changeFor(nextState, actionDate);
    }
    setSaving(true);
    try {
      await onSave(changes, def.label);
      setPicked(new Set());
    } finally {
      setSaving(false);
    }
  }

  /* ---------- Download / bulk upload ----------
     The downloaded sheet is also the upload template: fill in the date column
     (or the Status column) and upload it back. Rows are matched by Invoice No. */
  const dateCol = isTds ? 'Received On' : 'Filed On';
  const taxCol = isTds ? 'TDS Amount' : (tab === 'vat' ? 'VAT' : 'GST');
  const stateLabel = (st) => ({ filed: 'Filed', not_filed: 'Not Filed', received: 'Received', pending: 'Pending', not_applicable: 'Not Applicable' }[st] || st);

  function download() {
    const out = list.map((r) => {
      const row = {
        'Invoice No': r.d.invoiceNo || '',
        Client: r.d.clientName || '',
        'Invoice Date': fmtDate(r.d.invoiceDate),
        'Net Amount': +r.d.netAmount || 0
      };
      if (isTds) row['TDS %'] = +r.d.tdsRate || 0;
      row[taxCol] = Math.round(r.amount * 100) / 100;
      row.Status = stateLabel(r.state);
      row[dateCol] = r.date ? fmtDate(r.date) : '';
      return row;
    });
    if (!out.length) return showToast('Nothing to download in this view', 'warn');
    exportFilingSheet(out, def.label, def.label.replace(/\s+/g, '_') + '_' + today() + '.xlsx');
  }

  async function upload(file) {
    if (!file) return;
    let sheet;
    try {
      // Raw Excel serials, not JS Dates — those shift a day with the time zone.
      sheet = await readSheetRows(file);
    } catch (e) {
      return showToast('Could not read that file: ' + e.message, 'error');
    }
    const byNo = new Map(rows.map((r) => [String(r.d.invoiceNo || '').trim().toLowerCase(), r]));
    const changes = {};
    let unknown = 0; let skipped = 0;
    for (const raw of sheet) {
      const no = pickCol(raw, 'Invoice No', 'invoice_no', 'invoice number').toLowerCase();
      if (!no) continue;
      const row = byNo.get(no);
      if (!row) { unknown += 1; continue; }
      // pickCol stringifies, so read the date cell itself to keep real dates.
      const dateKey = Object.keys(raw).find((k) => k.toLowerCase().replace(/[\s_-]+/g, '') === dateCol.toLowerCase().replace(/\s+/g, ''));
      const date = sheetDateToIso(dateKey ? raw[dateKey] : '');
      const st = pickCol(raw, 'Status').toLowerCase().replace(/\s+/g, ' ');
      let next = null;
      if (date) next = doneKey;
      else if (st === 'not filed' || st === 'pending') next = openKey;
      else if (isTds && (st === 'not applicable' || st === 'n/a' || st === 'na')) next = 'not_applicable';
      if (!next) { skipped += 1; continue; }
      if (next === row.state && (next !== doneKey || date === row.date)) continue; // already so
      changes[row.d.id] = changeFor(next, date);
    }
    const n = Object.keys(changes).length;
    if (!n) {
      return showToast('No changes found in the file' + (unknown ? ' · ' + unknown + ' invoice no(s) not in ' + def.label : ''), 'warn');
    }
    const msg = 'Update ' + n + ' invoice' + (n === 1 ? '' : 's') + ' in ' + def.label + '?' +
      (unknown ? '\n\n' + unknown + ' row(s) have an invoice no that is not in this tab and will be ignored.' : '') +
      (skipped ? '\n' + skipped + ' row(s) have no ' + dateCol + ' or status and will be left as they are.' : '');
    if (!window.confirm(msg)) return;
    setSaving(true);
    try { await onSave(changes, def.label + ' (upload)'); } finally { setSaving(false); }
  }

  const badge = (r) => {
    if (r.state === 'filed' || r.state === 'received') return <span className="badge badge-paid">{isTds ? 'Received' : 'Filed'}</span>;
    if (r.state === 'not_applicable') return <span className="badge">N/A</span>;
    return <span className="badge badge-due">{isTds ? 'Pending' : 'Not Filed'}</span>;
  };

  return (
    <div className="page show">
      <div className="page-header">
        <div>
          <div className="page-title">Tax Filing</div>
          <div className="page-subtitle">Track VAT and GST filed on tax invoices, and TDS received from clients</div>
        </div>
      </div>

      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.key} type="button" className={'tab' + (tab === t.key ? ' active' : '')} onClick={() => switchTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="filter-bar">
        <input type="text" className="form-input search-input" placeholder="Search invoice no or client..."
          value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="form-input" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All</option>
          <option value={doneKey}>{isTds ? 'Received' : 'Filed'}</option>
          <option value={openKey}>{isTds ? 'Pending' : 'Not Filed'}</option>
          {isTds && <option value="not_applicable">Not Applicable</option>}
        </select>
        <button type="button" className="btn btn-secondary" onClick={download} title="Download this view as Excel — also the bulk upload template">
          ⬇ Download
        </button>
        {canEdit && (
          <>
            <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => fileRef.current && fileRef.current.click()}
              title={'Upload the downloaded sheet with the ' + dateCol + ' column filled in'}>
              ⬆ Bulk Upload
            </button>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }}
              onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; upload(f); }} />
          </>
        )}
      </div>

      <DateRangeFilter from={range.from} to={range.to} onChange={setRange} label="Invoice date"
        count={list.length} noun={'tax invoice' + (list.length === 1 ? '' : 's')} />

      <div className="range-totals">
        {cards.map((c) => (
          <button key={c.label} type="button" className={'range-total clickable' + (c.cls ? ' ' + c.cls : '')}
            onClick={() => setStatus(c.status && status !== c.status ? c.status : '')}>
            <span>{c.label}</span>
            <strong>{c.value}</strong>
          </button>
        ))}
      </div>

      {canEdit && (
        <div className="filing-actions">
          <span><strong>{picked.size}</strong> selected</span>
          <label>
            {isTds ? 'Received on' : 'Filed on'}{' '}
            <input type="date" className="form-input" value={actionDate} onChange={(e) => setActionDate(e.target.value)} />
          </label>
          <button type="button" className="btn btn-success" disabled={!picked.size || saving || !actionDate}
            onClick={() => apply(doneKey)}>
            ✓ Mark {isTds ? 'Received' : 'Filed'}
          </button>
          <button type="button" className="btn btn-secondary" disabled={!picked.size || saving}
            onClick={() => apply(openKey)}>
            Mark {isTds ? 'Pending' : 'Not Filed'}
          </button>
          {isTds && (
            <button type="button" className="btn btn-secondary" disabled={!picked.size || saving}
              onClick={() => apply('not_applicable')}>
              Not Applicable
            </button>
          )}
        </div>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {canEdit && <th style={{ width: 32 }}><input type="checkbox" checked={allPicked} onChange={toggleAll} /></th>}
              <th>Invoice No</th>
              <th>Client</th>
              <th>Invoice Date</th>
              <th>Net Amount</th>
              {isTds ? <th>TDS %</th> : null}
              <th>{isTds ? 'TDS Amount' : (tab === 'vat' ? 'VAT' : 'GST')}</th>
              <th>Status</th>
              <th>{isTds ? 'Received On' : 'Filed On'}</th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 ? (
              <tr><td colSpan={9}>
                <div className="empty-state">
                  <div className="empty-state-icon">📋</div>
                  <div className="empty-state-title">No tax invoices here</div>
                </div>
              </td></tr>
            ) : list.map((r) => (
              <tr key={r.d.id}>
                {canEdit && <td><input type="checkbox" checked={picked.has(r.d.id)} onChange={() => toggle(r.d.id)} /></td>}
                <td><strong>{r.d.invoiceNo}</strong></td>
                <td>{r.d.clientName || ''}</td>
                <td>{fmtDate(r.d.invoiceDate)}</td>
                <td>{money(+r.d.netAmount || 0)}</td>
                {isTds ? <td>{(+r.d.tdsRate || 0) + '%'}</td> : null}
                <td><strong>{money(r.amount)}</strong></td>
                <td>{badge(r)}</td>
                <td>
                  {canEdit ? (
                    <input type="date" className="form-input filing-date" value={r.date || ''} disabled={saving}
                      title={isTds ? 'Pick the date the TDS was received' : 'Pick the date this was filed'}
                      onChange={(e) => setRowDate(r.d.id, e.target.value)} />
                  ) : (r.date ? fmtDate(r.date) : '—')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
