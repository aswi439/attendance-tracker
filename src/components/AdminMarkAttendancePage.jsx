import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, todayStr, cleanDesignation } from '../api.js';
import { MAX_CALENDAR_DATE } from '../utils/uaeHolidays.js';

const LEAVES = [
  ['ml', 'Medical Leave (ML)'],
  ['annual', 'Annual Leave'],
  ['emergency', 'Emergency Leave'],
  ['work_related', 'Work-related'],
  ['casual', 'Casual Leave'],
  ['unpaid', 'Unpaid Leave'],
  ['unspecified', 'Unspecified'],
];

const STATUS_FILTERS = [
  ['all', 'All'],
  ['unmarked', 'Unmarked'],
  ['present', 'Present'],
  ['late', 'Late'],
  ['absent', 'Absent'],
  ['no_work', 'No Work'],
];

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function addDaysIso(iso, deltaDays) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

function fmtTimeShort(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function fmtFullDate(iso) {
  if (!iso) return '';
  return new Date(iso + 'T00:00:00Z').toLocaleDateString('en-AE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function getSourceInfo(m) {
  if (!m) return null;
  const src = m.recorded_by;
  const timeTxt = fmtTimeShort(m.updated_at || m.recorded_at);
  if (src === 'admin') {
    return { kind: 'admin', label: 'Changed by Admin', time: timeTxt };
  }
  if (src === 'supervisor') {
    return { kind: 'supervisor', label: 'Marked by Supervisor', time: timeTxt };
  }
  if (src === 'day-close') {
    return { kind: 'other', label: 'Auto Day-Close', time: timeTxt };
  }
  return null;
}

export default function AdminMarkAttendancePage({ onAttendanceChanged }) {
  const today = todayStr();
  const [date, setDate] = useState(today);
  const [workers, setWorkers] = useState([]);
  const [marks, setMarks] = useState({});
  const [companies, setCompanies] = useState([]);
  const [sites, setSites] = useState({});
  const [shiftConfig, setShiftConfig] = useState({ shift_start: '07:00', shift_end: '16:00', work_hours: 8, lunch_hours: 1 });
  const [holiday, setHoliday] = useState(null);
  const [closed, setClosed] = useState(false);
  const [closedAt, setClosedAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState(null);

  const [q, setQ] = useState('');
  const [staffFilter, setStaffFilter] = useState('all'); // 'all' | 'company' | 'ext'
  const [statusFilter, setStatusFilter] = useState('all');
  const [busyIds, setBusyIds] = useState(new Set());
  const [clearingId, setClearingId] = useState(null);
  const [toast, setToast] = useState(null);
  const [absentModal, setAbsentModal] = useState(null); // { worker }
  const [timeModal, setTimeModal] = useState(null); // { worker, mark }

  const toastTimer = useRef(null);
  const clearConfirmTimer = useRef(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      clearTimeout(toastTimer.current);
      clearTimeout(clearConfirmTimer.current);
    };
  }, []);

  const showToast = useCallback((msg, isErr = false) => {
    setToast({ msg, isErr });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2800);
  }, []);

  const loadDay = useCallback(async (targetDate, { silent = false } = {}) => {
    if (!targetDate) return;
    if (silent) setSyncing(true);
    else setLoading(true);
    try {
      const yr = targetDate.slice(0, 4);
      const [wRes, aRes, cRes, hRes, scRes, cmpRes] = await Promise.all([
        api.workers(),
        api.attendance(targetDate),
        api.closed(targetDate).catch(() => ({ closed: false, closedAt: null })),
        api.holidays(yr).catch(() => ({ holidays: [] })),
        api.shiftConfig().catch(() => ({ config: null })),
        api.companies().catch(() => ({ companies: [] })),
      ]);
      if (!aliveRef.current) return;
      const wList = wRes.workers || [];
      setWorkers(wList);
      setCompanies(cmpRes.companies || []);
      const mMap = {};
      const sMap = {};
      for (const r of aRes.records || []) {
        mMap[r.worker_id] = r;
        if (r.site) sMap[r.worker_id] = r.site;
      }
      for (const w of wList) {
        if (!sMap[w.id] && aRes.lastSites?.[w.id]) sMap[w.id] = aRes.lastSites[w.id];
      }
      setMarks(mMap);
      setSites(sMap);
      setClosed(Boolean(cRes.closed));
      setClosedAt(cRes.closedAt || null);
      setHoliday((hRes.holidays || []).find((x) => x.date === targetDate) || null);
      if (scRes?.config) setShiftConfig(scRes.config);
      setLastSyncedAt(new Date());
    } catch (e) {
      if (!silent) showToast(e.message || 'Failed to load attendance', true);
    } finally {
      if (aliveRef.current) {
        setLoading(false);
        setSyncing(false);
      }
    }
  }, [showToast]);

  useEffect(() => {
    setClearingId(null);
    loadDay(date, { silent: false });
  }, [date, loadDay]);

  // Live auto-sync with Supervisor marks every 12s & on tab focus (paused while modals/edits active)
  useEffect(() => {
    const canSync = () => !document.hidden && !absentModal && !timeModal && busyIds.size === 0;
    const interval = setInterval(() => {
      if (canSync()) loadDay(date, { silent: true });
    }, 12000);
    const onFocus = () => {
      if (canSync()) loadDay(date, { silent: true });
    };
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [date, loadDay, absentModal, timeModal, busyIds.size]);

  const setDateClamped = (iso) => {
    if (!iso) return;
    if (iso < '2020-01-01') setDate('2020-01-01');
    else if (iso > MAX_CALENDAR_DATE) setDate(MAX_CALENDAR_DATE);
    else setDate(iso);
  };

  const addBusy = (id) => setBusyIds((s) => new Set(s).add(id));
  const removeBusy = (id) => setBusyIds((s) => { const n = new Set(s); n.delete(id); return n; });

  const dayOfWeek = new Date(date + 'T00:00:00Z').getUTCDay();
  const isSunday = dayOfWeek === 0;
  const isSaturday = dayOfWeek === 6;
  const isHoliday = Boolean(holiday);
  const isSpecialDay = isHoliday || isSunday || isSaturday;
  const [dayMode, setDayMode] = useState(() => (isSpecialDay ? 'ot' : 'normal'));
  useEffect(() => {
    setDayMode(isSpecialDay ? 'ot' : 'normal');
  }, [date, isSpecialDay]);

  const [editingShift, setEditingShift] = useState(false);
  const [shiftForm, setShiftForm] = useState({
    shift_start: '07:00',
    shift_end: '16:00',
    work_hours: '8',
    lunch_hours: '1',
    weekly_off_day: '0',
  });
  const [shiftSaving, setShiftSaving] = useState(false);
  const [shiftErr, setShiftErr] = useState('');

  useEffect(() => {
    if (!editingShift && shiftConfig) {
      setShiftForm({
        shift_start: shiftConfig.shift_start || '07:00',
        shift_end: shiftConfig.shift_end || '16:00',
        work_hours: String(shiftConfig.work_hours ?? 8),
        lunch_hours: String(shiftConfig.lunch_hours ?? 1),
        weekly_off_day: String(shiftConfig.weekly_off_day ?? 0),
      });
    }
  }, [shiftConfig, editingShift]);

  const handleSaveShiftConfig = async (e) => {
    e.preventDefault();
    setShiftSaving(true);
    setShiftErr('');
    try {
      const res = await api.updateShiftConfig({
        shift_start: shiftForm.shift_start,
        shift_end: shiftForm.shift_end,
        work_hours: Number(shiftForm.work_hours) || 8,
        lunch_hours: shiftForm.lunch_hours !== '' && shiftForm.lunch_hours != null ? Number(shiftForm.lunch_hours) : 1,
        weekly_off_day: Number(shiftForm.weekly_off_day ?? 0),
      });
      if (res?.config) setShiftConfig(res.config);
      setEditingShift(false);
      showToast('Shift & Break Configuration updated — synced to Supervisor portal');
      notifyParent();
    } catch (ex) {
      setShiftErr(ex.message || 'Could not update shift config');
    } finally {
      setShiftSaving(false);
    }
  };

  // Saturday, Sunday, and Holidays automatically default to 07:00 – 15:00 & Full Day OT (toggleable back to Normal Shift)
  const defaultStart = isSpecialDay ? '07:00' : (shiftConfig?.shift_start || '07:00');
  const defaultEnd = isSpecialDay ? '15:00' : (shiftConfig?.shift_end || '16:00');
  const defaultWorkHrs = Number(shiftConfig?.work_hours) > 0 ? Number(shiftConfig.work_hours) : 8;

  const notifyParent = () => {
    if (typeof onAttendanceChanged === 'function') onAttendanceChanged();
  };

  async function saveMark(worker, status, leaveType = null, notes = null, isLate = false, otType = null) {
    const timeIn = status === 'present' ? defaultStart : null;
    const timeOut = status === 'present' ? defaultEnd : null;
    const workerSite = sites[worker.id] || null;
    addBusy(worker.id);
    try {
      const res = await api.mark({
        workerId: worker.id,
        date,
        status,
        leaveType,
        notes,
        isLate,
        otType,
        timeIn,
        timeOut,
        site: workerSite,
        today,
      });
      const nowIso = res?.updatedAt || new Date().toISOString();
      setMarks((prev) => ({
        ...prev,
        [worker.id]: {
          worker_id: worker.id,
          status,
          leave_type: leaveType,
          notes,
          is_late: isLate ? 1 : 0,
          ot_type: otType,
          site: workerSite,
          recorded_by: 'admin',
          recorded_at: nowIso,
          updated_at: nowIso,
          time_in: timeIn,
          time_out: timeOut,
          duty_hours: res?.hours?.duty ?? (status === 'present' && !otType ? defaultWorkHrs : 0),
          overtime_hours: res?.hours?.overtime ?? (otType ? defaultWorkHrs : 0),
          daily_wage: res?.wages?.dailyWage ?? 0,
          overtime_wage: res?.wages?.overtimeWage ?? 0,
        },
      }));
      const lbl = status === 'present'
        ? (otType === 'holiday' ? 'Holiday OT' : otType === 'sunday' ? 'Sunday OT' : otType === 'weekly_off' ? 'Saturday / Weekly Off OT' : otType === 'full_ot' ? 'Full Day OT' : isLate ? 'Late Present' : 'Present')
        : status === 'no_work'
          ? 'No Work'
          : `Absent (${LEAVES.find((l) => l[0] === leaveType)?.[1] || 'Absent'})`;
      showToast(`Saved ${lbl} for ${worker.name} (Admin)`);
      notifyParent();
    } catch (e) {
      showToast(e.message || 'Could not save mark', true);
    } finally {
      removeBusy(worker.id);
    }
  }

  async function saveLeaveRange(worker, { startDate, endDate, leaveType, notes }) {
    addBusy(worker.id);
    try {
      await api.markLeaveRange({ workerId: worker.id, startDate, endDate, leaveType, notes });
      const nowIso = new Date().toISOString();
      if (date >= startDate && date <= endDate) {
        setMarks((prev) => ({
          ...prev,
          [worker.id]: {
            worker_id: worker.id,
            status: 'absent',
            leave_type: leaveType,
            notes: notes || `Annual Leave (${startDate} to ${endDate})`,
            is_late: 0,
            recorded_by: 'admin',
            recorded_at: nowIso,
            updated_at: nowIso,
            time_in: null,
            time_out: null,
            duty_hours: 0,
            overtime_hours: 0,
          },
        }));
      }
      showToast(`Saved leave range (${startDate} to ${endDate}) for ${worker.name}`);
      notifyParent();
    } catch (e) {
      showToast(e.message || 'Could not save leave range', true);
    } finally {
      removeBusy(worker.id);
    }
  }

  async function handleClearMark(worker) {
    if (clearingId !== worker.id) {
      setClearingId(worker.id);
      clearTimeout(clearConfirmTimer.current);
      clearConfirmTimer.current = setTimeout(() => setClearingId(null), 4000);
      return;
    }
    setClearingId(null);
    addBusy(worker.id);
    try {
      await api.deleteAttendance(worker.id, date);
      setMarks((prev) => {
        const next = { ...prev };
        delete next[worker.id];
        return next;
      });
      showToast(`Cleared attendance mark for ${worker.name}`);
      notifyParent();
    } catch (e) {
      showToast(e.message || 'Could not clear mark', true);
    } finally {
      removeBusy(worker.id);
    }
  }

  async function handleSiteChange(workerId, newSite) {
    setSites((prev) => ({ ...prev, [workerId]: newSite }));
    try {
      await api.updateAttendanceSite({ workerId, date, site: newSite, today });
      notifyParent();
    } catch (e) {
      showToast(e.message || 'Could not update site', true);
    }
  }

  async function markAllPresent() {
    const unmarked = workers.filter((w) => !marks[w.id]);
    if (unmarked.length === 0) {
      showToast('Everyone is already marked for this date');
      return;
    }
    const useFullOt = dayMode === 'ot';
    const otType = useFullOt
      ? (isHoliday ? 'holiday' : isSunday ? 'sunday' : isSaturday ? 'weekly_off' : 'full_ot')
      : null;
    const notes = useFullOt
      ? (isHoliday
        ? `${holiday?.name || 'Public'} Holiday Overtime`
        : isSunday
          ? 'Sunday Overtime'
          : isSaturday
            ? 'Weekly Off / Saturday OT'
            : 'Full Day Overtime')
      : null;
    for (const w of unmarked) addBusy(w.id);
    try {
      const responses = await Promise.all(
        unmarked.map((w) =>
          api.mark({
            workerId: w.id,
            date,
            status: 'present',
            timeIn: defaultStart,
            timeOut: defaultEnd,
            otType,
            notes,
            site: sites[w.id] || null,
            today,
          })
        )
      );
      const nextMarks = {};
      unmarked.forEach((w, idx) => {
        const r = responses[idx];
        const nowIso = r?.updatedAt || new Date().toISOString();
        nextMarks[w.id] = {
          worker_id: w.id,
          status: 'present',
          leave_type: null,
          notes,
          ot_type: otType,
          site: sites[w.id] || null,
          is_late: 0,
          recorded_by: 'admin',
          recorded_at: nowIso,
          updated_at: nowIso,
          time_in: defaultStart,
          time_out: defaultEnd,
          duty_hours: r?.hours?.duty ?? (otType ? 0 : defaultWorkHrs),
          overtime_hours: r?.hours?.overtime ?? (otType ? defaultWorkHrs : 0),
        };
      });
      setMarks((prev) => ({ ...prev, ...nextMarks }));
      const modeLbl = useFullOt
        ? (isHoliday ? 'Holiday OT' : isSunday ? 'Sunday OT' : isSaturday ? 'Saturday OT' : 'Full Day OT')
        : 'Normal Shift (Present)';
      showToast(`Marked ${unmarked.length} worker${unmarked.length > 1 ? 's' : ''} as ${modeLbl}`);
      notifyParent();
    } catch (e) {
      showToast(e.message || 'Bulk mark failed', true);
    } finally {
      for (const w of unmarked) removeBusy(w.id);
    }
  }

  const stats = useMemo(() => {
    const vals = Object.values(marks);
    const present = vals.filter((m) => m.status === 'present').length;
    const late = vals.filter((m) => m.status === 'present' && m.is_late).length;
    const absent = vals.filter((m) => m.status === 'absent').length;
    const noWork = vals.filter((m) => m.status === 'no_work').length;
    const unmarked = workers.filter((w) => !marks[w.id]).length;
    const bySupervisor = vals.filter((m) => m.recorded_by === 'supervisor').length;
    const byAdmin = vals.filter((m) => m.recorded_by === 'admin').length;
    return { present, late, absent, noWork, unmarked, bySupervisor, byAdmin };
  }, [marks, workers]);

  const filtered = useMemo(() => {
    const qLower = q.trim().toLowerCase();
    const isExt = (w) => w.worker_type === 'contract' || w.department === 'Ext. Manpower';
    return workers.filter((w) => {
      if (staffFilter === 'company' && isExt(w)) return false;
      if (staffFilter === 'ext' && !isExt(w)) return false;
      if (qLower && !`${w.name} ${w.id} ${w.department || ''} ${w.designation || ''}`.toLowerCase().includes(qLower)) return false;
      const m = marks[w.id];
      if (statusFilter === 'unmarked') return !m;
      if (statusFilter === 'present') return m?.status === 'present';
      if (statusFilter === 'late') return m?.status === 'present' && Boolean(m?.is_late);
      if (statusFilter === 'absent') return m?.status === 'absent';
      if (statusFilter === 'no_work') return m?.status === 'no_work';
      return true;
    });
  }, [workers, marks, q, staffFilter, statusFilter]);

  return (
    <div className="ad-exec-root am-page-root">
      {/* Header + Unrestricted Date Controls */}
      <div className="ad-exec-topbar">
        <div className="ad-welcome">
          <h1 className="ad-greeting">
            Mark <span className="ad-user-highlight">Attendance</span>
          </h1>
          <p className="ad-period">
            {fmtFullDate(date)} &nbsp;·&nbsp; Full Admin access (any date from 2020 to 2037) · Syncs live with Supervisor
          </p>
        </div>

        <div className="am-date-controls">
          <div className="pa-date-capsule am-date-capsule">
            <button
              type="button"
              className="pa-capsule-step"
              onClick={() => setDateClamped(addDaysIso(date, -1))}
              disabled={date <= '2020-01-01'}
              aria-label="Previous day"
            >
              ‹
            </button>
            <input
              type="date"
              className="pa-capsule-date am-date-input"
              min="2020-01-01"
              max={MAX_CALENDAR_DATE}
              value={date}
              onChange={(e) => setDateClamped(e.target.value)}
              aria-label="Select any attendance date (Admin unrestricted)"
            />
            <button
              type="button"
              className="pa-capsule-step"
              onClick={() => setDateClamped(addDaysIso(date, 1))}
              disabled={date >= MAX_CALENDAR_DATE}
              aria-label="Next day"
            >
              ›
            </button>
          </div>
          {date !== today && (
            <button type="button" className="pa-today-reset" onClick={() => setDate(today)}>
              Today
            </button>
          )}
          <button
            type="button"
            className="am-sync-btn"
            onClick={() => loadDay(date, { silent: true })}
            disabled={syncing || loading}
            title="Refresh latest Supervisor marks right now"
          >
            {syncing ? 'Syncing…' : `↻ Sync${lastSyncedAt ? ` · ${fmtTimeShort(lastSyncedAt)}` : ''}`}
          </button>
        </div>
      </div>

      {/* Special Day / Closed Banners */}
      {holiday && (
        <div className="am-banner holiday">
          <span>🎉</span>
          <span>
            {holiday.type === 'company' ? 'Company Off Day' : 'UAE Public Holiday'}: <strong>{holiday.name}</strong> — Default shift set to <strong>07:00 – 15:00</strong> &amp; <strong>Full Day OT</strong>. Switch back to <strong>Normal Shift</strong> anytime.
          </span>
        </div>
      )}
      {!holiday && isSunday && (
        <div className="am-banner sunday">
          <span>☀️</span>
          <span><strong>Sunday</strong> — Default shift set to <strong>07:00 – 15:00</strong> &amp; <strong>Full Sun OT</strong> (all net worked hrs as OT, Duty = 0h). Switch back to <strong>Normal Shift</strong> anytime.</span>
        </div>
      )}
      {!holiday && isSaturday && (
        <div className="am-banner saturday">
          <span>📅</span>
          <span><strong>Saturday (Weekly Off)</strong> — Default shift set to <strong>07:00 – 15:00</strong> &amp; <strong>Full Sat OT</strong> (company staff keep 8h duty + full worked hrs as OT, no lunch deduction). Switch back to <strong>Normal Shift</strong> anytime.</span>
        </div>
      )}
      {!holiday && !isSunday && !isSaturday && dayMode === 'ot' && (
        <div className="am-banner sunday">
          <span>⚡</span>
          <span><strong>Full Day OT Mode Active</strong> — <strong>Mark All</strong> will log all net worked hours as Overtime (Duty = 0h). Useful when working on a custom holiday or special OT shift.</span>
        </div>
      )}
      {closed && (
        <div className="am-banner closed">
          <span>🔒</span>
          <span>
            Closed by Supervisor{closedAt ? ` at ${fmtTimeShort(closedAt)}` : ''} — <strong>Admin can still edit or mark any employee</strong>.
          </span>
        </div>
      )}

      {/* Shift & Break Configuration (moved from main Dashboard; syncs live to Supervisor portal) */}
      <div className="ad-card-wrapper">
        <div className="ad-card-border-glow" aria-hidden="true" />
        <div className="ad-card">
          <div className="ad-card-shine-line" aria-hidden="true" />
          <div className="ad-card-corner-blob" aria-hidden="true" />
          <div className="ad-card-head">
            <div>
              <h2 className="ad-card-title">Shift &amp; Break Configuration</h2>
              <p className="ad-card-sub">
                Default weekday shift hours, break duration &amp; weekly off day. Changes sync automatically to the Supervisor portal. Sat/Sun/Holidays default to <strong>07:00 – 15:00</strong> (Full OT).
              </p>
            </div>
            <button
              type="button"
              className="ad-btn ad-btn-primary"
              onClick={() => setEditingShift((v) => !v)}
            >
              <span className="ad-btn-primary-inner">{editingShift ? 'Cancel' : 'Edit Shift'}</span>
            </button>
          </div>

          {shiftErr && <div className="error-msg">{shiftErr}</div>}

          {!editingShift && (
            <div className="sc-display">
              <div className="sc-item"><span className="sc-label">Shift Start</span><span className="sc-val">{shiftConfig.shift_start || '07:00'}</span></div>
              <div className="sc-item"><span className="sc-label">Shift End</span><span className="sc-val">{shiftConfig.shift_end || '16:00'}</span></div>
              <div className="sc-item"><span className="sc-label">Work Hours / Day</span><span className="sc-val">{shiftConfig.work_hours ?? 8}h</span></div>
              <div className="sc-item"><span className="sc-label">Lunch Break</span><span className="sc-val">{shiftConfig.lunch_hours ?? 1}h</span></div>
              <div className="sc-item"><span className="sc-label">Weekly Off Day</span><span className="sc-val">{WEEKDAY_NAMES[Number(shiftConfig.weekly_off_day ?? 0)] || 'Sunday'}</span></div>
              <div className="sc-item"><span className="sc-label">Sat / Sun / Hol</span><span className="sc-val">07:00 – 15:00 · Full OT</span></div>
            </div>
          )}

          {editingShift && (
            <form className="sc-form" onSubmit={handleSaveShiftConfig}>
              <div className="sc-form-grid">
                <div className="field">
                  <label>Shift start</label>
                  <input className="input" type="time" value={shiftForm.shift_start} onChange={(e) => setShiftForm((f) => ({ ...f, shift_start: e.target.value }))} required />
                </div>
                <div className="field">
                  <label>Shift end</label>
                  <input className="input" type="time" value={shiftForm.shift_end} onChange={(e) => setShiftForm((f) => ({ ...f, shift_end: e.target.value }))} required />
                </div>
                <div className="field">
                  <label>Work hours/day</label>
                  <input className="input" type="number" min="1" max="24" step="0.5" value={shiftForm.work_hours} onChange={(e) => setShiftForm((f) => ({ ...f, work_hours: e.target.value }))} required />
                </div>
                <div className="field">
                  <label>Lunch break (hrs)</label>
                  <input className="input" type="number" min="0" max="4" step="0.25" value={shiftForm.lunch_hours} onChange={(e) => setShiftForm((f) => ({ ...f, lunch_hours: e.target.value }))} required />
                </div>
                <div className="field">
                  <label>Weekly off day</label>
                  <select className="input" value={shiftForm.weekly_off_day} onChange={(e) => setShiftForm((f) => ({ ...f, weekly_off_day: e.target.value }))}>
                    {WEEKDAY_NAMES.map((name, i) => <option key={i} value={String(i)}>{name}</option>)}
                  </select>
                </div>
              </div>
              <div style={{ marginTop: 12 }}>
                <button className="ad-btn ad-btn-primary" type="submit" disabled={shiftSaving}>
                  <span className="ad-btn-primary-inner">{shiftSaving ? 'Saving…' : 'Save Configuration'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* 4 Compact KPI Cards */}
      <div className="ad-exec-kpis">
        <div className="ad-kpi-card">
          <div className="ad-kpi-main">
            <span className="ad-kpi-eyebrow">PRESENT · {date === today ? 'TODAY' : date}</span>
            <div className="ad-kpi-val">{loading ? '—' : <>{stats.present} <span className="ad-kpi-slash">/ {workers.length}</span></>}</div>
            <div className="ad-kpi-dots">
              <span><i className="dot green" /> {stats.present - stats.late} On-Time</span>
              <span><i className="dot amber" /> {stats.late} Late</span>
            </div>
          </div>
          <div className="ad-kpi-ico-box" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
              <polyline points="22 4 12 14.01 9 11.01" />
            </svg>
          </div>
        </div>
        <div className="ad-kpi-card">
          <div className="ad-kpi-main">
            <span className="ad-kpi-eyebrow">ABSENT &amp; NO WORK</span>
            <div className="ad-kpi-val">{loading ? '—' : <>{stats.absent} <span className="ad-kpi-slash">absent</span></>}</div>
            <div className="ad-kpi-sub">{stats.noWork} No Work · {stats.unmarked} Unmarked</div>
          </div>
          <div className="ad-kpi-ico-box" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <line x1="15" y1="9" x2="9" y2="15" />
              <line x1="9" y1="9" x2="15" y2="15" />
            </svg>
          </div>
        </div>
        <div className="ad-kpi-card">
          <div className="ad-kpi-main">
            <span className="ad-kpi-eyebrow">MARKED BY SUPERVISOR</span>
            <div className="ad-kpi-val">{loading ? '—' : stats.bySupervisor}</div>
            <div className="ad-kpi-sub">Live synced from Supervisor portal</div>
          </div>
          <div className="ad-kpi-ico-box" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
          </div>
        </div>
        <div className="ad-kpi-card">
          <div className="ad-kpi-main">
            <span className="ad-kpi-eyebrow">CHANGED BY ADMIN</span>
            <div className="ad-kpi-val">{loading ? '—' : stats.byAdmin}</div>
            <div className="ad-kpi-sub">Flagged as "Changed by Admin" in Supervisor</div>
          </div>
          <div className="ad-kpi-ico-box" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
          </div>
        </div>
      </div>

      {/* Main Card Roster */}
      <div className="ad-card-wrapper">
        <div className="ad-card-border-glow" aria-hidden="true" />
        <div className="ad-card">
          <div className="ad-card-shine-line" aria-hidden="true" />
          <div className="ad-card-corner-blob" aria-hidden="true" />

          <div className="ad-card-head">
            <div>
              <h2 className="ad-card-title">Daily Attendance Entry — {date}</h2>
              <p className="ad-card-sub">
                No 7-day limit for Admin. {isSpecialDay ? <>Weekend / Holiday default: <strong>07:00 – 15:00</strong> (Full OT default — toggleable to Normal Shift).</> : <>Shift default: <strong>{defaultStart} – {defaultEnd}</strong> ({defaultWorkHrs}h work / {shiftConfig.lunch_hours ?? 1}h lunch).</>} Click IN/OUT on any present worker to edit hours or Saturday/Sunday/Holiday OT.
              </p>
            </div>
            <div className="am-bulk-controls">
              <div className="day-mode-toggle" role="group" aria-label="Day calculation mode (Normal Shift vs Full OT)">
                <button
                  type="button"
                  className={`day-mode-btn${dayMode === 'normal' ? ' active' : ''}`}
                  onClick={() => setDayMode('normal')}
                  title="Mark All as Normal Shift (8h duty + hours beyond 8h as OT)"
                >
                  Normal Shift
                </button>
                <button
                  type="button"
                  className={`day-mode-btn${dayMode === 'ot' ? ' active is-ot' : ''}`}
                  onClick={() => setDayMode('ot')}
                  title={isHoliday ? 'Mark All as Holiday Overtime' : isSunday ? 'Mark All as Sunday Overtime (all net hours as OT)' : isSaturday ? 'Mark All as Saturday Weekly-Off OT' : 'Mark All as Full Day Overtime (all net hours as OT, Duty = 0h)'}
                >
                  {isHoliday ? 'Full Hol OT' : isSunday ? 'Full Sun OT' : isSaturday ? 'Full Sat OT' : 'Full Day OT'}
                </button>
              </div>
              <button
                type="button"
                className="ad-btn ad-btn-primary am-bulk-btn"
                onClick={markAllPresent}
                disabled={loading || stats.unmarked === 0 || busyIds.size > 0}
              >
                <span className="ad-btn-primary-inner">
                  {stats.unmarked === 0
                    ? 'All Marked ✓'
                    : dayMode === 'ot'
                      ? (isHoliday
                        ? `Mark All OT (Hol) (${stats.unmarked})`
                        : isSunday
                          ? `Mark All OT (Sun) (${stats.unmarked})`
                          : isSaturday
                            ? `Mark All OT (Sat) (${stats.unmarked})`
                            : `Mark All Full OT (${stats.unmarked})`)
                      : `Mark All Present (${stats.unmarked})`}
                </span>
              </button>
            </div>
          </div>

          <div className="pa-filters-stack">
            <div className="ad-table-toolbar" style={{ marginBottom: 0 }}>
              <div className="ad-chips">
                <button type="button" className={`ad-chip${staffFilter === 'all' ? ' active' : ''}`} onClick={() => setStaffFilter('all')}>
                  All ({workers.length})
                </button>
                <button type="button" className={`ad-chip${staffFilter === 'company' ? ' active' : ''}`} onClick={() => setStaffFilter('company')}>
                  Company
                </button>
                <button type="button" className={`ad-chip${staffFilter === 'ext' ? ' active' : ''}`} onClick={() => setStaffFilter('ext')}>
                  Ext. Manpower
                </button>
              </div>

              <div className="ad-search-wrap pa-search-wrap">
                <svg className="ad-search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  type="text"
                  className="ad-search ad-search-compact pa-search-input"
                  placeholder="Search name, ID, dept..."
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
                {q && (
                  <button type="button" className="ad-search-clear" onClick={() => setQ('')} aria-label="Clear search">×</button>
                )}
              </div>
            </div>

            <div className="pa-status-pills">
              {STATUS_FILTERS.map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  className={`pa-status-filter${statusFilter === k ? ' active' : ''}`}
                  onClick={() => setStatusFilter(k)}
                >
                  <span>{lbl}</span>
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="admin-skeleton" style={{ marginTop: 14 }}>
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="skeleton-row">
                  <div className="skeleton-cell wide" />
                  <div className="skeleton-cell" />
                  <div className="skeleton-cell" />
                </div>
              ))}
            </div>
          ) : (
            <div className="am-roster">
              {filtered.map((w) => {
                const m = marks[w.id];
                const isBusy = busyIds.has(w.id);
                const srcInfo = getSourceInfo(m);
                const isSatOt = m?.status === 'present' && (m?.ot_type === 'weekly_off' || m?.ot_type === 'saturday');
                const isSunOt = m?.status === 'present' && m?.ot_type === 'sunday';
                const isHolOt = m?.status === 'present' && m?.ot_type === 'holiday';
                const isFullOt = m?.status === 'present' && m?.ot_type === 'full_ot';
                const isRegPresent = m?.status === 'present' && !m?.is_late && !m?.ot_type;
                const isLate = m?.status === 'present' && Boolean(m?.is_late) && !m?.ot_type;

                return (
                  <div
                    key={w.id}
                    className={`am-row${m ? ` status-${m.status}` : ''}${srcInfo?.kind === 'admin' ? ' src-admin' : srcInfo?.kind === 'supervisor' ? ' src-sup' : ''}`}
                  >
                    <div className="am-row-left">
                      <div className="am-avatar" aria-hidden="true">
                        {w.name ? w.name.trim().charAt(0).toUpperCase() : 'W'}
                      </div>
                      <div className="am-worker-info">
                        <div className="am-worker-name">{w.name}</div>
                        <div className="am-worker-meta">
                          <span className="sv-dept-tag">{w.department || 'General'}</span>
                          <span className="sv-id-tag">ID: {w.id}</span>
                          {w.designation && <span className="sv-desig-tag">{cleanDesignation(w.designation)}</span>}
                        </div>
                        <div className="am-site-source-row">
                          <select
                            className="am-site-select"
                            value={sites[w.id] || ''}
                            onChange={(e) => handleSiteChange(w.id, e.target.value)}
                            disabled={isBusy || m?.status === 'absent' || m?.status === 'no_work'}
                          >
                            <option value="">No Site</option>
                            {companies.map((c) => {
                              const n = typeof c === 'string' ? c : c.name;
                              return <option key={c.id || n} value={n}>{n}</option>;
                            })}
                            {sites[w.id] && !companies.some((c) => (typeof c === 'string' ? c : c.name) === sites[w.id]) && (
                              <option value={sites[w.id]}>{sites[w.id]}</option>
                            )}
                          </select>

                          {srcInfo && (
                            <span className={`att-src-badge is-${srcInfo.kind}`}>
                              {srcInfo.kind === 'admin' ? '🛡 ' : srcInfo.kind === 'supervisor' ? '👤 ' : ''}
                              {srcInfo.label}
                              {srcInfo.time ? ` · ${srcInfo.time}` : ''}
                            </span>
                          )}

                          {m?.ot_type && (
                            <span className="am-ot-pill">
                              {isHolOt ? 'Holiday OT' : isSunOt ? 'Sunday OT' : isFullOt ? 'Full Day OT' : 'Saturday / Weekly Off OT'}
                              {Number(m.overtime_hours) > 0 ? ` (${m.overtime_hours}h)` : ''}
                            </span>
                          )}
                          {!m?.ot_type && Number(m?.overtime_hours) > 0 && (
                            <span className="am-ot-pill">+{m.overtime_hours}h OT</span>
                          )}
                          {m?.status === 'absent' && m?.leave_type && m.leave_type !== 'unspecified' && (
                            <span className="am-leave-pill">
                              {LEAVES.find((l) => l[0] === m.leave_type)?.[1] || m.leave_type}
                            </span>
                          )}
                        </div>
                        {m?.notes && <div className="am-note-line">Note: {m.notes}</div>}
                      </div>
                    </div>

                    <div className="am-row-right">
                      <button
                        type="button"
                        className={`am-time-box${m?.status === 'present' ? ' active' : ''}`}
                        onClick={() => m?.status === 'present' && setTimeModal({ worker: w, mark: m })}
                        disabled={m?.status !== 'present' || isBusy}
                        title={m?.status === 'present' ? 'Edit In/Out times & OT type (Normal / Saturday / Sunday / Holiday)' : 'Mark present first to edit times'}
                      >
                        <span>
                          <small>IN</small>
                          <strong>{m?.time_in || '—'}</strong>
                        </span>
                        <span>
                          <small>OUT</small>
                          <strong>{m?.time_out || '—'}</strong>
                        </span>
                      </button>

                      <div className="am-seg">
                        <button
                          type="button"
                          className={isRegPresent ? 'on-p' : ''}
                          onClick={() => saveMark(w, 'present')}
                          disabled={isBusy}
                          title="Normal Shift — 8h regular duty + extra hours as OT"
                        >
                          Present
                        </button>
                        <button
                          type="button"
                          className={isLate ? 'on-l' : ''}
                          onClick={() => saveMark(w, 'present', null, null, true)}
                          disabled={isBusy}
                        >
                          Late
                        </button>
                        <button
                          type="button"
                          className={m?.status === 'absent' ? 'on-a' : ''}
                          onClick={() => setAbsentModal({ worker: w })}
                          disabled={isBusy}
                        >
                          Absent
                        </button>
                        <button
                          type="button"
                          className={m?.status === 'no_work' ? 'on-nw' : ''}
                          onClick={() => saveMark(w, 'no_work')}
                          disabled={isBusy}
                        >
                          No Work
                        </button>
                        {isHoliday && (
                          <button
                            type="button"
                            className={isHolOt ? 'on-oth' : ''}
                            onClick={() => saveMark(w, 'present', null, `${holiday?.name || 'Public'} Holiday Overtime`, false, 'holiday')}
                            disabled={isBusy}
                          >
                            OT (Hol)
                          </button>
                        )}
                        {!isHoliday && isSunday && (
                          <button
                            type="button"
                            className={isSunOt ? 'on-ots' : ''}
                            onClick={() => saveMark(w, 'present', null, 'Sunday Overtime', false, 'sunday')}
                            disabled={isBusy}
                          >
                            OT (Sun)
                          </button>
                        )}
                        {!isHoliday && isSaturday && (
                          <button
                            type="button"
                            className={isSatOt ? 'on-otsat' : ''}
                            onClick={() => saveMark(w, 'present', null, 'Weekly Off / Saturday OT', false, 'weekly_off')}
                            disabled={isBusy}
                            title="Saturday Weekly-Off OT — Company staff keep 8h duty + all worked hours as OT (no lunch deduction)"
                          >
                            OT (Sat)
                          </button>
                        )}
                        {!isHoliday && !isSunday && !isSaturday && (
                          <button
                            type="button"
                            className={isFullOt ? 'on-ots' : ''}
                            onClick={() => saveMark(w, 'present', null, 'Full Day Overtime', false, 'full_ot')}
                            disabled={isBusy}
                            title="Full Day Overtime — All net worked hours count as Overtime (Duty = 0h)"
                          >
                            OT (Full)
                          </button>
                        )}
                        {m && (
                          <button
                            type="button"
                            className={`am-clear-btn${clearingId === w.id ? ' armed' : ''}`}
                            onClick={() => handleClearMark(w)}
                            disabled={isBusy}
                            title="Clear mark back to Unmarked"
                          >
                            {clearingId === w.id ? 'Confirm?' : 'Clear'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              {filtered.length === 0 && (
                <div className="muted" style={{ textAlign: 'center', padding: 28 }}>
                  No employees match your current filter.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Absent / Leave Modal (single day or range) */}
      {absentModal && (
        <AdminAbsentModal
          worker={absentModal.worker}
          date={date}
          onClose={() => setAbsentModal(null)}
          onSaveSingle={async (lt, notes) => {
            const w = absentModal.worker;
            setAbsentModal(null);
            await saveMark(w, 'absent', lt, notes);
          }}
          onSaveRange={async (payload) => {
            const w = absentModal.worker;
            setAbsentModal(null);
            await saveLeaveRange(w, payload);
          }}
        />
      )}

      {/* Time & OT Editor Modal (supports Saturday / Sunday / Holiday OT on ANY day!) */}
      {timeModal && (
        <AdminTimeOtModal
          worker={timeModal.worker}
          mark={timeModal.mark}
          date={date}
          defaultStart={defaultStart}
          defaultEnd={defaultEnd}
          today={today}
          onClose={() => setTimeModal(null)}
          onSaved={(updated) => {
            setMarks((prev) => ({
              ...prev,
              [timeModal.worker.id]: {
                ...(prev[timeModal.worker.id] || {}),
                ...updated,
                recorded_by: 'admin',
                updated_at: updated.updatedAt || new Date().toISOString(),
              },
            }));
            setTimeModal(null);
            showToast(`Updated hours/OT for ${timeModal.worker.name} (Admin)`);
            notifyParent();
          }}
        />
      )}

      {toast && <div className={`toast${toast.isErr ? ' err' : ''}`}>{toast.msg}</div>}
    </div>
  );
}

function AdminAbsentModal({ worker, date, onClose, onSaveSingle, onSaveRange }) {
  const [leaveType, setLeaveType] = useState('annual');
  const [isRange, setIsRange] = useState(false);
  const [startDate, setStartDate] = useState(date);
  const [endDate, setEndDate] = useState(addDaysIso(date, 2));
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    if (isRange) {
      await onSaveRange({ startDate, endDate, leaveType, notes: notes.trim() || null });
    } else {
      await onSaveSingle(leaveType, notes.trim() || null);
    }
    setBusy(false);
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal pa-mark-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="pa-mark-head">
          <div>
            <h3>Mark Absent / Leave</h3>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: 12.5 }}>
              {worker.name} ({worker.id}) · Saved as <strong>Changed by Admin</strong>
            </p>
          </div>
          <button type="button" className="pa-inspector-close" onClick={onClose} aria-label="Close">×</button>
        </div>

        <form onSubmit={submit} className="pa-mark-form">
          <div className="pa-mark-field">
            <span>Leave Type</span>
            <select className="input" value={leaveType} onChange={(e) => setLeaveType(e.target.value)}>
              {LEAVES.map(([k, lbl]) => <option key={k} value={k}>{lbl}</option>)}
            </select>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
            <input type="checkbox" checked={isRange} onChange={(e) => setIsRange(e.target.checked)} />
            <span>Apply across multiple dates (up to 90 days)</span>
          </label>

          {isRange && (
            <div className="pa-mark-grid-2">
              <label className="pa-mark-field">
                <span>Start Date</span>
                <input type="date" className="input" min="2020-01-01" max={MAX_CALENDAR_DATE} value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
              </label>
              <label className="pa-mark-field">
                <span>End Date</span>
                <input type="date" className="input" min={startDate} max={MAX_CALENDAR_DATE} value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
              </label>
            </div>
          )}

          <label className="pa-mark-field">
            <span>Notes (optional)</span>
            <input type="text" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Short reason visible to Supervisor…" />
          </label>

          <div className="modal-actions" style={{ marginTop: 14 }}>
            <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? 'Saving…' : isRange ? 'Save Leave Range' : 'Mark Absent'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AdminTimeOtModal({ worker, mark, date, defaultStart, defaultEnd, today, onClose, onSaved }) {
  const [timeIn, setTimeIn] = useState(mark?.time_in || defaultStart);
  const [timeOut, setTimeOut] = useState(mark?.time_out || defaultEnd);
  const [otType, setOtType] = useState(mark?.ot_type || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      // Use api.mark when switching OT type to normal/blank or updating full mark so ot_type clears cleanly
      const res = await api.mark({
        workerId: worker.id,
        date,
        status: 'present',
        isLate: Boolean(mark?.is_late),
        otType: otType || null,
        timeIn,
        timeOut,
        site: mark?.site || null,
        notes: mark?.notes || null,
        today,
      });
      onSaved({
        time_in: timeIn,
        time_out: timeOut,
        ot_type: otType || null,
        duty_hours: res?.hours?.duty ?? 0,
        overtime_hours: res?.hours?.overtime ?? 0,
        daily_wage: res?.wages?.dailyWage ?? 0,
        overtime_wage: res?.wages?.overtimeWage ?? 0,
        updatedAt: res?.updatedAt,
      });
    } catch (ex) {
      setErr(ex.message || 'Could not update hours');
      setBusy(false);
    }
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal pa-mark-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" style={{ maxWidth: 480 }}>
        <div className="pa-mark-head">
          <div>
            <h3>Edit Shift Hours &amp; OT Type</h3>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: 12.5 }}>
              {worker.name} ({worker.id}) · {date}
            </p>
          </div>
          <button type="button" className="pa-inspector-close" onClick={onClose} aria-label="Close">×</button>
        </div>

        <form onSubmit={submit} className="pa-mark-form">
          {err && <div className="error-msg">{err}</div>}
          <div className="pa-mark-grid-2">
            <label className="pa-mark-field">
              <span>Time In</span>
              <input type="time" className="input" value={timeIn} onChange={(e) => setTimeIn(e.target.value)} required />
            </label>
            <label className="pa-mark-field">
              <span>Time Out</span>
              <input type="time" className="input" value={timeOut} onChange={(e) => setTimeOut(e.target.value)} required />
            </label>
          </div>
          <label className="pa-mark-field">
            <span>Shift / OT Mode</span>
            <select className="input" value={otType} onChange={(e) => setOtType(e.target.value)}>
              <option value="">Normal Shift (8h + extra OT)</option>
              <option value="full_ot">Full Day OT (All net hrs as OT)</option>
              <option value="weekly_off">Saturday / Weekly Off OT</option>
              <option value="sunday">Sunday OT</option>
              <option value="holiday">Holiday OT</option>
            </select>
          </label>
          <div className="modal-actions" style={{ marginTop: 14 }}>
            <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save Time & OT'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
