import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { api, todayStr, cleanDesignation } from '../api.js';
import { getCalendarYears, MAX_CALENDAR_DATE } from '../utils/uaeHolidays.js';
import YearSelect from '../components/YearSelect.jsx';
import { useTheme, useIntro } from '../App.jsx';
import { GlassFold } from '@/components/ui/glass-fold';
import { BrandLogoHeader } from '../components/BrandIntro.jsx';
import GradualBlur from '@/components/ui/GradualBlur';

const LEAVES = [
  ['ml', 'Medical Leave (ML)', '🏥'],
  ['annual', 'Annual Leave', '✈️'],
  ['emergency', 'Emergency Leave', '🚨'],
  ['work_related', 'Work-related', '🛠️'],
  ['casual', 'Casual Leave', '🌴'],
  ['unpaid', 'Unpaid Leave', '📄'],
  ['unspecified', 'Unspecified', '•'],
];

const STATUS_FILTERS = [
  ['all', 'All'],
  ['unmarked', 'Unmarked'],
  ['present', 'Present'],
  ['late', 'Late'],
  ['absent', 'Absent'],
];

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function getCurrentTime() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function addDaysIso(iso, deltaDays) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

const SUPERVISOR_BACKFILL_DAYS = 6; // Today + previous 6 days = 7 days total

function Toast({ msg, err, onUndo }) {
  if (!msg) return null;
  return (
    <div className={`toast ${err ? 'err' : ''}`}>
      {msg}
      {onUndo && <button className="undo-btn" onClick={onUndo}>Undo</button>}
    </div>
  );
}

function SkeletonRows() {
  return (
    <div className="roster">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="skeleton-row">
          <div className="skeleton-line wide" />
          <div className="skeleton-line medium" />
          <div className="skeleton-line narrow" />
        </div>
      ))}
    </div>
  );
}

