import React, { useEffect, useMemo, useState } from 'react';
import { resolvePayslipValues, roundSalaryHalfDown } from '../utils/payrollCalc.js';
import { numToWords } from '../utils/payslipPdf.js';
import { MAX_CALENDAR_DATE } from '../utils/uaeHolidays.js';

const MONTHS = [
  '', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function buildInitialDraft(worker, year, month, override) {
  const pv = resolvePayslipValues(worker, { year, month, mp: 1, override });
  return {
    name: pv.name === '—' ? '' : pv.name,
    designation: pv.designation === '–' ? '' : pv.designation,
    doj: pv.doj === '–' ? '' : pv.doj,
    absentDays: String(pv.absentDays ?? 0),
    leaveDays: String(pv.leaveDays ?? 0),
    dutyHrs: String(pv.dutyHrs ?? 0),
    dutyRate: String(Math.round((pv.dutyRate || 0) * 100) / 100),
    dutyPay: String(pv.dutyPay ?? 0),
    otHrs: String(pv.otHrs ?? 0),
    otRate: String(Math.round((pv.otRate || 0) * 100) / 100),
    otPay: String(pv.otPay ?? 0),
    basic: String(pv.basic ?? 0),
    allowance: String(pv.allowance ?? 0),
    specialAllow: String(pv.specialAllow ?? 0),
    specialAllowLabel: pv.specialAllowLabel === '–' ? '' : pv.specialAllowLabel,
    deduction: String(pv.deduction ?? 0),
    housingExpense: pv.housingExpense > 0 ? String(pv.housingExpense) : '',
    paidIn: pv.paidIn === '–' ? '' : pv.paidIn,
    wpsProvider: pv.wpsProvider === '–' ? '' : pv.wpsProvider,
    referenceNo: pv.referenceNo === '–' ? '' : pv.referenceNo,
    paySlipNo: pv.paySlipNo || '',
  };
}

export default function PayslipEditorModal({
  workers,
  initialWorkerId,
  year,
  month,
  overrides,
  onClose,
  onSave,
  onSaveAndDownload,
  onReset,
}) {
  const [selectedId, setSelectedId] = useState(initialWorkerId || workers[0]?.id);
  const currentIdx = Math.max(0, workers.findIndex((w) => w.id === selectedId));
  const worker = workers[currentIdx] || workers[0];
  const currentOverride = worker ? overrides?.[worker.id] || null : null;

  const [draft, setDraft] = useState(() =>
    worker ? buildInitialDraft(worker, year, month, currentOverride) : {}
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!worker) return;
    setDraft(buildInitialDraft(worker, year, month, overrides?.[worker.id] || null));
    setMsg('');
    setErr('');
  }, [worker?.id, year, month, overrides]);

  const set = (k, v) => {
    setMsg('');
    setDraft((prev) => ({ ...prev, [k]: v }));
  };

  const toNum = (v) => (v !== '' && v != null && Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);

  const liveTotals = useMemo(() => {
    if (!worker) {
      return { totalEarnings: 0, totalDeductions: 0, netExact: 0, netRounded: 0, isContract: false };
    }
    const isContract = worker.worker_type === 'contract' || worker.department === 'Ext. Manpower';
    const dutyPay = toNum(draft.dutyPay);
    const basic = toNum(draft.basic);
    const allowance = toNum(draft.allowance);
    const specialAllow = toNum(draft.specialAllow);
    const otPay = toNum(draft.otPay);
    const deduction = toNum(draft.deduction);
    const housingExpense = toNum(draft.housingExpense);

    const totalEarnings = Math.round(((isContract ? dutyPay : 0) + basic + allowance + specialAllow + otPay + housingExpense) * 100) / 100;
    const totalDeductions = Math.round(deduction * 100) / 100;
    const netExact = Math.max(0, Math.round((totalEarnings - totalDeductions) * 100) / 100);
    const netRounded = roundSalaryHalfDown(netExact);
    return { totalEarnings, totalDeductions, netExact, netRounded, isContract };
  }, [draft, worker]);

  if (!worker) return null;

  const buildPayload = () => ({
    name: draft.name.trim() || null,
    designation: draft.designation.trim() || null,
    doj: draft.doj.trim() || null,
    absentDays: toNum(draft.absentDays),
    leaveDays: toNum(draft.leaveDays),
    dutyHrs: toNum(draft.dutyHrs),
    dutyRate: toNum(draft.dutyRate),
    dutyPay: toNum(draft.dutyPay),
    otHrs: toNum(draft.otHrs),
    otRate: toNum(draft.otRate),
    otPay: toNum(draft.otPay),
    basic: toNum(draft.basic),
    allowance: toNum(draft.allowance),
    specialAllow: toNum(draft.specialAllow),
    specialAllowLabel: draft.specialAllowLabel.trim() || null,
    deduction: toNum(draft.deduction),
    housingExpense: draft.housingExpense === '' ? 0 : toNum(draft.housingExpense),
    paidIn: draft.paidIn.trim() || null,
    wpsProvider: draft.wpsProvider.trim() || null,
    referenceNo: draft.referenceNo.trim() || null,
    paySlipNo: draft.paySlipNo.trim() || null,
  });

  async function handleSave(andDownload = false) {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const payload = buildPayload();
      if (andDownload) {
        await onSaveAndDownload(worker, payload);
      } else {
        await onSave(worker, payload);
      }
      setMsg('Saved to payroll');
    } catch (e) {
      setErr(e?.message || 'Failed to save payslip');
    } finally {
      setBusy(false);
    }
  }

  async function handleReset() {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await onReset(worker);
      setMsg('Reset to auto-calculated values');
    } catch (e) {
      setErr(e?.message || 'Failed to reset payslip');
    } finally {
      setBusy(false);
    }
  }

  const mName = MONTHS[Number(month)] || month;

  const cellInputStyle = {
    width: '100%',
    padding: '5px 8px',
    fontSize: 13,
    borderRadius: 6,
    border: '1px solid #cbd5e1',
    background: '#ffffff',
    color: '#0f172a',
    textAlign: 'center',
    fontWeight: 600,
  };

  return (
    <div className="overlay" onClick={onClose} style={{ zIndex: 1200 }}>
      <div
        className="modal ps-edit-modal"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: 820, width: '96vw', maxHeight: '92vh', overflowY: 'auto', overflowX: 'hidden', background: '#f8fafc', color: '#0a2259', padding: 18 }}
      >
        {/* Top Controls: Employee Switcher + Close */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14, paddingBottom: 12, borderBottom: '1px solid #cbd5e1', minWidth: 0 }}>
          <div style={{ minWidth: 0, flex: '1 1 220px' }}>
            <h3 style={{ margin: 0, color: '#0a2259', fontSize: 18 }}>
              Edit Payslip — {mName} {year}
              {currentOverride && (
                <span style={{ marginLeft: 8, fontSize: 11, background: '#dbeafe', color: '#1d4ed8', padding: '2px 8px', borderRadius: 999, verticalAlign: 'middle' }}>
                  Edited
                </span>
              )}
            </h3>
            <div style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>
              Changes save directly to payroll and apply to single &amp; batch PDF downloads. Net salary rounds ≤0.50 down, &gt;0.50 up.
            </div>
          </div>

          {workers.length > 1 && (
            <div className="ps-edit-switcher" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', width: '100%', maxWidth: '100%', minWidth: 0 }}>
              <button
                type="button"
                className="btn ghost"
                style={{ padding: '5px 10px', color: '#0a2259', borderColor: '#cbd5e1', flex: '0 0 auto' }}
                disabled={currentIdx <= 0}
                onClick={() => setSelectedId(workers[currentIdx - 1].id)}
              >
                ← Prev
              </button>
              <select
                value={worker.id}
                onChange={(e) => setSelectedId(e.target.value)}
                style={{ padding: '6px 8px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', color: '#0a2259', fontSize: 12, fontWeight: 600, flex: '1 1 160px', minWidth: 0, maxWidth: '100%' }}
              >
                {workers.map((w, i) => (
                  <option key={w.id} value={w.id}>
                    {i + 1}. {w.name} ({w.id}){overrides?.[w.id] ? ' *' : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn ghost"
                style={{ padding: '5px 10px', color: '#0a2259', borderColor: '#cbd5e1', flex: '0 0 auto' }}
                disabled={currentIdx >= workers.length - 1}
                onClick={() => setSelectedId(workers[currentIdx + 1].id)}
              >
                Next →
              </button>
            </div>
          )}
        </div>

        {err && <div className="error-msg" style={{ marginBottom: 10 }}>{err}</div>}
        {msg && <div style={{ marginBottom: 10, padding: '8px 12px', borderRadius: 8, background: '#dcfce7', color: '#166534', fontSize: 12, fontWeight: 600 }}>{msg}</div>}

        {/* Template Header Preview */}
        <div style={{ background: '#ffffff', border: '1px solid #bfdbfe', borderRadius: 12, padding: 14, boxShadow: '0 4px 16px rgba(10,34,89,0.06)' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <div>
              <div style={{ fontWeight: 800, fontSize: 16, color: '#0a2259' }}>AL TABA TECHNICAL SERVICES L.L.C</div>
              <div style={{ fontSize: 11, color: '#475569' }}>SALARY PAY SLIP · {mName} {year}</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: '#334155' }}>Pay Slip No:</label>
              <input
                value={draft.paySlipNo}
                onChange={(e) => set('paySlipNo', e.target.value)}
                placeholder="e.g. 1"
                style={{ ...cellInputStyle, width: 76 }}
              />
            </div>
          </div>

          {/* Employee Info Strip */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, padding: 10, borderRadius: 10, background: '#f1f5f9', border: '1px solid #cbd5e1', marginBottom: 12 }}>
            <div>
              <div style={{ fontSize: 10, fontWeight: 700, color: '#475569', marginBottom: 3 }}>Employee Name</div>
              <input value={draft.name} onChange={(e) => set('name', e.target.value)} style={{ ...cellInputStyle, textAlign: 'left' }} />
            </div>
            <div>
              <div style={{ fontSize: 10, fontWeight: 700, color: '#475569', marginBottom: 3 }}>Designation</div>
              <input value={draft.designation} onChange={(e) => set('designation', e.target.value)} style={{ ...cellInputStyle, textAlign: 'left' }} />
            </div>
            <div>
              <div style={{ fontSize: 10, fontWeight: 700, color: '#475569', marginBottom: 3 }}>DOJ</div>
              <input type="date" max={MAX_CALENDAR_DATE} value={draft.doj} onChange={(e) => set('doj', e.target.value)} style={cellInputStyle} />
            </div>
            <div>
              <div style={{ fontSize: 10, fontWeight: 700, color: '#475569', marginBottom: 3 }}>Absent Days</div>
              <input type="number" min="0" step="1" value={draft.absentDays} onChange={(e) => set('absentDays', e.target.value)} style={cellInputStyle} />
            </div>
          </div>

          {/* Particulars Table matching v4 template */}
          <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
            <table className="ps-edit-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: 'linear-gradient(90deg, #0a2259 0%, #1d4ed8 100%)', color: '#ffffff' }}>
                  <th style={{ padding: '8px 10px', textAlign: 'left' }}>Particulars</th>
                  <th style={{ padding: '8px 8px', width: 150 }}>Details</th>
                  <th style={{ padding: '8px 8px', width: 135 }}>Rate / Amount</th>
                  <th style={{ padding: '8px 8px', width: 135 }}>Amount (AED)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td style={{ padding: '6px 10px', fontWeight: 600 }}>Working Hours</td>
                  <td style={{ padding: 4 }}><input type="number" step="0.1" min="0" value={draft.dutyHrs} onChange={(e) => set('dutyHrs', e.target.value)} style={cellInputStyle} /></td>
                  <td style={{ padding: 4 }}><input type="number" step="any" min="0" value={draft.dutyRate} onChange={(e) => set('dutyRate', e.target.value)} style={cellInputStyle} /></td>
                  <td style={{ padding: 4 }}><input type="number" step="0.01" min="0" value={draft.dutyPay} onChange={(e) => set('dutyPay', e.target.value)} style={cellInputStyle} /></td>
                </tr>
                <tr>
                  <td style={{ padding: '6px 10px', fontWeight: 600 }}>Overtime Hours</td>
                  <td style={{ padding: 4 }}><input type="number" step="0.1" min="0" value={draft.otHrs} onChange={(e) => set('otHrs', e.target.value)} style={cellInputStyle} /></td>
                  <td style={{ padding: 4 }}><input type="number" step="any" min="0" value={draft.otRate} onChange={(e) => set('otRate', e.target.value)} style={cellInputStyle} /></td>
                  <td style={{ padding: 4 }}><input type="number" step="0.01" min="0" value={draft.otPay} onChange={(e) => set('otPay', e.target.value)} style={cellInputStyle} /></td>
                </tr>
                <tr>
                  <td style={{ padding: '6px 10px', fontWeight: 600 }}>Leave (days)</td>
                  <td style={{ padding: 4 }}><input type="number" step="1" min="0" value={draft.leaveDays} onChange={(e) => set('leaveDays', e.target.value)} style={cellInputStyle} /></td>
                  <td style={{ padding: 4, textAlign: 'center', color: '#64748b' }}>–</td>
                  <td style={{ padding: 4, textAlign: 'center', color: '#64748b' }}>–</td>
                </tr>

                <tr style={{ background: '#bfdbfe', color: '#0a2259' }}>
                  <td colSpan={4} style={{ padding: '6px 10px', fontWeight: 800, letterSpacing: '0.03em' }}>EARNINGS</td>
                </tr>
                <tr>
                  <td style={{ padding: '6px 10px', fontWeight: 600 }}>Basic</td>
                  <td style={{ padding: 4, textAlign: 'center', color: '#475569' }}>{liveTotals.isContract ? '–' : 'Monthly'}</td>
                  <td style={{ padding: 4, textAlign: 'center', color: '#475569' }}>{Number(draft.basic || 0).toFixed(2)}</td>
                  <td style={{ padding: 4 }}><input type="number" step="0.01" min="0" value={draft.basic} onChange={(e) => set('basic', e.target.value)} style={cellInputStyle} /></td>
                </tr>
                <tr>
                  <td style={{ padding: '6px 10px', fontWeight: 600 }}>Allowance</td>
                  <td style={{ padding: 4, textAlign: 'center', color: '#475569' }}>{liveTotals.isContract ? '–' : 'Monthly'}</td>
                  <td style={{ padding: 4, textAlign: 'center', color: '#475569' }}>{Number(draft.allowance || 0).toFixed(2)}</td>
                  <td style={{ padding: 4 }}><input type="number" step="0.01" min="0" value={draft.allowance} onChange={(e) => set('allowance', e.target.value)} style={cellInputStyle} /></td>
                </tr>
                <tr>
                  <td style={{ padding: '6px 10px', fontWeight: 600 }}>Additional Allowance</td>
                  <td style={{ padding: 4 }}><input value={draft.specialAllowLabel} onChange={(e) => set('specialAllowLabel', e.target.value)} placeholder="Special / Lunch" style={cellInputStyle} /></td>
                  <td style={{ padding: 4, textAlign: 'center', color: '#475569' }}>{Number(draft.specialAllow || 0).toFixed(2)}</td>
                  <td style={{ padding: 4 }}><input type="number" step="0.01" min="0" value={draft.specialAllow} onChange={(e) => set('specialAllow', e.target.value)} style={cellInputStyle} /></td>
                </tr>
                <tr>
                  <td style={{ padding: '6px 10px', fontWeight: 600 }}>Overtime ({toNum(draft.otHrs).toFixed(1)} Hrs)</td>
                  <td style={{ padding: 4, textAlign: 'center', color: '#475569' }}>{toNum(draft.otHrs).toFixed(1)} hrs</td>
                  <td style={{ padding: 4, textAlign: 'center', color: '#475569' }}>{toNum(draft.otRate).toFixed(2)} /hr</td>
                  <td style={{ padding: 4 }}><input type="number" step="0.01" min="0" value={draft.otPay} onChange={(e) => set('otPay', e.target.value)} style={cellInputStyle} /></td>
                </tr>

                <tr style={{ background: '#bfdbfe', color: '#0a2259' }}>
                  <td colSpan={4} style={{ padding: '6px 10px', fontWeight: 800, letterSpacing: '0.03em' }}>HOUSING</td>
                </tr>
                <tr style={{ background: '#eff6ff' }}>
                  <td style={{ padding: '6px 10px', fontWeight: 700, color: '#1e3a8a' }}>Housing Expense</td>
                  <td style={{ padding: 4, textAlign: 'center', color: '#475569' }}>{draft.housingExpense && toNum(draft.housingExpense) > 0 ? 'Monthly' : 'Blank'}</td>
                  <td style={{ padding: 4, textAlign: 'center', color: '#64748b' }}>–</td>
                  <td style={{ padding: 4 }}>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={draft.housingExpense}
                      onChange={(e) => set('housingExpense', e.target.value)}
                      placeholder="Leave blank"
                      style={{ ...cellInputStyle, borderColor: '#3b82f6' }}
                    />
                  </td>
                </tr>

                <tr style={{ background: '#bfdbfe', color: '#0a2259' }}>
                  <td colSpan={4} style={{ padding: '6px 10px', fontWeight: 800, letterSpacing: '0.03em' }}>DEDUCTIONS</td>
                </tr>
                <tr>
                  <td style={{ padding: '6px 10px', fontWeight: 600 }}>Deduction</td>
                  <td style={{ padding: 4, textAlign: 'center', color: '#64748b' }}>–</td>
                  <td style={{ padding: 4, textAlign: 'center', color: '#64748b' }}>–</td>
                  <td style={{ padding: 4 }}><input type="number" step="0.01" min="0" value={draft.deduction} onChange={(e) => set('deduction', e.target.value)} style={cellInputStyle} /></td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Summary Bar */}
          <div className="ps-edit-summary-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.2fr', gap: 10, marginTop: 12, alignItems: 'stretch' }}>
            <div style={{ padding: 10, borderRadius: 10, background: '#f8fafc', border: '1px solid #cbd5e1', textAlign: 'center' }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#334155' }}>Total Earnings</div>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#0a2259' }}>AED {liveTotals.totalEarnings.toFixed(2)}</div>
            </div>
            <div style={{ padding: 10, borderRadius: 10, background: '#f8fafc', border: '1px solid #cbd5e1', textAlign: 'center' }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#334155' }}>Total Deductions</div>
              <div style={{ fontSize: 16, fontWeight: 800, color: liveTotals.totalDeductions > 0 ? '#dc2626' : '#0a2259' }}>AED {liveTotals.totalDeductions.toFixed(2)}</div>
            </div>
            <div style={{ padding: 10, borderRadius: 10, background: 'linear-gradient(135deg, #0c44a8 0%, #1d4ed8 100%)', color: '#ffffff', textAlign: 'center' }}>
              <div style={{ fontSize: 11, fontWeight: 700, opacity: 0.9 }}>Net Salary (Rounded)</div>
              <div style={{ fontSize: 18, fontWeight: 800 }}>AED {liveTotals.netRounded.toFixed(2)}</div>
              {liveTotals.netExact !== liveTotals.netRounded && (
                <div style={{ fontSize: 10, opacity: 0.85 }}>Exact before rounding: {liveTotals.netExact.toFixed(2)}</div>
              )}
            </div>
          </div>

          {/* Amount in Words */}
          <div style={{ marginTop: 10, padding: '8px 12px', borderRadius: 8, background: '#dbeafe', color: '#0a2259', fontSize: 12.5, fontWeight: 700 }}>
            Amount in Words: {numToWords(liveTotals.netRounded)}
          </div>

          {/* Payment Info Bar */}
          <div className="ps-edit-pay-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginTop: 10 }}>
            <div>
              <div style={{ fontSize: 10, fontWeight: 700, color: '#475569', marginBottom: 3 }}>Paid in</div>
              <input value={draft.paidIn} onChange={(e) => set('paidIn', e.target.value)} placeholder="Cash / WPS" style={{ ...cellInputStyle, textAlign: 'left' }} />
            </div>
            <div>
              <div style={{ fontSize: 10, fontWeight: 700, color: '#475569', marginBottom: 3 }}>WPS</div>
              <input value={draft.wpsProvider} onChange={(e) => set('wpsProvider', e.target.value)} placeholder="e.g. AL ANSARI EXCHANGE" style={{ ...cellInputStyle, textAlign: 'left' }} />
            </div>
            <div>
              <div style={{ fontSize: 10, fontWeight: 700, color: '#475569', marginBottom: 3 }}>Reference No.</div>
              <input value={draft.referenceNo} onChange={(e) => set('referenceNo', e.target.value)} placeholder="e.g. PS-1" style={{ ...cellInputStyle, textAlign: 'left' }} />
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="modal-actions" style={{ marginTop: 14, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div>
            {currentOverride && (
              <button
                type="button"
                className="btn ghost"
                style={{ color: '#dc2626', borderColor: '#fecaca' }}
                disabled={busy}
                onClick={handleReset}
              >
                Reset to Auto
              </button>
            )}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" className="btn ghost" style={{ color: '#334155', borderColor: '#cbd5e1' }} onClick={onClose}>
              Close
            </button>
            <button type="button" className="ad-btn ad-btn-export-pdf" disabled={busy} onClick={() => handleSave(true)}>
              {busy ? 'Saving…' : 'Save & Download PDF'}
            </button>
            <button type="button" className="ad-btn ad-btn-primary" disabled={busy} onClick={() => handleSave(false)}>
              <span className="ad-btn-primary-inner">{busy ? 'Saving…' : 'Save'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
