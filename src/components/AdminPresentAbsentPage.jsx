import React, { useEffect, useMemo, useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { api, todayStr } from '../api.js';
import { MAX_CALENDAR_DATE, MAX_CALENDAR_YEAR, MIN_CALENDAR_YEAR, getCalendarYears } from '../utils/uaeHolidays.js';
import YearSelect from './YearSelect.jsx';

const MONTH_NAMES = [
  '', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTH_SHORT = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DOW_SINGLE = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const LEAVE_META = {
  annual: { label: 'Annual Leave', short: 'AN' },
  ml: { label: 'Medical (ML)', short: 'ML' },
  emergency: { label: 'Emergency', short: 'EM' },
  work_related: { label: 'Work-related', short: 'WR' },
  casual: { label: 'Casual', short: 'CS' },
  unpaid: { label: 'Unpaid', short: 'UP' },
  unspecified: { label: 'Absent', short: 'A' },
};

function addDaysIso(iso, deltaDays) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

function getWeekRange(anchorIso) {
  const [y, m, d] = anchorIso.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const mondayOffset = dow === 0 ? -6 : 1 - dow;
  const start = addDaysIso(anchorIso, mondayOffset);
  const end = addDaysIso(start, 6);
  return { start, end };
}

function getMonthRange(yearStr, monthStr) {
  const y = Number(yearStr);
  const m = Number(monthStr);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: `${yearStr}-${monthStr}-01`,
    end: `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`,
  };
}

function formatReadableDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${DOW_SHORT[dt.getUTCDay()]}, ${d} ${MONTH_SHORT[m]} ${y}`;
}

function formatShortDate(iso) {
  if (!iso) return '';
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTH_SHORT[m]}`;
}

function getStatusCode(rec) {
  if (!rec || rec.status === 'unmarked') return '·';
  if (rec.status === 'present') return 'P';
  if (rec.status === 'late') return 'L';
  if (rec.status === 'no_work') return 'NW';
  return LEAVE_META[rec.leaveType]?.short || 'A';
}

function getStatusLabel(rec) {
  if (!rec || rec.status === 'unmarked') return 'Unmarked';
  if (rec.status === 'present') return 'Present';
  if (rec.status === 'late') return 'Late';
  if (rec.status === 'no_work') return 'No Work';
  return rec.leaveType && rec.leaveType !== 'unspecified'
    ? `Absent · ${LEAVE_META[rec.leaveType]?.label || rec.leaveType}`
    : 'Absent';
}

function matchesStatusFilter(worker, statusFilter, mode, dates) {
  if (statusFilter === 'all') return true;
  if (mode === 'today') {
    const rec = worker.recordsByDate?.[dates[0]];
    const st = rec?.status || 'unmarked';
    if (statusFilter === 'present') return st === 'present' || st === 'late';
    if (statusFilter === 'onTime') return st === 'present';
    return st === statusFilter;
  }
  const s = worker.summary;
  if (statusFilter === 'present') return s.present > 0;
  if (statusFilter === 'onTime') return s.onTime > 0;
  if (statusFilter === 'late') return s.late > 0;
  if (statusFilter === 'absent') return s.absent > 0;
  if (statusFilter === 'no_work') return s.noWork > 0;
  if (statusFilter === 'unmarked') return s.unmarked > 0;
  return true;
}