export default function Supervisor({ me, onSignOut }) {
  const { dark, toggleTheme } = useTheme();
  const { replayIntro, introActive } = useIntro() || {};
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    let rafId = 0;
    let lastScrolled = window.scrollY > 20;
    setScrolled(lastScrolled);
    const onScroll = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const next = window.scrollY > 20;
        if (next !== lastScrolled) {
          lastScrolled = next;
          setScrolled(next);
        }
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  const [today, setToday] = useState(todayStr());
  const [date, setDate] = useState(todayStr());
  const minSupDate = addDaysIso(today, -SUPERVISOR_BACKFILL_DAYS);
  const isOutsideSupWindow = date > today || date < minSupDate;

  // Keep today synced with midnight rollover without yanking supervisors away from a browsed date
  useEffect(() => {
    const tick = () => {
      const currentToday = todayStr();
      setToday((prev) => (prev !== currentToday ? currentToday : prev));
    };
    const timer = setInterval(tick, 30000);
    return () => clearInterval(timer);
  }, []);

  const pickSupervisorDate = useCallback((nextIso) => {
    if (!nextIso) return;
    if (nextIso > MAX_CALENDAR_DATE) setDate(MAX_CALENDAR_DATE);
    else if (nextIso < '2020-01-01') setDate('2020-01-01');
    else setDate(nextIso);
  }, []);
  const [workers, setWorkers] = useState([]);
  const [marks, setMarks] = useState({});
  const [companies, setCompanies] = useState([]);
  const [sites, setSites] = useState({});
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [modal, setModal] = useState(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [closing, setClosing] = useState(false);
  const [clockingOut, setClockingOut] = useState(null);
  const [shiftConfig, setShiftConfig] = useState({ shift_start: '07:00', shift_end: '16:00', work_hours: 8, lunch_hours: 1, weekly_off_day: 0 });
  const [editingShift, setEditingShift] = useState(false);
  const [shiftForm, setShiftForm] = useState({ shift_start: '07:00', shift_end: '16:00', work_hours: '8', lunch_hours: '1', weekly_off_day: '0' });
  const [shiftSaving, setShiftSaving] = useState(false);
  const [closed, setClosed] = useState(false);
  const [closedAt, setClosedAt] = useState(null);
  const [busyIds, setBusyIds] = useState(new Set());
  const [clearingId, setClearingId] = useState(null);
  const [justMarkedIds, setJustMarkedIds] = useState(new Set());
  const [toast, setToast] = useState(null);
  const [todayHoliday, setTodayHoliday] = useState(null);
  const [canAddWorker, setCanAddWorker] = useState(false);
  const toastTimer = useRef();
  const clearConfirmTimer = useRef();
  const undoRef = useRef(null);

  useEffect(() => () => clearTimeout(clearConfirmTimer.current), []);
  useEffect(() => { setClearingId(null); }, [date]);

  function showToast(msg, err = false, undoFn = null) {
    undoRef.current = undoFn;
    setToast({ msg, err, hasUndo: !!undoFn });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => {
      setToast(null);
      undoRef.current = null;
    }, undoFn ? 5000 : 2200);
  }

  function handleUndo() {
    if (undoRef.current) {
      undoRef.current();
      undoRef.current = null;
      setToast(null);
      clearTimeout(toastTimer.current);
    }
  }

  // Escape key handler
  useEffect(() => {
    function onKey(e) {
      if (e.key === 'Escape') {
        if (modal) setModal(null);
        else if (clockingOut) setClockingOut(null);
        else if (editing) setEditing(null);
        else if (adding) setAdding(false);
        else if (closing) setClosing(false);
        else if (editingShift) setEditingShift(false);
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [modal, clockingOut, editing, adding, closing, editingShift]);

  useEffect(() => {
    api.getSetting('supervisor_can_add_workers')
      .then(d => setCanAddWorker(d.value === 'true'))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const yr = date.slice(0, 4);
    Promise.all([
      api.workers(),
      api.attendance(date),
      api.closed(date),
      api.holidays(yr).catch(() => ({ holidays: [] })),
      api.shiftConfig().catch(() => ({ config: null })),
      api.companies().catch(() => ({ companies: [] })),
    ])
      .then(([w, a, c, h, sc, cmp]) => {
        if (!alive) return;
        setWorkers(w.workers);
        setCompanies(cmp.companies || []);
        const m = {};
        const s = {};
        for (const r of a.records || []) {
          m[r.worker_id] = r;
          if (r.site) s[r.worker_id] = r.site;
        }
        for (const worker of w.workers || []) {
          if (!s[worker.id] && a.lastSites?.[worker.id]) {
            s[worker.id] = a.lastSites[worker.id];
          }
        }
        setSites(s);
        setMarks(m);
        setClosed(c.closed);
        setClosedAt(c.closedAt);
        const hol = (h.holidays || []).find((x) => x.date === date);
        setTodayHoliday(hol || null);
        if (sc.config) {
          setShiftConfig(sc.config);
          setShiftForm({
            shift_start: sc.config.shift_start || '07:00',
            shift_end: sc.config.shift_end || '16:00',
            work_hours: String(sc.config.work_hours ?? 8),
            lunch_hours: String(sc.config.lunch_hours ?? 1),
            weekly_off_day: String(sc.config.weekly_off_day ?? 0),
          });
        }
        setLoading(false);
      })
      .catch((e) => { showToast(e.message, true); setLoading(false); });
    return () => { alive = false; };
  }, [date]);

  // Live silent sync with Admin changes (attendance, closed status & shift config) every 12s & on tab focus
  useEffect(() => {
    const canSync = () =>
      !document.hidden &&
      !modal && !clockingOut && !editing && !adding && !closing && !editingShift && !clearingId &&
      busyIds.size === 0;
    const syncAttendance = () => {
      if (!canSync()) return;
      Promise.all([
        api.attendance(date),
        api.closed(date).catch(() => null),
        api.shiftConfig().catch(() => null),
      ])
        .then(([a, c, sc]) => {
          const m = {};
          const sUpdates = {};
          for (const r of a.records || []) {
            m[r.worker_id] = r;
            if (r.site) sUpdates[r.worker_id] = r.site;
          }
          setMarks(m);
          if (Object.keys(sUpdates).length > 0) {
            setSites((prev) => ({ ...prev, ...sUpdates }));
          }
          if (c) {
            setClosed(Boolean(c.closed));
            setClosedAt(c.closedAt || null);
          }
          if (sc?.config && !editingShift) {
            setShiftConfig(sc.config);
            setShiftForm({
              shift_start: sc.config.shift_start || '07:00',
              shift_end: sc.config.shift_end || '16:00',
              work_hours: String(sc.config.work_hours ?? 8),
              lunch_hours: String(sc.config.lunch_hours ?? 1),
              weekly_off_day: String(sc.config.weekly_off_day ?? 0),
            });
          }
        })
        .catch(() => {});
    };
    const timer = setInterval(syncAttendance, 12000);
    window.addEventListener('focus', syncAttendance);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', syncAttendance);
    };
  }, [date, modal, clockingOut, editing, adding, closing, editingShift, clearingId, busyIds.size]);

  async function handleClearMark(worker) {
    if (closed || isOutsideSupWindow) return;
    if (clearingId !== worker.id) {
      setClearingId(worker.id);
      clearTimeout(clearConfirmTimer.current);
      clearConfirmTimer.current = setTimeout(() => setClearingId(null), 4000);
      return;
    }
    const prevMark = marks[worker.id] || null;
    setClearingId(null);
    clearTimeout(clearConfirmTimer.current);
    addBusy(worker.id);
    try {
      await api.clearAttendance(worker.id, date, todayStr());
      setMarks((prev) => {
        const next = { ...prev };
        delete next[worker.id];
        return next;
      });
      const undoFn = prevMark
        ? () => {
            api.mark({
              workerId: worker.id,
              date,
              status: prevMark.status,
              leaveType: prevMark.leave_type,
              notes: prevMark.notes,
              isLate: Boolean(prevMark.is_late),
              otType: prevMark.ot_type || null,
              timeIn: prevMark.time_in || null,
              timeOut: prevMark.time_out || null,
              site: prevMark.site || null,
              today: todayStr(),
            }).then(() => {
              setMarks((m) => ({ ...m, [worker.id]: prevMark }));
              showToast(`Restored ${worker.name}`);
            }).catch(() => {});
          }
        : null;
      showToast(`Cleared mark for ${worker.name}`, false, undoFn);
    } catch (e) {
      showToast(e.message || 'Could not clear attendance mark', true);
    } finally {
      removeBusy(worker.id);
    }
  }

  async function handleSiteChange(workerId, newSite) {
    setSites((prev) => ({ ...prev, [workerId]: newSite }));
    try {
      await api.updateAttendanceSite({ workerId, date, site: newSite, today: todayStr() });
    } catch (err) {
      showToast(err.message, true);
    }
  }

  const addBusy = useCallback((id) => setBusyIds((s) => new Set(s).add(id)), []);
  const removeBusy = useCallback((id) => setBusyIds((s) => { const n = new Set(s); n.delete(id); return n; }), []);

  function triggerAnimation(id) {
    setJustMarkedIds((s) => new Set(s).add(id));
    setTimeout(() => setJustMarkedIds((s) => { const n = new Set(s); n.delete(id); return n; }), 600);
  }

  async function save(worker, status, leaveType = null, notes = null, isLate = false, otType = null) {
    if (closed || isOutsideSupWindow) return;
    const prevMark = marks[worker.id] || null;
    const dowForSave = new Date(date + 'T00:00:00Z').getUTCDay();
    const isSpecialForSave = Boolean(todayHoliday) || dowForSave === 0 || dowForSave === 6;
    const defaultStart = isSpecialForSave ? '07:00' : (shiftConfig?.shift_start || '07:00');
    const defaultEnd = isSpecialForSave ? '15:00' : (shiftConfig?.shift_end || '16:00');
    const defaultWorkHrs = Number(shiftConfig?.work_hours) > 0 ? Number(shiftConfig.work_hours) : 8;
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
        today: todayStr()
      });
      const now = new Date().toISOString();
      const newMark = {
        worker_id: worker.id,
        status,
        leave_type: leaveType,
        notes,
        is_late: isLate ? 1 : 0,
        ot_type: otType,
        site: workerSite,
        recorded_by: 'supervisor',
        recorded_at: now,
        updated_at: now,
        time_in: timeIn,
        time_out: timeOut,
        duty_hours: res?.hours?.duty ?? (otType ? 0 : defaultWorkHrs),
        overtime_hours: res?.hours?.overtime ?? (otType ? defaultWorkHrs : 0),
        daily_wage: res?.wages?.dailyWage ?? 0,
        overtime_wage: res?.wages?.overtimeWage ?? 0,
      };
      setMarks((m) => ({ ...m, [worker.id]: newMark }));
      triggerAnimation(worker.id);

      const undoFn = prevMark
        ? () => {
            api.mark({
              workerId: worker.id, date,
              status: prevMark.status,
              leaveType: prevMark.leave_type,
              notes: prevMark.notes,
              isLate: prevMark.is_late,
              otType: prevMark.ot_type,
              timeIn: prevMark.time_in,
              timeOut: prevMark.time_out,
              site: prevMark.site || null,
              today: todayStr(),
            }).then(() => {
              setMarks((m) => ({ ...m, [worker.id]: prevMark }));
              showToast(`Reverted ${worker.name}`);
            }).catch(() => {});
          }
        : null;

      const label = status === 'present'
        ? (otType === 'sunday'
            ? `☀️ ${worker.name} marked Sunday Overtime (07:00 – 16:00)`
            : otType === 'holiday'
              ? `🎉 ${worker.name} marked Holiday Overtime (07:00 – 16:00)`
              : otType === 'full_ot'
                ? `⚡ ${worker.name} marked Full Day Overtime (07:00 – 16:00)`
                : (otType === 'weekly_off' || otType === 'saturday')
                  ? `📅 ${worker.name} marked Saturday / Weekly Off OT (07:00 – 16:00)`
                  : (isLate ? `⏰ ${worker.name} marked late present (07:00 – 16:00)` : `✓ ${worker.name} marked present (07:00 – 16:00)`))
        : (status === 'no_work'
          ? `⚪ ${worker.name} marked No Work`
          : `✕ ${worker.name} marked absent — ${LEAVES.find((l) => l[0] === leaveType)?.[1] || ''}`);
      showToast(label, false, undoFn);
    } catch (e) {
      showToast(e.message, true);
    } finally {
      removeBusy(worker.id);
    }
  }

  async function saveLeaveRange(worker, { startDate, endDate, leaveType, notes }) {
    if (closed || isOutsideSupWindow) return;
    addBusy(worker.id);
    try {
      const res = await api.markLeaveRange({
        workerId: worker.id,
        startDate,
        endDate,
        leaveType,
        notes,
      });
      if (date >= startDate && date <= endDate) {
        const now = new Date().toISOString();
        const newMark = {
          worker_id: worker.id,
          status: 'absent',
          leave_type: leaveType,
          notes: notes || `Annual Leave (${startDate} to ${endDate})`,
          is_late: 0,
          recorded_by: 'supervisor',
          recorded_at: now,
          updated_at: now,
          time_in: null,
          time_out: null,
        };
        setMarks((m) => ({ ...m, [worker.id]: newMark }));
        triggerAnimation(worker.id);
      }
      const count = res?.count || (Math.round((new Date(endDate + 'T00:00:00Z') - new Date(startDate + 'T00:00:00Z')) / 864e5) + 1);
      const startFmt = new Date(startDate + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      const endFmt = new Date(endDate + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      showToast(`✈️ ${worker.name} booked for ${count} days Annual Leave (${startFmt} – ${endFmt})`);
    } catch (e) {
      showToast(e.message || 'Failed to save annual leave range', true);
    } finally {
      removeBusy(worker.id);
    }
  }

  const dayOfWeek = new Date(date + 'T00:00:00Z').getUTCDay();
  const isSunday = dayOfWeek === 0;
  const isSaturday = dayOfWeek === 6;
  const isHoliday = !!todayHoliday;
  const isSpecialDay = isHoliday || isSunday || isSaturday;
  const [dayMode, setDayMode] = useState(() => (isSpecialDay ? 'ot' : 'normal'));
  useEffect(() => {
    setDayMode(isSpecialDay ? 'ot' : 'normal');
  }, [date, isSpecialDay]);

  async function markAllPresent() {
    if (closed || isOutsideSupWindow) return;
    const unmarked = workers.filter((w) => !marks[w.id]);
    if (unmarked.length === 0) return showToast('Everyone is already marked');
    for (const w of unmarked) addBusy(w.id);
    try {
      const bulkTimeIn = isSpecialDay ? '07:00' : (shiftConfig?.shift_start || '07:00');
      const bulkTimeOut = isSpecialDay ? '15:00' : (shiftConfig?.shift_end || '16:00');
      const useFullOt = dayMode === 'ot';
      const bulkOtType = useFullOt
        ? (isHoliday ? 'holiday' : isSunday ? 'sunday' : isSaturday ? 'weekly_off' : 'full_ot')
        : null;
      const bulkNotes = useFullOt
        ? (isHoliday ? `${todayHoliday?.name || 'Public'} Holiday Overtime` : isSunday ? 'Sunday Overtime' : isSaturday ? 'Weekly Off / Saturday OT' : 'Full Day Overtime')
        : null;
      const responses = await Promise.all(unmarked.map((w) => api.mark({
        workerId: w.id,
        date,
        status: 'present',
        timeIn: bulkTimeIn,
        timeOut: bulkTimeOut,
        otType: bulkOtType,
        notes: bulkNotes,
        site: sites[w.id] || null,
        today: todayStr(),
      })));
      const now = new Date().toISOString();
      const defaultWorkHrs = Number(shiftConfig?.work_hours) > 0 ? Number(shiftConfig.work_hours) : 8;
      const m = {};
      unmarked.forEach((w, idx) => {
        const r = responses[idx];
        m[w.id] = {
          worker_id: w.id,
          status: 'present',
          leave_type: null,
          notes: bulkNotes,
          ot_type: bulkOtType,
          site: sites[w.id] || null,
          is_late: 0,
          recorded_by: 'supervisor',
          recorded_at: now,
          updated_at: now,
          time_in: bulkTimeIn,
          time_out: bulkTimeOut,
          duty_hours: r?.hours?.duty ?? (bulkOtType ? 0 : defaultWorkHrs),
          overtime_hours: r?.hours?.overtime ?? (bulkOtType ? defaultWorkHrs : 0),
          daily_wage: r?.wages?.dailyWage ?? 0,
          overtime_wage: r?.wages?.overtimeWage ?? 0,
        };
        triggerAnimation(w.id);
      });
      setMarks((prev) => ({ ...prev, ...m }));
      const otLabel = useFullOt
        ? (isHoliday ? ' as Holiday Overtime' : isSunday ? ' as Sunday Overtime' : isSaturday ? ' as Saturday OT' : ' as Full Day Overtime')
        : ' as Normal Shift';
      showToast(`✓ Marked ${unmarked.length} worker${unmarked.length > 1 ? 's' : ''}${otLabel} (${bulkTimeIn} – ${bulkTimeOut})`);
    } catch (e) {
      showToast(e.message, true);
    } finally {
      for (const w of unmarked) removeBusy(w.id);
    }
  }

  const { marked, present, late, noWork, absent, unmarkedWorkersList, lateWorkersList, absentWorkersList, noWorkWorkersList, filtered } = useMemo(() => {
    const markVals = Object.values(marks);
    const _marked = Object.keys(marks).length;
    const _present = markVals.filter((r) => r.status === 'present').length;
    const _late = markVals.filter((r) => r.status === 'present' && r.is_late).length;
    const _noWork = markVals.filter((r) => r.status === 'no_work').length;
    const _absent = markVals.filter((r) => r.status === 'absent').length;
    const _unmarked = workers.filter((w) => !marks[w.id]);
    const _lateList = workers.filter((w) => marks[w.id]?.status === 'present' && marks[w.id]?.is_late);
    const _absentList = workers.filter((w) => marks[w.id]?.status === 'absent');
    const _noWorkList = workers.filter((w) => marks[w.id]?.status === 'no_work');

    const qLower = q ? q.toLowerCase() : '';
    const isExtWorker = (w) => w.worker_type === 'contract' || w.department === 'Ext. Manpower';
    const _filtered = workers.filter((w) => {
      if (qLower && !w.name.toLowerCase().includes(qLower) && !(w.department || '').toLowerCase().includes(qLower)) return false;
      if (deptFilter === 'workers' && isExtWorker(w)) return false;
      if (deptFilter === 'ext' && !isExtWorker(w)) return false;
      return true;
    });

    return {
      marked: _marked,
      present: _present,
      late: _late,
      noWork: _noWork,
      absent: _absent,
      unmarkedWorkersList: _unmarked,
      lateWorkersList: _lateList,
      absentWorkersList: _absentList,
      noWorkWorkersList: _noWorkList,
      filtered: _filtered,
    };
  }, [marks, workers, q, deptFilter]);

  const anyBusy = busyIds.size > 0;

  const hour = new Date().getHours();
  const getGreeting = () => hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <div className="page dash-premium sv-page">
      <div className="dash-bg" aria-hidden="true">
        <GlassFold
          color1="#1e3cc8"
          color2="#06081e"
          color3="#96d7ff"
          speed={0.4}
          scale={1}
          noise={0.08}
          paused={Boolean(introActive)}
          className="dash-canvas"
        />
      </div>

      {/* Progressive Gradual Blur Overlay at Website Top (GPU Optimized) */}
      <GradualBlur
        target="page"
        position="top"
        height="165px"
        strength={1.8}
        divCount={2}
        curve="bezier"
        backgroundWash={dark
          ? 'linear-gradient(180deg, rgba(6, 12, 28, 0.58) 0%, rgba(14, 28, 64, 0.38) 45%, rgba(2, 6, 23, 0.12) 85%, transparent 100%)'
          : 'linear-gradient(180deg, rgba(14, 165, 233, 0.28) 0%, rgba(56, 189, 248, 0.16) 45%, rgba(186, 230, 253, 0.05) 85%, transparent 100%)'}
        opacity={scrolled ? 0.92 : 0}
        zIndex={35}
        style={{
          transition: 'opacity 0.35s cubic-bezier(0.16, 1, 0.3, 1), visibility 0.35s',
          visibility: scrolled ? 'visible' : 'hidden',
          pointerEvents: 'none',
        }}
      />

      {/* Fixed Sticky Topbar Strip: Company Logo + Theme & Sign Out (Matching Admin Dashboard) */}
      <header className={`ad-sticky-topbar ${scrolled ? 'is-scrolled' : ''}`}>
        {/* Top Brand Logo - Left Anchor (At true corner of screen, exactly matching Admin) */}
        <div className="top-left-bar">
          <BrandLogoHeader onReplay={replayIntro} subtitle="Daily Attendance Roster" />
        </div>

        {/* Top-Right Portal Actions: Theme Toggle & Sign Out (At true corner of screen, exactly matching Admin) */}
        <div className="top-right-bar">
          <button
            className="top-theme-btn"
            onClick={toggleTheme}
            title={dark ? 'Switch to Light mode' : 'Switch to Dark mode'}
            aria-label={dark ? 'Switch to Light mode' : 'Switch to Dark mode'}
          >
            {dark ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="5" />
                <line x1="12" y1="1" x2="12" y2="3" />
                <line x1="12" y1="21" x2="12" y2="23" />
                <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                <line x1="1" y1="12" x2="3" y2="12" />
                <line x1="21" y1="12" x2="23" y2="12" />
                <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            )}
          </button>

          <button className="top-signout-btn" onClick={onSignOut} title="Sign out of portal">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
            <span>Sign out</span>
          </button>
        </div>
      </header>

      {/* Welcome + date section */}
      <div className="sv-welcome">
        <div>
          <h1 className="sv-greeting">{getGreeting()}, <span className="ad-user-highlight">Supervisor</span></h1>
          <p className="sv-date-label">{new Date(date + 'T00:00:00Z').toLocaleDateString('en-AE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}</p>
        </div>
        <div className="sv-date-picker-wrap" title={`Browse any date (2020–2037). Supervisors can mark/edit the last 7 days (${minSupDate} to ${today}).`}>
          <div className="sv-date-stepper">
            <button
              type="button"
              className="sv-date-step-btn"
              onClick={() => pickSupervisorDate(addDaysIso(date, -1))}
              disabled={date <= '2020-01-01'}
              aria-label="Previous day"
              title="Previous day"
            >
              ‹
            </button>
            <input
              type="date"
              className="sv-date-pick-7d"
              min="2020-01-01"
              max={MAX_CALENDAR_DATE}
              value={date}
              onChange={(e) => pickSupervisorDate(e.target.value)}
              aria-label="Select attendance date (2020 to 2037)"
            />
            <button
              type="button"
              className="sv-date-step-btn"
              onClick={() => pickSupervisorDate(addDaysIso(date, 1))}
              disabled={date >= MAX_CALENDAR_DATE}
              aria-label="Next day"
              title="Next day"
            >
              ›
            </button>
            {date === today ? (
              <span className="sv-date-badge-pill">TODAY</span>
            ) : (
              <button
                type="button"
                className="sv-date-today-jump"
                onClick={() => setDate(today)}
                title="Jump back to today"
              >
                Today
              </button>
            )}
          </div>
          <span className={`sv-date-window-note${isOutsideSupWindow ? ' is-readonly' : ''}`}>
            {isOutsideSupWindow
              ? `View only · Editable: ${minSupDate.slice(5)} to ${today.slice(5)}`
              : `7-day edit access · ${minSupDate.slice(5)} to ${today.slice(5)}`}
          </span>
        </div>
      </div>

      {/* Holiday / Weekend banner */}
      {todayHoliday && (
        <div className={`sv-holiday ${todayHoliday.type === 'company' ? 'company' : ''}`}>
          <span>{todayHoliday.type === 'company' ? '🏢' : '🎉'}</span>
          {todayHoliday.type === 'company' ? 'Company Off Day' : 'Government Holiday'}: <strong>{todayHoliday.name}</strong> — Default shift <strong>07:00 – 15:00</strong> &amp; <strong>Full Day OT</strong>. Switch back to <strong>Normal Shift</strong> anytime.
        </div>
      )}
      {!todayHoliday && isSunday && (
        <div className="sv-holiday company">
          <span>☀️</span>
          <strong>Sunday</strong> — Default shift <strong>07:00 – 15:00</strong> &amp; <strong>Full Sun OT</strong> (all net hrs as OT, Duty = 0h). Switch back to <strong>Normal Shift</strong> or click <strong>Present</strong> anytime.
        </div>
      )}
      {!todayHoliday && isSaturday && (
        <div className="sv-holiday company">
          <span>📅</span>
          <strong>Saturday (Weekly Off)</strong> — Default shift <strong>07:00 – 15:00</strong> &amp; <strong>Full Sat OT</strong> (company staff keep 8h duty + full worked hrs as OT, no lunch deduction). Switch back to <strong>Normal Shift</strong> or click <strong>Present</strong> anytime.
        </div>
      )}
      {!todayHoliday && !isSunday && !isSaturday && dayMode === 'ot' && (
        <div className="sv-holiday company">
          <span>⚡</span>
          <strong>Full Day OT Mode Active</strong> — <strong>Mark all</strong> will log all net worked hours as Overtime (Duty = 0h). Useful when working on a custom holiday or special OT shift.
        </div>
      )}

      {/* Closed / View-only banner */}
      {isOutsideSupWindow && !closed && (
        <div className="sv-holiday company">
          <span>📅</span>
          <span>
            <strong>View-Only Date ({date})</strong> — You can browse any date through 2037. Marking/editing in the Supervisor portal is restricted to the last 7 days (<strong>{minSupDate}</strong> to <strong>{today}</strong>); use the Admin portal to mark or edit other dates.
          </span>
        </div>
      )}
      {closed && (
        <div className="sv-closed">
          <span>🔒</span>
          Attendance closed for {new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}
          {closedAt && <span className="sv-closed-time"> · {new Date(closedAt).toLocaleTimeString('en-AE', { hour: '2-digit', minute: '2-digit' })}</span>}
        </div>
      )}

      {/* Shift info bar — live-synced with Admin Shift & Break Configuration */}
      <div className="sv-shift-bar">
        {!editingShift ? (
          <>
            <span>Shift: <strong>{shiftConfig.shift_start} – {shiftConfig.shift_end}</strong></span>
            <span className="sv-shift-sep">|</span>
            <span>Work: <strong>{shiftConfig.work_hours}h/day</strong></span>
            <span className="sv-shift-sep">|</span>
            <span>Lunch: <strong>{shiftConfig.lunch_hours}h</strong></span>
            <span className="sv-shift-sep">|</span>
            <span>Off Day: <strong>{WEEKDAY_NAMES[Number(shiftConfig.weekly_off_day ?? 0)] || 'Sunday'}</strong></span>
            {isSpecialDay && (
              <>
                <span className="sv-shift-sep">|</span>
                <span style={{ color: '#f59e0b', fontWeight: 700 }}>Active Day: 07:00 – 15:00 · Full OT default</span>
              </>
            )}
            <button className="sv-shift-edit-btn" onClick={() => setEditingShift(true)}>Edit</button>
          </>
        ) : (
          <form className="sv-shift-form" onSubmit={async (e) => {
            e.preventDefault();
            setShiftSaving(true);
            try {
              const res = await api.updateShiftConfig({
                shift_start: shiftForm.shift_start,
                shift_end: shiftForm.shift_end,
                work_hours: Number(shiftForm.work_hours) || 8,
                lunch_hours: shiftForm.lunch_hours !== '' && shiftForm.lunch_hours != null ? Number(shiftForm.lunch_hours) : 1,
                weekly_off_day: Number(shiftForm.weekly_off_day ?? 0),
              });
              setShiftConfig(res.config);
              setEditingShift(false);
              showToast('Shift config updated');
            } catch (err) { showToast(err.message, true); }
            finally { setShiftSaving(false); }
          }}>
            <label>Start <input type="time" value={shiftForm.shift_start} onChange={(e) => setShiftForm((f) => ({ ...f, shift_start: e.target.value }))} /></label>
            <label>End <input type="time" value={shiftForm.shift_end} onChange={(e) => setShiftForm((f) => ({ ...f, shift_end: e.target.value }))} /></label>
            <label>Work hrs <input type="number" min="1" max="24" step="0.5" value={shiftForm.work_hours} onChange={(e) => setShiftForm((f) => ({ ...f, work_hours: e.target.value }))} /></label>
            <label>Lunch hrs <input type="number" min="0" max="4" step="0.25" value={shiftForm.lunch_hours} onChange={(e) => setShiftForm((f) => ({ ...f, lunch_hours: e.target.value }))} /></label>
            <label>Off day <select value={shiftForm.weekly_off_day} onChange={(e) => setShiftForm((f) => ({ ...f, weekly_off_day: e.target.value }))}>{WEEKDAY_NAMES.map((nm, i) => <option key={i} value={String(i)}>{nm}</option>)}</select></label>
            <button type="submit" className="sv-shift-save" disabled={shiftSaving}>{shiftSaving ? '…' : 'Save'}</button>
            <button type="button" className="sv-shift-cancel" onClick={() => setEditingShift(false)}>Cancel</button>
          </form>
        )}
      </div>

      {/* Bento stat cards */}
      <div className="sv-stats">
        <div className="sv-stat sv-stat-primary">
          <div className="sv-stat-icon">📋</div>
          <div className="sv-stat-num">{marked}<span>/{workers.length}</span></div>
          <div className="sv-stat-label">Marked</div>
        </div>
        <div className="sv-stat sv-stat-success">
          <div className="sv-stat-icon">✓</div>
          <div className="sv-stat-num">{present}</div>
          <div className="sv-stat-label">Present</div>
        </div>
        <div className="sv-stat sv-stat-warn">
          <div className="sv-stat-icon">⏰</div>
          <div className="sv-stat-num">{late}</div>
          <div className="sv-stat-label">Late</div>
        </div>
        <div className="sv-stat sv-stat-danger">
          <div className="sv-stat-icon">✕</div>
          <div className="sv-stat-num">{absent}</div>
          <div className="sv-stat-label">Absent</div>
        </div>
        <div className="sv-stat sv-stat-nowork">
          <div className="sv-stat-icon">⚪</div>
          <div className="sv-stat-num">{noWork}</div>
          <div className="sv-stat-label">No Work</div>
        </div>
      </div>

      {/* Main roster card with shiny borders realism wrapper */}
      <div className="sv-roster-wrapper">
        <div className="sv-roster-border-glow" aria-hidden="true" />
        <div className="sv-roster-card">
          <div className="sv-roster-shine-line" aria-hidden="true" />
          <div className="sv-roster-corner-blob" aria-hidden="true" />
          <div className="sv-roster-head">
          <div>
            <h2 className="sv-roster-title">Daily Roster</h2>
            <p className="sv-roster-sub">
              {closed
                ? 'This day has been closed. No further changes can be made.'
                : isOutsideSupWindow
                  ? 'Viewing outside the 7-day Supervisor edit window (read-only).'
                  : 'Tap Present, Late, Absent, No Work or Full OT for each worker.'}
            </p>
          </div>
          {!closed && !isOutsideSupWindow && (
            <div className="sv-roster-actions">
              {canAddWorker && (
                <button className="sv-btn sv-btn-add" onClick={() => setAdding(true)}>
                  <span className="sv-btn-add-inner">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="12" y1="5" x2="12" y2="19" />
                      <line x1="5" y1="12" x2="19" y2="12" />
                    </svg>
                    Add worker
                  </span>
                </button>
              )}
              <div className="day-mode-toggle" role="group" aria-label="Day calculation mode (Normal Shift vs Full OT)">
                <button
                  type="button"
                  className={`day-mode-btn${dayMode === 'normal' ? ' active' : ''}`}
                  onClick={() => setDayMode('normal')}
                  title="Mark All as Normal Shift (8h duty + hours past 8h as OT)"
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
              <button className="sv-btn sv-btn-primary" onClick={markAllPresent} disabled={anyBusy}>
                <span className="sv-btn-primary-inner">
                  {dayMode === 'ot'
                    ? (isHoliday ? 'Mark all OT (Hol)' : isSunday ? 'Mark all OT (Sun)' : isSaturday ? 'Mark all OT (Sat)' : 'Mark all Full OT')
                    : 'Mark all present'}
                </span>
              </button>
              <button className="sv-btn sv-btn-danger" onClick={() => setClosing(true)} disabled={anyBusy || workers.length === 0}>Close day</button>
            </div>
          )}
        </div>

        {/* Search + filters */}
        <div className="sv-filters">
          <div className="sv-search-wrap">
            <svg className="sv-search-icon" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.5"/><path d="M11 11l3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
            <input className="sv-search" placeholder="Search worker or department…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search worker or department" />
            {q && (
              <button type="button" className="ad-search-clear" onClick={() => setQ('')} aria-label="Clear search">×</button>
            )}
          </div>

          <div className="sv-chips">
            <button className={`sv-chip${deptFilter === 'all' ? ' active' : ''}`} onClick={() => setDeptFilter('all')}>All ({workers.length})</button>
            <button className={`sv-chip${deptFilter === 'workers' ? ' active' : ''}`} onClick={() => setDeptFilter('workers')}>Workers ({workers.filter(w => w.worker_type !== 'contract' && w.department !== 'Ext. Manpower').length})</button>
            <button className={`sv-chip${deptFilter === 'ext' ? ' active' : ''}`} onClick={() => setDeptFilter('ext')}>Ext. Workers ({workers.filter(w => w.worker_type === 'contract' || w.department === 'Ext. Manpower').length})</button>
          </div>
        </div>

        {/* Worker list */}
        {loading ? <SkeletonRows /> : (
          <div className="sv-list">
            {filtered.map((w) => {
              const m = marks[w.id];
              const isBusy = busyIds.has(w.id);
              const justMarked = justMarkedIds.has(w.id);
              return (
                <div className={`sv-row${(closed || isOutsideSupWindow) ? ' locked' : ''}${justMarked ? ' just-marked' : ''}`} key={w.id}>
                  <div className="sv-row-left">
                    <div className="sv-avatar" aria-hidden="true">
                      {w.name ? w.name.trim().charAt(0).toUpperCase() : 'W'}
                    </div>
                    <div className="sv-row-info">
                      <div className="sv-row-name">
                        <span className="sv-name-text">{w.name}</span>
                      </div>
                      <div className="sv-row-meta">
                        <span className="sv-dept-tag">{w.department}</span>
                        <span className="sv-id-tag">ID: {w.id}</span>
                        {w.designation && <span className="sv-desig-tag">{cleanDesignation(w.designation)}</span>}
                      </div>
                      <div className="sv-site-assign">
                        <span className="sv-site-label">SITE:</span>
                        <select
                          className="sv-site-select"
                          value={sites[w.id] || ''}
                          onChange={(e) => handleSiteChange(w.id, e.target.value)}
                          disabled={closed || isOutsideSupWindow || isBusy || m?.status === 'absent' || m?.status === 'no_work'}
                          title={m?.status === 'absent' || m?.status === 'no_work' ? 'Site assignment disabled for Absent/No Work' : 'Deploy worker to client site'}
                        >
                          <option value="">No Site</option>
                          {companies.map((c) => (
                            <option key={c.id || c.name} value={c.name}>{c.name}</option>
                          ))}
                          {sites[w.id] && !companies.some(c => c.name === sites[w.id]) && (
                            <option value={sites[w.id]}>{sites[w.id]}</option>
                          )}
                        </select>
                      </div>
                      {m && !(m.status === 'present' && !m.is_late && !m.ot_type) && (
                        <span className={`sv-mark ${m.status}${m.is_late ? ' late' : ''}${m.ot_type ? ` ot-${m.ot_type}` : ''}`}>
                          {m.status === 'present'
                            ? (m.ot_type === 'sunday'
                                ? '☀️ OT (Sun)'
                                : m.ot_type === 'holiday'
                                  ? '🎉 OT (Hol)'
                                  : (m.ot_type === 'weekly_off' || m.ot_type === 'saturday')
                                    ? '📅 OT (Sat)'
                                    : '⏰ Late Present')
                            : (m.status === 'no_work'
                              ? '⚪ No Work'
                              : `✕ ${LEAVES.find((l) => l[0] === (m.leave_type || 'unspecified'))?.[1] || 'Absent'}`)}
                        </span>
                      )}
                      {m?.recorded_by === 'admin' && (
                        <span className="att-src-badge is-admin sv-admin-badge" title="This attendance entry was marked or changed by Admin">
                          🛡 Changed by Admin
                          {(m.updated_at || m.recorded_at)
                            ? ` · ${new Date(m.updated_at || m.recorded_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
                            : ''}
                        </span>
                      )}
                      {m?.recorded_by === 'admin' && m?.notes && (
                        <div className="sv-admin-note">Admin note: {m.notes}</div>
                      )}
                      {m && m.status === 'present' && (m.ot_type || Number(m.overtime_hours) > 0) && (
                        <div className="sv-time-row">
                          {m.ot_type ? (
                            <span className={`sv-time-badge ot ${m.ot_type === 'holiday' ? 'ot-badge-hol' : 'ot-badge-sun'}`}>
                              {m.overtime_hours || 0}h {m.ot_type === 'holiday' ? 'Holiday OT' : m.ot_type === 'full_ot' ? 'Full Day OT' : (m.ot_type === 'weekly_off' || m.ot_type === 'saturday') ? 'Saturday OT' : 'Sunday OT'}
                            </span>
                          ) : (
                            Number(m.overtime_hours) > 0 && <span className="sv-time-badge ot">+{m.overtime_hours}h OT</span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  <div
                    className={`sv-time-cols ${m?.status === 'present' && !closed && !isOutsideSupWindow ? 'clickable' : ''}`}
                    onClick={() => m?.status === 'present' && !closed && !isOutsideSupWindow && setClockingOut({ worker: w, mark: m })}
                    title={m?.status === 'present' && !closed && !isOutsideSupWindow ? "Click to edit In/Out time and overtime" : undefined}
                  >
                    <div className="sv-time-col">
                      <span className="sv-time-label">IN</span>
                      <span className={`sv-time-val${m?.time_in ? ' filled' : ''}`}>{m?.time_in || '—'}</span>
                    </div>
                    <div className="sv-time-col">
                      <span className="sv-time-label">OUT</span>
                      <span className={`sv-time-val${m?.time_out ? ' filled' : ''}`}>{m?.time_out || '—'}</span>
                    </div>
                  </div>
                  {!closed && !isOutsideSupWindow && (
                    <div className="sv-seg">
                      <button
                        className={m?.status === 'present' && !m?.is_late && !m?.ot_type ? 'on-p' : ''}
                        onClick={() => !(m?.status === 'present' && !m?.is_late && !m?.ot_type) && save(w, 'present')}
                        disabled={isBusy}
                        title="Normal Shift — 8h regular duty + extra hours as OT"
                      >
                        Present
                      </button>
                      <button className={m?.status === 'present' && m?.is_late && !m?.ot_type ? 'on-l' : ''} onClick={() => !(m?.status === 'present' && m?.is_late && !m?.ot_type) && save(w, 'present', null, null, true)} disabled={isBusy}>Late</button>
                      <button className={m?.status === 'absent' ? 'on-a' : ''} onClick={() => setModal({ worker: w })} disabled={isBusy}>Absent</button>
                      <button className={m?.status === 'no_work' ? 'on-nw' : ''} onClick={() => !(m?.status === 'no_work') && save(w, 'no_work')} disabled={isBusy}>No Work</button>
                      {isHoliday ? (
                        <button
                          className={m?.status === 'present' && m?.ot_type === 'holiday' ? 'on-oth' : ''}
                          onClick={() => !(m?.status === 'present' && m?.ot_type === 'holiday') && save(w, 'present', null, `${todayHoliday?.name || 'Public'} Holiday Overtime`, false, 'holiday')}
                          disabled={isBusy}
                          title="Public Holiday Overtime — All net worked hours count as Overtime"
                        >
                          OT (Hol)
                        </button>
                      ) : isSunday ? (
                        <button
                          className={m?.status === 'present' && m?.ot_type === 'sunday' ? 'on-ots' : ''}
                          onClick={() => !(m?.status === 'present' && m?.ot_type === 'sunday') && save(w, 'present', null, 'Sunday Overtime', false, 'sunday')}
                          disabled={isBusy}
                          title="Sunday Full Overtime — All net worked hours count as Overtime (Duty = 0h)"
                        >
                          OT (Sun)
                        </button>
                      ) : isSaturday ? (
                        <button
                          className={m?.status === 'present' && (m?.ot_type === 'weekly_off' || m?.ot_type === 'saturday') ? 'on-ots' : ''}
                          onClick={() => !(m?.status === 'present' && (m?.ot_type === 'weekly_off' || m?.ot_type === 'saturday')) && save(w, 'present', null, 'Weekly Off / Saturday OT', false, 'weekly_off')}
                          disabled={isBusy}
                          title="Saturday Weekly-Off OT — Company staff keep 8h duty + all worked hours as OT (no lunch deduction)"
                        >
                          OT (Sat)
                        </button>
                      ) : (
                        <button
                          className={m?.status === 'present' && m?.ot_type === 'full_ot' ? 'on-ots' : ''}
                          onClick={() => !(m?.status === 'present' && m?.ot_type === 'full_ot') && save(w, 'present', null, 'Full Day Overtime', false, 'full_ot')}
                          disabled={isBusy}
                          title="Full Day Overtime — All net worked hours count as Overtime (Duty = 0h)"
                        >
                          OT (Full)
                        </button>
                      )}
                      {m && (
                        <button
                          type="button"
                          className={`sv-clear-btn${clearingId === w.id ? ' armed' : ''}`}
                          onClick={() => handleClearMark(w)}
                          disabled={isBusy}
                          title="Remove this mark back to Unmarked"
                        >
                          {clearingId === w.id ? 'Confirm?' : 'Clear'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {filtered.length === 0 && !loading && (
              <div className="sv-empty">
                {workers.length === 0 ? 'No workers yet.' : 'No workers match your filters.'}
              </div>
            )}
          </div>
        )}
        </div>
      </div>

      {/* Modals */}
      {modal && <AbsentModal
        worker={modal.worker}
        current={marks[modal.worker.id]}
        currentDate={date}
        onClose={() => setModal(null)}
        onSave={(lt, notes) => { save(modal.worker, 'absent', lt, notes); setModal(null); }}
        onSaveRange={async (payload) => {
          await saveLeaveRange(modal.worker, payload);
          setModal(null);
        }}
      />}

      {clockingOut && <ClockOutModal
        worker={clockingOut.worker}
        mark={clockingOut.mark}
        date={date}
        shiftConfig={shiftConfig}
        isSpecialDay={isSpecialDay}
        onClose={() => setClockingOut(null)}
        onSaved={(res) => {
          setMarks((prev) => ({
            ...prev,
            [clockingOut.worker.id]: {
              ...prev[clockingOut.worker.id],
              time_in: res.timeIn || prev[clockingOut.worker.id]?.time_in,
              time_out: res.timeOut,
              total_hours: res.hours.total,
              lunch_hours: res.hours.lunch,
              duty_hours: res.hours.duty,
              overtime_hours: res.hours.overtime,
              daily_wage: res.wages.dailyWage,
              overtime_wage: res.wages.overtimeWage,
              ot_type: res.otType === undefined ? prev[clockingOut.worker.id]?.ot_type : res.otType,
            },
          }));
          setClockingOut(null);
          const otSuffix = res.otType
            ? `${res.hours.overtime}h ${res.otType === 'holiday' ? 'Holiday OT' : res.otType === 'full_ot' ? 'Full Day OT' : (res.otType === 'weekly_off' || res.otType === 'saturday') ? 'Saturday OT' : 'Sunday OT'}`
            : `${res.hours.duty}h duty${res.hours.overtime > 0 ? `, +${res.hours.overtime}h OT` : ''}`;
          showToast(`✓ ${clockingOut.worker.name} time updated — ${otSuffix}`);
        }}
      />}

      {editing && <EditWorkerModal worker={editing} onClose={() => setEditing(null)} onSaved={(updated) => {
        setWorkers((ws) => ws.map((w) => w.id === updated.id ? { ...w, ...updated } : w));
        setEditing(null);
        showToast(`${updated.name} updated`);
      }} />}

      {adding && <AddWorkerModal onClose={() => setAdding(false)} onSaved={(worker) => {
        setWorkers((ws) => [...ws, worker].sort((a, b) => a.name.localeCompare(b.name)));
        setAdding(false);
        showToast(`${worker.name} added to the roster`);
      }} />}

      {closing && <CloseDayModal
        date={date}
        workers={workers}
        unmarkedWorkers={unmarkedWorkersList}
        lateWorkers={lateWorkersList}
        absentWorkers={absentWorkersList}
        noWorkWorkers={noWorkWorkersList}
        onClose={() => setClosing(false)}
        onClosed={(result) => {
          setClosing(false);
          setClosed(true);
          setClosedAt(result.closedAt);
          if (result.autoMarkedAbsent > 0) {
            const now = new Date().toISOString();
            const newMarks = {};
            for (const w of unmarkedWorkersList) {
              newMarks[w.id] = { worker_id: w.id, status: 'absent', leave_type: 'unspecified', notes: 'Auto-marked on day close', is_late: false, recorded_at: now };
            }
            setMarks((prev) => ({ ...prev, ...newMarks }));
          }
          showToast(`Day closed — ${result.totalAbsent} absent, ${result.totalLate} late, ${result.emailsQueued} emails queued`);
        }}
        showToast={showToast}
      />}

      <Toast msg={toast?.msg} err={toast?.err} onUndo={toast?.hasUndo ? handleUndo : null} />
    </div>
  );
}

function CloseDayModal({ date, workers, unmarkedWorkers, lateWorkers, absentWorkers, noWorkWorkers, onClose, onClosed, showToast }) {
  const [busy, setBusy] = useState(false);
  const fmtDate = new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });

  async function handleClose() {
    setBusy(true);
    try {
      const result = await api.closeDay(date);
      onClosed(result);
    } catch (e) {
      showToast(e.message, true);
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal close-modal" onClick={(e) => e.stopPropagation()}>
        <div className="close-modal-icon">🔒</div>
        <h3>Close attendance for the day</h3>
        <div className="msub">{fmtDate}</div>

        <div className="close-summary">
          <div className="close-summary-row">
            <span className="close-label">Total workers</span>
            <span className="close-value">{workers.length}</span>
          </div>
          {unmarkedWorkers.length > 0 && (
            <div className="close-summary-row warn">
              <span className="close-label">Unmarked (will be auto-marked absent)</span>
              <span className="close-value">{unmarkedWorkers.length}</span>
            </div>
          )}
          {absentWorkers.length > 0 && (
            <div className="close-summary-row">
              <span className="close-label">Already marked absent</span>
              <span className="close-value">{absentWorkers.length}</span>
            </div>
          )}
          {noWorkWorkers && noWorkWorkers.length > 0 && (
            <div className="close-summary-row">
              <span className="close-label">Marked No Work</span>
              <span className="close-value">{noWorkWorkers.length}</span>
            </div>
          )}
          {lateWorkers.length > 0 && (
            <div className="close-summary-row late">
              <span className="close-label">Late arrivals</span>
              <span className="close-value">{lateWorkers.length}</span>
            </div>
          )}
        </div>

        {(unmarkedWorkers.length > 0 || absentWorkers.length > 0 || lateWorkers.length > 0) && (
          <div className="close-notify-info">
            All absent and late workers with email addresses will receive a notification.
          </div>
        )}

        {unmarkedWorkers.length > 0 && (
          <div className="close-names">
            <div className="close-names-label">Will be auto-marked absent:</div>
            <div className="close-names-list">
              {unmarkedWorkers.map((w) => (
                <span key={w.id} className="close-name-chip">{w.name}</span>
              ))}
            </div>
          </div>
        )}

        <div className="close-warning">
          This action cannot be undone. No further attendance changes can be made for this day.
        </div>

        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn close-day" onClick={handleClose} disabled={busy}>
            {busy ? 'Closing…' : 'Close attendance'}
          </button>
        </div>
      </div>
    </div>
  );
}

function AddWorkerModal({ onClose, onSaved }) {
  const [name, setName] = useState('');
  const [department, setDepartment] = useState('');
  const [designation, setDesignation] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [workerType, setWorkerType] = useState('company');
  const [basicSalary, setBasicSalary] = useState('');
  const [allowance, setAllowance] = useState('');
  const [otRate, setOtRate] = useState('');
  const [dutyRateHr, setDutyRateHr] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const d = await api.addWorker({
        name, department, designation, email, phone,
        workerType,
        basicSalary: Number(basicSalary) || 0,
        allowance: Number(allowance) || 0,
        otRate: Number(otRate) || 0,
        dutyRateHr: Number(dutyRateHr) || 0,
      });
      onSaved(d.worker);
    } catch (err) {
      setError(err.message || 'Could not add worker');
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Add worker</h3>
        <div className="msub">Enter worker details and salary info.</div>
        {error && <div className="error-msg">{error}</div>}
        <form onSubmit={submit}>
          <div className="field">
            <label>Full name *</label>
            <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ahmed Hassan" required />
          </div>
          <div className="field">
            <label>Worker type</label>
            <select className="input" value={workerType} onChange={(e) => setWorkerType(e.target.value)}>
              <option value="company">Company (salaried)</option>
              <option value="contract">Contract (hourly)</option>
            </select>
          </div>
          <div className="field">
            <label>Designation</label>
            <input className="input" value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="e.g. Electrician" />
          </div>
          <div className="field">
            <label>Department</label>
            <input className="input" value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="e.g. Electrical" />
          </div>
          <div className="field">
            <label>Email (for notifications)</label>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="worker@company.com" />
          </div>
          <div className="field">
            <label>Phone</label>
            <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+971 50 123 4567" />
          </div>
          {workerType === 'company' ? (
            <div className="sv-salary-grid">
              <div className="field">
                <label>Basic salary (AED/mo)</label>
                <input className="input" type="number" min="0" step="50" value={basicSalary} onChange={(e) => setBasicSalary(e.target.value)} placeholder="e.g. 1500" />
              </div>
              <div className="field">
                <label>Allowance (AED/mo)</label>
                <input className="input" type="number" min="0" step="50" value={allowance} onChange={(e) => setAllowance(e.target.value)} placeholder="e.g. 500" />
              </div>
              <div className="field">
                <label>OT rate (AED/hr)</label>
                <input className="input" type="number" min="0" step="0.5" value={otRate} onChange={(e) => setOtRate(e.target.value)} placeholder="Auto from basic" />
              </div>
            </div>
          ) : (
            <div className="sv-salary-grid">
              <div className="field">
                <label>Duty rate (AED/hr)</label>
                <input className="input" type="number" min="0" step="0.5" value={dutyRateHr} onChange={(e) => setDutyRateHr(e.target.value)} placeholder="e.g. 8.50" />
              </div>
              <div className="field">
                <label>OT rate (AED/hr)</label>
                <input className="input" type="number" min="0" step="0.5" value={otRate} onChange={(e) => setOtRate(e.target.value)} placeholder="Same as duty if blank" />
              </div>
            </div>
          )}
          <div className="modal-actions">
            <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Add worker'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function EditWorkerModal({ worker, onClose, onSaved }) {
  const [name, setName] = useState(worker.name);
  const [department, setDepartment] = useState(worker.department || '');
  const [email, setEmail] = useState(worker.email || '');
  const [phone, setPhone] = useState(worker.phone || '');
  const [designation, setDesignation] = useState(worker.designation || '');
  const [workerType, setWorkerType] = useState(worker.worker_type || 'company');
  const [basicSalary, setBasicSalary] = useState(String(worker.basic_salary || ''));
  const [allowance, setAllowance] = useState(String(worker.allowance || ''));
  const [otRate, setOtRate] = useState(String(worker.ot_rate || ''));
  const [dutyRateHr, setDutyRateHr] = useState(String(worker.duty_rate_hr || ''));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const d = await api.updateWorker(worker.id, {
        name, department, email, phone, designation,
        workerType,
        basicSalary: Number(basicSalary) || 0,
        allowance: Number(allowance) || 0,
        otRate: Number(otRate) || 0,
        dutyRateHr: Number(dutyRateHr) || 0,
      });
      onSaved(d.worker);
    } catch (err) {
      setError(err.message || 'Could not update worker');
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Edit worker — {worker.id}</h3>
        <div className="msub">Update details and salary info.</div>
        {error && <div className="error-msg">{error}</div>}
        <form onSubmit={submit}>
          <div className="field">
            <label>Full name *</label>
            <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="field">
            <label>Worker type</label>
            <select className="input" value={workerType} onChange={(e) => setWorkerType(e.target.value)}>
              <option value="company">Company (salaried)</option>
              <option value="contract">Contract (hourly)</option>
            </select>
          </div>
          <div className="field">
            <label>Designation</label>
            <input className="input" value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="e.g. Electrician" />
          </div>
          <div className="field">
            <label>Department</label>
            <input className="input" value={department} onChange={(e) => setDepartment(e.target.value)} />
          </div>
          <div className="field">
            <label>Email</label>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="field">
            <label>Phone</label>
            <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          {workerType === 'company' ? (
            <div className="sv-salary-grid">
              <div className="field">
                <label>Basic salary (AED/mo)</label>
                <input className="input" type="number" min="0" step="50" value={basicSalary} onChange={(e) => setBasicSalary(e.target.value)} placeholder="e.g. 1500" />
              </div>
              <div className="field">
                <label>Allowance (AED/mo)</label>
                <input className="input" type="number" min="0" step="50" value={allowance} onChange={(e) => setAllowance(e.target.value)} placeholder="e.g. 500" />
              </div>
              <div className="field">
                <label>OT rate (AED/hr)</label>
                <input className="input" type="number" min="0" step="0.5" value={otRate} onChange={(e) => setOtRate(e.target.value)} placeholder="Auto from basic" />
              </div>
            </div>
          ) : (
            <div className="sv-salary-grid">
              <div className="field">
                <label>Duty rate (AED/hr)</label>
                <input className="input" type="number" min="0" step="0.5" value={dutyRateHr} onChange={(e) => setDutyRateHr(e.target.value)} placeholder="e.g. 8.50" />
              </div>
              <div className="field">
                <label>OT rate (AED/hr)</label>
                <input className="input" type="number" min="0" step="0.5" value={otRate} onChange={(e) => setOtRate(e.target.value)} placeholder="Same as duty if blank" />
              </div>
            </div>
          )}
          <div className="modal-actions">
            <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ClockOutModal({ worker, mark, date, shiftConfig, isSpecialDay = false, onClose, onSaved }) {
  const defaultStart = isSpecialDay ? '07:00' : (shiftConfig?.shift_start || '07:00');
  const defaultEnd = isSpecialDay ? '15:00' : (shiftConfig?.shift_end || '16:00');
  const [timeIn, setTimeIn] = useState(mark.time_in || defaultStart);
  const [timeOut, setTimeOut] = useState(mark.time_out || defaultEnd);
  const [otType, setOtType] = useState(mark.ot_type || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isSundayOT = otType === 'sunday';
  const isHolidayOT = otType === 'holiday';
  const isFullDayOT = otType === 'full_ot';
  const isWeeklyOffOT = otType === 'weekly_off' || otType === 'saturday';
  const isSpecialOT = isSundayOT || isHolidayOT || isFullDayOT || isWeeklyOffOT;

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const nextOt = otType || null;
      const prevOt = mark.ot_type || null;
      const res = nextOt !== prevOt
        ? await api.mark({
            workerId: worker.id,
            date,
            status: 'present',
            isLate: Boolean(mark.is_late),
            otType: nextOt,
            timeIn,
            timeOut,
            site: mark.site || null,
            notes: mark.notes || null,
            today: todayStr(),
          })
        : await api.clockOut(worker.id, date, timeOut, timeIn, nextOt, todayStr());
      onSaved({ ...res, timeIn, timeOut, otType: nextOt });
    } catch (err) {
      setError(err.message || 'Could not update time');
      setBusy(false);
    }
  }

  const inMins = (() => { const [h,m] = (timeIn || defaultStart).split(':').map(Number); return h*60+(m||0); })();
  const outMins = (() => { const [h,m] = (timeOut || defaultEnd).split(':').map(Number); return h*60+(m||0); })();
  const totalHrs = outMins > inMins ? (outMins - inMins) / 60 : 0;
  const workHrs = Number(shiftConfig?.work_hours) > 0 ? Number(shiftConfig.work_hours) : 8;
  const globalLunch = shiftConfig?.lunch_hours != null && shiftConfig?.lunch_hours !== '' ? Math.max(0, Number(shiftConfig.lunch_hours)) : 1;
  const workerLunch = worker?.lunch_hours != null && worker?.lunch_hours !== '' ? Math.max(0, Number(worker.lunch_hours)) : globalLunch;
  const isContractW = worker?.worker_type === 'contract' || worker?.department === 'Ext. Manpower';
  const lunchHrs = isWeeklyOffOT ? 0 : workerLunch;
  const netHrs = Math.max(0, totalHrs - lunchHrs);
  const dutyHrs = isWeeklyOffOT
    ? (isContractW ? 0 : workHrs)
    : isSpecialOT
    ? 0
    : (isContractW && (Number(worker?.ot_rate) <= 0 || Number(worker?.ot_rate) === Number(worker?.duty_rate_hr)) ? netHrs : Math.min(netHrs, workHrs));
  const otHrs = isWeeklyOffOT
    ? totalHrs
    : isSpecialOT
    ? netHrs
    : (isContractW && (Number(worker?.ot_rate) <= 0 || Number(worker?.ot_rate) === Number(worker?.duty_rate_hr)) ? 0 : Math.max(0, netHrs - workHrs));

  const workerInitial = worker.name ? worker.name.trim().charAt(0).toUpperCase() : 'W';

  return (
    <div className="overlay sv-modal-overlay" onClick={onClose}>
      <div className="modal sv-time-modal" onClick={(e) => e.stopPropagation()}>
        {/* Shiny top glow line & ambient corner blob clipped independently so modal stays overflow: visible */}
        <div className="sv-modal-fx" aria-hidden="true">
          <div className="sv-modal-shine-top" />
          <div className="sv-modal-glow-blob" />
        </div>

        {/* Modal Header */}
        <div className="sv-tmodal-header">
          <div className="sv-tmodal-header-left">
            <div className="sv-tmodal-icon-badge" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
            </div>
            <div>
              <h3 className="sv-tmodal-title">Edit Work Hours &amp; Overtime</h3>
              <p className="sv-tmodal-sub">Hours beyond {defaultStart} – {defaultEnd} automatically count as Overtime.</p>
            </div>
          </div>
          <button className="sv-tmodal-close" onClick={onClose} title="Close (Esc)">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Worker Info Card */}
        <div className="sv-tmodal-worker-card">
          <div className="sv-tmodal-avatar" aria-hidden="true">{workerInitial}</div>
          <div className="sv-tmodal-worker-info">
            <div className="sv-tmodal-worker-name">
              <span>{worker.name}</span>
              <span className="sv-tmodal-id-pill">ID: {worker.id}</span>
            </div>
            <div className="sv-tmodal-worker-tags">
              <span className="sv-tmodal-tag dept">{worker.department || 'General'}</span>
              {worker.designation && <span className="sv-tmodal-tag desig">{cleanDesignation(worker.designation)}</span>}
              <span className="sv-tmodal-tag shift">Shift: {defaultStart} – {defaultEnd} ({workHrs}h)</span>
            </div>
          </div>
        </div>

        {error && <div className="error-msg">{error}</div>}

        {isSpecialOT && (
          <div className="sv-special-ot-banner">
            <span className="sv-special-ot-icon">{isHolidayOT ? '🎉' : isFullDayOT ? '⚡' : isWeeklyOffOT ? '📅' : '☀️'}</span>
            <span>
              <strong>
                {isHolidayOT ? 'Holiday Overtime' : isFullDayOT ? 'Full Day Overtime' : isWeeklyOffOT ? 'Saturday / Weekly Off OT' : 'Sunday Overtime'} Shift:
              </strong>{' '}
              {isWeeklyOffOT
                ? 'Company staff keep 8h duty + all worked hours count as OT (no lunch deduction).'
                : 'All net worked hours count as Overtime (Duty = 0h).'}
            </span>
          </div>
        )}

        <form onSubmit={submit} className="sv-tmodal-form">
          {/* Explicit Day / Calculation Mode Selector (Normal Shift vs Full Day/Weekend/Holiday OT) */}
          <div className="sv-day-mode-field">
            <label htmlFor="sv-ot-mode-select" className="sv-tmodal-tc-label">DAY / OT CALCULATION MODE</label>
            <select
              id="sv-ot-mode-select"
              className="sv-day-mode-select"
              value={otType}
              onChange={(e) => setOtType(e.target.value)}
            >
              <option value="">Normal Shift (8h Duty + extra hours as OT)</option>
              <option value="full_ot">Full Day OT (All net worked hrs as OT, Duty = 0h)</option>
              <option value="weekly_off">Saturday / Weekly Off OT (8h Duty + all worked hrs OT, no lunch)</option>
              <option value="sunday">Sunday OT (All net worked hrs as OT, Duty = 0h)</option>
              <option value="holiday">Holiday OT (All net worked hrs as OT, Duty = 0h)</option>
            </select>
          </div>
          {/* Dual Time Inputs Grid */}
          <div className="sv-tmodal-time-grid">
            <div className="sv-tmodal-time-card in-card">
              <div className="sv-tmodal-tc-head">
                <span className="sv-tmodal-tc-dot green" aria-hidden="true" />
                <label className="sv-tmodal-tc-label">CLOCK-IN TIME</label>
              </div>
              <div className="sv-tmodal-tc-input-wrap">
                <input
                  className="sv-tmodal-input"
                  type="time"
                  value={timeIn}
                  onChange={(e) => setTimeIn(e.target.value)}
                  required
                />
              </div>
              <span className="sv-tmodal-tc-hint">Default: {defaultStart}</span>
            </div>

            <div className="sv-tmodal-time-card out-card">
              <div className="sv-tmodal-tc-head">
                <span className="sv-tmodal-tc-dot blue" aria-hidden="true" />
                <label className="sv-tmodal-tc-label">CLOCK-OUT TIME</label>
              </div>
              <div className="sv-tmodal-tc-input-wrap">
                <input
                  className="sv-tmodal-input"
                  type="time"
                  value={timeOut}
                  onChange={(e) => setTimeOut(e.target.value)}
                  required
                />
              </div>
              <span className="sv-tmodal-tc-hint">Default: {defaultEnd}</span>
            </div>
          </div>

          {/* Quick Overtime End Time Presets */}
          <div className="sv-ot-presets-wrap">
            <div className="sv-ot-presets-header">
              <span className="sv-ot-icon">⚡</span>
              <span className="sv-ot-presets-title">Quick End Time / Overtime Presets:</span>
            </div>
            <div className="sv-ot-presets-row">
              {isSpecialDay && (
                <button
                  type="button"
                  className={`sv-ot-preset-btn ${timeOut === '15:00' ? 'active' : ''}`}
                  onClick={() => setTimeOut('15:00')}
                >
                  <span className="sv-ot-btn-time">15:00</span>
                  <span className="sv-ot-btn-desc">Wknd / Hol</span>
                </button>
              )}
              <button
                type="button"
                className={`sv-ot-preset-btn ${timeOut === '16:00' ? 'active' : ''}`}
                onClick={() => setTimeOut('16:00')}
              >
                <span className="sv-ot-btn-time">16:00</span>
                <span className="sv-ot-btn-desc">Standard 8h</span>
              </button>
              <button
                type="button"
                className={`sv-ot-preset-btn ${timeOut === '17:00' ? 'active' : ''}`}
                onClick={() => setTimeOut('17:00')}
              >
                <span className="sv-ot-btn-time">17:00</span>
                <span className="sv-ot-btn-badge">+1h OT</span>
              </button>
              <button
                type="button"
                className={`sv-ot-preset-btn ${timeOut === '18:00' ? 'active' : ''}`}
                onClick={() => setTimeOut('18:00')}
              >
                <span className="sv-ot-btn-time">18:00</span>
                <span className="sv-ot-btn-badge">+2h OT</span>
              </button>
              <button
                type="button"
                className={`sv-ot-preset-btn ${timeOut === '19:00' ? 'active' : ''}`}
                onClick={() => setTimeOut('19:00')}
              >
                <span className="sv-ot-btn-time">19:00</span>
                <span className="sv-ot-btn-badge">+3h OT</span>
              </button>
              <button
                type="button"
                className={`sv-ot-preset-btn ${timeOut === '20:00' ? 'active' : ''}`}
                onClick={() => setTimeOut('20:00')}
              >
                <span className="sv-ot-btn-time">20:00</span>
                <span className="sv-ot-btn-badge">+4h OT</span>
              </button>
            </div>
          </div>

          {/* Live Hours & OT Breakdown Widget */}
          {outMins > inMins ? (
            <div className="sv-tmodal-summary">
              <div className="sv-tmodal-tiles-grid">
                <div className="sv-tmodal-tile">
                  <span className="sv-tile-label">TOTAL SHIFT</span>
                  <span className="sv-tile-val">{totalHrs.toFixed(2)}h</span>
                  <span className="sv-tile-sub">{timeIn} → {timeOut}</span>
                </div>
                <div className="sv-tmodal-tile">
                  <span className="sv-tile-label">LUNCH BREAK</span>
                  <span className="sv-tile-val minus">-{lunchHrs}h</span>
                  <span className="sv-tile-sub">Automatic</span>
                </div>
                <div className="sv-tmodal-tile">
                  <span className="sv-tile-label">REGULAR DUTY</span>
                  <span className="sv-tile-val duty">{dutyHrs.toFixed(2)}h</span>
                  <span className="sv-tile-sub">Standard</span>
                </div>
                <div className={`sv-tmodal-tile ${otHrs > 0 ? 'ot-glow' : ''}`}>
                  <span className="sv-tile-label">OVERTIME</span>
                  <span className="sv-tile-val ot">{otHrs > 0 ? `+${otHrs.toFixed(2)}h` : '0h'}</span>
                  <span className="sv-tile-sub">{otHrs > 0 ? 'Extra OT Pay' : 'No OT'}</span>
                </div>
              </div>
              {otHrs > 0 && (
                <div className="sv-tmodal-ot-banner">
                  <span className="sv-fire-icon">🔥</span>
                  <span><strong>{otHrs.toFixed(2)} Hours Overtime</strong> will be credited to payroll.</span>
                </div>
              )}
            </div>
          ) : (
            <div className="sv-clockout-preview error-box">
              ⚠️ OUT time must be after IN time ({timeIn}).
            </div>
          )}

          {/* Action Buttons */}
          <div className="sv-tmodal-actions">
            <button type="button" className="sv-tmodal-cancel-btn" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="sv-tmodal-save-btn" disabled={busy || outMins <= inMins}>
              <span className="sv-btn-shine" aria-hidden="true" />
              <span>{busy ? 'Saving…' : 'Save Changes'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function addDays(isoDate, n) {
  const d = new Date(isoDate + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function formatDateFriendly(iso) {
  if (!iso) return '';
  try {
    return new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  } catch {
    return iso;
  }
}

const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function AbsentModal({ worker, current, currentDate, onClose, onSave, onSaveRange }) {
  const [lt, setLt] = useState(current?.status === 'absent' ? current.leave_type || 'unspecified' : 'emergency');
  const [notes, setNotes] = useState(current?.notes || '');

  // Annual leave range state
  const baseStart = currentDate || todayStr();
  const [startDate, setStartDate] = useState(baseStart);
  const [endDate, setEndDate] = useState(addDays(baseStart, 29)); // Default 30 days
  const [pickingTarget, setPickingTarget] = useState('start'); // 'start' or 'end'
  const [busy, setBusy] = useState(false);

  // Explicit calendar view year & month (0..11)
  const initialD = new Date(baseStart + 'T00:00:00Z');
  const [calYear, setCalYear] = useState(() => (!isNaN(initialD.getTime()) ? initialD.getUTCFullYear() : new Date().getUTCFullYear()));
  const [calMonth, setCalMonth] = useState(() => (!isNaN(initialD.getTime()) ? initialD.getUTCMonth() : new Date().getUTCMonth()));

  const daysInMonth = new Date(Date.UTC(calYear, calMonth + 1, 0)).getUTCDate();
  const firstDow = new Date(Date.UTC(calYear, calMonth, 1)).getUTCDay(); // 0 = Sun

  const diffDays = Math.max(
    1,
    Math.round((new Date((endDate || startDate) + 'T00:00:00Z') - new Date((startDate || baseStart) + 'T00:00:00Z')) / 864e5) + 1
  );

  const handlePrevMonth = () => {
    setCalMonth((m) => {
      if (m === 0) {
        setCalYear((y) => y - 1);
        return 11;
      }
      return m - 1;
    });
  };

  const handleNextMonth = () => {
    setCalMonth((m) => {
      if (m === 11) {
        setCalYear((y) => y + 1);
        return 0;
      }
      return m + 1;
    });
  };

  const setPreset = (days) => {
    setEndDate(addDays(startDate, days - 1));
  };

  const handleDayClick = (dNum) => {
    const clickedIso = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
    if (pickingTarget === 'start') {
      setStartDate(clickedIso);
      if (clickedIso > endDate) {
        setEndDate(addDays(clickedIso, 29));
      }
      setPickingTarget('end');
    } else {
      if (clickedIso < startDate) {
        setStartDate(clickedIso);
        setPickingTarget('end');
      } else {
        setEndDate(clickedIso);
        setPickingTarget('start');
      }
    }
  };

  const handleSave = async () => {
    if (lt === 'annual' && onSaveRange) {
      setBusy(true);
      try {
        await onSaveRange({
          workerId: worker.id,
          startDate,
          endDate,
          leaveType: 'annual',
          notes: notes.trim() || null,
        });
      } finally {
        setBusy(false);
      }
    } else {
      onSave(lt, notes.trim() || null);
    }
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className={`modal ${lt === 'annual' ? 'modal-annual' : ''}`} onClick={(e) => e.stopPropagation()}>
        <h3>Mark {worker.name} absent</h3>
        <div className="msub">Select the type of leave. This is what the admin reports will categorize.</div>
        
        <div className="leave-grid">
          {LEAVES.map(([v, label, icon]) => (
            <div key={v} className={`leave-opt ${lt === v ? 'on' : ''}`} onClick={() => setLt(v)}>
              {icon} {label}
            </div>
          ))}
        </div>

        {lt === 'annual' && (
          <div className="al-container">
            {/* Header */}
            <div className="al-header">
              <div className="al-header-left">
                <div className="al-badge-circle">✈️</div>
                <div className="al-header-titles">
                  <h4>Annual Leave Schedule</h4>
                  <p>Click calendar to choose dates or type starting and ending dates below.</p>
                </div>
              </div>
            </div>

            {/* Quick Presets */}
            <div className="al-presets-row">
              <span className="al-presets-label">Entitlement:</span>
              <button
                type="button"
                className={`al-preset-pill ${diffDays === 15 ? 'active' : ''}`}
                onClick={() => setPreset(15)}
              >
                15 Days
              </button>
              <button
                type="button"
                className={`al-preset-pill ${diffDays === 21 ? 'active' : ''}`}
                onClick={() => setPreset(21)}
              >
                21 Days
              </button>
              <button
                type="button"
                className={`al-preset-pill ${diffDays === 30 ? 'active' : ''}`}
                onClick={() => setPreset(30)}
              >
                30 Days (UAE Law)
              </button>
            </div>

            {/* Dual Date Inputs Grid (Separately enterable by typing!) */}
            <div className="al-dates-grid">
              <div
                className={`al-date-card ${pickingTarget === 'start' ? 'active-picker' : ''}`}
                onClick={() => setPickingTarget('start')}
              >
                <div className="al-date-header">
                  <span className="al-date-label">📅 Starting Date</span>
                  <span className="al-picker-status">
                    {pickingTarget === 'start' ? '● Tap on calendar' : 'Click to pick'}
                  </span>
                </div>
                <input
                  type="date"
                  className="al-type-input"
                  min="2024-01-01"
                  max={MAX_CALENDAR_DATE}
                  value={startDate}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPickingTarget('start');
                  }}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) return;
                    setStartDate(val);
                    const d = new Date(val + 'T00:00:00Z');
                    if (!isNaN(d.getTime())) {
                      setCalYear(d.getUTCFullYear());
                      setCalMonth(d.getUTCMonth());
                    }
                    if (val > endDate) setEndDate(addDays(val, 29));
                  }}
                />
              </div>

              <div className="al-date-arrow-separator">➔</div>

              <div
                className={`al-date-card ${pickingTarget === 'end' ? 'active-picker' : ''}`}
                onClick={() => setPickingTarget('end')}
              >
                <div className="al-date-header">
                  <span className="al-date-label">📅 Ending Date</span>
                  <span className="al-picker-status">
                    {pickingTarget === 'end' ? '● Tap on calendar' : 'Click to pick'}
                  </span>
                </div>
                <input
                  type="date"
                  className="al-type-input"
                  value={endDate}
                  min={startDate}
                  max={MAX_CALENDAR_DATE}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPickingTarget('end');
                  }}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) return;
                    setEndDate(val);
                    const d = new Date(val + 'T00:00:00Z');
                    if (!isNaN(d.getTime())) {
                      setCalYear(d.getUTCFullYear());
                      setCalMonth(d.getUTCMonth());
                    }
                  }}
                />
              </div>
            </div>

            {/* Calendar Box (White and Blue theme matching employee track page) */}
            <div className="al-cal-box">
              <div className="al-cal-topbar">
                <button
                  type="button"
                  className="al-cal-btn"
                  onClick={handlePrevMonth}
                  title="Previous month"
                >
                  ←
                </button>
                <div className="al-cal-selectors">
                  <select
                    className="ad-select al-cal-dropdown"
                    value={calMonth}
                    onChange={(e) => setCalMonth(Number(e.target.value))}
                  >
                    {FULL_MONTHS.map((name, i) => (
                      <option key={name} value={i}>{name}</option>
                    ))}
                  </select>
                  <YearSelect
                    value={calYear}
                    options={getCalendarYears(2024, 2037)}
                    onChange={(val) => setCalYear(Number(val))}
                    className="al-cal-dropdown al-cal-year-dropdown"
                    ariaLabel="Select leave calendar year"
                  />
                </div>
                <button
                  type="button"
                  className="al-cal-btn"
                  onClick={handleNextMonth}
                  title="Next month"
                >
                  →
                </button>
              </div>

              <div className="al-cal-grid" key={`${calYear}-${calMonth}`}>
                {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                  <div key={i} className="al-hd">{d}</div>
                ))}
                {Array.from({ length: firstDow }).map((_, idx) => (
                  <div key={`empty-${idx}`} className="al-cell empty" />
                ))}
                {Array.from({ length: daysInMonth }).map((_, idx) => {
                  const d = idx + 1;
                  const iso = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                  const isStart = iso === startDate;
                  const isEnd = iso === endDate;
                  const isInRange = iso >= startDate && iso <= endDate;

                  let cls = 'al-cell day-cell';
                  if (isInRange) cls += ' in-range';
                  if (isStart) cls += ' start-day';
                  if (isEnd) cls += ' end-day';

                  return (
                    <div
                      key={iso}
                      className={cls}
                      onClick={() => handleDayClick(d)}
                      title={isStart ? 'Start Date' : isEnd ? 'End Date' : isInRange ? 'Annual Leave Day' : `Select ${iso}`}
                    >
                      <span className="al-mark">{d}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Summary Bar */}
            <div className="al-summary-bar">
              <div className="al-summary-left">
                <span className="al-summary-count">{diffDays} Days Vacation</span>
                <span className="al-summary-sub">• Auto-marks absent</span>
              </div>
              <div className="al-summary-range">
                {formatDateFriendly(startDate)} — {formatDateFriendly(endDate)}
              </div>
            </div>
          </div>
        )}

        <div className="field" style={{ marginTop: lt === 'annual' ? 12 : 0 }}>
          <label>Note (optional)</label>
          <input
            className="input"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={lt === 'annual' ? 'e.g. Annual vacation abroad, flight booked…' : 'e.g. hospitalized, family emergency…'}
          />
        </div>

        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button
            className={`btn ${lt === 'annual' ? 'primary' : 'warn'}`}
            onClick={handleSave}
            disabled={busy}
            style={lt === 'annual' ? { background: 'linear-gradient(135deg, #0284C7, #0EA5E9)', border: 'none', color: '#fff' } : undefined}
          >
            {busy ? 'Saving...' : lt === 'annual' ? `Confirm ${diffDays} Days Annual Leave` : 'Save absence'}
          </button>
        </div>
      </div>
    </div>
  );
}
