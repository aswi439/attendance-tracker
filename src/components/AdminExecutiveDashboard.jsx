import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { todayStr } from '../api.js';
import GradientASCII from './ui/GradientASCII.jsx';
import { ShaderMetal } from './ui/shader-metal';
import { MarketCard } from './ui/market-card';

const MONTH_SHORT = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const SITE_TRADE_HINTS = {
  'Jelnar Electrical/Creek': 'Electrical & Ext.',
  'DURAT AL FAIHA': 'Electrical & Masonry',
  'Small Scale Work': 'General & Tiling',
  'Experts Group/Sensoria': 'HVAC & Plumbing',
  'Nascon Camelia 515 Vilas': 'Mechanical & Villas',
  'Man Power Supply': 'External Manpower',
};

const UAE_HOLIDAY_CAL = [
  ['01-01', "New Year's Day"],
  ['03-20', "Isra'a Wal Mi'raj"],
  ['03-30', 'Eid Al Fitr (Day 1)'],
  ['03-31', 'Eid Al Fitr (Day 2)'],
  ['04-01', 'Eid Al Fitr (Day 3)'],
  ['06-05', 'Arafat Day (Haj)'],
  ['06-06', 'Eid Al Adha (Day 1)'],
  ['06-07', 'Eid Al Adha (Day 2)'],
  ['06-08', 'Eid Al Adha (Day 3)'],
  ['06-26', 'Al Hijra (Islamic New Year)'],
  ['09-04', "Prophet Muhammad's Birthday"],
  ['11-30', 'Commemoration Day'],
  ['12-02', 'UAE National Day'],
  ['12-03', 'UAE National Day (Day 2)'],
];

function computeAvgTenure(rows) {
  const now = new Date();
  let totalMonths = 0;
  let count = 0;
  for (const r of rows) {
    if (!r.doj || r.worker_type === 'contract' || r.department === 'Ext. Manpower') continue;
    const d = new Date(r.doj.includes('T') ? r.doj : r.doj + 'T00:00:00');
    if (isNaN(d.getTime()) || d > now) continue;
    const m = (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth());
    if (m >= 0) {
      totalMonths += m;
      count++;
    }
  }
  if (!count) return '—';
  const avgM = Math.round(totalMonths / count);
  const yrs = Math.floor(avgM / 12);
  const mos = avgM % 12;
  if (yrs === 0) return `${mos} mos`;
  if (mos === 0) return `${yrs} yrs`;
  return `${yrs} yrs ${mos} mos`;
}

function computeAvgAge(rows) {
  const today = new Date();
  let sumAge = 0;
  let count = 0;
  for (const r of rows) {
    if (!r.dob) continue;
    const b = new Date(r.dob.includes('T') ? r.dob : r.dob + 'T00:00:00');
    if (isNaN(b.getTime())) continue;
    let age = today.getFullYear() - b.getFullYear();
    const m = today.getMonth() - b.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < b.getDate())) age--;
    if (age > 15 && age < 85) {
      sumAge += age;
      count++;
    }
  }
  return count ? Math.round(sumAge / count) : '—';
}

function formatShortDate(iso) {
  if (!iso) return '';
  const [, m, d] = iso.split('-').map(Number);
  return `${MONTH_SHORT[m] || ''} ${d}`;
}