async function exportPresentAbsent(fmt, { mode, viewLayout = 'matrix', periodTitle, dates, workers, filteredWorkers }) {
  const isSummary = mode !== 'today' && viewLayout === 'summary';
  const suffix = mode === 'today' ? 'daily' : (isSummary ? 'summary' : 'matrix');
  const filename = `Present_Absent_${suffix}_${mode}_${dates[0]}${dates.length > 1 ? `_to_${dates[dates.length - 1]}` : ''}`;

  let headers;
  let rows;
  let footRow = null;
  if (mode === 'today') {
    const day = dates[0];
    headers = ['#', 'ID', 'Employee', 'Department', 'Type', 'Status', 'Time In', 'Time Out', 'Duty Hrs', 'OT Hrs', 'Site', 'Notes'];
    rows = filteredWorkers.map((w, idx) => {
      const rec = w.recordsByDate?.[day];
      return [
        idx + 1,
        w.id,
        w.name,
        w.department || '–',
        w.worker_type === 'contract' ? 'Contract' : 'Company',
        getStatusLabel(rec),
        rec?.timeIn || '–',
        rec?.timeOut || '–',
        rec?.dutyHours ?? 0,
        rec?.overtimeHours ?? 0,
        rec?.site || w.primarySite || '–',
        rec?.notes || '',
      ];
    });
  } else if (isSummary) {
    headers = [
      '#', 'ID', 'Employee', 'Department', 'Type', 'Primary Site',
      'Present', 'On-Time', 'Late', 'Absent', 'No Work', 'Unmarked',
      'ML', 'Annual', 'Other Leaves', 'Duty Hrs', 'OT Hrs', 'Rate %',
    ];
    let totP = 0, totOn = 0, totLt = 0, totA = 0, totNw = 0, totUn = 0;
    let totMl = 0, totAn = 0, totOth = 0, totDuty = 0, totOt = 0;
    rows = filteredWorkers.map((w, idx) => {
      const s = w.summary || {};
      const lv = w.leaves || {};
      const otherLv = (lv.emergency || 0) + (lv.work_related || 0) + (lv.casual || 0) + (lv.unpaid || 0) + (lv.unspecified || 0);
      totP += s.present || 0;
      totOn += s.onTime || 0;
      totLt += s.late || 0;
      totA += s.absent || 0;
      totNw += s.noWork || 0;
      totUn += s.unmarked || 0;
      totMl += lv.ml || 0;
      totAn += lv.annual || 0;
      totOth += otherLv;
      totDuty += Number(s.totalDutyHours) || 0;
      totOt += Number(s.totalOvertimeHours) || 0;
      return [
        idx + 1,
        w.id,
        w.name,
        w.department || '–',
        w.worker_type === 'contract' ? 'Contract' : 'Company',
        w.primarySite || '–',
        s.present || 0,
        s.onTime || 0,
        s.late || 0,
        s.absent || 0,
        s.noWork || 0,
        s.unmarked || 0,
        lv.ml || 0,
        lv.annual || 0,
        otherLv,
        Number((s.totalDutyHours || 0).toFixed(1)),
        Number((s.totalOvertimeHours || 0).toFixed(1)),
        s.attendancePct != null ? `${s.attendancePct}%` : '–',
      ];
    });
    const totRate = totP + totA > 0 ? `${((totP / (totP + totA)) * 100).toFixed(1)}%` : '–';
    footRow = [
      '', '', `Total (${filteredWorkers.length})`, '', '', '',
      totP, totOn, totLt, totA, totNw, totUn,
      totMl, totAn, totOth,
      Number(totDuty.toFixed(1)), Number(totOt.toFixed(1)), totRate,
    ];
  } else {
    headers = [
      '#', 'ID', 'Employee', 'Department', 'Type',
      ...dates.map((d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`),
      'Present', 'On-Time', 'Late', 'Absent', 'No Work', 'Duty Hrs', 'OT Hrs', 'Rate %',
    ];
    rows = filteredWorkers.map((w, idx) => [
      idx + 1,
      w.id,
      w.name,
      w.department || '–',
      w.worker_type === 'contract' ? 'Contract' : 'Company',
      ...dates.map((d) => getStatusCode(w.recordsByDate?.[d])),
      w.summary.present,
      w.summary.onTime,
      w.summary.late,
      w.summary.absent,
      w.summary.noWork,
      w.summary.totalDutyHours,
      w.summary.totalOvertimeHours,
      w.summary.attendancePct != null ? `${w.summary.attendancePct}%` : '–',
    ]);
  }

  if (fmt === 'csv') {
    const csvRows = footRow ? [...rows, footRow] : rows;
    const csvLines = [
      headers.join(','),
      ...csvRows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')),
    ];
    const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${filename}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    return;
  }

  if (fmt === 'xlsx') {
    const XLSX = await import('xlsx');
    const sheetData = footRow ? [headers, ...rows, footRow] : [headers, ...rows];
    const ws = XLSX.utils.aoa_to_sheet(sheetData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, isSummary ? 'Employee Summary' : 'Present & Absent');
    XLSX.writeFile(wb, `${filename}.xlsx`);
    return;
  }

  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const doc = new jsPDF({ orientation: 'landscape' });
  doc.setFontSize(13);
  doc.text(
    isSummary
      ? `Present & Absent Employee Summary — ${periodTitle}`
      : `Present & Absent Report — ${periodTitle}`,
    14,
    15
  );
  autoTable(doc, {
    head: [headers],
    body: rows,
    ...(footRow ? { foot: [footRow] } : {}),
    startY: 22,
    styles: { fontSize: isSummary ? 7 : (mode === 'month' ? 5.5 : 7), cellPadding: isSummary ? 2 : 1.5 },
    headStyles: { fillColor: [10, 26, 74] },
    ...(footRow ? { footStyles: { fillColor: [226, 232, 240], textColor: [15, 23, 42], fontStyle: 'bold' } } : {}),
  });
  doc.save(`${filename}.pdf`);
}

export default function AdminPresentAbsentPage({ yearsList, onAttendanceChanged }) {
  const today = todayStr();
  const [nowY, nowM] = today.split('-');

  const [mode, setMode] = useState('today'); // 'today' | 'week' | 'month'
  const [selectedDay, setSelectedDay] = useState(today);
  const [weekAnchor, setWeekAnchor] = useState(today);
  const [monthYear, setMonthYear] = useState(nowY);
  const [monthNum, setMonthNum] = useState(nowM);

  const [viewLayout, setViewLayout] = useState('matrix'); // 'matrix' | 'summary' (for week & month)
  const [staffFilter, setStaffFilter] = useState('all'); // 'all' | 'company' | 'contract'
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'present' | 'onTime' | 'late' | 'absent' | 'no_work' | 'unmarked'
  const [deptFilter, setDeptFilter] = useState('All');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('name'); // 'name' | 'present' | 'absent' | 'pct' | 'status'
  const [sortDir, setSortDir] = useState('asc');
  const [selectedCell, setSelectedCell] = useState(null);

  const [sheet, setSheet] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);
  const [markTarget, setMarkTarget] = useState(null);
  const [companies, setCompanies] = useState([]);
  const [shiftCfg, setShiftCfg] = useState({ shift_start: '07:00', shift_end: '16:00' });
  const [markToast, setMarkToast] = useState(null);
  const toastRef = useRef(null);

  const showMarkToast = (msg, isErr = false) => {
    setMarkToast({ msg, isErr });
    clearTimeout(toastRef.current);
    toastRef.current = setTimeout(() => setMarkToast(null), 3200);
  };

  useEffect(() => () => clearTimeout(toastRef.current), []);

  const openMarkModal = (worker = null, dateIso = null, rec = null) => {
    if (!companies.length) {
      api.companies().then((res) => setCompanies(res.companies || [])).catch(() => {});
    }
    api.shiftConfig().then((res) => {
      if (res?.config) setShiftCfg(res.config);
    }).catch(() => {});
    const fallbackWorker = worker || sheet?.workers?.[0] || null;
    const fallbackDate = dateIso || (mode === 'today' ? selectedDay : today);
    setMarkTarget({
      worker: fallbackWorker,
      workerId: fallbackWorker?.id || '',
      date: fallbackDate,
      rec: rec || (fallbackWorker ? fallbackWorker.recordsByDate?.[fallbackDate] : null) || null,
    });
  };

  const activeRange = useMemo(() => {
    if (mode === 'today') {
      return {
        start: selectedDay,
        end: selectedDay,
        title: formatReadableDate(selectedDay),
        badge: selectedDay === today ? 'TODAY' : formatShortDate(selectedDay).toUpperCase(),
      };
    }
    if (mode === 'week') {
      const { start, end } = getWeekRange(weekAnchor);
      const curWeek = getWeekRange(today);
      return {
        start,
        end,
        title: `${formatShortDate(start)} – ${formatReadableDate(end)}`,
        badge: start === curWeek.start ? 'THIS WEEK' : `${formatShortDate(start)} – ${formatShortDate(end)}`.toUpperCase(),
      };
    }
    const { start, end } = getMonthRange(monthYear, monthNum);
    return {
      start,
      end,
      title: `${MONTH_NAMES[Number(monthNum)] || ''} ${monthYear}`,
      badge: `${MONTH_SHORT[Number(monthNum)] || ''} ${monthYear}`.toUpperCase(),
    };
  }, [mode, selectedDay, weekAnchor, monthYear, monthNum, today]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    setSelectedCell(null);
    api.attendanceDetails(activeRange.start, activeRange.end, today)
      .then((res) => {
        if (!alive) return;
        setSheet(res);
        setLoading(false);
      })
      .catch((err) => {
        if (!alive) return;
        setError(err.message || 'Failed to load attendance details');
        setLoading(false);
      });
    return () => { alive = false; };
  }, [activeRange.start, activeRange.end, today, refreshTick]);

  const derived = useMemo(() => {
    const workers = sheet?.workers || [];
    const dates = sheet?.dates || [];
    const dailyTotals = sheet?.dailyTotals || [];

    const departments = Array.from(new Set(workers.map((w) => w.department).filter(Boolean))).sort();

    // Scope by staff type + dept + search BEFORE computing status pill counts
    const scopedBase = workers.filter((w) => {
      if (staffFilter === 'company' && w.worker_type !== 'company') return false;
      if (staffFilter === 'contract' && w.worker_type !== 'contract') return false;
      if (deptFilter !== 'All' && w.department !== deptFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase().trim();
        const hay = `${w.name} ${w.id} ${w.department || ''} ${w.primarySite || ''} ${w.designation || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const statusCounts = {
      all: scopedBase.length,
      present: scopedBase.filter((w) => matchesStatusFilter(w, 'present', mode, dates)).length,
      onTime: scopedBase.filter((w) => matchesStatusFilter(w, 'onTime', mode, dates)).length,
      late: scopedBase.filter((w) => matchesStatusFilter(w, 'late', mode, dates)).length,
      absent: scopedBase.filter((w) => matchesStatusFilter(w, 'absent', mode, dates)).length,
      no_work: scopedBase.filter((w) => matchesStatusFilter(w, 'no_work', mode, dates)).length,
      unmarked: scopedBase.filter((w) => matchesStatusFilter(w, 'unmarked', mode, dates)).length,
    };

    const filteredWorkers = scopedBase
      .filter((w) => matchesStatusFilter(w, statusFilter, mode, dates))
      .slice()
      .sort((a, b) => {
        const dir = sortDir === 'asc' ? 1 : -1;
        if (sortBy === 'present') return (a.summary.present - b.summary.present) * dir;
        if (sortBy === 'absent') return (a.summary.absent - b.summary.absent) * dir;
        if (sortBy === 'pct') return ((a.summary.attendancePct ?? -1) - (b.summary.attendancePct ?? -1)) * dir;
        if (sortBy === 'status' && mode === 'today') {
          const d = dates[0];
          const ra = a.recordsByDate?.[d]?.status || 'zz';
          const rb = b.recordsByDate?.[d]?.status || 'zz';
          return ra.localeCompare(rb) * dir;
        }
        return (a.name || '').localeCompare(b.name || '') * dir;
      });

    // Aggregate KPIs for the currently scoped workforce
    const kpis = scopedBase.reduce(
      (acc, w) => {
        acc.presentMarks += w.summary.present;
        acc.onTimeMarks += w.summary.onTime;
        acc.lateMarks += w.summary.late;
        acc.absentMarks += w.summary.absent;
        acc.noWorkMarks += w.summary.noWork;
        acc.unmarkedSlots += w.summary.unmarked;
        acc.dutyHours += w.summary.totalDutyHours;
        acc.overtimeHours += w.summary.totalOvertimeHours;
        acc.annual += w.leaves.annual;
        acc.ml += w.leaves.ml;
        acc.otherLeaves += w.leaves.emergency + w.leaves.work_related + w.leaves.casual + w.leaves.unpaid + w.leaves.unspecified;
        return acc;
      },
      {
        totalWorkers: scopedBase.length,
        presentMarks: 0,
        onTimeMarks: 0,
        lateMarks: 0,
        absentMarks: 0,
        noWorkMarks: 0,
        unmarkedSlots: 0,
        dutyHours: 0,
        overtimeHours: 0,
        annual: 0,
        ml: 0,
        otherLeaves: 0,
      }
    );
    kpis.dutyHours = Math.round(kpis.dutyHours * 10) / 10;
    kpis.overtimeHours = Math.round(kpis.overtimeHours * 10) / 10;
    kpis.totalHours = Math.round((kpis.dutyHours + kpis.overtimeHours) * 10) / 10;
    kpis.overallPct = kpis.presentMarks + kpis.absentMarks > 0
      ? Math.round((kpis.presentMarks / (kpis.presentMarks + kpis.absentMarks)) * 1000) / 10
      : null;

    const totalSlots = Math.max(1, kpis.presentMarks + kpis.absentMarks + kpis.noWorkMarks + kpis.unmarkedSlots);
    const splitPct = {
      onTime: (kpis.onTimeMarks / totalSlots) * 100,
      late: (kpis.lateMarks / totalSlots) * 100,
      absent: (kpis.absentMarks / totalSlots) * 100,
      noWork: (kpis.noWorkMarks / totalSlots) * 100,
      unmarked: (kpis.unmarkedSlots / totalSlots) * 100,
    };

    const companyCount = workers.filter((w) => w.worker_type === 'company').length;
    const contractCount = workers.filter((w) => w.worker_type === 'contract').length;

    return {
      workers,
      dates,
      dailyTotals,
      departments,
      statusCounts,
      filteredWorkers,
      kpis,
      splitPct,
      companyCount,
      contractCount,
    };
  }, [sheet, staffFilter, deptFilter, search, statusFilter, mode, sortBy, sortDir]);

  const toggleSort = (col) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir(col === 'name' ? 'asc' : 'desc');
    }
  };

  const shiftPeriod = (step) => {
    if (mode === 'today') {
      setSelectedDay((d) => {
        const next = addDaysIso(d, step);
        return next > MAX_CALENDAR_DATE ? MAX_CALENDAR_DATE : next < '2020-01-01' ? '2020-01-01' : next;
      });
    } else if (mode === 'week') {
      setWeekAnchor((d) => {
        const next = addDaysIso(d, step * 7);
        return next > MAX_CALENDAR_DATE ? MAX_CALENDAR_DATE : next < '2020-01-01' ? '2020-01-01' : next;
      });
    } else {
      let y = Number(monthYear);
      let m = Number(monthNum) + step;
      if (m < 1) { m = 12; y -= 1; }
      if (m > 12) { m = 1; y += 1; }
      if (y > MAX_CALENDAR_YEAR) { y = MAX_CALENDAR_YEAR; m = 12; }
      if (y < MIN_CALENDAR_YEAR) { y = MIN_CALENDAR_YEAR; m = 1; }
      setMonthYear(String(y));
      setMonthNum(String(m).padStart(2, '0'));
    }
  };

  const resetToCurrent = () => {
    if (mode === 'today') setSelectedDay(today);
    else if (mode === 'week') setWeekAnchor(today);
    else {
      setMonthYear(nowY);
      setMonthNum(nowM);
    }
  };

  const yearChoices = useMemo(() => {
    const base = (yearsList?.length ? yearsList : getCalendarYears()).map(String);
    if (monthYear && !base.includes(String(monthYear))) {
      return [String(monthYear), ...base];
    }
    return base;
  }, [yearsList, monthYear]);

  return (
    <div className="ad-exec-root pa-page-root">
      {/* Page Header & Period Controls (Exact match to Dashboard .ad-exec-topbar) */}
      <div className="ad-exec-topbar">
        <div className="ad-welcome">
          <h1 className="ad-greeting">
            Present &amp; <span className="ad-user-highlight">Absent Details</span>
          </h1>
          <p className="ad-period">
            {activeRange.title} &nbsp;·&nbsp; Individual presence, clock-in timings &amp; leave breakdown
          </p>
        </div>

        <div className="ad-exec-controls">
          <div className="ad-range-seg" role="tablist" aria-label="Attendance time range">
            {[
              ['today', 'Today'],
              ['week', 'Week'],
              ['month', 'Month'],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={mode === key}
                className={`ad-range-btn${mode === key ? ' active' : ''}`}
                onClick={() => {
                  setMode(key);
                  setStatusFilter('all');
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === 'today' && (
            <div className="pa-period-stepper">
              <div className="pa-date-capsule">
                <button type="button" className="pa-capsule-step" onClick={() => shiftPeriod(-1)} title="Previous day" aria-label="Previous day">‹</button>
                <input
                  type="date"
                  className="pa-capsule-date"
                  min="2020-01-01"
                  max={MAX_CALENDAR_DATE}
                  value={selectedDay}
                  onChange={(e) => e.target.value && setSelectedDay(e.target.value)}
                  aria-label="Select date"
                />
                <button type="button" className="pa-capsule-step" onClick={() => shiftPeriod(1)} title="Next day" aria-label="Next day">›</button>
              </div>
              {selectedDay !== today && (
                <button type="button" className="pa-today-reset" onClick={resetToCurrent}>Today</button>
              )}
            </div>
          )}

          {mode === 'week' && (
            <div className="pa-period-stepper">
              <div className="pa-date-capsule">
                <button type="button" className="pa-capsule-step" onClick={() => shiftPeriod(-1)} title="Previous week" aria-label="Previous week">‹</button>
                <span className="pa-capsule-label">
                  {formatShortDate(activeRange.start)} – {formatShortDate(activeRange.end)}
                </span>
                <button type="button" className="pa-capsule-step" onClick={() => shiftPeriod(1)} title="Next week" aria-label="Next week">›</button>
              </div>
              {getWeekRange(weekAnchor).start !== getWeekRange(today).start && (
                <button type="button" className="pa-today-reset" onClick={resetToCurrent}>This Week</button>
              )}
            </div>
          )}

          {mode === 'month' && (
            <div className="pa-period-stepper">
              <div className="pa-date-capsule">
                <button type="button" className="pa-capsule-step" onClick={() => shiftPeriod(-1)} title="Previous month" aria-label="Previous month">‹</button>
                <select
                  className="pa-capsule-select"
                  value={monthNum}
                  onChange={(e) => setMonthNum(e.target.value)}
                  aria-label="Select month"
                >
                  {Array.from({ length: 12 }, (_, i) => {
                    const m = String(i + 1).padStart(2, '0');
                    return <option key={m} value={m}>{MONTH_NAMES[i + 1]}</option>;
                  })}
                </select>
                <span className="pa-capsule-divider" aria-hidden="true" />
                <YearSelect
                  value={monthYear}
                  options={yearChoices}
                  onChange={(val) => setMonthYear(val)}
                  variant="capsule"
                  ariaLabel="Select year"
                />
                <button type="button" className="pa-capsule-step" onClick={() => shiftPeriod(1)} title="Next month" aria-label="Next month">›</button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ROW 1 — 4 Executive KPI Cards matching Dashboard */}
      <div className="ad-exec-kpis">
        <div className="ad-kpi-card">
          <div className="ad-kpi-main">
            <span className="ad-kpi-eyebrow">PRESENT · {activeRange.badge}</span>
            <div className="ad-kpi-val">
              {loading ? '—' : mode === 'today'
                ? <>{derived.kpis.presentMarks} <span className="ad-kpi-slash">/ {derived.kpis.totalWorkers}</span></>
                : <>{derived.kpis.presentMarks} <span className="ad-kpi-slash">days</span></>
              }
            </div>
            <div className="ad-kpi-dots">
              <span><i className="dot green" /> {derived.kpis.onTimeMarks} On-Time</span>
              <span><i className="dot amber" /> {derived.kpis.lateMarks} Late</span>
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
            <span className="ad-kpi-eyebrow">ABSENT &amp; LEAVES · {activeRange.badge}</span>
            <div className="ad-kpi-val">
              {loading ? '—' : <>{derived.kpis.absentMarks} <span className="ad-kpi-slash">{mode === 'today' ? 'staff' : 'days'}</span></>}
            </div>
            <div className="ad-kpi-sub">
              {derived.kpis.annual} Annual · {derived.kpis.ml} ML · {derived.kpis.otherLeaves} Other
            </div>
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
            <span className="ad-kpi-eyebrow">ATTENDANCE RATE · {activeRange.badge}</span>
            <div className="ad-kpi-val">
              {loading ? '—' : (derived.kpis.overallPct != null ? `${derived.kpis.overallPct}%` : '—')}
            </div>
            <div className="ad-kpi-sub">
              {derived.kpis.noWorkMarks} No Work · {derived.kpis.unmarkedSlots} Unmarked
            </div>
          </div>
          <div className="ad-kpi-ico-box" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 21H3V3" />
              <path d="m19 9-5 5-4-4-3 3" />
            </svg>
          </div>
        </div>

        <div className="ad-kpi-card">
          <div className="ad-kpi-main">
            <span className="ad-kpi-eyebrow">LOGGED HOURS · {activeRange.badge}</span>
            <div className="ad-kpi-val">{loading ? '—' : `${derived.kpis.totalHours} hrs`}</div>
            <div className="ad-kpi-sub">
              {derived.kpis.dutyHours}h Duty · {derived.kpis.overtimeHours}h Overtime
            </div>
          </div>
          <div className="ad-kpi-ico-box" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
          </div>
        </div>
      </div>

      {/* ROW 2 — Detailed Attendance Table / Grid Card (Same .ad-card design) */}
      <div className="ad-card-wrapper">
        <div className="ad-card-border-glow" aria-hidden="true" />
        <div className="ad-card">
          <div className="ad-card-shine-line" aria-hidden="true" />
          <div className="ad-card-corner-blob" aria-hidden="true" />

          <div className="ad-card-head" style={{ flexWrap: 'wrap', gap: 14 }}>
            <div>
              <h2 className="ad-card-title">
                {mode === 'today'
                  ? `Daily Attendance Register — ${activeRange.title}`
                  : mode === 'week'
                  ? `Weekly Attendance Sheet — ${activeRange.title}`
                  : `Monthly Attendance Sheet — ${activeRange.title}`}
              </h2>
              <p className="ad-card-sub">
                {mode === 'today'
                  ? 'Click any worker row or Track record to inspect their complete shift log and monthly history.'
                  : 'Inspect every employee’s daily Present (P), Late (L), Absent/Leave (A/ML/AN), or No Work (NW) status across the period.'}
              </p>
            </div>

            <div className="ad-header-actions" style={{ marginLeft: 'auto', flexWrap: 'wrap' }}>
              {mode !== 'today' && (
                <div className="pa-layout-switch" role="group" aria-label="View layout">
                  <button
                    type="button"
                    className={`pa-layout-btn${viewLayout === 'matrix' ? ' active' : ''}`}
                    onClick={() => setViewLayout('matrix')}
                  >
                    Calendar Matrix
                  </button>
                  <button
                    type="button"
                    className={`pa-layout-btn${viewLayout === 'summary' ? ' active' : ''}`}
                    onClick={() => setViewLayout('summary')}
                  >
                    Employee Summary
                  </button>
                </div>
              )}

              <div className="ad-export-btns" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {[
                  { label: 'PDF', cls: 'ad-btn-export-pdf', fmt: 'pdf' },
                  { label: 'CSV', cls: 'ad-btn-export-csv', fmt: 'csv' },
                  { label: 'Excel', cls: 'ad-btn-export-xlsx', fmt: 'xlsx' },
                ].map((b) => (
                  <button
                    key={b.label}
                    type="button"
                    className={`ad-btn ${b.cls}`}
                    style={{ fontSize: 12, padding: '7px 14px' }}
                    disabled={loading || derived.filteredWorkers.length === 0}
                    onClick={() => exportPresentAbsent(b.fmt, {
                      mode,
                      viewLayout,
                      periodTitle: activeRange.title,
                      dates: derived.dates,
                      workers: derived.workers,
                      filteredWorkers: derived.filteredWorkers,
                    })}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Filter Toolbar: Staff Type + Status Filter + Dept + Search */}
          <div className="pa-filters-stack">
            <div className="ad-table-toolbar" style={{ marginBottom: 0 }}>
              <div className="ad-chips">
                <button
                  type="button"
                  className={`ad-chip${staffFilter === 'all' ? ' active' : ''}`}
                  onClick={() => setStaffFilter('all')}
                >
                  All Staff ({derived.workers.length})
                </button>
                <button
                  type="button"
                  className={`ad-chip${staffFilter === 'company' ? ' active' : ''}`}
                  onClick={() => setStaffFilter('company')}
                >
                  Company ({derived.companyCount})
                </button>
                <button
                  type="button"
                  className={`ad-chip${staffFilter === 'contract' ? ' active' : ''}`}
                  onClick={() => setStaffFilter('contract')}
                >
                  Ext. Manpower ({derived.contractCount})
                </button>
              </div>

              <div className="ad-toolbar-actions">
                <select
                  className="ad-select"
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  aria-label="Filter by department"
                >
                  <option value="All">All Departments</option>
                  {derived.departments.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>

                <div className="ad-search-wrap pa-search-wrap">
                  <svg className="ad-search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <circle cx="11" cy="11" r="8" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                  <input
                    type="text"
                    className="ad-search ad-search-compact pa-search-input"
                    placeholder="Search name, ID, site..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    aria-label="Search attendance register"
                  />
                  {search && (
                    <button
                      type="button"
                      className="ad-search-clear"
                      onClick={() => setSearch('')}
                      aria-label="Clear search"
                    >
                      ×
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  className="ad-btn ad-btn-primary pa-mark-btn"
                  onClick={() => openMarkModal(null, mode === 'today' ? selectedDay : today, null)}
                  title="Mark or edit attendance for any employee on any date (up to 2037)"
                >
                  <span className="ad-btn-primary-inner">+ Mark Attendance</span>
                </button>
              </div>
            </div>

            {/* Multiple Attendance Status Filter Options */}
            <div className="pa-status-bar">
              <div className="pa-status-pills">
                {[
                  ['all', 'All Status', derived.statusCounts.all, 'neutral'],
                  ['present', 'Present', derived.statusCounts.present, 'green'],
                  ['onTime', 'On-Time', derived.statusCounts.onTime, 'teal'],
                  ['late', 'Late', derived.statusCounts.late, 'amber'],
                  ['absent', 'Absent', derived.statusCounts.absent, 'red'],
                  ['no_work', 'No Work', derived.statusCounts.no_work, 'slate'],
                  ['unmarked', 'Unmarked', derived.statusCounts.unmarked, 'muted'],
                ].map(([key, lbl, cnt, tone]) => (
                  <button
                    key={key}
                    type="button"
                    className={`pa-status-filter pa-tone-${tone}${statusFilter === key ? ' active' : ''}`}
                    onClick={() => setStatusFilter(key)}
                  >
                    <span className="pa-dot" />
                    <span>{lbl}</span>
                    <span className="pa-cnt">{cnt}</span>
                  </button>
                ))}
              </div>

              {/* Mini Presence Ratio Bar */}
              <div className="pa-split-track" title="Presence ratio across selected period">
                <span className="pa-seg-ontime" style={{ width: `${derived.splitPct.onTime}%` }} />
                <span className="pa-seg-late" style={{ width: `${derived.splitPct.late}%` }} />
                <span className="pa-seg-absent" style={{ width: `${derived.splitPct.absent}%` }} />
                <span className="pa-seg-nowork" style={{ width: `${derived.splitPct.noWork}%` }} />
                <span className="pa-seg-unmarked" style={{ width: `${derived.splitPct.unmarked}%` }} />
              </div>
            </div>
          </div>

          {/* Clicked Cell / Day Inspector Banner */}
          {selectedCell && (
            <div className="pa-inspector-bar">
              <div className="pa-inspector-main">
                <span className={`pa-cell-pill status-${selectedCell.rec?.status || 'unmarked'}`}>
                  {getStatusCode(selectedCell.rec)}
                </span>
                <div>
                  <strong>{selectedCell.worker.name}</strong>
                  <span className="pa-inspector-meta">
                    {' '}· {formatReadableDate(selectedCell.date)} · {getStatusLabel(selectedCell.rec)}
                    {selectedCell.rec?.timeIn ? ` · In ${selectedCell.rec.timeIn}` : ''}
                    {selectedCell.rec?.timeOut ? ` / Out ${selectedCell.rec.timeOut}` : ''}
                    {(selectedCell.rec?.dutyHours || selectedCell.rec?.overtimeHours)
                      ? ` · ${selectedCell.rec.dutyHours || 0}h Duty${selectedCell.rec.overtimeHours ? ` + ${selectedCell.rec.overtimeHours}h OT` : ''}`
                      : ''}
                    {selectedCell.rec?.site ? ` · Site: ${selectedCell.rec.site}` : ''}
                    {selectedCell.rec?.recordedBy === 'admin' ? ' · Changed by Admin' : selectedCell.rec?.recordedBy === 'supervisor' ? ' · Marked by Supervisor' : ''}
                    {selectedCell.rec?.notes ? ` · "${selectedCell.rec.notes}"` : ''}
                  </span>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="pa-edit-inline-btn"
                  onClick={() => openMarkModal(selectedCell.worker, selectedCell.date, selectedCell.rec)}
                >
                  Edit / Mark
                </button>
                <Link className="rowlink" to={`/admin/worker/${selectedCell.worker.id}`}>Track record →</Link>
                <button type="button" className="pa-inspector-close" onClick={() => setSelectedCell(null)} aria-label="Close inspector">×</button>
              </div>
            </div>
          )}

          {error && <div className="error-msg">{error}</div>}

          {loading ? (
            <div className="admin-skeleton">
              {Array.from({ length: 7 }).map((_, i) => (
                <div key={i} className="skeleton-row">
                  <div className="skeleton-cell wide" />
                  <div className="skeleton-cell" />
                  <div className="skeleton-cell" />
                  <div className="skeleton-cell" />
                  <div className="skeleton-cell narrow" />
                </div>
              ))}
            </div>
          ) : mode === 'today' ? (
            /* TODAY MODE — Detailed Per-Employee Daily Register */
            <div className="ad-table-container">
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="num th-col-id" style={{ width: 44, textAlign: 'center' }}>#</th>
                    <th className="sort-th th-col-worker" onClick={() => toggleSort('name')}>
                      Employee {sortBy === 'name' && <span className="sort-arrow">{sortDir === 'asc' ? '↑' : '↓'}</span>}
                    </th>
                    <th className="th-col-type">Type</th>
                    <th className="sort-th" onClick={() => toggleSort('status')}>
                      Status {sortBy === 'status' && <span className="sort-arrow">{sortDir === 'asc' ? '↑' : '↓'}</span>}
                    </th>
                    <th>Clock In / Out</th>
                    <th className="num">Duty Hrs</th>
                    <th className="num">OT Hrs</th>
                    <th className="th-col-site">Assigned Site</th>
                    <th>Notes</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {derived.filteredWorkers.map((w, idx) => {
                    const rec = w.recordsByDate?.[derived.dates[0]];
                    const st = rec?.status || 'unmarked';
                    const otTag = rec?.otType === 'sunday' ? 'Sunday OT' : rec?.otType === 'holiday' ? 'Holiday OT' : null;
                    return (
                      <tr
                        key={w.id}
                        className="pa-click-row"
                        onClick={() => setSelectedCell({ worker: w, date: derived.dates[0], rec })}
                      >
                        <td className="num th-col-id">{idx + 1}</td>
                        <td className="th-col-worker">
                          <div className="name">{w.name}</div>
                          <div className="dep">{w.department} · {w.id}</div>
                        </td>
                        <td className="th-col-type">
                          <span className={`worker-type-badge ${w.worker_type === 'contract' ? 'contract' : 'company'}`}>
                            {w.worker_type === 'contract' ? 'Contract' : 'Company'}
                          </span>
                        </td>
                        <td>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                            <span className={`pa-badge status-${st}`}>
                              <i className="pa-dot" />
                              {getStatusLabel(rec)}
                              {otTag && <span className="pa-ot-tag">{otTag}</span>}
                              {!otTag && (rec?.otType === 'weekly_off' || rec?.otType === 'saturday') && (
                                <span className="pa-ot-tag">Saturday OT</span>
                              )}
                            </span>
                            {rec?.recordedBy === 'admin' && (
                              <span className="att-src-badge is-admin">Changed by Admin</span>
                            )}
                            {rec?.recordedBy === 'supervisor' && (
                              <span className="att-src-badge is-supervisor">Marked by Supervisor</span>
                            )}
                          </div>
                        </td>
                        <td className="pa-mono-cell">
                          {rec?.timeIn || rec?.timeOut
                            ? `${rec.timeIn || '—'} → ${rec.timeOut || 'Pending'}`
                            : <span className="exp-dash">—</span>}
                        </td>
                        <td className="num">{rec?.dutyHours ? `${rec.dutyHours}h` : '–'}</td>
                        <td className="num" style={{ color: rec?.overtimeHours ? '#f59e0b' : 'inherit', fontWeight: rec?.overtimeHours ? 700 : 400 }}>
                          {rec?.overtimeHours ? `+${rec.overtimeHours}h` : '–'}
                        </td>
                        <td className="th-col-site">
                          {rec?.site ? <span className="site-pill">{rec.site}</span> : <span className="exp-dash">—</span>}
                        </td>
                        <td className="pa-notes-cell">{rec?.notes || <span className="exp-dash">—</span>}</td>
                        <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: 'nowrap' }}>
                          <button
                            type="button"
                            className="pa-edit-inline-btn"
                            style={{ marginRight: 10 }}
                            onClick={() => openMarkModal(w, derived.dates[0], rec)}
                          >
                            {rec && rec.status !== 'unmarked' ? 'Edit' : 'Mark'}
                          </button>
                          <Link className="rowlink" to={`/admin/worker/${w.id}`}>Track record →</Link>
                        </td>
                      </tr>
                    );
                  })}
                  {derived.filteredWorkers.length === 0 && (
                    <tr>
                      <td colSpan={10} className="muted" style={{ textAlign: 'center', padding: 28 }}>
                        No employees match the selected filters for {activeRange.title}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              {derived.filteredWorkers.length > 0 && (
                <div className="tbl-note">
                  Showing {derived.filteredWorkers.length} of {derived.workers.length} employees on {activeRange.title}
                </div>
              )}
            </div>
          ) : viewLayout === 'matrix' ? (
            /* WEEK & MONTH MATRIX VIEW */
            <>
              <div className="pa-legend-row">
                <span><i className="pa-cell-pill status-present sm">P</i> Present</span>
                <span><i className="pa-cell-pill status-late sm">L</i> Late</span>
                <span><i className="pa-cell-pill status-absent sm">A</i> Absent / Leave (ML, AN, EM, WR)</span>
                <span><i className="pa-cell-pill status-no_work sm">NW</i> No Work</span>
                <span><i className="pa-cell-pill status-unmarked sm">·</i> Unmarked</span>
                <span className="pa-legend-hint">Click any cell to inspect clock-in, hours &amp; site details</span>
              </div>

              <div className="ad-table-container pa-matrix-scroll">
                <table className={`tbl pa-matrix-tbl ${mode === 'month' ? 'is-month' : 'is-week'}`}>
                  <thead>
                    <tr>
                      <th className="pa-sticky-col pa-col-idx">#</th>
                      <th className="sort-th pa-sticky-col pa-col-worker" onClick={() => toggleSort('name')}>
                        Employee {sortBy === 'name' && <span className="sort-arrow">{sortDir === 'asc' ? '↑' : '↓'}</span>}
                      </th>
                      {derived.dailyTotals.map((dayInfo) => {
                        const dd = dayInfo.date.slice(8, 10);
                        return (
                          <th
                            key={dayInfo.date}
                            className={`pa-day-th${dayInfo.isSunday ? ' is-sun' : ''}${dayInfo.holiday ? ' is-hol' : ''}${dayInfo.date === today ? ' is-today' : ''}`}
                            title={dayInfo.holiday ? `${dayInfo.date} · ${dayInfo.holiday.name}` : formatReadableDate(dayInfo.date)}
                          >
                            <div className="pa-day-dow">{mode === 'week' ? DOW_SHORT[dayInfo.dow] : DOW_SINGLE[dayInfo.dow]}</div>
                            <div className="pa-day-num">{dd}</div>
                          </th>
                        );
                      })}
                      <th className="num sort-th pa-sticky-right pa-col-sum" onClick={() => toggleSort('present')} title="Present days">P</th>
                      <th className="num sort-th pa-sticky-right pa-col-sum2" onClick={() => toggleSort('absent')} title="Absent days">A</th>
                      <th className="num sort-th pa-sticky-right pa-col-pct" onClick={() => toggleSort('pct')} title="Attendance %">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {derived.filteredWorkers.map((w, idx) => (
                      <tr key={w.id}>
                        <td className="num pa-sticky-col pa-col-idx">{idx + 1}</td>
                        <td className="pa-sticky-col pa-col-worker">
                          <Link to={`/admin/worker/${w.id}`} className="pa-worker-link">
                            <div className="name">{w.name}</div>
                            <div className="dep">{w.department} · {w.id}</div>
                          </Link>
                        </td>
                        {derived.dailyTotals.map((dayInfo) => {
                          const rec = w.recordsByDate?.[dayInfo.date];
                          const st = rec?.status || 'unmarked';
                          const code = getStatusCode(rec);
                          const isSelected = selectedCell?.worker?.id === w.id && selectedCell?.date === dayInfo.date;
                          const isFilterHighlight =
                            statusFilter !== 'all' &&
                            ((statusFilter === 'present' && (st === 'present' || st === 'late')) ||
                              (statusFilter === 'onTime' && st === 'present') ||
                              st === statusFilter);
                          return (
                            <td
                              key={dayInfo.date}
                              className={`pa-day-td${dayInfo.isSunday ? ' is-sun' : ''}${dayInfo.holiday ? ' is-hol' : ''}`}
                            >
                              <button
                                type="button"
                                className={`pa-cell-pill status-${st}${isSelected ? ' selected' : ''}${isFilterHighlight ? ' highlighted' : ''}`}
                                onClick={() => setSelectedCell({ worker: w, date: dayInfo.date, rec })}
                                title={`${w.name} · ${dayInfo.date} · ${getStatusLabel(rec)}${rec?.timeIn ? ` (${rec.timeIn})` : ''}`}
                              >
                                {code}
                              </button>
                            </td>
                          );
                        })}
                        <td className="num pa-sticky-right pa-col-sum" style={{ color: '#22c55e', fontWeight: 700 }}>{w.summary.present}</td>
                        <td className="num pa-sticky-right pa-col-sum2" style={{ color: w.summary.absent ? '#ef4444' : 'inherit', fontWeight: w.summary.absent ? 700 : 400 }}>{w.summary.absent}</td>
                        <td className="num pa-sticky-right pa-col-pct">
                          {w.summary.attendancePct != null ? (
                            <span className={`pct ${w.summary.attendancePct < 80 ? 'low' : ''}`}>{w.summary.attendancePct}%</span>
                          ) : '–'}
                        </td>
                      </tr>
                    ))}
                    {derived.filteredWorkers.length === 0 && (
                      <tr>
                        <td colSpan={derived.dates.length + 5} className="muted" style={{ textAlign: 'center', padding: 28 }}>
                          No employees match the current filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                  {derived.filteredWorkers.length > 0 && (
                    <tfoot>
                      <tr className="pa-foot-row">
                        <td className="pa-sticky-col pa-col-idx"></td>
                        <td className="pa-sticky-col pa-col-worker" style={{ fontWeight: 700 }}>
                          Daily Headcount (P / A)
                        </td>
                        {derived.dailyTotals.map((d) => {
                          let pCnt = 0;
                          let aCnt = 0;
                          for (const w of derived.filteredWorkers) {
                            const s = w.recordsByDate?.[d.date]?.status;
                            if (s === 'present' || s === 'late') pCnt++;
                            else if (s === 'absent') aCnt++;
                          }
                          return (
                            <td key={d.date} className="pa-day-td pa-foot-cell">
                              <span className="pa-foot-p">{pCnt}</span>
                              {aCnt > 0 && <span className="pa-foot-a">/{aCnt}</span>}
                            </td>
                          );
                        })}
                        <td className="num pa-sticky-right pa-col-sum" style={{ fontWeight: 800 }}>
                          {derived.filteredWorkers.reduce((s, w) => s + w.summary.present, 0)}
                        </td>
                        <td className="num pa-sticky-right pa-col-sum2" style={{ fontWeight: 800 }}>
                          {derived.filteredWorkers.reduce((s, w) => s + w.summary.absent, 0)}
                        </td>
                        <td className="num pa-sticky-right pa-col-pct" style={{ fontWeight: 800 }}>
                          {(() => {
                            const fp = derived.filteredWorkers.reduce((s, w) => s + w.summary.present, 0);
                            const fa = derived.filteredWorkers.reduce((s, w) => s + w.summary.absent, 0);
                            return fp + fa > 0 ? `${Math.round((fp / (fp + fa)) * 1000) / 10}%` : '–';
                          })()}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </>
          ) : (
            /* WEEK & MONTH SUMMARY BREAKDOWN VIEW */
            <div className="ad-table-container">
              <table className="tbl">
                <thead>
                  <tr>
                    <th className="num th-col-id" style={{ width: 44, textAlign: 'center' }}>#</th>
                    <th className="sort-th th-col-worker" onClick={() => toggleSort('name')}>
                      Employee {sortBy === 'name' && <span className="sort-arrow">{sortDir === 'asc' ? '↑' : '↓'}</span>}
                    </th>
                    <th className="th-col-type">Type</th>
                    <th className="th-col-site">Primary Site</th>
                    <th className="num sort-th" onClick={() => toggleSort('present')}>
                      Present {sortBy === 'present' && <span className="sort-arrow">{sortDir === 'asc' ? '↑' : '↓'}</span>}
                    </th>
                    <th className="num">On-Time</th>
                    <th className="num">Late</th>
                    <th className="num sort-th" onClick={() => toggleSort('absent')}>
                      Absent {sortBy === 'absent' && <span className="sort-arrow">{sortDir === 'asc' ? '↑' : '↓'}</span>}
                    </th>
                    <th className="num">No Work</th>
                    <th className="num">Unmarked</th>
                    <th className="num">ML / Annual / Other</th>
                    <th className="num">Duty / OT Hrs</th>
                    <th className="num sort-th" onClick={() => toggleSort('pct')}>
                      Rate % {sortBy === 'pct' && <span className="sort-arrow">{sortDir === 'asc' ? '↑' : '↓'}</span>}
                    </th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {derived.filteredWorkers.map((w, idx) => {
                    const otherL = w.leaves.emergency + w.leaves.work_related + w.leaves.casual + w.leaves.unpaid + w.leaves.unspecified;
                    return (
                      <tr key={w.id}>
                        <td className="num th-col-id">{idx + 1}</td>
                        <td className="th-col-worker">
                          <div className="name">{w.name}</div>
                          <div className="dep">{w.department} · {w.id}</div>
                        </td>
                        <td className="th-col-type">
                          <span className={`worker-type-badge ${w.worker_type === 'contract' ? 'contract' : 'company'}`}>
                            {w.worker_type === 'contract' ? 'Contract' : 'Company'}
                          </span>
                        </td>
                        <td className="th-col-site">{w.primarySite ? <span className="site-pill">{w.primarySite}</span> : <span className="exp-dash">—</span>}</td>
                        <td className="num" style={{ color: '#22c55e', fontWeight: 700 }}>{w.summary.present}</td>
                        <td className="num">{w.summary.onTime}</td>
                        <td className="num" style={{ color: w.summary.late ? '#f59e0b' : 'inherit' }}>{w.summary.late || '–'}</td>
                        <td className="num" style={{ color: w.summary.absent ? '#ef4444' : 'inherit', fontWeight: w.summary.absent ? 700 : 400 }}>{w.summary.absent}</td>
                        <td className="num">{w.summary.noWork || '–'}</td>
                        <td className="num">{w.summary.unmarked || '–'}</td>
                        <td className="num">{`${w.leaves.ml || 0} / ${w.leaves.annual || 0} / ${otherL || 0}`}</td>
                        <td className="num">{`${w.summary.totalDutyHours}h / +${w.summary.totalOvertimeHours}h`}</td>
                        <td className="num">
                          {w.summary.attendancePct != null ? (
                            <span className={`pct ${w.summary.attendancePct < 80 ? 'low' : ''}`}>{w.summary.attendancePct}%</span>
                          ) : '–'}
                        </td>
                        <td><Link className="rowlink" to={`/admin/worker/${w.id}`}>Track record →</Link></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {markTarget && (
        <AdminMarkAttendanceModal
          initial={markTarget}
          workers={sheet?.workers || []}
          companies={companies}
          shiftCfg={shiftCfg}
          today={today}
          onClose={() => setMarkTarget(null)}
          onSaved={(savedInfo) => {
            setMarkTarget(null);
            showMarkToast(`Saved ${savedInfo.label} for ${savedInfo.workerName} on ${savedInfo.date}`);
            setRefreshTick((t) => t + 1);
            if (typeof onAttendanceChanged === 'function') onAttendanceChanged();
          }}
        />
      )}

      {markToast && (
        <div className={`toast${markToast.isErr ? ' err' : ''}`}>{markToast.msg}</div>
      )}
    </div>
  );
}

function AdminMarkAttendanceModal({ initial, workers, companies, shiftCfg, today, onClose, onSaved }) {
  const defaultStart = shiftCfg?.shift_start || '07:00';
  const defaultEnd = shiftCfg?.shift_end || '16:00';
  const [workerId, setWorkerId] = useState(initial.workerId || workers[0]?.id || '');
  const [date, setDate] = useState(initial.date || today);
  const initRec = initial.rec;
  const [status, setStatus] = useState(
    !initRec || initRec.status === 'unmarked'
      ? 'present'
      : initRec.status === 'late'
        ? 'late'
        : initRec.status
  );
  const [leaveType, setLeaveType] = useState(initRec?.leaveType || 'annual');
  const [timeIn, setTimeIn] = useState(initRec?.timeIn || defaultStart);
  const [timeOut, setTimeOut] = useState(initRec?.timeOut || defaultEnd);
  const [otType, setOtType] = useState(initRec?.otType || '');
  const [site, setSite] = useState(initRec?.site || initial.worker?.primarySite || '');
  const [notes, setNotes] = useState(initRec?.notes || '');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [err, setErr] = useState('');
  const currentWorker = workers.find((w) => w.id === workerId);
  const existingRec = currentWorker?.recordsByDate?.[date] || (workerId === initial.workerId && date === initial.date ? initial.rec : null);
  const hasExistingMark = Boolean(existingRec && existingRec.status && existingRec.status !== 'unmarked');

  const handleClearMark = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setDeleting(true);
    setErr('');
    try {
      await api.deleteAttendance(workerId, date);
      const wName = currentWorker?.name || workerId;
      onSaved({ workerName: wName, date, label: 'Unmarked (mark removed)' });
    } catch (ex) {
      setErr(ex.message || 'Could not clear attendance mark');
      setDeleting(false);
      setConfirmClear(false);
    }
  };

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const siteOptions = useMemo(() => {
    const set = new Set();
    for (const c of companies || []) {
      const n = typeof c === 'string' ? c : c?.name;
      if (n) set.add(String(n).trim());
    }
    for (const w of workers || []) {
      if (w.primarySite) set.add(w.primarySite);
    }
    if (site) set.add(site);
    return [...set].sort();
  }, [companies, workers, site]);

  const handleWorkerOrDateChange = (nextWid, nextDate) => {
    setWorkerId(nextWid);
    setDate(nextDate);
    setConfirmClear(false);
    setErr('');
    const wObj = workers.find((w) => w.id === nextWid);
    const rec = wObj?.recordsByDate?.[nextDate];
    if (rec && rec.status && rec.status !== 'unmarked') {
      setStatus(rec.status === 'late' ? 'late' : rec.status);
      setLeaveType(rec.leaveType || 'annual');
      setTimeIn(rec.timeIn || defaultStart);
      setTimeOut(rec.timeOut || defaultEnd);
      setOtType(rec.otType || '');
      setSite(rec.site || wObj?.primarySite || '');
      setNotes(rec.notes || '');
    } else if (wObj && wObj.primarySite && !site) {
      setSite(wObj.primarySite);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!workerId) return setErr('Please select an employee.');
    if (!date || date < '2020-01-01' || date > MAX_CALENDAR_DATE) {
      return setErr(`Date must be between 2020-01-01 and ${MAX_CALENDAR_DATE}.`);
    }
    const isPresentLike = status === 'present' || status === 'late';
    const apiStatus = isPresentLike ? 'present' : status;
    setSaving(true);
    setErr('');
    try {
      await api.mark({
        workerId,
        date,
        status: apiStatus,
        leaveType: apiStatus === 'absent' ? leaveType : null,
        isLate: status === 'late',
        otType: isPresentLike && otType ? otType : null,
        timeIn: isPresentLike ? (timeIn || defaultStart) : null,
        timeOut: isPresentLike ? (timeOut || defaultEnd) : null,
        site: site ? site.trim() : null,
        notes: notes.trim() || null,
        today,
      });
      const wName = workers.find((w) => w.id === workerId)?.name || workerId;
      const lbl = status === 'late' ? 'Late' : status === 'no_work' ? 'No Work' : status === 'absent' ? `Absent (${LEAVE_META[leaveType]?.label || leaveType})` : 'Present';
      onSaved({ workerName: wName, date, label: lbl });
    } catch (ex) {
      setErr(ex.message || 'Could not save attendance');
      setSaving(false);
    }
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal modal-wide pa-mark-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="pa-mark-title">
        <div className="pa-mark-head">
          <div>
            <h3 id="pa-mark-title">Admin Mark / Edit Attendance</h3>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: 12.5 }}>
              Admin has full date access (2020 – 2037). Supervisors are limited to the last 7 days.
            </p>
          </div>
          <button type="button" className="pa-inspector-close" onClick={onClose} aria-label="Close">×</button>
        </div>

        <form onSubmit={handleSubmit} className="pa-mark-form">
          {err && <div className="error-msg" style={{ marginBottom: 12 }}>{err}</div>}

          <div className="pa-mark-grid-2">
            <label className="pa-mark-field">
              <span>Employee</span>
              <select
                className="input"
                value={workerId}
                onChange={(e) => handleWorkerOrDateChange(e.target.value, date)}
                required
              >
                {workers.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.id} — {w.name} ({w.worker_type === 'contract' ? 'Contract' : 'Company'})
                  </option>
                ))}
              </select>
            </label>

            <label className="pa-mark-field">
              <span>Date (any date up to 2037)</span>
              <input
                type="date"
                className="input"
                min="2020-01-01"
                max={MAX_CALENDAR_DATE}
                value={date}
                onChange={(e) => e.target.value && handleWorkerOrDateChange(workerId, e.target.value)}
                required
              />
            </label>
          </div>

          <div className="pa-mark-field">
            <span>Status</span>
            <div className="pa-mark-status-row">
              {[
                ['present', 'Present', 'green'],
                ['late', 'Late', 'amber'],
                ['absent', 'Absent / Leave', 'red'],
                ['no_work', 'No Work', 'slate'],
              ].map(([k, lbl, tone]) => (
                <button
                  key={k}
                  type="button"
                  className={`pa-mark-pill tone-${tone}${status === k ? ' active' : ''}`}
                  onClick={() => setStatus(k)}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {(status === 'present' || status === 'late') && (
            <div className="pa-mark-grid-3">
              <label className="pa-mark-field">
                <span>Time In</span>
                <input type="time" className="input" value={timeIn} onChange={(e) => setTimeIn(e.target.value)} />
              </label>
              <label className="pa-mark-field">
                <span>Time Out</span>
                <input type="time" className="input" value={timeOut} onChange={(e) => setTimeOut(e.target.value)} />
              </label>
              <label className="pa-mark-field">
                <span>Shift / OT Type</span>
                <select className="input" value={otType} onChange={(e) => setOtType(e.target.value)}>
                  <option value="">Normal Shift</option>
                  <option value="sunday">Sunday OT</option>
                  <option value="holiday">Holiday OT</option>
                  <option value="weekly_off">Weekly Off OT (Sat)</option>
                </select>
              </label>
            </div>
          )}

          {status === 'absent' && (
            <label className="pa-mark-field">
              <span>Leave Type</span>
              <select className="input" value={leaveType} onChange={(e) => setLeaveType(e.target.value)}>
                {Object.entries(LEAVE_META).map(([k, meta]) => (
                  <option key={k} value={k}>{meta.label}</option>
                ))}
              </select>
            </label>
          )}

          <div className="pa-mark-grid-2">
            <label className="pa-mark-field">
              <span>Site</span>
              <select className="input" value={site} onChange={(e) => setSite(e.target.value)}>
                <option value="">— None / Unassigned —</option>
                {siteOptions.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="pa-mark-field">
              <span>Notes (optional)</span>
              <input
                type="text"
                className="input"
                placeholder="Reason, remarks, or site note…"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
          </div>

          <div className="modal-actions" style={{ marginTop: 18, justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <div>
              {hasExistingMark && (
                <button
                  type="button"
                  className={`pa-clear-mark-btn${confirmClear ? ' armed' : ''}`}
                  onClick={handleClearMark}
                  disabled={saving || deleting}
                  title="Remove this attendance record (set back to Unmarked)"
                >
                  {deleting ? 'Removing…' : confirmClear ? 'Confirm Clear?' : 'Clear Mark'}
                </button>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button type="button" className="btn ghost" onClick={onClose} disabled={saving || deleting}>Cancel</button>
              <button type="submit" className="btn primary" disabled={saving || deleting}>
                {saving ? 'Saving…' : 'Save Attendance'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
