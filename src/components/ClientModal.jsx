import { useEffect, useRef, useState } from 'react';
import { useApp } from '../AppContext';
import { isValidEmail } from '../utils';
import { INDIAN_CITIES, INDIAN_CITY_SET, OTHER_CITY } from '../constants';
import {
  clientGstins, MAX_CLIENT_GSTINS, normaliseClientGstins, validateClientGstins
} from '../clientGst';
import Modal from './Modal';

export default function ClientModal({ open, editingClient, onClose, onSave }) {
  const { showToast } = useApp();
  const [name, setName] = useState('');
  const [legalName, setLegalName] = useState('');
  // The dropdown selection, and the free-text box shown when it is "Others".
  const [city, setCity] = useState('');
  const [cityOther, setCityOther] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  // A client may be registered under more than one GSTIN, each with its own
  // billing address. Seeded from the single pair older records carry.
  const [regs, setRegs] = useState([]);
  // 'no' for a client not registered under GST: only a billing address is kept.
  const [gstAvailable, setGstAvailable] = useState('yes');
  const [badField, setBadField] = useState(null);
  const [saving, setSaving] = useState(false);

  const refs = useRef({});
  const bind = (f) => (el) => { refs.current[f] = el; };
  const cls = (f) => 'form-input' + (badField === f ? ' field-error' : '');

  useEffect(() => {
    if (!open) return;
    setBadField(null);
    const c = editingClient;
    setName(c?.name || '');
    setLegalName(c?.legalName || c?.name || '');
    // A city saved before this list existed — or typed under "Others" —
    // reopens in the Others box rather than being silently dropped.
    const saved = (c?.city || '').trim();
    if (!saved) {
      setCity(''); setCityOther('');
    } else if (INDIAN_CITY_SET.has(saved)) {
      setCity(saved); setCityOther('');
    } else {
      setCity(OTHER_CITY); setCityOther(saved);
    }
    setEmail(c?.email || '');
    setPhone(c?.phone || '');
    const list = clientGstins(c || {});
    setRegs(list);
    // Older records carry no flag: a saved client without any GSTIN is "No".
    setGstAvailable(c?.gstAvailable || (c && !list.some((r) => String(r.gstin || '').trim()) ? 'no' : 'yes'));
  }, [open, editingClient]);

  function fail(field, msg) {
    setBadField(field);
    const el = refs.current[field];
    if (el) el.focus();
    showToast(msg, 'error');
  }

  const updateReg = (id, field, value) =>
    setRegs((list) => list.map((r) => (r.id === id ? { ...r, [field]: value } : r)));

  const makeDefault = (id) =>
    setRegs((list) => list.map((r) => ({ ...r, isDefault: r.id === id })));

  const addReg = () =>
    setRegs((list) => (list.length >= MAX_CLIENT_GSTINS ? list : [...list, {
      id: 'gst-' + Date.now(),
      label: 'GSTIN ' + (list.length + 1),
      gstin: '',
      address: '',
      isDefault: false
    }]));

  const removeReg = (id) =>
    setRegs((list) => {
      const next = list.filter((r) => r.id !== id);
      // Never leave the client without a default to fall back on.
      if (next.length && !next.some((r) => r.isDefault)) next[0].isDefault = true;
      return next;
    });

  async function save() {
    if (saving) return;
    // Client details are always kept in capitals.
    const n = name.trim().toUpperCase();
    const em = email.trim(), ph = phone.trim();
    if (!n) return fail('cltName', 'Client name is required');

    // "Others" is only meaningful once the city is actually named.
    const cityValue = city === OTHER_CITY ? cityOther.trim() : city;
    if (city === OTHER_CITY && !cityValue) {
      return fail('cltCityOther', 'Please specify the city');
    }

    const noGst = gstAvailable === 'no';
    const noGstAddress = String((regs[0] && regs[0].address) || '').trim().toUpperCase();
    if (noGst) {
      if (!noGstAddress) return fail('cltAddress', 'Billing address is required');
    } else {
      const gstError = validateClientGstins(regs);
      if (gstError) return showToast(gstError, 'error');
    }

    // Email and contact are optional, but must be sane when filled in.
    if (em && !isValidEmail(em)) return fail('cltEmail', 'Enter a valid email address');
    if (ph && (ph.replace(/\D/g, '').length < 7 || ph.replace(/\D/g, '').length > 15)) {
      return fail('cltPhone', 'Contact number must be 7–15 digits (country code allowed)');
    }

    const cleaned = noGst
      ? [{ id: (regs[0] && regs[0].id) || 'primary', label: 'Primary', gstin: '', address: noGstAddress, isDefault: true }]
      : normaliseClientGstins(regs);
    const primary = cleaned.find((r) => r.isDefault) || cleaned[0];

    setSaving(true);
    try {
      await onSave({
        name: n,
        legalName: legalName.trim().toUpperCase(),
        city: cityValue,
        email: em,
        phone: ph,
        // The default is mirrored onto the flat fields so every existing reader
        // — lists, search, exports, older documents — keeps working unchanged.
        address: String(primary.address || '').toUpperCase(),
        gstin: noGst ? '' : primary.gstin,
        gstAvailable: noGst ? 'no' : 'yes',
        gstRegistrations: cleaned.map((r) => ({ ...r, address: String(r.address || '').toUpperCase() }))
      });
    } catch (e) {
      // Context shows the error and restores the previous list.
      console.error('[save] client not stored', e);
    } finally {
      setSaving(false);
    }
  }

  const footer = (
    <>
      <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save Client'}</button>
    </>
  );

  return (
    <Modal open={open} title={editingClient ? 'Edit Client' : 'Add Client'} onClose={onClose} maxWidth={620} footer={footer}>
      <div className="form-group">
        <label className="form-label">Client Name <span className="req">*</span></label>
        <input ref={bind('cltName')} type="text" className={cls('cltName')}
          value={name} onChange={(e) => { setName(e.target.value.toUpperCase()); setBadField(null); }} />
      </div>
      <div className="form-group">
        <label className="form-label">Legal Name</label>
        <input type="text" className="form-input" placeholder="Registered legal name (optional)"
          value={legalName} onChange={(e) => setLegalName(e.target.value.toUpperCase())} />
      </div>
      <div className="form-group">
        <label className="form-label">City</label>
        <select className="form-input" value={city}
          onChange={(e) => { setCity(e.target.value); setBadField(null); }}>
          <option value="">-- Select a city (optional) --</option>
          {INDIAN_CITIES.map((g) => (
            <optgroup key={g.state} label={g.state}>
              {g.cities.map((c) => <option key={c} value={c}>{c}</option>)}
            </optgroup>
          ))}
          <option value={OTHER_CITY}>{OTHER_CITY} (please specify)</option>
        </select>
        {city === OTHER_CITY && (
          <div style={{ marginTop: 8 }}>
            <input ref={bind('cltCityOther')} type="text" className={cls('cltCityOther')}
              placeholder="Type the city name"
              value={cityOther}
              onChange={(e) => { setCityOther(e.target.value); setBadField(null); }} />
            <div className="password-hint">Not in the list — enter the city as it should appear on records.</div>
          </div>
        )}
      </div>
      <div className="form-grid-2">
        <div className="form-group">
          <label className="form-label">Email ID</label>
          <input ref={bind('cltEmail')} type="email" className={cls('cltEmail')} placeholder="e.g. accounts@client.com"
            value={email} onChange={(e) => { setEmail(e.target.value); setBadField(null); }} />
        </div>
        <div className="form-group">
          <label className="form-label">Contact Number</label>
          <input ref={bind('cltPhone')} type="tel" className={cls('cltPhone')} placeholder="e.g. +91 98765 43210"
            value={phone}
            onChange={(e) => { setPhone(e.target.value.replace(/[^0-9+\-()\s]/g, '')); setBadField(null); }} />
        </div>
      </div>

      <hr className="section-divider" />
      <div className="form-group">
        <label className="form-label">Is GST Available? <span className="req">*</span></label>
        <select className="form-input" value={gstAvailable} onChange={(e) => { setGstAvailable(e.target.value); setBadField(null); }}>
          <option value="yes">Yes — client has a GSTIN</option>
          <option value="no">No — client is not registered under GST</option>
        </select>
      </div>

      {gstAvailable === 'no' ? (
        <div className="form-group">
          <label className="form-label">Billing Address <span className="req">*</span></label>
          <textarea ref={bind('cltAddress')} className={cls('cltAddress')} rows={3}
            value={(regs[0] && regs[0].address) || ''}
            onChange={(e) => {
              const v = e.target.value.toUpperCase();
              setBadField(null);
              setRegs((list) => (list.length
                ? list.map((r, i) => (i === 0 ? { ...r, address: v } : r))
                : [{ id: 'primary', label: 'Primary', gstin: '', address: v, isDefault: true }]));
            }} />
          <div className="password-hint">Printed as the Bill To address. Documents for this client show GSTIN as not available.</div>
        </div>
      ) : (<>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 8 }}>
        <div className="card-title" style={{ marginBottom: 0 }}>GSTIN &amp; Billing Address</div>
        <button
          className="btn btn-secondary btn-sm" onClick={addReg}
          disabled={regs.length >= MAX_CLIENT_GSTINS}
          title={regs.length >= MAX_CLIENT_GSTINS
            ? 'Up to ' + MAX_CLIENT_GSTINS + ' GSTINs per client'
            : 'Add another GSTIN and its billing address'}
        >
          + Add GSTIN
        </button>
      </div>
      <p style={{ fontSize: 10, color: 'var(--muted)', marginBottom: 12 }}>
        A client registered in more than one state can hold several GSTINs, each with its own billing
        address. The one marked <strong>Default</strong> is used automatically; when a client has more
        than one, the invoice form asks which to bill.
      </p>

      {regs.map((r, i) => (
        <div key={r.id} className={'gst-reg' + (r.isDefault ? ' is-default' : '')}>
          <div className="gst-reg-head">
            <label className="gst-reg-default">
              <input type="radio" name="clientDefaultGst" checked={!!r.isDefault}
                onChange={() => makeDefault(r.id)} />
              {r.isDefault ? 'Default' : 'Make default'}
            </label>
            {regs.length > 1 && (
              <button className="icon-btn delete" onClick={() => removeReg(r.id)}
                title="Remove this GSTIN">🗑</button>
            )}
          </div>
          <div className="form-grid-2">
            <div className="form-group">
              <label className="form-label">Label</label>
              <input type="text" className="form-input" placeholder="e.g. Maharashtra office"
                value={r.label} onChange={(e) => updateReg(r.id, 'label', e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label">GSTIN <span className="req">*</span></label>
              <input type="text" className="form-input" maxLength={15} placeholder="15-character GSTIN"
                style={{ fontFamily: 'monospace' }}
                value={r.gstin}
                onChange={(e) => updateReg(r.id, 'gstin',
                  e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').substring(0, 15))} />
              {r.gstin && r.gstin.length !== 15 && (
                <div className="password-hint" style={{ color: 'var(--danger)' }}>
                  {r.gstin.length} of 15 characters
                </div>
              )}
            </div>
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label className="form-label">Billing Address <span className="req">*</span></label>
            <textarea className="form-input" rows={3}
              value={r.address} onChange={(e) => updateReg(r.id, 'address', e.target.value.toUpperCase())} />
            <div className="password-hint">Printed as the Bill To address on documents using this GSTIN</div>
          </div>
          {i === 0 && regs.length === 1 && (
            <div className="password-hint" style={{ marginTop: 8 }}>
              Add a second GSTIN if this client is billed in more than one state.
            </div>
          )}
        </div>
      ))}
      </>)}
    </Modal>
  );
}
