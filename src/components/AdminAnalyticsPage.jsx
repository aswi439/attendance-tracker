import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import { api, todayStr } from '../api.js';
import { computeWorkerGratuity, getDaysInYearMonth, getMonthEndDateIso } from '../utils/payrollCalc.js';
import { generateMonthlyMasterPdf } from '../utils/monthlyReportPdf.js';
import { generateMonthlyMasterExcel } from '../utils/monthlyReportExcel.js';
import { MAX_CALENDAR_DATE, getCalendarYears } from '../utils/uaeHolidays.js';
import { TurnoverBarChart, MultiSeriesChart, DonutShareChart, formatMetricValue } from './AnalyticsCharts.jsx';
import YearSelect from './YearSelect.jsx';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function fmtYmLabel(ym, short = false) {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || '';
  const [y, m] = ym.split('-').map(Number);
  return `${(short ? MONTH_SHORT : MONTH_NAMES)[m - 1] || ym} ${y}`;
}

function fmtShortDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTH_SHORT[m - 1]} ${y}`;
}

function fmtCompactDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTH_SHORT[m - 1]}`;
}

function addDaysIso(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function startOfWeekMon(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  const offset = dow === 0 ? -6 : 1 - dow;
  dt.setUTCDate(dt.getUTCDate() + offset);
  return dt.toISOString().slice(0, 10);
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function daysBetweenInclusive(a, b) {
  if (!a || !b || a > b) return 0;
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1;
}

function computeDelta(curr, prev, { invertGood = false, isPctPoints = false } = {}) {
  const c = Number(curr);
  const p = Number(prev);
  if (!Number.isFinite(c) || !Number.isFinite(p)) return null;
  if (isPctPoints) {
    const diff = round2(c - p);
    if (Math.abs(diff) < 0.05) return { text: '0.0 pts', dir: 'flat', good: true };
    const dir = diff > 0 ? 'up' : 'down';
    return {
      text: `${diff > 0 ? '+' : ''}${diff.toFixed(1)} pts`,
      dir,
      good: invertGood ? diff < 0 : diff > 0,
    };
  }
  if (p === 0 && c === 0) return { text: '0%', dir: 'flat', good: true };
  if (p === 0) return { text: 'New', dir: c > 0 ? 'up' : 'down', good: invertGood ? c < 0 : c > 0 };
  const pct = ((c - p) / Math.abs(p)) * 100;
  if (Math.abs(pct) < 0.05) return { text: '0.0%', dir: 'flat', good: true };
  const dir = pct > 0 ? 'up' : 'down';
  return {
    text: `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`,
    dir,
    good: invertGood ? pct < 0 : pct > 0,
  };
}

const METRIC_FAMILIES = {
  currency: {
    label: 'Money (AED)',
    format: 'currency',
    yLabel: 'AED',
    metrics: [
      { key: 'invoiceAmount', label: 'Invoice Amount', color: '#0EA5E9' },
      { key: 'totalExpense', label: 'Total Expense', color: '#8B5CF6' },
      { key: 'balance', label: 'Balance (P&L)', color: '#10B981', negColor: '#EF4444' },
      { key: 'companySalary', label: 'Company Salary', color: '#3B82F6' },
      { key: 'extSalary', label: 'Ext. Manpower', color: '#06B6D4' },
      { key: 'dutyWage', label: 'Duty Pay', color: '#60A5FA' },
      { key: 'overtimeWage', label: 'OT Pay', color: '#F59E0B' },
      { key: 'lunchAllow', label: 'Lunch Allow', color: '#14B8A6' },
      { key: 'otherExpense', label: 'Other Expense (OH)', color: '#A855F7' },
      { key: 'sponsorExpense', label: 'Sponsor Expense', color: '#EC4899' },
    ],
  },
  attendance: {
    label: 'Attendance (Count)',
    format: 'number',
    yLabel: 'Marks',
    metrics: [
      { key: 'present', label: 'Present', color: '#10B981' },
      { key: 'onTime', label: 'On-Time', color: '#22C55E' },
      { key: 'late', label: 'Late', color: '#F59E0B' },
      { key: 'absent', label: 'Absent', color: '#EF4444' },
      { key: 'noWork', label: 'No Work', color: '#64748B' },
    ],
  },
  rate: {
    label: 'Rates (%)',
    format: 'percent',
    yLabel: '%',
    metrics: [
      { key: 'attendancePct', label: 'Attendance %', color: '#10B981' },
      { key: 'profitPct', label: 'Profit %', color: '#0EA5E9', negColor: '#EF4444' },
      { key: 'lateRatePct', label: 'Late Rate %', color: '#F59E0B' },
    ],
  },
  hours: {
    label: 'Hours (hrs)',
    format: 'hours',
    yLabel: 'Hours',
    metrics: [
      { key: 'dutyHours', label: 'Duty Hours', color: '#3B82F6' },
      { key: 'overtimeHours', label: 'OT Hours', color: '#F59E0B' },
      { key: 'totalHours', label: 'Total Hours', color: '#06B6D4' },
    ],
  },
  leaves: {
    label: 'Leaves (days)',
    format: 'days',
    yLabel: 'Days',
    metrics: [
      { key: 'annual', label: 'Annual', color: '#0EA5E9' },
      { key: 'ml', label: 'Medical (ML)', color: '#EF4444' },
      { key: 'emergency', label: 'Emergency', color: '#F59E0B' },
      { key: 'workRelated', label: 'Work Related', color: '#8B5CF6' },
      { key: 'casual', label: 'Casual', color: '#14B8A6' },
      { key: 'unpaid', label: 'Unpaid', color: '#EC4899' },
      { key: 'unspecified', label: 'Unspecified', color: '#64748B' },
    ],
  },
};

const PRESETS = [
  {
    id: 'turnover',
    label: 'Turnover & P&L',
    family: 'currency',
    chartType: 'bar',
    groupBy: 'site',
    metrics: ['invoiceAmount', 'totalExpense', 'balance'],
  },
  {
    id: 'payroll',
    label: 'Money & Payroll',
    family: 'currency',
    chartType: 'stacked',
    groupBy: 'time',
    metrics: ['companySalary', 'extSalary', 'otherExpense', 'sponsorExpense'],
  },
  {
    id: 'attendance',
    label: 'Attendance & P/A',
    family: 'attendance',
    chartType: 'stacked',
    groupBy: 'time',
    metrics: ['onTime', 'late', 'absent', 'noWork'],
  },
  {
    id: 'attRate',
    label: 'Attendance %',
    family: 'rate',
    chartType: 'area',
    groupBy: 'time',
    metrics: ['attendancePct'],
  },
  {
    id: 'hours',
    label: 'Hours & Overtime',
    family: 'hours',
    chartType: 'stacked',
    groupBy: 'time',
    metrics: ['dutyHours', 'overtimeHours'],
  },
  {
    id: 'leaves',
    label: 'Leaves Breakdown',
    family: 'leaves',
    chartType: 'stacked',
    groupBy: 'worker',
    metrics: ['annual', 'ml', 'emergency', 'workRelated', 'casual', 'unpaid', 'unspecified'],
  },
  {
    id: 'siteRank',
    label: 'Site / Worker Rank',
    family: 'currency',
    chartType: 'bar',
    groupBy: 'worker',
    metrics: ['dutyWage', 'overtimeWage', 'lunchAllow', 'otherExpense'],
  },
];

async function loadPdfTools() {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  return { jsPDF, autoTable };
}

async function loadXlsx() {
  return import('xlsx');
}

function DeltaPill({ delta, suffix = 'vs prev' }) {
  if (!delta) return null;
  const arrow = delta.dir === 'up' ? '▲' : delta.dir === 'down' ? '▼' : '•';
  const cls = delta.dir === 'flat' ? 'is-flat' : delta.good ? 'is-good' : 'is-bad';
  return (
    <span className={`an-delta-pill ${cls}`} title={`${delta.text} ${suffix}`}>
      {arrow} {delta.text}
    </span>
  );
}

export default function AdminAnalyticsPage({ yearsList = [], initialYear, initialMonth }) {
  const today = todayStr();
  const initY = String(initialYear || today.slice(0, 4));
  const initM = initialMonth ? pad2(initialMonth) : today.slice(5, 7);

  // Period mode & values
  const [periodMode, setPeriodMode] = useState('month'); // 'day' | 'week' | 'month' | 'year' | 'custom'
  const [anchorDate, setAnchorDate] = useState(today);
  const [selYear, setSelYear] = useState(initY);
  const [selMonth, setSelMonth] = useState(initM);
  const [customStart, setCustomStart] = useState(`${initY}-${initM}-01`);
  const [customEnd, setCustomEnd] = useState(getMonthEndDateIso(initY, initM));

  // Cross-filters
  const [staffFilter, setStaffFilter] = useState('all'); // 'all' | 'company' | 'contract'
  const [siteFilter, setSiteFilter] = useState('ALL');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [workerFilter, setWorkerFilter] = useState('ALL');

  // Explorer state
  const [activePreset, setActivePreset] = useState('payroll');
  const [metricFamily, setMetricFamily] = useState('currency');
  const [selectedMetrics, setSelectedMetrics] = useState(['companySalary', 'extSalary', 'otherExpense', 'sponsorExpense']);
  const [groupBy, setGroupBy] = useState('time'); // 'time' | 'day' | 'week' | 'month' | 'site' | 'worker' | 'department' | 'staffType'
  const [chartType, setChartType] = useState('stacked'); // 'bar' | 'stacked' | 'line' | 'area'
  const [sortMode, setSortMode] = useState('desc'); // 'desc' | 'asc' | 'name'

  // Data state
  const cacheRef = useRef(new Map());
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  // Editable per-site statement draft (for single-month view)
  const [draftSites, setDraftSites] = useState({});
  const [dirtySites, setDirtySites] = useState(false);
  const [savingStmt, setSavingStmt] = useState(false);
  const [stmtMsg, setStmtMsg] = useState('');
  const [stmtErr, setStmtErr] = useState('');
  const [masterPdfBusy, setMasterPdfBusy] = useState(false);
  const [masterXlsxBusy, setMasterXlsxBusy] = useState(false);

  const handleMasterPdf = async () => {
    if (masterPdfBusy) return;
    const targetYm = isFullSingleMonth ? activeYm : (startDate || today).slice(0, 7);
    const [y, m] = targetYm.split('-');
    if (!y || !m) return;
    setMasterPdfBusy(true);
    setStmtErr('');
    try {
      await generateMonthlyMasterPdf({ year: y, month: m });
    } catch (ex) {
      setStmtErr(ex?.message || 'Could not generate Monthly PDF');
    } finally {
      setMasterPdfBusy(false);
    }
  };

  const handleMasterExcel = async () => {
    if (masterXlsxBusy) return;
    setMasterXlsxBusy(true);
    setStmtErr('');
    try {
      await generateMonthlyMasterExcel({
        year: (startDate || today).slice(0, 4),
        startDate,
        endDate,
        label: periodLabel,
      });
    } catch (ex) {
      setStmtErr(ex?.message || 'Could not generate Master Excel');
    } finally {
      setMasterXlsxBusy(false);
    }
  };

  // Sync if user picks another month/year from outside? Keep local control responsive after mount.
  const { startDate, endDate, periodLabel, isFullSingleMonth, activeYm } = useMemo(() => {
    if (periodMode === 'day') {
      const d = anchorDate || today;
      return {
        startDate: d,
        endDate: d,
        periodLabel: fmtShortDate(d),
        isFullSingleMonth: false,
        activeYm: d.slice(0, 7),
      };
    }
    if (periodMode === 'week') {
      const s = startOfWeekMon(anchorDate || today);
      const e = addDaysIso(s, 6);
      return {
        startDate: s,
        endDate: e,
        periodLabel: `${fmtCompactDate(s)} – ${fmtShortDate(e)}`,
        isFullSingleMonth: false,
        activeYm: s.slice(0, 7),
      };
    }
    if (periodMode === 'year') {
      const y = String(selYear || today.slice(0, 4));
      return {
        startDate: `${y}-01-01`,
        endDate: `${y}-12-31`,
        periodLabel: `Year ${y}`,
        isFullSingleMonth: false,
        activeYm: null,
      };
    }
    if (periodMode === 'custom') {
      let s = customStart || `${initY}-${initM}-01`;
      let e = customEnd || s;
      if (s > e) [s, e] = [e, s];
      const ymS = s.slice(0, 7);
      const ymE = e.slice(0, 7);
      const fullMo = ymS === ymE && s.endsWith('-01') && e === getMonthEndDateIso(ymS.slice(0, 4), ymS.slice(5, 7));
      return {
        startDate: s,
        endDate: e,
        periodLabel: `${fmtShortDate(s)} – ${fmtShortDate(e)}`,
        isFullSingleMonth: fullMo,
        activeYm: fullMo ? ymS : null,
      };
    }
    // month mode
    const y = String(selYear || initY);
    const m = pad2(selMonth || initM);
    const s = `${y}-${m}-01`;
    const e = getMonthEndDateIso(y, m);
    return {
      startDate: s,
      endDate: e,
      periodLabel: `${MONTH_NAMES[Number(m) - 1] || m} ${y}`,
      isFullSingleMonth: true,
      activeYm: `${y}-${m}`,
    };
  }, [periodMode, anchorDate, selYear, selMonth, customStart, customEnd, today, initY, initM]);

  const fetchAnalytics = useCallback((s, e, bypassCache = false) => {
    const key = `${s}:${e}`;
    if (!bypassCache && cacheRef.current.has(key)) {
      setPayload(cacheRef.current.get(key));
      setLoading(false);
      setErr('');
    } else {
      setLoading(true);
    }
    api.analytics(s, e, today)
      .then((res) => {
        cacheRef.current.set(key, res);
        setPayload(res);
        setErr('');
        setLoading(false);
      })
      .catch((ex) => {
        setErr(ex.message || 'Could not load analytics data');
        setLoading(false);
      });
  }, [today]);

  useEffect(() => {
    let alive = true;
    const key = `${startDate}:${endDate}`;
    if (cacheRef.current.has(key)) {
      setPayload(cacheRef.current.get(key));
      setLoading(false);
      setErr('');
    } else {
      setLoading(true);
    }
    api.analytics(startDate, endDate, today)
      .then((res) => {
        if (!alive) return;
        cacheRef.current.set(key, res);
        setPayload(res);
        setErr('');
        setLoading(false);
      })
      .catch((ex) => {
        if (!alive) return;
        setErr(ex.message || 'Could not load analytics data');
        setLoading(false);
      });
    return () => { alive = false; };
  }, [startDate, endDate, today]);

  const stepPeriod = (dir) => {
    if (periodMode === 'day') {
      setAnchorDate((d) => addDaysIso(d || today, dir));
      return;
    }
    if (periodMode === 'week') {
      setAnchorDate((d) => addDaysIso(d || today, dir * 7));
      return;
    }
    if (periodMode === 'year') {
      setSelYear((y) => String((Number(y) || Number(today.slice(0, 4))) + dir));
      return;
    }
    if (periodMode === 'custom') {
      const span = Math.max(1, daysBetweenInclusive(startDate, endDate));
      setCustomStart(addDaysIso(startDate, dir * span));
      setCustomEnd(addDaysIso(endDate, dir * span));
      return;
    }
    let y = Number(selYear);
    let m = Number(selMonth) + dir;
    if (m < 1) { m = 12; y -= 1; }
    if (m > 12) { m = 1; y += 1; }
    setSelYear(String(y));
    setSelMonth(pad2(m));
  };

  const jumpToMonth = (ym) => {
    if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return;
    setPeriodMode('month');
    setSelYear(ym.slice(0, 4));
    setSelMonth(ym.slice(5, 7));
  };

  const workerMap = useMemo(() => {
    const map = {};
    for (const w of payload?.workers || []) map[w.id] = w;
    return map;
  }, [payload]);

  const departmentsList = useMemo(() => {
    const set = new Set();
    for (const w of payload?.workers || []) {
      if (w.department) set.add(w.department);
    }
    return [...set].sort();
  }, [payload]);

  const sitesList = useMemo(() => {
    const set = new Set(payload?.sites || []);
    for (const r of payload?.records || []) {
      if (r.site) set.add(r.site);
    }
    return [...set].sort();
  }, [payload]);

  const selectableWorkers = useMemo(() => {
    return (payload?.workers || []).filter((w) => {
      if (staffFilter !== 'all' && w.worker_type !== staffFilter) return false;
      if (deptFilter !== 'ALL' && w.department !== deptFilter) return false;
      return true;
    });
  }, [payload, staffFilter, deptFilter]);

  useEffect(() => {
    if (workerFilter !== 'ALL' && !selectableWorkers.some((w) => w.id === workerFilter)) {
      setWorkerFilter('ALL');
    }
  }, [selectableWorkers, workerFilter]);

  const filteredRecords = useMemo(() => {
    return (payload?.records || []).filter((r) => {
      const w = workerMap[r.w];
      if (!w) return false;
      if (staffFilter !== 'all' && w.worker_type !== staffFilter) return false;
      if (deptFilter !== 'ALL' && w.department !== deptFilter) return false;
      if (workerFilter !== 'ALL' && r.w !== workerFilter) return false;
      if (siteFilter !== 'ALL' && r.site !== siteFilter) return false;
      return true;
    });
  }, [payload, workerMap, staffFilter, deptFilter, workerFilter, siteFilter]);

  // Sites that have data in the selected period (plus any explicitly saved sites in single-month view)
  const statementSiteNames = useMemo(() => {
    const names = new Set();
    for (const r of filteredRecords) {
      if (r.site) names.add(r.site);
    }
    if (isFullSingleMonth && activeYm && payload?.incomeExpenseByMonth?.[activeYm]?.sites) {
      for (const sName of Object.keys(payload.incomeExpenseByMonth[activeYm].sites)) {
        if (siteFilter === 'ALL' || siteFilter === sName) names.add(sName);
      }
    }
    return [...names].sort();
  }, [filteredRecords, isFullSingleMonth, activeYm, payload, siteFilter]);

  // Hydrate editable draft invoice/sponsor values whenever the period or server data changes
  useEffect(() => {
    if (!payload) return;
    setStmtMsg('');
    setStmtErr('');
    setDirtySites(false);
    if (!isFullSingleMonth || !activeYm) {
      setDraftSites({});
      return;
    }
    const saved = payload.incomeExpenseByMonth?.[activeYm] || { invoice_amount: 0, sponsor_expense: 0, sites: {} };
    const savedSites = saved.sites || {};
    const activeNames = [...new Set([
      ...(payload.records || []).map((r) => r.site).filter(Boolean),
      ...Object.keys(savedSites),
    ])].sort();

    const nextDraft = {};
    const hasPerSiteKeys = Object.keys(savedSites).length > 0;
    for (const sName of activeNames) {
      if (savedSites[sName]) {
        nextDraft[sName] = {
          invoice_amount: String(savedSites[sName].invoice_amount ?? 0),
          sponsor_expense: String(savedSites[sName].sponsor_expense ?? 0),
        };
      } else if (!hasPerSiteKeys && activeNames.length === 1) {
        // Backward compatibility with legacy single-site records (e.g. live Nov 2026: 78217 / 10)
        nextDraft[sName] = {
          invoice_amount: String(saved.invoice_amount ?? 0),
          sponsor_expense: String(saved.sponsor_expense ?? 0),
        };
      } else {
        nextDraft[sName] = { invoice_amount: '0', sponsor_expense: '0' };
      }
    }
    setDraftSites(nextDraft);
  }, [payload, isFullSingleMonth, activeYm]);

  // Helper: allocate saved invoice & sponsor across sites for arbitrary date ranges (Day/Week/Month/Year/Custom)
  const proratedSiteMoney = useMemo(() => {
    const map = {};
    const ieByMonth = payload?.incomeExpenseByMonth || {};
    const addMoney = (siteName, inv, spon) => {
      if (!map[siteName]) map[siteName] = { invoiceAmount: 0, sponsorExpense: 0 };
      map[siteName].invoiceAmount += inv;
      map[siteName].sponsorExpense += spon;
    };

    if (isFullSingleMonth && activeYm) {
      for (const sName of statementSiteNames) {
        const d = draftSites[sName];
        addMoney(sName, Math.max(0, Number(d?.invoice_amount) || 0), Math.max(0, Number(d?.sponsor_expense) || 0));
      }
      return map;
    }

    // Group active records by month -> site to allocate legacy top-level invoice/sponsor proportionally if per-site map absent
    const monthSiteTotals = {};
    for (const r of payload?.records || []) {
      const ym = r.d.slice(0, 7);
      if (!monthSiteTotals[ym]) monthSiteTotals[ym] = {};
      if (!monthSiteTotals[ym][r.site]) monthSiteTotals[ym][r.site] = 0;
      const w = workerMap[r.w];
      const cost = w?.worker_type === 'contract' ? (r.dw + r.ow) : (r.dw + r.ow + r.la + r.oe);
      monthSiteTotals[ym][r.site] += cost;
    }

    const activeMonths = payload?.activeMonths || [];
    for (const ym of activeMonths) {
      const ie = ieByMonth[ym];
      if (!ie) continue;
      const [y, m] = ym.split('-').map(Number);
      const moStart = `${ym}-01`;
      const moEnd = getMonthEndDateIso(y, m);
      const ovS = startDate > moStart ? startDate : moStart;
      const ovE = endDate < moEnd ? endDate : moEnd;
      if (ovS > ovE) continue;
      const ratio = daysBetweenInclusive(ovS, ovE) / getDaysInYearMonth(y, m);

      const savedSites = ie.sites || {};
      const savedSiteKeys = Object.keys(savedSites);
      if (savedSiteKeys.length > 0) {
        for (const sName of savedSiteKeys) {
          if (siteFilter !== 'ALL' && sName !== siteFilter) continue;
          addMoney(
            sName,
            (Number(savedSites[sName]?.invoice_amount) || 0) * ratio,
            (Number(savedSites[sName]?.sponsor_expense) || 0) * ratio
          );
        }
      } else if ((ie.invoice_amount || 0) > 0 || (ie.sponsor_expense || 0) > 0) {
        const sitesInMo = Object.entries(monthSiteTotals[ym] || {});
        if (sitesInMo.length === 1) {
          const onlySite = sitesInMo[0][0];
          if (siteFilter === 'ALL' || siteFilter === onlySite) {
            addMoney(onlySite, ie.invoice_amount * ratio, ie.sponsor_expense * ratio);
          }
        } else if (sitesInMo.length > 1) {
          const sumCost = sitesInMo.reduce((s, [, v]) => s + v, 0);
          for (const [sName, c] of sitesInMo) {
            if (siteFilter !== 'ALL' && sName !== siteFilter) continue;
            const share = sumCost > 0 ? c / sumCost : 1 / sitesInMo.length;
            addMoney(sName, ie.invoice_amount * ratio * share, ie.sponsor_expense * ratio * share);
          }
        } else if (siteFilter === 'ALL') {
          addMoney('Unassigned Site', ie.invoice_amount * ratio, ie.sponsor_expense * ratio);
        }
      }
    }
    return map;
  }, [payload, isFullSingleMonth, activeYm, draftSites, statementSiteNames, startDate, endDate, workerMap, siteFilter]);

  // Allocate per-worker effective monthly housing expense (override ?? worker default)
  // AND monthly UAE Labor Law gratuity accrual prorated across overlapping days in [startDate, endDate]
  // and split across attended sites into Other Expense / Overhead.
  const housingAllocations = useMemo(() => {
    const bySite = {};
    const byMonth = {};
    const byWorker = {};
    const byDept = {};
    const byStaffType = {};
    const byDay = {};
    let total = 0;
    let housingTotal = 0;
    let gratuityTotal = 0;

    const workersList = payload?.workers || [];
    const activeMonths = payload?.activeMonths || [];
    const overridesByMonth = payload?.housingOverridesByMonth || {};
    if (!workersList.length || !activeMonths.length) {
      return { bySite, byMonth, byWorker, byDept, byStaffType, byDay, total: 0, housingTotal: 0, gratuityTotal: 0 };
    }

    // Index each worker's attended sites per month so overhead add-ons distribute proportionally to site shifts
    const workerMonthSites = {};
    const workerMonthAllSites = {};
    for (const r of payload?.records || []) {
      const ym = r.d.slice(0, 7);
      const sName = r.site || 'Unassigned Site';
      const wKey = `${r.w}:${ym}`;
      if (!workerMonthAllSites[wKey]) workerMonthAllSites[wKey] = {};
      workerMonthAllSites[wKey][sName] = (workerMonthAllSites[wKey][sName] || 0) + 1;
      if (r.d >= startDate && r.d <= endDate) {
        if (!workerMonthSites[wKey]) workerMonthSites[wKey] = {};
        workerMonthSites[wKey][sName] = (workerMonthSites[wKey][sName] || 0) + 1;
      }
    }

    for (const ym of activeMonths) {
      const [y, m] = ym.split('-').map(Number);
      const moStart = `${ym}-01`;
      const moEnd = getMonthEndDateIso(y, m);
      const ovS = startDate > moStart ? startDate : moStart;
      const ovE = endDate < moEnd ? endDate : moEnd;
      if (ovS > ovE) continue;
      const ovDays = daysBetweenInclusive(ovS, ovE);
      const dim = getDaysInYearMonth(y, m);
      const ratio = dim > 0 ? ovDays / dim : 0;
      if (ratio <= 0) continue;

      const moOverrides = overridesByMonth[ym] || {};

      for (const w of workersList) {
        const isContract = w.worker_type === 'contract';
        if (staffFilter === 'company' && isContract) continue;
        if (staffFilter === 'contract' && !isContract) continue;
        if (deptFilter !== 'ALL' && (w.department || 'General') !== deptFilter) continue;
        if (workerFilter !== 'ALL' && w.id !== workerFilter) continue;

        const ovVal = moOverrides[w.id];
        const monthlyHousing = ovVal != null && ovVal !== '' && Number.isFinite(Number(ovVal))
          ? Math.max(0, Number(ovVal))
          : Math.max(0, Number(w.housing_expense) || 0);
        const monthlyGratuity = computeWorkerGratuity(w, moEnd).monthlyAccrual;
        if (monthlyHousing <= 0 && monthlyGratuity <= 0) continue;

        const housingAmt = monthlyHousing * ratio;
        const gratuityAmt = monthlyGratuity * ratio;
        const amt = housingAmt + gratuityAmt;
        const wKey = `${w.id}:${ym}`;
        const siteCounts = workerMonthSites[wKey] || workerMonthAllSites[wKey] || null;
        const siteEntries = siteCounts ? Object.entries(siteCounts) : [['Unassigned Site', 1]];
        const sumVisits = siteEntries.reduce((s, [, c]) => s + c, 0) || 1;

        for (const [sName, cnt] of siteEntries) {
          if (siteFilter !== 'ALL' && sName !== siteFilter) continue;
          const weight = cnt / sumVisits;
          const share = amt * weight;
          bySite[sName] = (bySite[sName] || 0) + share;
          byMonth[ym] = (byMonth[ym] || 0) + share;
          byWorker[w.id] = (byWorker[w.id] || 0) + share;
          const dep = w.department || 'General';
          byDept[dep] = (byDept[dep] || 0) + share;
          const stKey = isContract ? 'Ext. Manpower' : 'Company Staff';
          byStaffType[stKey] = (byStaffType[stKey] || 0) + share;
          total += share;
          housingTotal += housingAmt * weight;
          gratuityTotal += gratuityAmt * weight;

          if (ovDays > 0) {
            const perDay = share / ovDays;
            for (const d of payload?.dates || []) {
              if (d >= ovS && d <= ovE) {
                byDay[d] = (byDay[d] || 0) + perDay;
              }
            }
          }
        }
      }
    }

    return {
      bySite,
      byMonth,
      byWorker,
      byDept,
      byStaffType,
      byDay,
      total,
      housingTotal: round2(housingTotal),
      gratuityTotal: round2(gratuityTotal),
    };
  }, [payload, startDate, endDate, staffFilter, deptFilter, workerFilter, siteFilter]);

  // Monthly Income & Expense Statement rows (per site) + Grand Total
  const statementData = useMemo(() => {
    const bySite = {};
    const ensure = (sName) => {
      if (!bySite[sName]) {
        bySite[sName] = {
          site: sName,
          extHours: 0,
          dutyHours: 0,
          overtimeHours: 0,
          dutyWage: 0,
          overtimeWage: 0,
          lunchAllow: 0,
          extSalary: 0,
          companySalary: 0,
          otherExpense: 0,
          sponsorExpense: 0,
          totalExpense: 0,
          invoiceAmount: 0,
          balance: 0,
          profitPct: 0,
        };
      }
      return bySite[sName];
    };

    for (const sName of statementSiteNames) ensure(sName);
    for (const sName of Object.keys(proratedSiteMoney)) {
      if (siteFilter === 'ALL' || siteFilter === sName) ensure(sName);
    }

    for (const r of filteredRecords) {
      const w = workerMap[r.w];
      if (!w) continue;
      const row = ensure(r.site);
      const isExt = w.worker_type === 'contract';
      if (isExt) {
        row.extHours += r.dy + r.ot;
        row.extSalary += r.dw + r.ow;
      } else {
        row.dutyHours += r.dy;
        row.overtimeHours += r.ot;
        row.dutyWage += r.dw;
        row.overtimeWage += r.ow;
        row.lunchAllow += r.la;
        row.companySalary += r.dw + r.ow + r.la;
      }
      row.otherExpense += r.oe;
    }

    for (const [sName, hAmt] of Object.entries(housingAllocations.bySite)) {
      if (hAmt > 0) {
        ensure(sName).otherExpense += hAmt;
      }
    }

    const rows = Object.values(bySite)
      .sort((a, b) => a.site.localeCompare(b.site))
      .map((row) => {
        const pm = proratedSiteMoney[row.site] || { invoiceAmount: 0, sponsorExpense: 0 };
        const extSalary = round2(row.extSalary);
        const companySalary = round2(row.companySalary);
        const otherExpense = round2(row.otherExpense);
        const sponsorExpense = round2(pm.sponsorExpense);
        const invoiceAmount = round2(pm.invoiceAmount);
        const totalExpense = round2(extSalary + companySalary + otherExpense + sponsorExpense);
        const balance = round2(invoiceAmount - totalExpense);
        const profitPct = invoiceAmount > 0 ? round2((balance / invoiceAmount) * 100) : 0;
        return {
          ...row,
          extHours: round2(row.extHours),
          dutyHours: round2(row.dutyHours),
          overtimeHours: round2(row.overtimeHours),
          dutyWage: round2(row.dutyWage),
          overtimeWage: round2(row.overtimeWage),
          lunchAllow: round2(row.lunchAllow),
          extSalary,
          companySalary,
          otherExpense,
          sponsorExpense,
          totalExpense,
          invoiceAmount,
          balance,
          profitPct,
        };
      });

    const gt = rows.reduce(
      (acc, r) => {
        acc.extHours += r.extHours;
        acc.dutyHours += r.dutyHours;
        acc.overtimeHours += r.overtimeHours;
        acc.extSalary += r.extSalary;
        acc.companySalary += r.companySalary;
        acc.otherExpense += r.otherExpense;
        acc.sponsorExpense += r.sponsorExpense;
        acc.totalExpense += r.totalExpense;
        acc.invoiceAmount += r.invoiceAmount;
        return acc;
      },
      {
        site: 'Grand Total',
        extHours: 0,
        dutyHours: 0,
        overtimeHours: 0,
        extSalary: 0,
        companySalary: 0,
        otherExpense: 0,
        sponsorExpense: 0,
        totalExpense: 0,
        invoiceAmount: 0,
        balance: 0,
        profitPct: 0,
      }
    );
    gt.extSalary = round2(gt.extSalary);
    gt.companySalary = round2(gt.companySalary);
    gt.otherExpense = round2(gt.otherExpense);
    gt.sponsorExpense = round2(gt.sponsorExpense);
    gt.totalExpense = round2(gt.totalExpense);
    gt.invoiceAmount = round2(gt.invoiceAmount);
    gt.balance = round2(gt.invoiceAmount - gt.totalExpense);
    gt.profitPct = gt.invoiceAmount > 0 ? round2((gt.balance / gt.invoiceAmount) * 100) : 0;

    return { rows, grandTotal: gt };
  }, [filteredRecords, workerMap, statementSiteNames, proratedSiteMoney, siteFilter, housingAllocations]);

  // Overall KPI totals for filtered records + leaves + status breakdown
  const totals = useMemo(() => {
    const t = {
      present: 0,
      onTime: 0,
      late: 0,
      absent: 0,
      noWork: 0,
      dutyHours: 0,
      overtimeHours: 0,
      dutyWage: 0,
      overtimeWage: 0,
      lunchAllow: 0,
      extSalary: 0,
      companySalary: 0,
      otherExpense: 0,
      annual: 0,
      ml: 0,
      emergency: 0,
      workRelated: 0,
      casual: 0,
      unpaid: 0,
      unspecified: 0,
    };
    for (const r of filteredRecords) {
      const w = workerMap[r.w];
      if (!w) continue;
      if (r.s === 'present') {
        t.present++;
        if (r.l) t.late++;
        else t.onTime++;
      } else if (r.s === 'no_work') {
        t.noWork++;
      } else {
        t.absent++;
        const lt = r.lt || 'unspecified';
        if (lt === 'work_related') t.workRelated++;
        else if (lt in t) t[lt]++;
        else t.unspecified++;
      }
      t.dutyHours += r.dy;
      t.overtimeHours += r.ot;
      t.dutyWage += r.dw;
      t.overtimeWage += r.ow;
      t.lunchAllow += r.la;
      t.otherExpense += r.oe;
      if (w.worker_type === 'contract') t.extSalary += r.dw + r.ow;
      else t.companySalary += r.dw + r.ow + r.la;
    }
    if (housingAllocations.total > 0) {
      t.otherExpense += housingAllocations.total;
    }
    const gt = statementData.grandTotal;
    const totalMarks = t.present + t.absent;
    return {
      ...t,
      dutyHours: round2(t.dutyHours),
      overtimeHours: round2(t.overtimeHours),
      totalHours: round2(t.dutyHours + t.overtimeHours),
      dutyWage: round2(t.dutyWage),
      overtimeWage: round2(t.overtimeWage),
      lunchAllow: round2(t.lunchAllow),
      extSalary: round2(t.extSalary),
      companySalary: round2(t.companySalary),
      otherExpense: round2(t.otherExpense),
      sponsorExpense: gt.sponsorExpense,
      invoiceAmount: gt.invoiceAmount,
      totalExpense: gt.totalExpense,
      balance: gt.balance,
      profitPct: gt.profitPct,
      attendancePct: totalMarks > 0 ? round2((t.present / totalMarks) * 100) : null,
      lateRatePct: t.present > 0 ? round2((t.late / t.present) * 100) : 0,
    };
  }, [filteredRecords, workerMap, statementData, housingAllocations]);

  const isUnfiltered = staffFilter === 'all' && siteFilter === 'ALL' && deptFilter === 'ALL' && workerFilter === 'ALL';
  const prevS = isUnfiltered ? payload?.prevSummary : null;

  // Build Explorer Chart Buckets for ANY Group By combination!
  const explorerData = useMemo(() => {
    const spanDays = daysBetweenInclusive(startDate, endDate);
    let effectiveGroup = groupBy;
    if (groupBy === 'time') {
      if (spanDays <= 35) effectiveGroup = 'day';
      else if (spanDays <= 120) effectiveGroup = 'week';
      else effectiveGroup = 'month';
    }

    const buckets = new Map();
    const ensure = (key, label, fullLabel) => {
      if (!buckets.has(key)) {
        buckets.set(key, {
          key,
          label,
          fullLabel: fullLabel || label,
          present: 0,
          onTime: 0,
          late: 0,
          absent: 0,
          noWork: 0,
          dutyHours: 0,
          overtimeHours: 0,
          dutyWage: 0,
          overtimeWage: 0,
          lunchAllow: 0,
          extSalary: 0,
          companySalary: 0,
          otherExpense: 0,
          sponsorExpense: 0,
          invoiceAmount: 0,
          annual: 0,
          ml: 0,
          emergency: 0,
          workRelated: 0,
          casual: 0,
          unpaid: 0,
          unspecified: 0,
        });
      }
      return buckets.get(key);
    };

    // Pre-seed continuous time buckets for Day / Month so trend lines don't skip empty dates
    if (effectiveGroup === 'day' && spanDays <= 40 && payload?.dates?.length) {
      for (const d of payload.dates) {
        ensure(d, fmtCompactDate(d), fmtShortDate(d));
      }
    } else if (effectiveGroup === 'month' && payload?.activeMonths?.length) {
      for (const ym of payload.activeMonths) {
        ensure(ym, fmtYmLabel(ym, true), fmtYmLabel(ym, false));
      }
    }

    for (const r of filteredRecords) {
      const w = workerMap[r.w];
      if (!w) continue;
      let key;
      let label;
      let fullLabel;
      if (effectiveGroup === 'day') {
        key = r.d;
        label = fmtCompactDate(r.d);
        fullLabel = fmtShortDate(r.d);
      } else if (effectiveGroup === 'week') {
        const ws = startOfWeekMon(r.d);
        const we = addDaysIso(ws, 6);
        key = ws;
        label = `Wk ${fmtCompactDate(ws)}`;
        fullLabel = `${fmtCompactDate(ws)} – ${fmtShortDate(we)}`;
      } else if (effectiveGroup === 'month') {
        const ym = r.d.slice(0, 7);
        key = ym;
        label = fmtYmLabel(ym, true);
        fullLabel = fmtYmLabel(ym, false);
      } else if (effectiveGroup === 'site') {
        key = r.site;
        label = r.site;
        fullLabel = r.site;
      } else if (effectiveGroup === 'worker') {
        key = w.id;
        label = w.name.split(' ')[0];
        fullLabel = `${w.name} (${w.id})`;
      } else if (effectiveGroup === 'department') {
        key = w.department || 'General';
        label = key;
        fullLabel = key;
      } else {
        key = w.worker_type === 'contract' ? 'Ext. Manpower' : 'Company Staff';
        label = key;
        fullLabel = key;
      }

      const b = ensure(key, label, fullLabel);
      if (r.s === 'present') {
        b.present++;
        if (r.l) b.late++;
        else b.onTime++;
      } else if (r.s === 'no_work') {
        b.noWork++;
      } else {
        b.absent++;
        const lt = r.lt || 'unspecified';
        if (lt === 'work_related') b.workRelated++;
        else if (lt in b) b[lt]++;
        else b.unspecified++;
      }
      b.dutyHours += r.dy;
      b.overtimeHours += r.ot;
      b.dutyWage += r.dw;
      b.overtimeWage += r.ow;
      b.lunchAllow += r.la;
      b.otherExpense += r.oe;
      if (w.worker_type === 'contract') b.extSalary += r.dw + r.ow;
      else b.companySalary += r.dw + r.ow + r.la;
    }

    // Attach invoice & sponsor for Site or Time groupings (month/week/day)
    if (effectiveGroup === 'site') {
      for (const row of statementData.rows) {
        const b = ensure(row.site, row.site, row.site);
        b.invoiceAmount = row.invoiceAmount;
        b.sponsorExpense = row.sponsorExpense;
      }
    } else if (effectiveGroup === 'month') {
      const ieByMonth = payload?.incomeExpenseByMonth || {};
      for (const ym of payload?.activeMonths || []) {
        const b = ensure(ym, fmtYmLabel(ym, true), fmtYmLabel(ym, false));
        const ie = ieByMonth[ym];
        if (!ie) continue;
        const [y, m] = ym.split('-').map(Number);
        const moStart = `${ym}-01`;
        const moEnd = getMonthEndDateIso(y, m);
        const ovS = startDate > moStart ? startDate : moStart;
        const ovE = endDate < moEnd ? endDate : moEnd;
        const ratio = ovS <= ovE ? daysBetweenInclusive(ovS, ovE) / getDaysInYearMonth(y, m) : 0;
        const sMap = ie.sites || {};
        if (siteFilter !== 'ALL' && sMap[siteFilter]) {
          b.invoiceAmount += (sMap[siteFilter].invoice_amount || 0) * ratio;
          b.sponsorExpense += (sMap[siteFilter].sponsor_expense || 0) * ratio;
        } else if (isFullSingleMonth && activeYm === ym) {
          b.invoiceAmount = statementData.grandTotal.invoiceAmount;
          b.sponsorExpense = statementData.grandTotal.sponsorExpense;
        } else {
          b.invoiceAmount += (ie.invoice_amount || 0) * ratio;
          b.sponsorExpense += (ie.sponsor_expense || 0) * ratio;
        }
      }
    } else if (effectiveGroup === 'day' || effectiveGroup === 'week') {
      // Distribute monthly invoice/sponsor smoothly per day so P&L trend curves are readable
      const ieByMonth = payload?.incomeExpenseByMonth || {};
      const monthDayTotals = {};
      for (const d of payload?.dates || []) {
        const ym = d.slice(0, 7);
        const ie = ieByMonth[ym];
        if (!ie) continue;
        const [y, m] = ym.split('-').map(Number);
        const dim = getDaysInYearMonth(y, m);
        const sMap = ie.sites || {};
        let mInv = ie.invoice_amount || 0;
        let mSpon = ie.sponsor_expense || 0;
        if (siteFilter !== 'ALL' && sMap[siteFilter]) {
          mInv = sMap[siteFilter].invoice_amount || 0;
          mSpon = sMap[siteFilter].sponsor_expense || 0;
        } else if (isFullSingleMonth && activeYm === ym) {
          mInv = statementData.grandTotal.invoiceAmount;
          mSpon = statementData.grandTotal.sponsorExpense;
        }
        monthDayTotals[d] = { inv: mInv / dim, spon: mSpon / dim };
      }
      for (const [d, val] of Object.entries(monthDayTotals)) {
        const k = effectiveGroup === 'day' ? d : startOfWeekMon(d);
        if (!buckets.has(k)) continue;
        buckets.get(k).invoiceAmount += val.inv;
        buckets.get(k).sponsorExpense += val.spon;
      }
    }

    // Add prorated housing expenses into matching explorer buckets so chart & table match Statement totals
    if (housingAllocations.total > 0) {
      if (effectiveGroup === 'site') {
        for (const [sName, hAmt] of Object.entries(housingAllocations.bySite)) {
          if (hAmt > 0) ensure(sName, sName, sName).otherExpense += hAmt;
        }
      } else if (effectiveGroup === 'month') {
        for (const [ym, hAmt] of Object.entries(housingAllocations.byMonth)) {
          if (hAmt > 0) ensure(ym, fmtYmLabel(ym, true), fmtYmLabel(ym, false)).otherExpense += hAmt;
        }
      } else if (effectiveGroup === 'worker') {
        for (const [wid, hAmt] of Object.entries(housingAllocations.byWorker)) {
          const w = workerMap[wid];
          if (hAmt > 0 && w) {
            ensure(wid, w.name.split(' ')[0], `${w.name} (${w.id})`).otherExpense += hAmt;
          }
        }
      } else if (effectiveGroup === 'department') {
        for (const [dep, hAmt] of Object.entries(housingAllocations.byDept)) {
          if (hAmt > 0) ensure(dep, dep, dep).otherExpense += hAmt;
        }
      } else if (effectiveGroup === 'staffType') {
        for (const [stKey, hAmt] of Object.entries(housingAllocations.byStaffType)) {
          if (hAmt > 0) ensure(stKey, stKey, stKey).otherExpense += hAmt;
        }
      } else if (effectiveGroup === 'day' || effectiveGroup === 'week') {
        for (const [d, hAmt] of Object.entries(housingAllocations.byDay)) {
          if (hAmt <= 0) continue;
          const k = effectiveGroup === 'day' ? d : startOfWeekMon(d);
          if (effectiveGroup === 'day') {
            ensure(k, fmtCompactDate(d), fmtShortDate(d)).otherExpense += hAmt;
          } else {
            const we = addDaysIso(k, 6);
            ensure(k, `Wk ${fmtCompactDate(k)}`, `${fmtCompactDate(k)} – ${fmtShortDate(we)}`).otherExpense += hAmt;
          }
        }
      }
    }

    const rows = [...buckets.values()].map((b) => {
      const extSalary = round2(b.extSalary);
      const companySalary = round2(b.companySalary);
      const otherExpense = round2(b.otherExpense);
      const sponsorExpense = round2(b.sponsorExpense);
      const invoiceAmount = round2(b.invoiceAmount);
      const totalExpense = round2(extSalary + companySalary + otherExpense + sponsorExpense);
      const balance = round2(invoiceAmount - totalExpense);
      const profitPct = invoiceAmount > 0 ? round2((balance / invoiceAmount) * 100) : 0;
      const marked = b.present + b.absent;
      return {
        key: b.key,
        label: b.label,
        fullLabel: b.fullLabel,
        values: {
          ...b,
          extSalary,
          companySalary,
          otherExpense,
          sponsorExpense,
          invoiceAmount,
          totalExpense,
          balance,
          profitPct,
          dutyHours: round2(b.dutyHours),
          overtimeHours: round2(b.overtimeHours),
          totalHours: round2(b.dutyHours + b.overtimeHours),
          dutyWage: round2(b.dutyWage),
          overtimeWage: round2(b.overtimeWage),
          lunchAllow: round2(b.lunchAllow),
          attendancePct: marked > 0 ? round2((b.present / marked) * 100) : 0,
          lateRatePct: b.present > 0 ? round2((b.late / b.present) * 100) : 0,
        },
      };
    });

    const isTimeGroup = effectiveGroup === 'day' || effectiveGroup === 'week' || effectiveGroup === 'month';
    if (isTimeGroup) {
      rows.sort((a, b) => a.key.localeCompare(b.key));
    } else if (sortMode === 'name') {
      rows.sort((a, b) => a.fullLabel.localeCompare(b.fullLabel));
    } else {
      const sortMetric = selectedMetrics[0] || 'totalExpense';
      rows.sort((a, b) => {
        const diff = (Number(a.values[sortMetric]) || 0) - (Number(b.values[sortMetric]) || 0);
        return sortMode === 'asc' ? diff : -diff;
      });
    }

    return { rows, effectiveGroup, isTimeGroup };
  }, [
    filteredRecords, workerMap, groupBy, startDate, endDate, payload,
    statementData, siteFilter, isFullSingleMonth, activeYm, sortMode, selectedMetrics, housingAllocations,
  ]);

  const familyDef = METRIC_FAMILIES[metricFamily] || METRIC_FAMILIES.currency;
  const activeSeriesList = useMemo(
    () => familyDef.metrics.filter((m) => selectedMetrics.includes(m.key)),
    [familyDef, selectedMetrics]
  );

  const applyPreset = (p) => {
    setActivePreset(p.id);
    setMetricFamily(p.family);
    setChartType(p.chartType);
    setGroupBy(p.groupBy);
    setSelectedMetrics(p.metrics);
  };

  const handleFamilyChange = (famKey) => {
    setActivePreset('');
    setMetricFamily(famKey);
    const def = METRIC_FAMILIES[famKey];
    setSelectedMetrics(def.metrics.slice(0, Math.min(3, def.metrics.length)).map((m) => m.key));
  };

  const toggleMetric = (mKey) => {
    setActivePreset('');
    setSelectedMetrics((prev) => {
      if (prev.includes(mKey)) {
        if (prev.length === 1) return prev;
        return prev.filter((k) => k !== mKey);
      }
      return [...prev, mKey];
    });
  };

  const handleDraftChange = (siteName, field, val) => {
    setStmtMsg('');
    setStmtErr('');
    setDirtySites(true);
    setDraftSites((prev) => ({
      ...prev,
      [siteName]: {
        invoice_amount: prev[siteName]?.invoice_amount ?? '0',
        sponsor_expense: prev[siteName]?.sponsor_expense ?? '0',
        [field]: val,
      },
    }));
  };

  const saveStatement = async () => {
    if (!isFullSingleMonth || !activeYm) return;
    setSavingStmt(true);
    setStmtMsg('');
    setStmtErr('');
    try {
      const [y, m] = activeYm.split('-');
      const cleanSites = {};
      for (const sName of statementSiteNames) {
        const d = draftSites[sName] || {};
        cleanSites[sName] = {
          invoice_amount: Math.max(0, round2(Number(d.invoice_amount) || 0)),
          sponsor_expense: Math.max(0, round2(Number(d.sponsor_expense) || 0)),
        };
      }
      const res = await api.saveIncomeExpense({ year: y, month: m, sites: cleanSites });
      cacheRef.current.forEach((cached, k) => {
        if (cached?.incomeExpenseByMonth) {
          cached.incomeExpenseByMonth[activeYm] = {
            invoice_amount: res.invoice_amount,
            sponsor_expense: res.sponsor_expense,
            sites: res.sites || cleanSites,
            updated_at: res.updated_at,
          };
          cacheRef.current.set(k, { ...cached });
        }
      });
      setPayload((prev) => prev ? {
        ...prev,
        incomeExpenseByMonth: {
          ...(prev.incomeExpenseByMonth || {}),
          [activeYm]: {
            invoice_amount: res.invoice_amount,
            sponsor_expense: res.sponsor_expense,
            sites: res.sites || cleanSites,
            updated_at: res.updated_at,
          },
        },
      } : prev);
      setDirtySites(false);
      setStmtMsg('Saved to database');
    } catch (ex) {
      setStmtErr(ex.message || 'Could not save statement');
    } finally {
      setSavingStmt(false);
    }
  };

  const discardStatement = () => {
    if (!payload || !activeYm) return;
    const saved = payload.incomeExpenseByMonth?.[activeYm] || { invoice_amount: 0, sponsor_expense: 0, sites: {} };
    const savedSites = saved.sites || {};
    const hasPerSiteKeys = Object.keys(savedSites).length > 0;
    const next = {};
    for (const sName of statementSiteNames) {
      if (savedSites[sName]) {
        next[sName] = {
          invoice_amount: String(savedSites[sName].invoice_amount ?? 0),
          sponsor_expense: String(savedSites[sName].sponsor_expense ?? 0),
        };
      } else if (!hasPerSiteKeys && statementSiteNames.length === 1) {
        next[sName] = {
          invoice_amount: String(saved.invoice_amount ?? 0),
          sponsor_expense: String(saved.sponsor_expense ?? 0),
        };
      } else {
        next[sName] = { invoice_amount: '0', sponsor_expense: '0' };
      }
    }
    setDraftSites(next);
    setDirtySites(false);
    setStmtMsg('');
    setStmtErr('');
  };

  const exportStatement = async (fmt) => {
    const headers = [
      'Site Name',
      'Ext. Manpower Salary (AED)',
      'Company Emp. Salary (AED)',
      'Other Expense (AED)',
      'Sponsor Work Expense (AED)',
      'Total Expense (AED)',
      'Invoice Amount (AED)',
      'Balance (AED)',
      'Profit %',
    ];
    const body = statementData.rows.map((r) => [
      r.site,
      r.extSalary.toFixed(2),
      r.companySalary.toFixed(2),
      r.otherExpense.toFixed(2),
      r.sponsorExpense.toFixed(2),
      r.totalExpense.toFixed(2),
      r.invoiceAmount.toFixed(2),
      r.balance.toFixed(2),
      `${r.profitPct.toFixed(2)}%`,
    ]);
    const gt = statementData.grandTotal;
    body.push([
      'Grand Total',
      gt.extSalary.toFixed(2),
      gt.companySalary.toFixed(2),
      gt.otherExpense.toFixed(2),
      gt.sponsorExpense.toFixed(2),
      gt.totalExpense.toFixed(2),
      gt.invoiceAmount.toFixed(2),
      gt.balance.toFixed(2),
      `${gt.profitPct.toFixed(2)}%`,
    ]);
    const safeName = `AL_TABA_Income_Expense_${startDate}_${endDate}`;

    if (fmt === 'csv') {
      const esc = (v) => {
        const s = String(v ?? '');
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const csv = [headers, ...body].map((row) => row.map(esc).join(',')).join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeName}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }

    if (fmt === 'xlsx') {
      const XLSX = await loadXlsx();
      const ws = XLSX.utils.aoa_to_sheet([
        [`AL TABA — Monthly Income & Expense Statement (${periodLabel})`],
        [],
        headers,
        ...body,
      ]);
      ws['!cols'] = [
        { wch: 28 }, { wch: 22 }, { wch: 22 }, { wch: 18 }, { wch: 22 },
        { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 12 },
      ];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'AUTO Report');
      XLSX.writeFile(wb, `${safeName}.xlsx`);
      return;
    }

    const { jsPDF, autoTable } = await loadPdfTools();
    const doc = new jsPDF({ orientation: 'landscape' });
    doc.setFontSize(14);
    doc.text('AL TABA TECHNICAL SERVICES L.L.C — Income & Expense Statement', 14, 15);
    doc.setFontSize(10);
    doc.text(`Period: ${periodLabel}  (${startDate} to ${endDate})`, 14, 22);
    autoTable(doc, {
      startY: 28,
      head: [headers],
      body,
      styles: { fontSize: 8.5, cellPadding: 3 },
      headStyles: { fillColor: [2, 132, 199] },
      didParseCell(data) {
        if (data.row.index === body.length - 1) {
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fillColor = [226, 232, 240];
        }
      },
    });
    doc.save(`${safeName}.pdf`);
  };

  // Auto-generated insights comparing current period vs previous period
  const insights = useMemo(() => {
    if (!prevS) return [];
    const list = [
      {
        key: 'inv',
        title: 'Invoice Turnover',
        color: '#0EA5E9',
        curr: formatMetricValue(totals.invoiceAmount, 'currency'),
        prev: prevS.invoiceAmount > 0 ? formatMetricValue(prevS.invoiceAmount, 'currency') : 'No prior invoice',
        delta: computeDelta(totals.invoiceAmount, prevS.invoiceAmount),
        icon: 'M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6',
      },
      {
        key: 'exp',
        title: 'Total Expense',
        color: '#8B5CF6',
        curr: formatMetricValue(totals.totalExpense, 'currency'),
        prev: prevS.totalExpense > 0 ? formatMetricValue(prevS.totalExpense, 'currency') : 'No prior expense',
        delta: computeDelta(totals.totalExpense, prevS.totalExpense, { invertGood: true }),
        icon: 'M2 7h20v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7zm0 4h20M7 3h10',
      },
      {
        key: 'bal',
        title: 'Net Balance',
        color: totals.balance >= 0 ? '#10B981' : '#EF4444',
        curr: formatMetricValue(totals.balance, 'currency'),
        prev: prevS.invoiceAmount > 0 || prevS.totalExpense > 0 ? formatMetricValue(prevS.balance, 'currency') : 'No prior records',
        delta: computeDelta(totals.balance, prevS.balance),
        icon: 'M3 17l6-6 4 4 8-8M14 7h7v7',
      },
      {
        key: 'att',
        title: 'Attendance Rate',
        color: '#10B981',
        curr: totals.attendancePct != null ? `${totals.attendancePct.toFixed(1)}%` : '—',
        prev: prevS.attendancePct != null ? `${prevS.attendancePct.toFixed(1)}%` : 'No prior records',
        delta: totals.attendancePct != null && prevS.attendancePct != null
          ? computeDelta(totals.attendancePct, prevS.attendancePct, { isPctPoints: true })
          : { text: 'No baseline', dir: 'flat', good: true },
        icon: 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
      },
      {
        key: 'duty',
        title: 'Total Duty Hours',
        color: '#3B82F6',
        curr: formatMetricValue(totals.dutyHours, 'hours'),
        prev: prevS.dutyHours > 0 ? formatMetricValue(prevS.dutyHours, 'hours') : 'No prior hours',
        delta: computeDelta(totals.dutyHours, prevS.dutyHours),
        icon: 'M12 6v6l4 2M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z',
      },
      {
        key: 'ot',
        title: 'Overtime Hours',
        color: '#F59E0B',
        curr: formatMetricValue(totals.overtimeHours, 'hours'),
        prev: prevS.overtimeHours > 0 ? formatMetricValue(prevS.overtimeHours, 'hours') : 'No prior OT',
        delta: computeDelta(totals.overtimeHours, prevS.overtimeHours, { invertGood: true }),
        icon: 'M13 2L3 14h9l-1 8 10-12h-9l1-8z',
      },
      {
        key: 'abs',
        title: 'Absent Marks',
        color: '#EF4444',
        curr: `${totals.absent} marks`,
        prev: prevS.absent > 0 ? `${prevS.absent} marks` : 'No prior records',
        delta: computeDelta(totals.absent, prevS.absent, { invertGood: true }),
        icon: 'M12 8v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z',
      },
      {
        key: 'late',
        title: 'Late Arrivals',
        color: '#F97316',
        curr: `${totals.late} marks`,
        prev: prevS.late > 0 ? `${prevS.late} marks` : '0 marks',
        delta: computeDelta(totals.late, prevS.late, { invertGood: true }),
        icon: 'M12 8v4l3 3m6-3a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
      },
    ];
    return list;
  }, [prevS, totals]);

  const hasFilters = staffFilter !== 'all' || siteFilter !== 'ALL' || deptFilter !== 'ALL' || workerFilter !== 'ALL';
  const resetFilters = () => {
    setStaffFilter('all');
    setSiteFilter('ALL');
    setDeptFilter('ALL');
    setWorkerFilter('ALL');
  };

  const expenseShareSegments = useMemo(() => ([
    { label: 'Company Salary', value: totals.companySalary, color: '#3B82F6' },
    { label: 'Ext. Manpower', value: totals.extSalary, color: '#06B6D4' },
    { label: 'Other Expense (OH)', value: totals.otherExpense, color: '#8B5CF6' },
    { label: 'Sponsor Expense', value: totals.sponsorExpense, color: '#EC4899' },
  ]), [totals]);

  const statusShareSegments = useMemo(() => ([
    { label: 'On-Time', value: totals.onTime, color: '#10B981' },
    { label: 'Late', value: totals.late, color: '#F59E0B' },
    { label: 'Absent', value: totals.absent, color: '#EF4444' },
    { label: 'No Work', value: totals.noWork, color: '#64748B' },
  ]), [totals]);

  const availableMonths = payload?.availableMonths || [];
  const yearsOptions = yearsList.length ? yearsList : getCalendarYears();

  return (
    <div className="an-page">
      {/* Hero / Filter Control Deck */}
      <div className="an-hero-row">
        <div>
          <div className="an-eyebrow">AUTO REPORT · ANALYTICS &amp; TURNOVER</div>
          <h1 className="an-title">Trends &amp; <span>Profit Analytics</span></h1>
          <p className="an-sub">
            {periodLabel}
            {payload?.prevStart && isUnfiltered ? ` · Compared vs ${fmtShortDate(payload.prevStart)} – ${fmtShortDate(payload.prevEnd)}` : ''}
          </p>
        </div>
        <div className="an-period-controls">
          <div className="an-seg-group" role="tablist" aria-label="Period mode">
            {[
              { id: 'day', label: 'Day' },
              { id: 'week', label: 'Week' },
              { id: 'month', label: 'Month' },
              { id: 'year', label: 'Year' },
              { id: 'custom', label: 'Custom' },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={periodMode === m.id}
                className={`an-seg-btn${periodMode === m.id ? ' active' : ''}`}
                onClick={() => setPeriodMode(m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="an-date-row">
            <button type="button" className="an-step-btn" onClick={() => stepPeriod(-1)} aria-label="Previous period">
              ‹
            </button>

            {(periodMode === 'day' || periodMode === 'week') && (
              <input
                type="date"
                className="an-date-input"
                max={MAX_CALENDAR_DATE}
                value={anchorDate}
                onChange={(e) => e.target.value && setAnchorDate(e.target.value)}
                aria-label="Select date"
              />
            )}

            {periodMode === 'month' && (
              <>
                <select className="ad-select an-compact-sel" value={selMonth} onChange={(e) => setSelMonth(e.target.value)} aria-label="Select month">
                  {MONTH_NAMES.map((mn, i) => (
                    <option key={mn} value={pad2(i + 1)}>{mn}</option>
                  ))}
                </select>
                <YearSelect
                  value={selYear}
                  options={yearsOptions}
                  onChange={(val) => setSelYear(val)}
                  className="an-compact-sel"
                  ariaLabel="Select year"
                />
              </>
            )}

            {periodMode === 'year' && (
              <YearSelect
                value={selYear}
                options={yearsOptions}
                onChange={(val) => setSelYear(val)}
                className="an-compact-sel"
                ariaLabel="Select year"
              />
            )}

            {periodMode === 'custom' && (
              <div className="an-custom-dates">
                <input type="date" className="an-date-input" max={MAX_CALENDAR_DATE} value={customStart} onChange={(e) => e.target.value && setCustomStart(e.target.value)} aria-label="From date" />
                <span className="an-date-sep">to</span>
                <input type="date" className="an-date-input" max={MAX_CALENDAR_DATE} value={customEnd} onChange={(e) => e.target.value && setCustomEnd(e.target.value)} aria-label="To date" />
              </div>
            )}

            <button type="button" className="an-step-btn" onClick={() => stepPeriod(1)} aria-label="Next period">
              ›
            </button>
          </div>
        </div>
      </div>

      {/* Quick data month jump pills + Multi-filter bar */}
      <div className="an-filter-deck">
        <div className="an-filter-row">
          <div className="an-staff-pills">
            {[
              { id: 'all', label: 'All Staff' },
              { id: 'company', label: 'Company' },
              { id: 'contract', label: 'Ext. Manpower' },
            ].map((sp) => (
              <button
                key={sp.id}
                type="button"
                className={`ad-chip${staffFilter === sp.id ? ' active' : ''}`}
                onClick={() => setStaffFilter(sp.id)}
              >
                {sp.label}
              </button>
            ))}
          </div>

          <div className="an-dropdown-filters">
            <select className="ad-select an-compact-sel" value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)} aria-label="Filter by work site">
              <option value="ALL">All Sites ({sitesList.length})</option>
              {sitesList.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select className="ad-select an-compact-sel" value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} aria-label="Filter by department">
              <option value="ALL">All Departments ({departmentsList.length})</option>
              {departmentsList.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            <select className="ad-select an-compact-sel" value={workerFilter} onChange={(e) => setWorkerFilter(e.target.value)} aria-label="Filter by employee">
              <option value="ALL">All Employees ({selectableWorkers.length})</option>
              {selectableWorkers.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.id})</option>)}
            </select>
            {hasFilters && (
              <button type="button" className="an-reset-btn" onClick={resetFilters}>Reset</button>
            )}
          </div>
        </div>

        {availableMonths.length > 0 && (
          <div className="an-data-jump-row">
            <span className="an-jump-lbl">Months with data:</span>
            {availableMonths.slice(0, 6).map((m) => (
              <button
                key={m.ym}
                type="button"
                className={`an-jump-chip${isFullSingleMonth && activeYm === m.ym ? ' is-current' : ''}`}
                onClick={() => jumpToMonth(m.ym)}
              >
                {fmtYmLabel(m.ym, true)} <span>{m.count}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {err && <div className="error-msg" style={{ marginBottom: 16 }}>{err}</div>}

      {/* KPI Summary Strip */}
      <div className="an-kpi-grid">
        <div className="an-kpi-card">
          <div className="an-kpi-top">
            <span className="an-kpi-lbl">Turnover (Invoice)</span>
            {prevS && <DeltaPill delta={computeDelta(totals.invoiceAmount, prevS.invoiceAmount)} />}
          </div>
          <div className="an-kpi-val">{formatMetricValue(totals.invoiceAmount, 'currency')}</div>
          <div className="an-kpi-sub">
            {statementData.rows.length} site{statementData.rows.length === 1 ? '' : 's'} · {isFullSingleMonth ? 'Manual editable' : 'Prorated from saved months'}
          </div>
        </div>

        <div className="an-kpi-card">
          <div className="an-kpi-top">
            <span className="an-kpi-lbl">Total Expense</span>
            {prevS && <DeltaPill delta={computeDelta(totals.totalExpense, prevS.totalExpense, { invertGood: true })} />}
          </div>
          <div className="an-kpi-val">{formatMetricValue(totals.totalExpense, 'currency')}</div>
          <div className="an-kpi-sub">
            Comp {formatMetricValue(totals.companySalary, 'currency', true)} · Ext {formatMetricValue(totals.extSalary, 'currency', true)} · OH {formatMetricValue(totals.otherExpense, 'currency', true)}
          </div>
        </div>

        <div className={`an-kpi-card${totals.balance < 0 ? ' is-loss' : ' is-profit'}`}>
          <div className="an-kpi-top">
            <span className="an-kpi-lbl">Balance &amp; Profit %</span>
            <span className={`an-profit-tag${totals.balance < 0 ? ' is-neg' : ' is-pos'}`}>
              {totals.invoiceAmount > 0 ? `${totals.profitPct.toFixed(2)}%` : 'No Invoice'}
            </span>
          </div>
          <div className={`an-kpi-val${totals.balance < 0 ? ' an-neg' : ' an-pos'}`}>
            {formatMetricValue(totals.balance, 'currency')}
          </div>
          <div className="an-kpi-sub">
            {totals.balance >= 0 ? 'Net surplus' : 'Net deficit'} · Sponsor {formatMetricValue(totals.sponsorExpense, 'currency', true)}
          </div>
        </div>

        <div className="an-kpi-card">
          <div className="an-kpi-top">
            <span className="an-kpi-lbl">Attendance Rate</span>
            {prevS && totals.attendancePct != null && prevS.attendancePct != null && (
              <DeltaPill delta={computeDelta(totals.attendancePct, prevS.attendancePct, { isPctPoints: true })} />
            )}
          </div>
          <div className="an-kpi-val">{totals.attendancePct != null ? `${totals.attendancePct.toFixed(1)}%` : '—'}</div>
          <div className="an-kpi-sub">
            {totals.present} Present ({totals.late} Late) · {totals.absent} Absent · {totals.noWork} No Work
          </div>
        </div>

        <div className="an-kpi-card">
          <div className="an-kpi-top">
            <span className="an-kpi-lbl">Logged Hours</span>
            {prevS && <DeltaPill delta={computeDelta(totals.totalHours, prevS.dutyHours + prevS.overtimeHours)} />}
          </div>
          <div className="an-kpi-val">{totals.totalHours.toLocaleString(undefined, { maximumFractionDigits: 1 })} hrs</div>
          <div className="an-kpi-sub">
            {totals.dutyHours.toLocaleString(undefined, { maximumFractionDigits: 1 })}h Duty · {totals.overtimeHours.toLocaleString(undefined, { maximumFractionDigits: 1 })}h OT
          </div>
        </div>
      </div>

      {/* SECTION A — Monthly Income & Expense Statement + Turnover Chart */}
      <div className="ad-card-wrapper" style={{ marginBottom: 22 }}>
        <div className="ad-card-border-glow" aria-hidden="true" />
        <div className="ad-card">
          <div className="ad-card-shine-line" aria-hidden="true" />
          <div className="ad-card-corner-blob" aria-hidden="true" />
          <div className="an-card-head">
            <div>
              <h2 className="ad-card-title">Monthly Income &amp; Expense Statement — {periodLabel}</h2>
              <p className="ad-card-sub">
                Exact Excel <strong>AUTO report</strong> logic: Company salaries (Duty + OT + Lunch) and Ext. Manpower auto-calculate from real attendance. Enter <strong>Invoice Amount</strong> &amp; <strong>Sponsor Expense</strong> manually per site to see live Balance, Profit % &amp; Turnover Chart.
              </p>
            </div>
            <div className="an-card-actions">
              {isFullSingleMonth ? (
                <>
                  {dirtySites && <span className="an-unsaved-badge">Unsaved changes</span>}
                  {stmtMsg && <span className="an-saved-badge">{stmtMsg}</span>}
                  {stmtErr && <span className="an-err-badge">{stmtErr}</span>}
                  {dirtySites && (
                    <button type="button" className="an-btn-ghost" onClick={discardStatement} disabled={savingStmt}>
                      Discard
                    </button>
                  )}
                  <button
                    type="button"
                    className="ad-btn ad-btn-primary"
                    onClick={saveStatement}
                    disabled={savingStmt || !statementSiteNames.length}
                  >
                    <span className="ad-btn-primary-inner">{savingStmt ? 'Saving…' : 'Save Statement'}</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="an-btn-ghost"
                  onClick={() => jumpToMonth((startDate || today).slice(0, 7))}
                >
                  Edit Month Statement
                </button>
              )}
              <div className="an-export-group">
                <button
                  type="button"
                  className="ad-monthly-pdf-btn ad-monthly-pdf-btn-compact"
                  onClick={handleMasterPdf}
                  disabled={masterPdfBusy}
                  title="One-click Monthly PDF: Present/Absent Summary + Salary & UAE Gratuity + P&L Statement & Chart"
                >
                  {masterPdfBusy ? 'Generating…' : 'Monthly PDF'}
                </button>
                <button
                  type="button"
                  className="ad-monthly-xlsx-btn ad-monthly-xlsx-btn-compact"
                  onClick={handleMasterExcel}
                  disabled={masterXlsxBusy}
                  title={`Full 6-sheet Excel Master Workbook for ${periodLabel}: CONTROL, Daily Log, PIVOT TABLE, Payroll, SPS1 Payslips & AUTO report`}
                >
                  {masterXlsxBusy ? 'Building…' : 'Master Excel'}
                </button>
                <button type="button" className="ad-btn ad-btn-export-pdf" onClick={() => exportStatement('pdf')}>PDF</button>
                <button type="button" className="ad-btn ad-btn-export-csv" onClick={() => exportStatement('csv')}>CSV</button>
                <button type="button" className="ad-btn ad-btn-export-xlsx" onClick={() => exportStatement('xlsx')}>Excel</button>
              </div>
            </div>
          </div>

          {loading && !payload ? (
            <div className="an-loading-box"><div className="spin" /></div>
          ) : (
            <>
              <div className="ad-table-container an-stmt-table-wrap">
                <table className="tbl an-stmt-tbl">
                  <thead>
                    <tr>
                      <th className="an-col-site">Site Name</th>
                      <th className="num">Ext. Manpower</th>
                      <th className="num">Company Salary</th>
                      <th className="num">Other Exp.</th>
                      <th className="num an-col-edit">Sponsor Exp.</th>
                      <th className="num">Total Expense</th>
                      <th className="num an-col-edit">Invoice Amt.</th>
                      <th className="num">Balance</th>
                      <th className="num">Profit %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {statementData.rows.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="muted" style={{ textAlign: 'center', padding: 28 }}>
                          No attendance or invoice records found for {periodLabel}.
                          {availableMonths.length > 0 && (
                            <button type="button" className="an-inline-link" onClick={() => jumpToMonth(availableMonths[0].ym)}>
                              Jump to {fmtYmLabel(availableMonths[0].ym)}
                            </button>
                          )}
                        </td>
                      </tr>
                    ) : (
                      statementData.rows.map((r) => {
                        const editable = isFullSingleMonth && statementSiteNames.includes(r.site);
                        return (
                          <tr key={r.site}>
                            <td className="an-col-site">
                              <span className="an-site-name">{r.site}</span>
                            </td>
                            <td className="num">{r.extSalary.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td className="num">{r.companySalary.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td className="num">{r.otherExpense.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td className="num an-col-edit">
                              {editable ? (
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  className="an-cell-input"
                                  value={draftSites[r.site]?.sponsor_expense ?? '0'}
                                  onChange={(e) => handleDraftChange(r.site, 'sponsor_expense', e.target.value)}
                                  aria-label={`Sponsor Work Expense for ${r.site}`}
                                />
                              ) : (
                                r.sponsorExpense.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                              )}
                            </td>
                            <td className="num an-strong">{r.totalExpense.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td className="num an-col-edit">
                              {editable ? (
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  className="an-cell-input is-invoice"
                                  value={draftSites[r.site]?.invoice_amount ?? '0'}
                                  onChange={(e) => handleDraftChange(r.site, 'invoice_amount', e.target.value)}
                                  aria-label={`Invoice Amount for ${r.site}`}
                                />
                              ) : (
                                r.invoiceAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                              )}
                            </td>
                            <td className={`num an-strong ${r.balance >= 0 ? 'an-pos' : 'an-neg'}`}>
                              {r.balance < 0 ? '-' : ''}
                              {Math.abs(r.balance).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>
                            <td className="num">
                              <span className={`an-profit-cell ${r.invoiceAmount <= 0 ? 'is-muted' : r.profitPct >= 0 ? 'is-pos' : 'is-neg'}`}>
                                {r.invoiceAmount > 0 ? `${r.profitPct.toFixed(2)}%` : '—'}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {statementData.rows.length > 0 && (
                    <tfoot>
                      <tr className="an-grand-total-row">
                        <td>Grand Total</td>
                        <td className="num">{statementData.grandTotal.extSalary.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td className="num">{statementData.grandTotal.companySalary.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td className="num">{statementData.grandTotal.otherExpense.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td className="num">{statementData.grandTotal.sponsorExpense.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td className="num">{statementData.grandTotal.totalExpense.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td className="num">{statementData.grandTotal.invoiceAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td className={`num ${statementData.grandTotal.balance >= 0 ? 'an-pos' : 'an-neg'}`}>
                          {statementData.grandTotal.balance < 0 ? '-' : ''}
                          {Math.abs(statementData.grandTotal.balance).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td className="num">
                          <span className={`an-profit-cell ${statementData.grandTotal.invoiceAmount <= 0 ? 'is-muted' : statementData.grandTotal.profitPct >= 0 ? 'is-pos' : 'is-neg'}`}>
                            {statementData.grandTotal.invoiceAmount > 0 ? `${statementData.grandTotal.profitPct.toFixed(2)}%` : '—'}
                          </span>
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>

              <div className="an-formula-note">
                Overhead allocated daily per active roster row: <code>(Room/Office/Visa + Transport) ÷ days in month</code> — matches Excel <strong>NOV - 2026</strong>.
                {(housingAllocations.gratuityTotal > 0 || housingAllocations.housingTotal > 0) && (
                  <>
                    {' '}<strong>Other Exp.</strong> also includes{' '}
                    {housingAllocations.gratuityTotal > 0 && (
                      <><code>AED {housingAllocations.gratuityTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</code> UAE Monthly Gratuity accrual</>
                    )}
                    {housingAllocations.gratuityTotal > 0 && housingAllocations.housingTotal > 0 && ' + '}
                    {housingAllocations.housingTotal > 0 && (
                      <><code>AED {housingAllocations.housingTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</code> Housing Expense</>
                    )}
                    .
                  </>
                )}{' '}
                Negative Balance drops cleanly below <code>AED 0</code> on the chart below.
              </div>

              <div className="an-turnover-box">
                <div className="an-turnover-head">
                  <div>
                    <h3 className="an-sub-title">Monthly Turnover Chart</h3>
                    <p className="an-sub-desc">Live grouped comparison of Invoice Amount, Total Expense, and Balance across Work Sites + Grand Total</p>
                  </div>
                </div>
                <TurnoverBarChart rows={statementData.rows} grandTotal={statementData.grandTotal} height={340} />
              </div>
            </>
          )}
        </div>
      </div>

      {/* SECTION B — Multi-Combination Trend & Chart Explorer */}
      <div className="ad-card-wrapper" style={{ marginBottom: 22 }}>
        <div className="ad-card-border-glow" aria-hidden="true" />
        <div className="ad-card">
          <div className="ad-card-shine-line" aria-hidden="true" />
          <div className="ad-card-corner-blob" aria-hidden="true" />
          <div className="an-card-head">
            <div>
              <h2 className="ad-card-title">Trend &amp; Comparison Explorer</h2>
              <p className="ad-card-sub">Mix any metric, grouping, and chart type to inspect trends, increases/decreases, sites, workers, departments, hours, leaves, and payroll.</p>
            </div>
            <div className="an-chart-type-seg" role="group" aria-label="Chart type">
              {[
                { id: 'bar', label: 'Bar' },
                { id: 'stacked', label: 'Stacked' },
                { id: 'line', label: 'Line' },
                { id: 'area', label: 'Area' },
              ].map((ct) => (
                <button
                  key={ct.id}
                  type="button"
                  className={`an-seg-btn${chartType === ct.id ? ' active' : ''}`}
                  onClick={() => { setChartType(ct.id); setActivePreset(''); }}
                >
                  {ct.label}
                </button>
              ))}
            </div>
          </div>

          {/* Preset pills */}
          <div className="an-preset-row">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`an-preset-chip${activePreset === p.id ? ' active' : ''}`}
                onClick={() => applyPreset(p)}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Builder controls: Group By, Metric Family, Sort */}
          <div className="an-builder-bar">
            <label className="an-ctrl-field">
              <span>Group By</span>
              <select className="ad-select an-compact-sel" value={groupBy} onChange={(e) => { setGroupBy(e.target.value); setActivePreset(''); }}>
                <option value="time">Auto Time ({explorerData.effectiveGroup})</option>
                <option value="day">By Day</option>
                <option value="week">By Week</option>
                <option value="month">By Month</option>
                <option value="site">By Work Site</option>
                <option value="worker">By Employee</option>
                <option value="department">By Department</option>
                <option value="staffType">By Staff Type</option>
              </select>
            </label>

            <label className="an-ctrl-field">
              <span>Category</span>
              <select className="ad-select an-compact-sel" value={metricFamily} onChange={(e) => handleFamilyChange(e.target.value)}>
                {Object.entries(METRIC_FAMILIES).map(([k, f]) => (
                  <option key={k} value={k}>{f.label}</option>
                ))}
              </select>
            </label>

            {!explorerData.isTimeGroup && (
              <label className="an-ctrl-field">
                <span>Sort</span>
                <select className="ad-select an-compact-sel" value={sortMode} onChange={(e) => setSortMode(e.target.value)}>
                  <option value="desc">Highest First</option>
                  <option value="asc">Lowest First</option>
                  <option value="name">A → Z</option>
                </select>
              </label>
            )}
          </div>

          {/* Toggleable metric pills */}
          <div className="an-metric-toggles">
            {familyDef.metrics.map((m) => {
              const on = selectedMetrics.includes(m.key);
              return (
                <button
                  key={m.key}
                  type="button"
                  className={`an-metric-chip${on ? ' is-on' : ''}`}
                  onClick={() => toggleMetric(m.key)}
                  style={on ? { '--chip-color': m.color } : undefined}
                >
                  <span className="an-metric-dot" style={{ background: m.color }} />
                  {m.label}
                </button>
              );
            })}
          </div>

          <MultiSeriesChart
            data={explorerData.rows}
            series={activeSeriesList}
            chartType={chartType}
            format={familyDef.format}
            yUnitLabel={familyDef.yLabel}
            height={340}
            emptyText={`No ${familyDef.label.toLowerCase()} records match the current filters for ${periodLabel}.`}
          />
        </div>
      </div>

      {/* SECTION C — Secondary Insights & Shares Grid */}
      <div className="an-insights-grid">
        <div className="ad-card-wrapper">
          <div className="ad-card-border-glow" aria-hidden="true" />
          <div className="ad-card an-compact-card an-insight-card">
            <div className="ad-card-shine-line" aria-hidden="true" />
            <div className="an-insight-head">
              <div className="an-insight-head-left">
                <span className="an-insight-icon is-blue" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 12V7H5a2 2 0 0 1 0-4h14v4" />
                    <path d="M3 5v14a2 2 0 0 0 2 2h16v-5" />
                    <path d="M18 12a2 2 0 0 0 0 4h4v-4z" />
                  </svg>
                </span>
                <div>
                  <h3 className="an-sub-title">Expense Cost Share</h3>
                  <p className="an-sub-desc">Where total spending goes in {periodLabel}</p>
                </div>
              </div>
              <span className="an-total-badge is-blue">
                AED {Math.round(totals.totalExpense).toLocaleString()}
              </span>
            </div>
            <DonutShareChart segments={expenseShareSegments} format="currency" centerLabel="Total Exp." size={160} />
            {totals.totalExpense > 0 && (() => {
              const sorted = [...expenseShareSegments].sort((a, b) => b.value - a.value);
              const top = sorted[0];
              const directWages = totals.companySalary + totals.extSalary;
              const overheads = totals.otherExpense + totals.sponsorExpense;
              return (
                <div className="an-insight-foot">
                  <div className="an-insight-foot-chip">
                    <span className="an-foot-lbl">Largest Spend</span>
                    <strong className="an-foot-val">{top.label} ({((top.value / totals.totalExpense) * 100).toFixed(1)}%)</strong>
                  </div>
                  <div className="an-insight-foot-chip">
                    <span className="an-foot-lbl">Wages vs Overhead</span>
                    <strong className="an-foot-val">{((directWages / totals.totalExpense) * 100).toFixed(0)}% / {((overheads / totals.totalExpense) * 100).toFixed(0)}%</strong>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>

        <div className="ad-card-wrapper">
          <div className="ad-card-border-glow" aria-hidden="true" />
          <div className="ad-card an-compact-card an-insight-card">
            <div className="ad-card-shine-line" aria-hidden="true" />
            <div className="an-insight-head">
              <div className="an-insight-head-left">
                <span className="an-insight-icon is-green" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 11l3 3L22 4" />
                    <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
                  </svg>
                </span>
                <div>
                  <h3 className="an-sub-title">Attendance &amp; Status Mix</h3>
                  <p className="an-sub-desc">Distribution across marked shifts</p>
                </div>
              </div>
              <span className="an-total-badge is-green">
                {(totals.onTime + totals.late + totals.absent + totals.noWork).toLocaleString()} Marks
              </span>
            </div>
            <DonutShareChart segments={statusShareSegments} format="number" centerLabel="Marks" size={160} />
            {(totals.onTime + totals.late + totals.absent + totals.noWork) > 0 && (
              <div className="an-insight-foot">
                <div className="an-insight-foot-chip">
                  <span className="an-foot-lbl">Attendance Rate</span>
                  <strong className="an-foot-val an-pos">{totals.attendancePct != null ? `${totals.attendancePct.toFixed(1)}%` : '—'}</strong>
                </div>
                <div className="an-insight-foot-chip">
                  <span className="an-foot-lbl">Late / Absent</span>
                  <strong className="an-foot-val">{totals.late} Late · {totals.absent} Absent</strong>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="ad-card-wrapper an-span-wide">
          <div className="ad-card-border-glow" aria-hidden="true" />
          <div className="ad-card an-compact-card">
            <div className="ad-card-shine-line" aria-hidden="true" />
            <div className="an-insight-head">
              <div className="an-insight-head-left">
                <span className="an-insight-icon is-cyan" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 17l6-6 4 4 8-8" />
                    <path d="M14 7h7v7" />
                  </svg>
                </span>
                <div>
                  <h3 className="an-sub-title">Period Increase &amp; Decrease Summary</h3>
                  <p className="an-sub-desc">
                    {isUnfiltered && payload?.prevStart
                      ? `${periodLabel} compared against ${fmtShortDate(payload.prevStart)} – ${fmtShortDate(payload.prevEnd)}`
                      : 'Clear site/department/employee filters to compare overall totals vs previous period.'}
                  </p>
                </div>
              </div>
              {isUnfiltered && payload?.prevStart && (
                <span className="an-total-badge is-slate">
                  vs {fmtCompactDate(payload.prevStart)} – {fmtCompactDate(payload.prevEnd)}
                </span>
              )}
            </div>
            {isUnfiltered && insights.length > 0 ? (
              <div className="an-change-grid">
                {insights.map((item) => (
                  <div key={item.key || item.title} className="an-change-card" style={{ '--tile-accent': item.color }}>
                    <div className="an-change-card-top">
                      <span className="an-change-tile-title">
                        <span className="an-change-icon" aria-hidden="true">
                          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                            <path d={item.icon} />
                          </svg>
                        </span>
                        {item.title}
                      </span>
                      <DeltaPill delta={item.delta} />
                    </div>
                    <div className="an-change-val">{item.curr}</div>
                    <div className="an-change-foot">Prev: <span>{item.prev}</span></div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="an-empty-chart" style={{ minHeight: 120 }}>
                <p>Overall period-over-period deltas appear when viewing All Staff, Sites, Departments &amp; Employees.</p>
                {hasFilters && (
                  <button type="button" className="an-btn-ghost" onClick={resetFilters}>Show All Data</button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