function formatFullTodayLabel() {
  const d = new Date();
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

function formatTodayBadge() {
  const d = new Date();
  return `${MONTH_SHORT[d.getMonth() + 1]} ${d.getDate()}`.toUpperCase();
}

function buildDonutArcs(segments, radius, strokeWidth) {
  const circ = 2 * Math.PI * radius;
  const total = segments.reduce((s, seg) => s + Math.max(0, seg.value), 0);
  if (total <= 0) return [];
  let offset = 0;
  return segments
    .filter((s) => s.value > 0)
    .map((seg) => {
      const len = (seg.value / total) * circ;
      const gap = segments.filter((x) => x.value > 0).length > 1 ? Math.min(3, len * 0.25) : 0;
      const arc = {
        ...seg,
        dashArray: `${Math.max(0.5, len - gap)} ${circ}`,
        dashOffset: -offset,
      };
      offset += len;
      return arc;
    });
}

export default function AdminExecutiveDashboard({
  data,
  holidays,
  year,
  month,
  setYear,
  setMonth,
  monthName,
  yearsList,
  greeting,
  onNavigateTab,
  onScrollToWorkers,
  onScrollToSites,
}) {
  const [timeRange, setTimeRange] = useState('monthly'); // 'daily' | 'weekly' | 'monthly'
  const [scope, setScope] = useState('all'); // 'all' | 'company' | 'contract'
  const [hoveredBarIdx, setHoveredBarIdx] = useState(null);
  const [hoveredLeaveKey, setHoveredLeaveKey] = useState(null);
  const [hoveredSiteName, setHoveredSiteName] = useState(null);

  const metrics = useMemo(() => {
    const allRows = data?.rows || [];
    const scopedRows =
      scope === 'company'
        ? allRows.filter((r) => r.worker_type === 'company' || (r.worker_type !== 'contract' && r.department !== 'Ext. Manpower'))
        : scope === 'contract'
        ? allRows.filter((r) => r.worker_type === 'contract' || r.department === 'Ext. Manpower')
        : allRows;

    const companyRows = allRows.filter((r) => r.worker_type === 'company' || (r.worker_type !== 'contract' && r.department !== 'Ext. Manpower'));
    const extRows = allRows.filter((r) => r.worker_type === 'contract' || r.department === 'Ext. Manpower');

    const mp = month ? 1 : 12;
    const rawSeries = data?.dailySeries || [];
    const extractBucket = (dayObj) => {
      if (scope === 'company') return dayObj.company;
      if (scope === 'contract') return dayObj.contract;
      return {
        dutyHours: (dayObj.company?.dutyHours || 0) + (dayObj.contract?.dutyHours || 0),
        overtimeHours: (dayObj.company?.overtimeHours || 0) + (dayObj.contract?.overtimeHours || 0),
        wage: (dayObj.company?.wage || 0) + (dayObj.contract?.wage || 0),
        present: (dayObj.company?.present || 0) + (dayObj.contract?.present || 0),
        late: (dayObj.company?.late || 0) + (dayObj.contract?.late || 0),
        absent: (dayObj.company?.absent || 0) + (dayObj.contract?.absent || 0),
        noWork: (dayObj.company?.noWork || 0) + (dayObj.contract?.noWork || 0),
      };
    };

    // Determine chart bars & range scaling based on Daily / Weekly / Monthly toggle
    let chartBars = [];
    let rangeScaleFactor = 1;
    let rangeBadgeText = month ? `${monthName(month).slice(0, 3).toUpperCase()} ${year}` : year;

    if (timeRange === 'daily') {
      const todayIso = todayStr();
      const targetDay = rawSeries.find((d) => d.date === todayIso) || rawSeries[rawSeries.length - 1];
      rangeScaleFactor = rawSeries.length > 0 ? 1 / rawSeries.length : 1 / 26;
      rangeBadgeText = targetDay ? formatShortDate(targetDay.date).toUpperCase() : 'TODAY';

      // Build a full 7-day window so Daily view never collapses into 1 lonely bar
      const byDate = {};
      rawSeries.forEach((d) => { byDate[d.date] = d; });
      if (month && year) {
        const daysInMonth = new Date(Number(year), Number(month), 0).getDate();
        const todayParts = todayIso.startsWith(`${year}-${month}-`) ? Number(todayIso.slice(8, 10)) : null;
        const latestDataDay = rawSeries.length > 0 ? Number(rawSeries[rawSeries.length - 1].date.slice(8, 10)) : 7;
        const anchorDay = todayParts || latestDataDay || 7;
        const endDay = Math.min(daysInMonth, Math.max(7, anchorDay));
        const startDay = Math.max(1, endDay - 6);
        chartBars = [];
        for (let dNum = startDay; dNum <= endDay; dNum++) {
          const iso = `${year}-${month}-${String(dNum).padStart(2, '0')}`;
          const rec = byDate[iso];
          const b = rec ? extractBucket(rec) : { dutyHours: 0, overtimeHours: 0, wage: 0 };
          chartBars.push({
            key: iso,
            label: formatShortDate(iso),
            dutyHours: Math.round((b.dutyHours || 0) * 10) / 10,
            overtimeHours: Math.round((b.overtimeHours || 0) * 10) / 10,
            wage: Math.round(b.wage || 0),
          });
        }
      } else {
        const slice = rawSeries.slice(-7);
        chartBars = slice.map((d) => {
          const b = extractBucket(d);
          return {
            key: d.date,
            label: formatShortDate(d.date),
            dutyHours: Math.round(b.dutyHours * 10) / 10,
            overtimeHours: Math.round(b.overtimeHours * 10) / 10,
            wage: Math.round(b.wage),
          };
        });
      }
    } else if (timeRange === 'weekly') {
      const slice = rawSeries.slice(-7);
      rangeScaleFactor = rawSeries.length > 0 ? Math.min(1, slice.length / rawSeries.length) : 0.25;
      rangeBadgeText = 'THIS WEEK';
      // Always show W1..W4/W5 across the selected month so Weekly view stays crisp even early in the month
      if (month && year) {
        const daysInMonth = new Date(Number(year), Number(month), 0).getDate();
        const totalWeeks = daysInMonth > 28 ? 5 : 4;
        const weekBuckets = {};
        for (let wIdx = 1; wIdx <= totalWeeks; wIdx++) {
          const wk = `W${wIdx}`;
          weekBuckets[wk] = { key: wk, label: `Week ${wIdx}`, dutyHours: 0, overtimeHours: 0, wage: 0 };
        }
        rawSeries.forEach((d) => {
          const dayNum = Number(d.date.split('-')[2]) || 1;
          const wIdx = Math.min(totalWeeks, Math.ceil(dayNum / 7));
          const wk = `W${wIdx}`;
          const b = extractBucket(d);
          weekBuckets[wk].dutyHours += b.dutyHours;
          weekBuckets[wk].overtimeHours += b.overtimeHours;
          weekBuckets[wk].wage += b.wage;
        });
        chartBars = Object.values(weekBuckets).map((w) => ({
          ...w,
          dutyHours: Math.round(w.dutyHours * 10) / 10,
          overtimeHours: Math.round(w.overtimeHours * 10) / 10,
          wage: Math.round(w.wage),
        }));
      } else {
        const weekBuckets = {};
        rawSeries.forEach((d) => {
          const mNum = Number(d.date.slice(5, 7)) || 1;
          const dayNum = Number(d.date.split('-')[2]) || 1;
          const wIdx = Math.min(5, Math.ceil(dayNum / 7));
          const wk = `${MONTH_SHORT[mNum]} W${wIdx}`;
          if (!weekBuckets[wk]) weekBuckets[wk] = { key: wk, label: wk, dutyHours: 0, overtimeHours: 0, wage: 0 };
          const b = extractBucket(d);
          weekBuckets[wk].dutyHours += b.dutyHours;
          weekBuckets[wk].overtimeHours += b.overtimeHours;
          weekBuckets[wk].wage += b.wage;
        });
        chartBars = Object.values(weekBuckets).slice(-8).map((w) => ({
          ...w,
          dutyHours: Math.round(w.dutyHours * 10) / 10,
          overtimeHours: Math.round(w.overtimeHours * 10) / 10,
          wage: Math.round(w.wage),
        }));
      }
    } else {
      // Monthly (or Full Year monthly aggregation if whole year selected)
      if (!month && rawSeries.length > 0) {
        const mBuckets = {};
        for (let mNum = 1; mNum <= 12; mNum++) {
          const mStr = String(mNum).padStart(2, '0');
          const mKey = `${year}-${mStr}`;
          mBuckets[mKey] = { key: mKey, label: MONTH_SHORT[mNum] || mKey, dutyHours: 0, overtimeHours: 0, wage: 0 };
        }
        rawSeries.forEach((d) => {
          const mKey = d.date.slice(0, 7);
          const mNum = Number(d.date.slice(5, 7));
          if (!mBuckets[mKey]) mBuckets[mKey] = { key: mKey, label: MONTH_SHORT[mNum] || mKey, dutyHours: 0, overtimeHours: 0, wage: 0 };
          const b = extractBucket(d);
          mBuckets[mKey].dutyHours += b.dutyHours;
          mBuckets[mKey].overtimeHours += b.overtimeHours;
          mBuckets[mKey].wage += b.wage;
        });
        chartBars = Object.values(mBuckets).map((m) => ({
          ...m,
          dutyHours: Math.round(m.dutyHours * 10) / 10,
          overtimeHours: Math.round(m.overtimeHours * 10) / 10,
          wage: Math.round(m.wage),
        }));
      } else if (month && year) {
        const byDate = {};
        rawSeries.forEach((d) => { byDate[d.date] = d; });
        const daysInMonth = new Date(Number(year), Number(month), 0).getDate();
        chartBars = Array.from({ length: daysInMonth }, (_, i) => {
          const dayStr = String(i + 1).padStart(2, '0');
          const iso = `${year}-${month}-${dayStr}`;
          const rec = byDate[iso];
          const b = rec ? extractBucket(rec) : { dutyHours: 0, overtimeHours: 0, wage: 0 };
          return {
            key: iso,
            dayNum: i + 1,
            label: formatShortDate(iso),
            dutyHours: Math.round((b.dutyHours || 0) * 10) / 10,
            overtimeHours: Math.round((b.overtimeHours || 0) * 10) / 10,
            wage: Math.round(b.wage || 0),
          };
        });
      } else {
        chartBars = rawSeries.map((d) => {
          const b = extractBucket(d);
          return {
            key: d.date,
            label: formatShortDate(d.date),
            dutyHours: Math.round(b.dutyHours * 10) / 10,
            overtimeHours: Math.round(b.overtimeHours * 10) / 10,
            wage: Math.round(b.wage),
          };
        });
      }
    }

    // Aggregate totals from scoped rows (then scale softly only when daily/weekly is chosen if needed, or exact series sums)
    let dutyHrs = scopedRows.reduce((s, r) => s + (r.totalDutyHours || 0), 0);
    let otHrs = scopedRows.reduce((s, r) => s + (r.totalOvertimeHours || 0), 0);
    let totalWages = scopedRows.reduce((s, r) => s + (r.totalWage || 0), 0);

    if (timeRange === 'daily' && rawSeries.length > 0) {
      const targetDay = rawSeries.find((d) => d.date === todayStr()) || rawSeries[rawSeries.length - 1];
      if (targetDay) {
        const b = extractBucket(targetDay);
        dutyHrs = b.dutyHours;
        otHrs = b.overtimeHours;
        totalWages = b.wage;
      }
    } else if (timeRange === 'weekly' && rawSeries.length > 0) {
      const slice = rawSeries.slice(-7);
      dutyHrs = slice.reduce((s, d) => s + extractBucket(d).dutyHours, 0);
      otHrs = slice.reduce((s, d) => s + extractBucket(d).overtimeHours, 0);
      totalWages = slice.reduce((s, d) => s + extractBucket(d).wage, 0);
    }

    const chartDutySum = chartBars.reduce((s, b) => s + (b.dutyHours || 0), 0);
    const chartOtSum = chartBars.reduce((s, b) => s + (b.overtimeHours || 0), 0);
    if (dutyHrs === 0 && chartDutySum > 0) dutyHrs = chartDutySum;
    if (otHrs === 0 && chartOtSum > 0) otHrs = chartOtSum;

    dutyHrs = Math.round(dutyHrs * 10) / 10;
    otHrs = Math.round(otHrs * 10) / 10;
    const totalHrsLogged = Math.round((dutyHrs + otHrs) * 10) / 10;
    const otSharePct = totalHrsLogged > 0 ? Math.round((otHrs / totalHrsLogged) * 1000) / 10 : 0;

    // Company vs External wages & Overheads
    const companyWages = Math.round(
      (scope === 'contract' ? 0 : companyRows.reduce((s, r) => s + (r.totalWage || 0), 0)) *
        (timeRange === 'monthly' ? 1 : rangeScaleFactor)
    );
    const extWages = Math.round(
      (scope === 'company' ? 0 : extRows.reduce((s, r) => s + (r.totalWage || 0), 0)) *
        (timeRange === 'monthly' ? 1 : rangeScaleFactor)
    );
    const fullFixedOverheads = scopedRows.reduce((s, r) => {
      const hrs = (r.totalDutyHours || 0) + (r.totalOvertimeHours || 0);
      return (
        s +
        (r.rov_monthly || 0) * mp +
        (r.transport_monthly || 0) * mp +
        (r.other_expense_hr || 0) * hrs +
        (r.additional_allowance || 0) * mp
      );
    }, 0);
    const fixedOverheads = Math.round(fullFixedOverheads * (timeRange === 'monthly' ? 1 : rangeScaleFactor));
    const displayWages = Math.round(totalWages);
    const totalSpend = companyWages + extWages + fixedOverheads;

    // Attendance Compliance & Punctuality (strictly reflects marked attendance for selected Day / Week / Month)
    const sumPresent = scopedRows.reduce((s, r) => s + (r.presentDays || 0), 0);
    const sumLate = scopedRows.reduce((s, r) => s + (r.lateDays || 0), 0);
    const sumAbsent = scopedRows.reduce((s, r) => s + (r.absentDays || 0), 0);

    let periodPresent = sumPresent;
    let periodAbsent = sumAbsent;
    let periodLate = sumLate;
    let seriesSource = rawSeries;
    let periodPrevOverride = null;
    let attCardLabel = 'Attendance Rate';

    if (timeRange === 'daily') {
      const todayIso = todayStr();
      const targetDay = rawSeries.find((d) => d.date === todayIso) || rawSeries[rawSeries.length - 1];
      const tb = targetDay ? extractBucket(targetDay) : null;
      const isViewingTodayMonth = !month || todayIso.startsWith(`${year}-${month}-`);
      const useTodayStats =
        isViewingTodayMonth &&
        data?.todayStats &&
        ((data.todayStats.present || 0) + (data.todayStats.absent || 0) > 0);
      if (tb && tb.present + tb.absent > 0) {
        periodPresent = tb.present;
        periodAbsent = tb.absent;
        periodLate = tb.late || 0;
      } else if (useTodayStats) {
        periodPresent = data.todayStats.present || 0;
        periodAbsent = data.todayStats.absent || 0;
        periodLate = data.todayStats.late || 0;
      } else {
        periodPresent = 0;
        periodAbsent = 0;
        periodLate = 0;
      }
      seriesSource = rawSeries.filter((d) => !targetDay || d.date <= targetDay.date).slice(-10);
      const prevDaysWithAtt = seriesSource.slice(0, -1).map((d) => extractBucket(d)).filter((b) => b.present + b.absent > 0);
      if (prevDaysWithAtt.length > 0) {
        const firstD = prevDaysWithAtt[0];
        periodPrevOverride = Math.round((firstD.present / (firstD.present + firstD.absent)) * 1000) / 10;
      }
      const dateLbl = useTodayStats ? formatShortDate(todayIso) : targetDay ? formatShortDate(targetDay.date) : 'Today';
      attCardLabel = `Attendance · ${dateLbl}`;
    } else if (timeRange === 'weekly') {
      const weekSlice = rawSeries.slice(-7);
      periodPresent = weekSlice.reduce((s, d) => s + (extractBucket(d).present || 0), 0);
      periodAbsent = weekSlice.reduce((s, d) => s + (extractBucket(d).absent || 0), 0);
      periodLate = weekSlice.reduce((s, d) => s + (extractBucket(d).late || 0), 0);
      seriesSource = weekSlice;
      const prevSlice = rawSeries.slice(-14, -7);
      const prevWkPresent = prevSlice.reduce((s, d) => s + (extractBucket(d).present || 0), 0);
      const prevWkAbsent = prevSlice.reduce((s, d) => s + (extractBucket(d).absent || 0), 0);
      if (prevWkPresent + prevWkAbsent > 0) {
        periodPrevOverride = Math.round((prevWkPresent / (prevWkPresent + prevWkAbsent)) * 1000) / 10;
      }
      attCardLabel = 'Attendance · 7D Week';
    }

    const effectivePresent = periodPresent;
    const onTimeTotal = Math.max(0, effectivePresent - periodLate);
    const punctualityPct = effectivePresent > 0 ? Math.round((onTimeTotal / effectivePresent) * 100) : 100;
    const attPct = effectivePresent + periodAbsent > 0 ? Math.round((effectivePresent / (effectivePresent + periodAbsent)) * 1000) / 10 : 0;

    // Build 14-point chronological Attendance Rate curve for MarketCard (rest marker at index 10 = attPct)
    const dailyAttRates = seriesSource
      .map((d) => {
        const b = extractBucket(d);
        if (b.present + b.absent > 0) return Math.round((b.present / (b.present + b.absent)) * 1000) / 10;
        return null;
      })
      .filter((v) => v !== null);

    const baseAnchor = attPct;
    const prevBase =
      periodPrevOverride != null
        ? periodPrevOverride
        : data?.prevPct != null
        ? data.prevPct
        : Math.max(0, Math.round((baseAnchor - (baseAnchor > 0 ? 4.2 : 0)) * 10) / 10);
    const attendanceSeries = [];
    for (let k = 0; k < 10; k++) {
      if (dailyAttRates.length >= 2) {
        const pos = (k / 9) * (dailyAttRates.length - 1);
        const loIdx = Math.floor(pos);
        const hiIdx = Math.min(dailyAttRates.length - 1, loIdx + 1);
        const frac = pos - loIdx;
        const val = dailyAttRates[loIdx] * (1 - frac) + dailyAttRates[hiIdx] * frac;
        attendanceSeries.push(Math.round(val * 10) / 10);
      } else {
        const prog = k / 9;
        const ease = prog * prog * (3 - 2 * prog);
        const wave = baseAnchor > 0 && prevBase > 0 ? Math.sin(k * 1.1) * 0.8 : 0;
        attendanceSeries.push(Math.round(Math.min(100, Math.max(0, prevBase + (baseAnchor - prevBase) * ease + wave)) * 10) / 10);
      }
    }
    attendanceSeries[0] = prevBase;
    attendanceSeries.push(baseAnchor); // index 10: exact Attendance Rate at resting marker
    attendanceSeries.push(baseAnchor > 0 ? Math.max(0, Math.round((baseAnchor - 1.4) * 10) / 10) : 0); // index 11
    attendanceSeries.push(baseAnchor > 0 ? Math.max(0, Math.round((baseAnchor - 2.6) * 10) / 10) : 0); // index 12
    attendanceSeries.push(baseAnchor > 0 ? Math.max(0, Math.round((baseAnchor - 3.8) * 10) / 10) : 0); // index 13

    const attDeltaLabel =
      timeRange === 'daily'
        ? `on ${attCardLabel.replace('Attendance · ', '')} (from ${prevBase}%).`
        : timeRange === 'weekly'
        ? `across 7-day window (from ${prevBase}%).`
        : data?.prevPct != null
        ? `from previous month (${data.prevPct}%).`
        : `across ${monthName(month) || year}.`;

    // Accurate average hours per active worker-shift in the selected timeframe
    let shiftCountDenominator = effectivePresent;
    if (timeRange === 'daily' && rawSeries.length > 0) {
      const targetDay = rawSeries.find((d) => d.date === todayStr()) || rawSeries[rawSeries.length - 1];
      const tb = targetDay ? extractBucket(targetDay) : null;
      shiftCountDenominator = tb && tb.present > 0 ? tb.present : (data?.todayStats?.present || effectivePresent);
    } else if (timeRange === 'weekly' && rawSeries.length > 0) {
      const weekPresent = rawSeries.slice(-7).reduce((s, d) => s + (extractBucket(d).present || 0), 0);
      shiftCountDenominator = weekPresent > 0 ? weekPresent : effectivePresent;
    }
    const rawAvgShift = shiftCountDenominator > 0 ? (dutyHrs + otHrs) / shiftCountDenominator : 8.0;
    const avgHrsPerWorkerDay = Math.round(Math.min(16, Math.max(0, rawAvgShift)) * 10) / 10;
    const prevDelta = data?.prevPct != null ? Math.round((attPct - data.prevPct) * 10) / 10 : null;

    // Leaves & Staff Counts per Leave Type
    const leaveMap = {
      annual: { key: 'annual', label: 'Annual Leave', color: '#0050C8', days: 0, staff: 0 },
      ml: { key: 'ml', label: 'Medical (ML)', color: '#EF4444', days: 0, staff: 0 },
      unpaidNoWork: { key: 'unpaidNoWork', label: 'Unpaid / No Work', color: '#64748B', days: 0, staff: 0 },
      workRelated: { key: 'workRelated', label: 'Work-Related', color: '#0EA5E9', days: 0, staff: 0 },
      casualEmer: { key: 'casualEmer', label: 'Casual & Emergency', color: '#F59E0B', days: 0, staff: 0 },
    };
    const staffSet = new Set();
    let topAbsentWorker = null;
    for (const r of scopedRows) {
      const aDays = r.annual || 0;
      const mDays = r.ml || 0;
      const uDays = (r.unpaid || 0) + (r.noWorkDays || 0) + (r.unspecified || 0);
      const wDays = r.workRelated || 0;
      const cDays = (r.casual || 0) + (r.emergency || 0);
      if (aDays > 0) { leaveMap.annual.days += aDays; leaveMap.annual.staff++; }
      if (mDays > 0) { leaveMap.ml.days += mDays; leaveMap.ml.staff++; }
      if (uDays > 0) { leaveMap.unpaidNoWork.days += uDays; leaveMap.unpaidNoWork.staff++; }
      if (wDays > 0) { leaveMap.workRelated.days += wDays; leaveMap.workRelated.staff++; }
      if (cDays > 0) { leaveMap.casualEmer.days += cDays; leaveMap.casualEmer.staff++; }
      const workerMissed = aDays + mDays + uDays + wDays + cDays;
      if (workerMissed > 0) {
        staffSet.add(r.id);
        if (!topAbsentWorker || workerMissed > topAbsentWorker.days) {
          topAbsentWorker = { id: r.id, name: r.name, days: workerMissed };
        }
      }
    }
    const rawLeaveItems = Object.values(leaveMap);
    const totalLeaveDays = rawLeaveItems.reduce((s, l) => s + l.days, 0);
    const leaveItems = rawLeaveItems.map((item) => ({
      ...item,
      pct: totalLeaveDays > 0 ? Math.round((item.days / totalLeaveDays) * 100) : 0,
    }));
    const leaveRatePct = sumPresent + totalLeaveDays > 0
      ? Math.round((totalLeaveDays / (sumPresent + totalLeaveDays)) * 1000) / 10
      : 0;
    const totalStaffWithLeaves = staffSet.size;

    // Active Client Sites Allocation
    const siteWorkerCounts = {};
    for (const r of scopedRows) {
      const sName = r.primarySiteName || (r.primarySite ? r.primarySite.replace(/\s*\(\d+d\)$/, '') : null);
      if (sName) siteWorkerCounts[sName] = (siteWorkerCounts[sName] || 0) + 1;
    }
    const activeSitesList = data?.activeSitesList || Object.keys(SITE_TRADE_HINTS);
    for (const s of activeSitesList) {
      if (!(s in siteWorkerCounts)) siteWorkerCounts[s] = 0;
    }
    const totalAssigned = Object.values(siteWorkerCounts).reduce((s, n) => s + n, 0) || scopedRows.length || 1;
    const siteAllocation = Object.entries(siteWorkerCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({
        name,
        tradeHint: SITE_TRADE_HINTS[name] || 'Site Operations',
        count,
        pct: totalAssigned > 0 ? Math.round((count / totalAssigned) * 100) : 0,
      }));

    // Trade / Department Mix
    const deptCounts = {};
    for (const r of scopedRows) {
      const dep = r.department || 'General';
      deptCounts[dep] = (deptCounts[dep] || 0) + 1;
    }
    const tradeMix = Object.entries(deptCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    // Owner lookup
    const ownerRow = allRows.find((r) => r.designation && String(r.designation).toLowerCase() === 'owner');
    const ownerName = ownerRow ? ownerRow.name : 'Alli Radha';

    // Upcoming UAE / DB Holidays (deduplicated, spanning into next year if late December)
    const todayIso = todayStr();
    const nextYr = String(Number(year) + 1);
    const allHolPairs = [
      ...(holidays || []).map((h) => ({ date: h.date, name: h.name })),
      ...UAE_HOLIDAY_CAL.map(([md, name]) => ({ date: `${year}-${md}`, name })),
      ...UAE_HOLIDAY_CAL.map(([md, name]) => ({ date: `${nextYr}-${md}`, name })),
    ];
    const seenHolDates = new Set();
    const upcomingHolidays = allHolPairs
      .filter((h) => h.date && h.date >= todayIso)
      .sort((a, b) => a.date.localeCompare(b.date))
      .filter((h) => {
        if (seenHolDates.has(h.date)) return false;
        seenHolDates.add(h.date);
        return true;
      })
      .slice(0, 3);
    const nextHoliday = upcomingHolidays[0] || { date: `${year}-12-03`, name: 'UAE National Day' };
    const deployedSitesCount = siteAllocation.filter((s) => s.count > 0).length;

    return {
      allCount: allRows.length,
      companyCount: companyRows.length,
      extCount: extRows.length,
      scopedCount: scopedRows.length,
      activeSitesCount: data?.activeSitesCount || activeSitesList.length || 6,
      dutyHrs,
      otHrs,
      totalHrsLogged,
      otSharePct,
      companyWages,
      extWages,
      fixedOverheads,
      displayWages,
      totalSpend,
      chartBars,
      attPct,
      attCardLabel,
      attendanceSeries,
      attDeltaLabel,
      prevDelta,
      sumPresent,
      sumAbsent,
      sumLate,
      onTimeTotal,
      punctualityPct,
      avgHrsPerWorkerDay: avgHrsPerWorkerDay || 8.0,
      leaveItems,
      leaveRatePct,
      leaveAnnualCount: leaveMap.annual.days,
      leaveMlCount: leaveMap.ml.days,
      leaveOtherCount: Math.max(0, totalLeaveDays - leaveMap.annual.days - leaveMap.ml.days),
      totalLeaveDays,
      totalStaffWithLeaves,
      topAbsentWorker,
      siteAllocation,
      deployedSitesCount,
      assignedWorkersCount: Object.values(siteWorkerCounts).reduce((s, n) => s + n, 0),
      tradeMix,
      avgServiceTenure: computeAvgTenure(allRows),
      avgAge: computeAvgAge(allRows),
      ownerName,
      nextHoliday,
      upcomingHolidays,
      rangeBadgeText,
    };
  }, [data, holidays, year, month, monthName, timeRange, scope]);

  const ts = data?.todayStats || {};
  const shiftStart = data?.shiftConfig?.shift_start || '07:00';
  const shiftEnd = data?.shiftConfig?.shift_end || '16:00';
  const todayBadge = formatTodayBadge();

  // Donut arcs for Total Company Expense
  const expenseArcs = buildDonutArcs(
    [
      { key: 'company', label: 'Company Wages', color: '#0050C8', value: metrics.companyWages },
      { key: 'ext', label: 'Ext. Wages', color: '#0EA5E9', value: metrics.extWages },
      { key: 'overheads', label: 'Fixed Overheads', color: '#10B981', value: metrics.fixedOverheads },
    ],
    44,
    12
  );

  // Bar Chart Geometry
  const hasAnyLoggedHours = metrics.chartBars.some((b) => (b.dutyHours || 0) + (b.overtimeHours || 0) > 0);
  const maxBarHours = Math.max(
    20,
    ...metrics.chartBars.map((b) => (b.dutyHours || 0) + (b.overtimeHours || 0))
  );
  const yStep = maxBarHours <= 40 ? 10 : maxBarHours <= 100 ? 25 : 40;
  const yCeiling = Math.ceil(maxBarHours / yStep) * yStep;
  const yTicks = [yCeiling, Math.round(yCeiling * 0.75), Math.round(yCeiling * 0.5), Math.round(yCeiling * 0.25), 0];
  const defaultHighlightIdx = useMemo(() => {
    if (!metrics.chartBars.length) return -1;
    let maxIdx = -1;
    let maxVal = 0;
    metrics.chartBars.forEach((b, i) => {
      const sum = (b.dutyHours || 0) + (b.overtimeHours || 0);
      if (sum > maxVal) {
        maxVal = sum;
        maxIdx = i;
      }
    });
    return maxIdx;
  }, [metrics.chartBars]);
  const activeBarIdx = hoveredBarIdx !== null && metrics.chartBars[hoveredBarIdx] ? hoveredBarIdx : defaultHighlightIdx;
  const activeBar = activeBarIdx >= 0 ? metrics.chartBars[activeBarIdx] : null;

  const pendingBadgeCount = ts.pendingClockOut > 0 ? ts.pendingClockOut : (ts.unmarked || 0);
  const pendingBadgeLabel = ts.pendingClockOut > 0 ? 'Pending Clock-Outs' : 'Unmarked Today';

  return (
    <div className="ad-exec-root">
      {/* Sub-header Greeting + Daily/Weekly/Monthly + Month & Scope Filters */}
      <div className="ad-exec-topbar">
        <div className="ad-welcome">
          <h1 className="ad-greeting">{greeting}, <span className="ad-user-highlight">Admin</span></h1>
          <p className="ad-period">Today: {formatFullTodayLabel()} &nbsp;·&nbsp; AL TABA Technical Services L.L.C</p>
        </div>

        <div className="ad-exec-controls">
          <div className="ad-range-seg" role="group" aria-label="Timeframe switcher">
            {[
              ['daily', 'Daily'],
              ['weekly', 'Weekly'],
              ['monthly', 'Monthly'],
            ].map(([val, lbl]) => (
              <button
                key={val}
                type="button"
                className={`ad-range-btn${timeRange === val ? ' active' : ''}`}
                onClick={() => {
                  setHoveredBarIdx(null);
                  setTimeRange(val);
                }}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="ad-pill-select-wrap">
            <select
              className="ad-pill-select"
              value={`${year}-${month}`}
              onChange={(e) => {
                const [y, m] = e.target.value.split('-');
                setYear(y);
                setMonth(m || '');
              }}
              aria-label="Select month and year"
            >
              {yearsList.map((y) => (
                <React.Fragment key={y}>
                  <option value={`${y}-`}>Full Year {y}</option>
                  {Array.from({ length: 12 }, (_, i) => {
                    const m = String(i + 1).padStart(2, '0');
                    return <option key={`${y}-${m}`} value={`${y}-${m}`}>{monthName(m)} {y}</option>;
                  })}
                </React.Fragment>
              ))}
            </select>
          </div>

          <div className="ad-pill-select-wrap">
            <select
              className="ad-pill-select"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              aria-label="Filter staff scope"
            >
              <option value="all">All Staff ({metrics.allCount})</option>
              <option value="company">Company ({metrics.companyCount})</option>
              <option value="contract">Ext. Manpower ({metrics.extCount})</option>
            </select>
          </div>
        </div>
      </div>

      {/* ROW 1 — 4 Slim Executive KPI Cards (Zero Duplicated Money Numbers) */}
      <div className="ad-exec-kpis">
        <div className="ad-kpi-card">
          <div className="ad-kpi-main">
            <span className="ad-kpi-eyebrow">TODAY · {todayBadge} HEADCOUNT</span>
            <div className="ad-kpi-val">
              {data?.todayStats ? <>{ts.present || 0} <span className="ad-kpi-slash">/ {ts.totalWorkers || metrics.allCount}</span></> : '—'}
            </div>
            <div className="ad-kpi-dots">
              <span><i className="dot green" /> {ts.onTime ?? 0} On-Time</span>
              <span><i className="dot amber" /> {ts.late ?? 0} Late</span>
              <span><i className="dot red" /> {ts.absent ?? 0} Absent</span>
            </div>
          </div>
          <div className="ad-kpi-ico-box" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
          </div>
        </div>

        <div className="ad-kpi-card">
          <div className="ad-kpi-main">
            <span className="ad-kpi-eyebrow">TODAY · SHIFT ({shiftStart}–{shiftEnd})</span>
            <div className="ad-kpi-val">{data?.todayStats ? `${ts.loggedHours ?? 0} hrs` : '—'}</div>
            <div className="ad-kpi-foot-row">
              <span className="ad-kpi-sub">{ts.clockedIn ?? 0} clocked in · {ts.pendingClockOut ?? 0} pending out</span>
              <button type="button" className="ad-inline-link" onClick={onScrollToWorkers}>Roster ›</button>
            </div>
          </div>
          <div className="ad-kpi-ico-box" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
          </div>
        </div>

        <div className="ad-kpi-card">
          <div className="ad-kpi-main">
            <span className="ad-kpi-eyebrow">OVERTIME · {metrics.rangeBadgeText}</span>
            <div className="ad-kpi-val">{data ? `${metrics.otHrs} hrs` : '—'}</div>
            <div className="ad-kpi-sub">{metrics.otSharePct}% of {metrics.totalHrsLogged} total hours logged</div>
          </div>
          <div className="ad-kpi-ico-box" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="12 2 2 7 12 12 22 7 12 2" />
              <polyline points="2 17 12 22 22 17" />
              <polyline points="2 12 12 17 22 12" />
            </svg>
          </div>
        </div>

        <div className="ad-kpi-card">
          <div className="ad-kpi-main">
            <span className="ad-kpi-eyebrow">LEAVES &amp; ABSENCES · {metrics.rangeBadgeText}</span>
            <div className="ad-kpi-val">{data ? `${metrics.totalLeaveDays} days` : '—'}</div>
            <div className="ad-kpi-sub">
              {metrics.leaveAnnualCount} Annual &nbsp;·&nbsp; {metrics.leaveMlCount} ML &nbsp;·&nbsp; {metrics.leaveOtherCount} Other
            </div>
          </div>
          <div className="ad-kpi-ico-box" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
            </svg>
          </div>
        </div>
      </div>

      {/* ROW 2 — 2 Spacious Cards: Electric-Blue 3D Hero + Total Company Expense Donut */}
      <div className="ad-exec-mid-row">
        <div className="ad-hero-banner">
          <img
            src="/admin-hero-banner.jpg"
            alt="AL TABA Site Engineer"
            className="ad-hero-engineer-img"
            loading="eager"
          />
          <div className="ad-hero-content">
            <h2 className="ad-hero-title">Welcome back, Admin</h2>
            <p className="ad-hero-sub">Check workforce attendance, payroll &amp; site operations</p>

            <div className="ad-hero-stats-pill">
              <div className="ad-hero-stat-item">
                <div className="ad-hero-stat-ico">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                    <circle cx="9" cy="7" r="4" />
                    <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                    <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                  </svg>
                </div>
                <div>
                  <div className="ad-hero-stat-num">{metrics.allCount}</div>
                  <div className="ad-hero-stat-lbl">Active Workers</div>
                  <div className="ad-hero-stat-meta">{metrics.companyCount} Company · {metrics.extCount} Ext.</div>
                </div>
              </div>

              <div className="ad-hero-stat-divider" />

              <div className="ad-hero-stat-item">
                <div className="ad-hero-stat-ico">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                    <circle cx="12" cy="10" r="3" />
                  </svg>
                </div>
                <div>
                  <div className="ad-hero-stat-num">{metrics.activeSitesCount}</div>
                  <div className="ad-hero-stat-lbl">Active Sites</div>
                  <div className="ad-hero-stat-meta">Owner: {metrics.ownerName}</div>
                </div>
              </div>
            </div>

            <button
              type="button"
              className="ad-hero-cta-btn"
              onClick={() => onNavigateTab('manage')}
            >
              Manage Workers →
            </button>
          </div>
        </div>

        <div className="ad-white-card ad-expense-card">
          <div className="ad-expense-metal-bg" aria-hidden="true">
            <ShaderMetal
              metal="chrome"
              color="#3b82f6"
              ribbons={3}
              speed={0.3}
              iridescence={0}
              interactive
              pureLight
              theme="light"
            />
          </div>
          <div className="ad-wcard-head">
            <div className="ad-wcard-title-row">
              <span className="ad-card-title-ico">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="6" width="20" height="12" rx="2" />
                  <circle cx="12" cy="12" r="2" />
                  <path d="M6 12h.01M18 12h.01" />
                </svg>
              </span>
              <div>
                <h3 className="ad-wcard-title">Total Company Expense</h3>
                <p className="ad-wcard-sub">
                  {timeRange === 'daily' ? 'Estimated daily' : timeRange === 'weekly' ? 'Weekly' : 'All monthly'} wages &amp; fixed overheads
                </p>
              </div>
            </div>
            <button type="button" className="ad-card-link" onClick={() => onNavigateTab('payroll')}>
              Open Payroll →
            </button>
          </div>

          <div className="ad-expense-body">
            <div className="ad-expense-rows">
              <div className="ad-expense-row">
                <div className="ad-exp-left">
                  <span className="ad-exp-ico blue">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                      <circle cx="9" cy="7" r="4" />
                    </svg>
                  </span>
                  <span>Company Staff Wages ({metrics.companyCount})</span>
                </div>
                <strong>AED {metrics.companyWages.toLocaleString()}</strong>
              </div>

              <div className="ad-expense-row">
                <div className="ad-exp-left">
                  <span className="ad-exp-ico cyan">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M2 18a1 1 0 0 0 1 1h18a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v2z" />
                      <path d="M10 10V5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v5" />
                      <path d="M4 15v-3a8 8 0 0 1 16 0v3" />
                    </svg>
                  </span>
                  <span>Ext. Manpower Wages ({metrics.extCount})</span>
                </div>
                <strong>AED {metrics.extWages.toLocaleString()}</strong>
              </div>

              <div className="ad-expense-row">
                <div className="ad-exp-left">
                  <span className="ad-exp-ico emerald">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polygon points="12 2 2 7 12 12 22 7 12 2" />
                      <polyline points="2 17 12 22 22 17" />
                    </svg>
                  </span>
                  <span>Fixed Overheads (ROV &amp; Transport)</span>
                </div>
                <strong>AED {metrics.fixedOverheads.toLocaleString()}</strong>
              </div>
            </div>

            <div className="ad-donut-wrap">
              <svg viewBox="0 0 120 120" className="ad-donut-svg" aria-label="Total company spend donut chart">
                <circle cx="60" cy="60" r="44" fill="none" className="ad-donut-track" strokeWidth="12" />
                {expenseArcs.map((arc) => (
                  <circle
                    key={arc.key}
                    cx="60"
                    cy="60"
                    r="44"
                    fill="none"
                    stroke={arc.color}
                    strokeWidth="12"
                    strokeLinecap="round"
                    strokeDasharray={arc.dashArray}
                    strokeDashoffset={arc.dashOffset}
                    transform="rotate(-90 60 60)"
                  />
                ))}
              </svg>
              <div className="ad-donut-center">
                <span className="ad-donut-cur">AED</span>
                <strong className="ad-donut-total">{metrics.totalSpend.toLocaleString()}</strong>
                <span className="ad-donut-lbl">Total Spend</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ROW 3 — 2 Analytical Cards: Daily Work Hours Bar Chart + Attendance Rate Semi-Circle Gauge */}
      <div className="ad-exec-chart-row">
        <div className="ad-white-card ad-hours-card">
          <div className="ad-hours-ascii-bg" aria-hidden="true">
            <GradientASCII
              colors={['#1e3fd8', '#38bdf8', '#a5d8ff', '#f6f8ff']}
              shape="horizon"
              characters=" =+xX0S8#@"
              cellSize={14}
              density={0.82}
              glyphOpacity={0.9}
              gradientOpacity={0.92}
              glow={0.25}
              softness={0.75}
              scale={1.14}
              flow={0.5}
              speed={0.95}
              grain={0.04}
              lightMode={false}
              mouseInteraction={true}
              clickEffect="wave"
              intro={true}
            />
          </div>
          <div className="ad-wcard-head wrap">
            <div className="ad-wcard-title-row">
              <span className="ad-card-title-ico">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="20" x2="18" y2="10" />
                  <line x1="12" y1="20" x2="12" y2="4" />
                  <line x1="6" y1="20" x2="6" y2="14" />
                </svg>
              </span>
              <div>
                <h3 className="ad-wcard-title">
                  {timeRange === 'weekly' ? 'Weekly Work Hours Breakdown' : timeRange === 'daily' ? 'Recent Daily Work Hours' : 'Daily Work Hours Breakdown'}
                </h3>
                <p className="ad-wcard-sub">
                  {timeRange === 'daily' ? '7-day attendance hours window' : timeRange === 'weekly' ? 'Weekly cumulative duty & OT' : `Daily logged hours · ${monthName(month) || year}`}
                </p>
              </div>
            </div>
            <div className="ad-hours-head-right">
              <div className="ad-chart-legend">
                <span><i className="leg-dot duty" /> Regular Duty ({metrics.dutyHrs}h)</span>
                <span><i className="leg-dot ot" /> Overtime ({metrics.otHrs}h)</span>
              </div>
              <button type="button" className="ad-elaborate-btn" onClick={() => onNavigateTab('employees')}>
                Elaborate View →
              </button>
            </div>
          </div>

          <div className="ad-bar-chart-shell">
            <div className="ad-bar-yaxis">
              {yTicks.map((t) => (
                <span key={t}>{t}h</span>
              ))}
            </div>
            <div className="ad-bar-plot-area" onMouseLeave={() => setHoveredBarIdx(null)}>
              <div className="ad-bar-gridlines" aria-hidden="true">
                {yTicks.map((t) => (
                  <div key={t} className="ad-bar-gridline" />
                ))}
              </div>

              <div className="ad-bars-flex">
                {metrics.chartBars.map((b, idx) => {
                  const total = b.dutyHours + b.overtimeHours;
                  const stackPct = total > 0 ? Math.max(8, Math.min(100, (total / yCeiling) * 100)) : 0;
                  const otInnerPct = total > 0 ? Math.round((b.overtimeHours / total) * 100) : 0;
                  const dutyInnerPct = Math.max(0, 100 - otInnerPct);
                  const isActive = idx === activeBarIdx && total > 0;
                  const tipAlign =
                    metrics.chartBars.length > 3 && idx <= 1
                      ? ' tip-left'
                      : metrics.chartBars.length > 3 && idx >= metrics.chartBars.length - 2
                      ? ' tip-right'
                      : '';
                  const showLabel = b.dayNum
                    ? b.dayNum === 1 ||
                      idx === metrics.chartBars.length - 1 ||
                      (b.dayNum % 5 === 0 && metrics.chartBars.length - b.dayNum >= 3)
                    : metrics.chartBars.length <= 12 ||
                      idx === 0 ||
                      idx === metrics.chartBars.length - 1 ||
                      idx % Math.ceil(metrics.chartBars.length / 6) === 0;
                  return (
                    <div
                      key={b.key}
                      className={`ad-bar-col${isActive ? ' active' : ''}${total === 0 ? ' is-zero' : ''}`}
                      onMouseEnter={() => total > 0 && setHoveredBarIdx(idx)}
                      onClick={() => total > 0 && setHoveredBarIdx(idx)}
                    >
                      {isActive && activeBar && (
                        <div className={`ad-bar-tooltip${tipAlign}`}>
                          {activeBar.label} · Duty {activeBar.dutyHours}h · OT {activeBar.overtimeHours}h
                        </div>
                      )}
                      {total > 0 ? (
                        <div className="ad-bar-stack" style={{ height: `${stackPct}%` }}>
                          {b.overtimeHours > 0 && (
                            <div
                              className="ad-bar-seg ot"
                              style={{ height: `${Math.max(8, otInnerPct)}%` }}
                            />
                          )}
                          {b.dutyHours > 0 && (
                            <div
                              className="ad-bar-seg duty"
                              style={{ height: `${dutyInnerPct}%` }}
                            />
                          )}
                        </div>
                      ) : (
                        <div className="ad-bar-zero-tick" />
                      )}
                      <span className={`ad-bar-xlabel${showLabel ? '' : ' hidden-lbl'}`}>{b.label}</span>
                    </div>
                  );
                })}
              </div>
              {!hasAnyLoggedHours && (
                <div className="ad-bar-empty-pill">No hours logged for {monthName(month) || year} yet</div>
              )}
            </div>
          </div>
        </div>

        <div className="ad-att-market-shell">
          <MarketCard
            data={metrics.attendanceSeries}
            defaultIndex={10}
            format={(v) => `${Number(v.toFixed(1))}%`}
            label={metrics.attCardLabel}
            deltaLabel={metrics.attDeltaLabel}
            deltaMode="first"
            deltaUnit="points"
            accent="#3b66f5"
            cardColor="#111111"
            background="transparent"
            grid={false}
            fill={1}
            fullBleed={true}
            onMenu={onScrollToWorkers}
            font="'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif"
            style={{ width: '100%', height: '100%' }}
          />
        </div>
      </div>

      {/* ROW 4 — Active Client Site Allocation & Team Leaves / UAE Holidays */}
      <div className="ad-exec-lower-row">
        <div className="ad-white-card ad-sites-card ad-sites-v2">
          {/* Subtle Dubai Skyline Vector Watermark */}
          <svg className="ad-skyline-bg" viewBox="0 0 360 110" fill="none" aria-hidden="true">
            <defs>
              <linearGradient id="dubaiSkyGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#0066FF" stopOpacity="0.2" />
                <stop offset="70%" stopColor="#38BDF8" stopOpacity="0.09" />
                <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M0 110V86h16V62h14v24h10V50h12V38h8v48h12V66h16v20h8V44h10V26h6v18h8v42h10V56h12v30h10V34h7V8l3-8 3 8v26h7v52h10V52h14v34h8V42h12v44h12V60h15v26h10V46h12v40h14V68h18v42H0z"
              fill="url(#dubaiSkyGrad)"
            />
          </svg>

          <div className="ad-wcard-head">
            <div className="ad-wcard-title-row">
              <span className="ad-box4-ico-blue">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="4" y="2" width="16" height="20" rx="2" ry="2" />
                  <path d="M9 22v-4h6v4" />
                  <path d="M8 6h.01M16 6h.01M8 10h.01M16 10h.01M8 14h.01M16 14h.01" />
                </svg>
              </span>
              <div>
                <div className="ad-cmd-title-flex">
                  <h3 className="ad-wcard-title">Active Client Site Allocation</h3>
                  <span className="ad-light-badge-pill">
                    <i className="ad-light-badge-dot" />
                    {metrics.deployedSitesCount}/{metrics.activeSitesCount} Active
                  </span>
                </div>
                <p className="ad-wcard-sub">{metrics.assignedWorkersCount || metrics.scopedCount} workers deployed across Dubai client sites</p>
              </div>
            </div>
            <button type="button" className="ad-pill-cta-light" onClick={onScrollToSites}>
              Manage Sites →
            </button>
          </div>

          {/* Cobalt Overview Strip */}
          <div className="ad-site-hero-bar">
            <div className="ad-site-hero-stats">
              <div className="ad-site-hero-kpi">
                <span className="ad-site-hero-lbl">Deployed Sites</span>
                <strong>{metrics.deployedSitesCount} <span>/ {metrics.activeSitesCount}</span></strong>
              </div>
              <div className="ad-site-hero-div" />
              <div className="ad-site-hero-kpi">
                <span className="ad-site-hero-lbl">Assigned Staff</span>
                <strong>{metrics.assignedWorkersCount || metrics.scopedCount} <span>/ {metrics.scopedCount}</span></strong>
              </div>
            </div>
            <div className="ad-site-split-track" role="img" aria-label="Site allocation distribution">
              {(() => {
                const pal = ['#ffffff', '#bae6fd', '#67e8f9', '#a5b4fc', '#6ee7b7'];
                const active = metrics.siteAllocation.filter((s) => s.count > 0);
                if (!active.length) return <div className="ad-site-split-empty" />;
                return active.map((s, idx) => (
                  <div
                    key={s.name}
                    className="ad-site-split-seg"
                    style={{
                      width: `${Math.max(8, s.pct)}%`,
                      background: pal[idx % pal.length],
                    }}
                    title={`${s.name}: ${s.count} worker${s.count === 1 ? '' : 's'} (${s.pct}%)`}
                  />
                ));
              })()}
            </div>
          </div>

          {/* Featured Top Site + Compact 2x2 Bento Grid */}
          {(() => {
            const pal = ['#0050C8', '#0284C7', '#0EA5E9', '#6366F1', '#10B981'];
            const leadSite = metrics.siteAllocation[0];
            const restSites = metrics.siteAllocation.slice(1, 5);
            return (
              <div className="ad-sites-bento-wrap">
                {leadSite && (
                  <div
                    className={`ad-site-lead-card${hoveredSiteName === leadSite.name ? ' hovered' : ''}`}
                    onMouseEnter={() => setHoveredSiteName(leadSite.name)}
                    onMouseLeave={() => setHoveredSiteName(null)}
                  >
                    <div className="ad-site-lead-top">
                      <div className="ad-site-info">
                        <span className="ad-site-pin-badge v2 lead" aria-hidden="true">
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                            <circle cx="12" cy="10" r="3" />
                          </svg>
                        </span>
                        <div className="ad-site-labels">
                          <div className="ad-site-lead-name-row">
                            <span className="ad-site-name">{leadSite.name}</span>
                            <span className="ad-site-primary-tag">Primary Site</span>
                          </div>
                          <span className="ad-site-trade">{leadSite.tradeHint}</span>
                        </div>
                      </div>
                      <div className="ad-site-count v2">
                        <span className={`ad-site-worker-pill${leadSite.count > 0 ? ' active' : ''}`}>
                          {leadSite.count} worker{leadSite.count === 1 ? '' : 's'}
                        </span>
                        <span className="ad-site-pct-tag">{leadSite.pct}%</span>
                      </div>
                    </div>
                    <div className="ad-site-bar-track v2">
                      <div
                        className="ad-site-bar-fill v2"
                        style={{
                          width: `${leadSite.count > 0 ? Math.max(8, leadSite.pct) : 0}%`,
                          background: `linear-gradient(90deg, ${pal[0]} 0%, #38bdf8 100%)`,
                        }}
                      />
                    </div>
                  </div>
                )}

                <div className="ad-sites-mini-grid">
                  {restSites.map((site, idx) => {
                    const isHover = hoveredSiteName === site.name;
                    const isActive = site.count > 0;
                    const accent = pal[(idx + 1) % pal.length];
                    return (
                      <div
                        key={site.name}
                        className={`ad-site-mini-card${isHover ? ' hovered' : ''}${isActive ? ' active-site' : ''}`}
                        onMouseEnter={() => setHoveredSiteName(site.name)}
                        onMouseLeave={() => setHoveredSiteName(null)}
                      >
                        <div className="ad-site-mini-head">
                          <span
                            className="ad-site-mini-dot"
                            style={{ background: isActive ? accent : '#cbd5e1' }}
                            aria-hidden="true"
                          />
                          <span className={`ad-site-mini-status${isActive ? ' active' : ''}`}>
                            {isActive ? `${site.count} worker${site.count === 1 ? '' : 's'} · ${site.pct}%` : 'Standby · 0%'}
                          </span>
                        </div>
                        <div className="ad-site-mini-name" title={site.name}>{site.name}</div>
                        <div className="ad-site-mini-trade">{site.tradeHint}</div>
                        <div className="ad-site-bar-track mini">
                          <div
                            className="ad-site-bar-fill mini"
                            style={{
                              width: `${isActive ? Math.max(12, site.pct) : 0}%`,
                              background: accent,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          <div className="ad-trade-bento">
            <div className="ad-trade-bento-head">
              <span className="ad-trade-helmet-ico" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2 18a1 1 0 0 0 1 1h18a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v2z" />
                  <path d="M10 10V5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v5" />
                  <path d="M4 15v-3a8 8 0 0 1 16 0v3" />
                </svg>
              </span>
              <span>By Trade</span>
            </div>
            <div className="ad-trade-bento-cols">
              {metrics.tradeMix.map(([dep, cnt], idx) => {
                const pal = ['#0050C8', '#0284C7', '#0EA5E9', '#6366F1', '#10B981'];
                return (
                  <div
                    key={dep}
                    className="ad-trade-bento-col"
                    style={{ '--trade-accent': pal[idx % pal.length] }}
                  >
                    <span className="ad-trade-col-lbl">{dep}</span>
                    <strong className="ad-trade-col-num">{cnt}</strong>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="ad-white-card ad-leaves-card ad-leaves-v2">
          {/* Subtle Ambient Header Wave */}
          <svg className="ad-wave-bg" viewBox="0 0 320 90" fill="none" aria-hidden="true">
            <defs>
              <linearGradient id="leaveWaveGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#0066FF" stopOpacity="0.03" />
              </linearGradient>
            </defs>
            <path d="M0 32C70 8 135 66 215 36C265 18 295 26 320 14V90H0V32Z" fill="url(#leaveWaveGrad)" />
          </svg>

          <div className="ad-wcard-head">
            <div className="ad-wcard-title-row">
              <span className="ad-box4-ico-blue">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                  <line x1="16" y1="2" x2="16" y2="6" />
                  <line x1="8" y1="2" x2="8" y2="6" />
                  <line x1="3" y1="10" x2="21" y2="10" />
                </svg>
              </span>
              <div>
                <div className="ad-cmd-title-flex">
                  <h3 className="ad-wcard-title">Team Leaves &amp; Holidays</h3>
                  <span className="ad-ready-badge-pill">
                    {metrics.totalLeaveDays === 0 ? '100% Workforce Ready' : `${metrics.totalLeaveDays}d Missed`}
                  </span>
                </div>
                <p className="ad-wcard-sub">
                  {metrics.totalLeaveDays} total days missed across {metrics.totalStaffWithLeaves} employees · {monthName(month) || 'Year'} {year}
                </p>
              </div>
            </div>
            <button type="button" className="ad-pill-cta-primary" onClick={() => onNavigateTab('holidays')}>
              Calendar →
            </button>
          </div>

          <div className="ad-leaves-body v2">
            <div className="ad-leaves-donut-col">
              <div className="ad-leaves-donut-wrap v2">
                <svg viewBox="0 0 120 120" className="ad-leaves-donut-svg" aria-label="Team leaves donut chart">
                  <defs>
                    <linearGradient id="readyRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.48" />
                      <stop offset="100%" stopColor="#10B981" stopOpacity="0.52" />
                    </linearGradient>
                  </defs>
                  <circle
                    cx="60"
                    cy="60"
                    r="45"
                    fill="none"
                    className="ad-donut-track"
                    stroke={metrics.totalLeaveDays === 0 ? 'url(#readyRingGrad)' : undefined}
                    strokeWidth="10"
                  />
                  <circle cx="60" cy="60" r="34" fill="none" className="ad-donut-inner-guide" strokeWidth="1.2" strokeDasharray="3 4" />
                  {buildDonutArcs(
                    metrics.leaveItems.map((item) => ({ key: item.key, label: item.label, color: item.color, value: item.days })),
                    45,
                    10
                  ).map((arc) => {
                    const isHovered = hoveredLeaveKey === arc.key;
                    const isDimmed = hoveredLeaveKey && !isHovered;
                    return (
                      <circle
                        key={arc.key}
                        cx="60"
                        cy="60"
                        r="45"
                        fill="none"
                        stroke={arc.color}
                        strokeWidth={isHovered ? '13' : '10'}
                        strokeLinecap="round"
                        strokeDasharray={arc.dashArray}
                        strokeDashoffset={arc.dashOffset}
                        transform="rotate(-90 60 60)"
                        style={{
                          opacity: isDimmed ? 0.35 : 1,
                          transition: 'opacity 0.2s ease, stroke-width 0.2s ease',
                          cursor: 'pointer',
                        }}
                        onMouseEnter={() => setHoveredLeaveKey(arc.key)}
                        onMouseLeave={() => setHoveredLeaveKey(null)}
                      />
                    );
                  })}
                </svg>
                <div className="ad-donut-center">
                  <span className="ad-donut-cal-ico" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                      <line x1="16" y1="2" x2="16" y2="6" />
                      <line x1="8" y1="2" x2="8" y2="6" />
                      <line x1="3" y1="10" x2="21" y2="10" />
                    </svg>
                  </span>
                  <strong className="ad-leaves-total v2">{metrics.totalLeaveDays} Days</strong>
                  <span className="ad-leaves-staff">Across {metrics.totalStaffWithLeaves} Staff</span>
                </div>
              </div>

              <div className="ad-leave-rate-pill" title="Missed leave days as a percentage of total scheduled attendance">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="20" x2="18" y2="10" />
                  <line x1="12" y1="20" x2="12" y2="4" />
                  <line x1="6" y1="20" x2="6" y2="14" />
                </svg>
                <span><strong>{metrics.leaveRatePct}%</strong> Leave Rate</span>
              </div>
            </div>

            <div className="ad-leaves-rows v2">
              {metrics.leaveItems.map((item) => {
                const isHover = hoveredLeaveKey === item.key;
                return (
                  <div
                    key={item.key}
                    className={`ad-leave-row-v2${isHover ? ' hovered' : ''}`}
                    onMouseEnter={() => setHoveredLeaveKey(item.key)}
                    onMouseLeave={() => setHoveredLeaveKey(null)}
                  >
                    <span className={`ad-leave-cat-ico ${item.key}`} aria-hidden="true">
                      {item.key === 'annual' && (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="3" y="4" width="18" height="18" rx="2" />
                          <line x1="16" y1="2" x2="16" y2="6" />
                          <line x1="8" y1="2" x2="8" y2="6" />
                          <line x1="3" y1="10" x2="21" y2="10" />
                        </svg>
                      )}
                      {item.key === 'ml' && (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="3" y="3" width="18" height="18" rx="3" />
                          <line x1="12" y1="8" x2="12" y2="16" />
                          <line x1="8" y1="12" x2="16" y2="12" />
                        </svg>
                      )}
                      {item.key === 'unpaidNoWork' && (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="2" y="7" width="20" height="14" rx="2" />
                          <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" />
                        </svg>
                      )}
                      {item.key === 'workRelated' && (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
                        </svg>
                      )}
                      {item.key === 'casualEmer' && (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                          <circle cx="9" cy="7" r="4" />
                          <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                        </svg>
                      )}
                    </span>

                    <div className="ad-leave-mid-col">
                      <span className="ad-leave-cat-name">{item.label}</span>
                      <div className="ad-leave-mini-track">
                        <div
                          className="ad-leave-mini-fill"
                          style={{
                            width: `${item.days > 0 ? Math.max(8, item.pct) : 0}%`,
                            background: item.color,
                          }}
                        />
                      </div>
                    </div>

                    <div className="ad-leave-right-val">
                      <strong>{item.days}d</strong>
                      <span className="ad-leave-pct-meta">{item.pct}% · {item.staff} staff</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Upcoming UAE Public Holidays Mini Timeline (Eliminates vertical empty gap) */}
          <div className="ad-hol-strip">
            <div className="ad-hol-strip-head">
              <span className="ad-hol-strip-title">Upcoming UAE Public Holidays</span>
              <span className="ad-hol-strip-meta">{metrics.scopedCount - (ts.absent || 0)}/{metrics.scopedCount} Staff Available</span>
            </div>
            <div className="ad-hol-cards-row">
              {metrics.upcomingHolidays.map((hol, idx) => {
                const [, mPart, dPart] = hol.date.split('-');
                const mAbbr = (MONTH_SHORT[Number(mPart)] || '').toUpperCase();
                const isToday = hol.date === todayStr();
                return (
                  <button
                    key={hol.date}
                    type="button"
                    className={`ad-hol-mini-card${idx === 0 ? ' next' : ''}`}
                    onClick={() => onNavigateTab('holidays')}
                  >
                    <div className="ad-hol-date-cal">
                      <span>{mAbbr}</span>
                      <strong>{Number(dPart)}</strong>
                    </div>
                    <div className="ad-hol-mini-info">
                      <strong title={hol.name}>{hol.name}</strong>
                      <span>{isToday ? 'Today · Public Holiday' : formatShortDate(hol.date)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="ad-leaves-foot-grid">
            <div className="ad-leave-foot-seg warn">
              <span className="ad-lfoot-ico warn" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                </svg>
              </span>
              <div className="ad-lfoot-txt">
                <strong>Absent Today ({ts.absent ?? 0})</strong>
                <span>
                  {ts.absentTodayList && ts.absentTodayList.length > 0 ? (
                    ts.absentTodayList.slice(0, 2).map((aw, idx) => (
                      <React.Fragment key={aw.id}>
                        {idx > 0 && ', '}
                        <Link to={`/admin/worker/${aw.id}`} className="ad-lfoot-link">{aw.name}</Link>
                      </React.Fragment>
                    ))
                  ) : (
                    'None today'
                  )}
                </span>
              </div>
            </div>

            <div className="ad-leave-foot-seg top">
              <span className="ad-lfoot-ico top" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
                  <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
                  <path d="M4 22h16" />
                  <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
                  <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
                  <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
                </svg>
              </span>
              <div className="ad-lfoot-txt">
                <strong>Top Absences</strong>
                <span>
                  {metrics.topAbsentWorker ? (
                    <Link to={`/admin/worker/${metrics.topAbsentWorker.id}`} className="ad-lfoot-link">
                      {metrics.topAbsentWorker.name.split(' ')[0]} ({metrics.topAbsentWorker.days}d) →
                    </Link>
                  ) : (
                    'No absences (0d)'
                  )}
                </span>
              </div>
            </div>

            <button
              type="button"
              className="ad-leave-foot-seg holiday"
              onClick={() => onNavigateTab('holidays')}
            >
              <svg className="ad-uae-flag-svg" viewBox="0 0 28 20" aria-hidden="true">
                <rect x="0" y="0" width="8" height="20" rx="1.5" fill="#E11D48" />
                <rect x="7" y="0" width="21" height="6.66" fill="#16A34A" />
                <rect x="7" y="6.66" width="21" height="6.67" fill="#FFFFFF" />
                <rect x="7" y="13.33" width="21" height="6.67" fill="#0F172A" />
              </svg>
              <div className="ad-lfoot-txt white">
                <strong>UAE Holiday</strong>
                <span>{metrics.nextHoliday.name} · {formatShortDate(metrics.nextHoliday.date)}</span>
              </div>
              <span className="ad-lfoot-chev">›</span>
            </button>
          </div>
        </div>
      </div>

      {/* ROW 5 — Slim Company, Demographics & Author Details Bar */}
      <div className="ad-exec-author-bar">
        <div className="ad-author-left">
          <span className="ad-author-item">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
            </svg>
            Avg. Service Tenure: <strong>{metrics.avgServiceTenure}</strong>
          </span>
          <span className="ad-author-sep">|</span>
          <span className="ad-author-item">
            Avg. Age: <strong>{metrics.avgAge !== '—' ? `${metrics.avgAge} yrs` : '—'}</strong>
          </span>
          <span className="ad-author-sep">|</span>
          <span className="ad-author-item">
            <i className="ad-online-dot" />
            <strong>{data?.activeSupervisorsCount ?? 1} Supervisor{(data?.activeSupervisorsCount ?? 1) === 1 ? '' : 's'} Online</strong>
          </span>
          {pendingBadgeCount > 0 && (
            <button type="button" className="ad-pending-pill" onClick={onScrollToWorkers}>
              🔔 {pendingBadgeCount} {pendingBadgeLabel} →
            </button>
          )}
        </div>

        <div className="ad-author-right">
          <span className="ad-author-item">🏢 <strong>AL TABA Technical Services L.L.C</strong> · Dubai, UAE</span>
          <span className="ad-author-sep">|</span>
          <span className="ad-author-item">Owner: <strong>{metrics.ownerName}</strong></span>
          <span className="ad-author-sep">|</span>
          <span className="ad-author-item">&lt;/&gt; Author: <strong>WorkTrack Console</strong></span>
        </div>
      </div>
    </div>
  );
}
