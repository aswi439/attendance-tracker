/**
 * Full Multi-Sheet Master Excel Generator matching the client's sample workbook:
 *   1. CONTROL       — Employee master table, UAE Gratuity formula table, Active Sites & Work Status legend
 *   2. <MON> - <YR>  — Daily attendance log (e.g. "NOV - 2026", "FY - 2026", or sanitized range label)
 *   3. PIVOT TABLE   — Time Sheet, Salary amount, Man Hours by site, and Transport calculation pivots
 *   4. Payroll       — Time Sheet, Payroll Payment & Gratuity box, Salary amount, and Payslip Index side-by-side
 *   5. SPS1          — Individual AL TABA Salary Pay Slips (AL ANSARI EXCHANGE, Housing in Earnings, rounded Net)
 *   6. AUTO report   — Time Sheet, Salary amount + AAE Charge table, Man Hours, and Income & Expense Statement
 *
 * Explicitly omits non-website sheets from the sample file:
 *   Safety shoes, Usman petrol, Visa Expary, Sheet2, Advance return
 */
import { api, todayStr } from '../api.js';
import {
  computeWorkerGratuity,
  getDaysInYearMonth,
  getMonthEndDateIso,
  roundSalaryHalfDown,
  resolvePayslipValues,
} from './payrollCalc.js';
import { numToWords } from './payslipPdf.js';

const MONTHS_FULL = [
  '', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTHS_SHORT = [
  '', 'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
  'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function round4(n) {
  return Math.round((Number(n) || 0) * 10000) / 10000;
}

function safeNum(n) {
  const v = Number(n);
  return Number.isFinite(v) ? v : 0;
}

function daysBetweenInclusive(startIso, endIso) {
  const a = Date.parse(`${startIso}T00:00:00Z`);
  const b = Date.parse(`${endIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0;
  return Math.round((b - a) / 86400000) + 1;
}

function sanitizeSheetName(raw) {
  const cleaned = String(raw || 'Report').replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim();
  return (cleaned || 'Report').slice(0, 31);
}

function parseTimeToHours(hhmm) {
  if (!hhmm || typeof hhmm !== 'string') return null;
  const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return Number(m[1]) + Number(m[2]) / 60;
}

function formatExcelTime(hhmm) {
  const h = parseTimeToHours(hhmm);
  if (h == null) return '';
  return Math.round(h * 100) / 100;
}

function isContractWorker(w) {
  return w?.worker_type === 'contract' || w?.department === 'Ext. Manpower';
}

function getEffectiveMonthHousing(w, housingOverridesByMonth, ym) {
  const ov = housingOverridesByMonth?.[ym]?.[w?.id];
  if (ov != null && ov !== '' && Number.isFinite(Number(ov))) {
    return Math.max(0, round2(Number(ov)));
  }
  return Math.max(0, round2(Number(w?.housing_expense) || 0));
}

function excelStatusLabel(rec, isContract) {
  if (!rec) return '';
  if (rec.s === 'no_work') return 'NO Work';
  if (rec.s === 'present') {
    if (isContract) return 'Ext. Man Power';
    return 'present';
  }
  // Absent / Leave types
  if (rec.lt === 'annual') return 'Annual leave';
  if (rec.lt === 'ml') return 'Medical leave';
  return 'Absent';
}

function makeSheetHelpers(XLSX) {
  function setCell(ws, r, c, value, opts = {}) {
    const addr = XLSX.utils.encode_cell({ r, c });
    let cell;
    if (opts.f) {
      cell = { t: 'n', f: opts.f, v: safeNum(value) };
    } else if (typeof value === 'number') {
      cell = { t: 'n', v: Number.isFinite(value) ? value : 0 };
    } else if (value == null || value === '') {
      return;
    } else {
      cell = { t: 's', v: String(value) };
    }
    if (opts.z) cell.z = opts.z;
    ws[addr] = cell;
  }

  function setRow(ws, r, values, startCol = 0, opts = {}) {
    for (let i = 0; i < values.length; i++) {
      const z = Array.isArray(opts.z) ? opts.z[i] : opts.z;
      setCell(ws, r, startCol + i, values[i], z ? { z } : {});
    }
  }

  function merge(ws, r1, c1, r2, c2) {
    if (!ws['!merges']) ws['!merges'] = [];
    ws['!merges'].push({ s: { r: r1, c: c1 }, e: { r: r2, c: c2 } });
  }

  function finalizeSheet(ws, maxRow, maxCol, colWidths, rowHeights) {
    ws['!ref'] = XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: Math.max(0, maxRow), c: Math.max(0, maxCol) },
    });
    if (colWidths?.length) {
      ws['!cols'] = colWidths.map((wch) => ({ wch }));
    }
    if (rowHeights?.length) {
      ws['!rows'] = rowHeights;
    }
    return ws;
  }

  return { setCell, setRow, merge, finalizeSheet };
}

function getMonthRangesOverlap(startDate, endDate, activeMonths) {
  const result = [];
  for (const ym of activeMonths || []) {
    if (!/^\d{4}-\d{2}$/.test(ym)) continue;
    const [y, m] = ym.split('-').map(Number);
    const moStart = `${ym}-01`;
    const moEnd = getMonthEndDateIso(y, m);
    const ovS = startDate > moStart ? startDate : moStart;
    const ovE = endDate < moEnd ? endDate : moEnd;
    if (ovS > ovE) continue;
    const dim = getDaysInYearMonth(y, m);
    const ovDays = daysBetweenInclusive(ovS, ovE);
    result.push({ ym, y, m, dim, ovDays, ratio: dim > 0 ? ovDays / dim : 0, moStart, moEnd });
  }
  return result;
}

function buildMonthsInRange(startDate, endDate) {
  const list = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return list;
  let [y, m] = startDate.slice(0, 7).split('-').map(Number);
  const [ey, em] = endDate.slice(0, 7).split('-').map(Number);
  while (y < ey || (y === ey && m <= em)) {
    list.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    if (list.length > 24) break;
  }
  return list;
}

export function resolvePeriodSpec({ year, month, startDate, endDate, label }) {
  const yStr = String(year || (startDate || todayStr()).slice(0, 4)).slice(0, 4);
  const hasRange = /^\d{4}-\d{2}-\d{2}$/.test(startDate || '') && /^\d{4}-\d{2}-\d{2}$/.test(endDate || '');
  const mNum = month ? Number(month) : 0;

  if (hasRange) {
    const s = startDate <= endDate ? startDate : endDate;
    const e = startDate <= endDate ? endDate : startDate;
    const sameYearMonth = s.slice(0, 7) === e.slice(0, 7);
    const [sy, sm] = s.split('-').map(Number);
    const dim = getDaysInYearMonth(sy, sm);
    const isFullSingleMonth = sameYearMonth && s === `${s.slice(0, 7)}-01` && e === `${s.slice(0, 7)}-${String(dim).padStart(2, '0')}`;
    const isFullYear = s === `${sy}-01-01` && e === `${sy}-12-31`;
    if (isFullSingleMonth) {
      const mStr = String(sm).padStart(2, '0');
      return {
        mode: 'month',
        year: String(sy),
        month: mStr,
        start: s,
        end: e,
        totalDays: dim,
        logSheetName: sanitizeSheetName(`${MONTHS_SHORT[sm]} - ${sy}`),
        periodLabel: label || `${MONTHS_FULL[sm]} ${sy}`,
        fileName: `AL_TABA_Master_Report_${MONTHS_FULL[sm]}_${sy}.xlsx`,
      };
    }
    if (isFullYear) {
      return {
        mode: 'year',
        year: String(sy),
        month: '',
        start: s,
        end: e,
        totalDays: daysBetweenInclusive(s, e),
        logSheetName: sanitizeSheetName(`FY - ${sy}`),
        periodLabel: label || `Full Year ${sy}`,
        fileName: `AL_TABA_Master_Report_Full_Year_${sy}.xlsx`,
      };
    }
    const safeTag = String(label || `${s}_to_${e}`).replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '');
    return {
      mode: 'range',
      year: String(sy),
      month: '',
      start: s,
      end: e,
      totalDays: daysBetweenInclusive(s, e),
      logSheetName: sanitizeSheetName(label || `${s.slice(5)} to ${e.slice(5)}`),
      periodLabel: label || `${s} to ${e}`,
      fileName: `AL_TABA_Master_Report_${safeTag || `${s}_${e}`}.xlsx`,
    };
  }

  if (mNum >= 1 && mNum <= 12) {
    const mStr = String(mNum).padStart(2, '0');
    const dim = getDaysInYearMonth(Number(yStr), mNum);
    return {
      mode: 'month',
      year: yStr,
      month: mStr,
      start: `${yStr}-${mStr}-01`,
      end: getMonthEndDateIso(yStr, mStr),
      totalDays: dim,
      logSheetName: sanitizeSheetName(`${MONTHS_SHORT[mNum]} - ${yStr}`),
      periodLabel: label || `${MONTHS_FULL[mNum]} ${yStr}`,
      fileName: `AL_TABA_Master_Report_${MONTHS_FULL[mNum]}_${yStr}.xlsx`,
    };
  }

  const s = `${yStr}-01-01`;
  const e = `${yStr}-12-31`;
  return {
    mode: 'year',
    year: yStr,
    month: '',
    start: s,
    end: e,
    totalDays: daysBetweenInclusive(s, e),
    logSheetName: sanitizeSheetName(`FY - ${yStr}`),
    periodLabel: label || `Full Year ${yStr}`,
    fileName: `AL_TABA_Master_Report_Full_Year_${yStr}.xlsx`,
  };
}

/**
 * Pure workbook builder so both browser download and Node verification tests share the exact same logic.
 */
export function buildMasterWorkbook(XLSX, spec, data) {
  const { setCell, setRow, merge, finalizeSheet } = makeSheetHelpers(XLSX);
  const {
    ovWorkers = [],
    anWorkers = [],
    anRecords = [],
    attWorkers = [],
    companies = [],
    shiftConfig = {},
    incomeExpenseByMonth = {},
    housingOverridesByMonth = {},
    payslipOverridesByMonth = {},
    activeMonths = [],
  } = data;

  const lunchBreakDefault = Number(shiftConfig?.lunch_hours ?? 1) || 1;
  const ovMap = Object.fromEntries(ovWorkers.map((w) => [w.id, w]));
  const anWMap = Object.fromEntries(anWorkers.map((w) => [w.id, w]));

  // Union of active workers ordered cleanly (company staff first alphabetically, then ext. manpower — matching sample Excel!)
  const workerIds = [...new Set([...ovWorkers.map((w) => w.id), ...anWorkers.map((w) => w.id)])];
  const allWorkers = workerIds
    .map((id) => ({ ...(anWMap[id] || {}), ...(ovMap[id] || {}) }))
    .filter((w) => w.id && w.name)
    .sort((a, b) => {
      const ac = isContractWorker(a) ? 1 : 0;
      const bc = isContractWorker(b) ? 1 : 0;
      if (ac !== bc) return ac - bc;
      return String(a.name).localeCompare(String(b.name));
    });

  // Lookup map for attendance details (timeIn, timeOut, otType, notes)
  const attDetailMap = {};
  for (const aw of attWorkers) {
    const rbd = aw.recordsByDate || {};
    for (const [d, rec] of Object.entries(rbd)) {
      attDetailMap[`${aw.id}:${d}`] = rec;
    }
  }

  // Filter records strictly inside [spec.start, spec.end]
  const records = anRecords
    .filter((r) => r && r.d >= spec.start && r.d <= spec.end && (anWMap[r.w] || ovMap[r.w]))
    .slice()
    .sort((a, b) => (a.d !== b.d ? a.d.localeCompare(b.d) : String((anWMap[a.w] || ovMap[a.w])?.name || '').localeCompare(String((anWMap[b.w] || ovMap[b.w])?.name || ''))));

  // Determine exact overlapping month slices for housing, gratuity, and P&L proration
  const fallbackMonths = activeMonths.length ? activeMonths : buildMonthsInRange(spec.start, spec.end);
  const monthSlices = getMonthRangesOverlap(spec.start, spec.end, fallbackMonths);
  const monthsWithRecordsSet = new Set(records.map((r) => r.d.slice(0, 7)));

  // Active site list (union of configured companies + sites appearing in records or P&L statements)
  const siteSet = new Set();
  for (const c of companies) {
    const n = String(typeof c === 'string' ? c : c?.name || '').trim();
    if (n) siteSet.add(n);
  }
  for (const r of records) {
    if (r.site && r.site !== 'Unassigned Site') siteSet.add(r.site);
  }
  for (const sl of monthSlices) {
    const ieSites = incomeExpenseByMonth?.[sl.ym]?.sites || {};
    for (const sName of Object.keys(ieSites)) {
      if (sName) siteSet.add(sName);
    }
  }
  const activeCompanies = [...siteSet].sort((a, b) => a.localeCompare(b));

  // ── Per-worker attendance & wage rollups from real records ──
  const wStats = {};
  const ensureWStat = (w) => {
    if (!wStats[w.id]) {
      wStats[w.id] = {
        worker: w,
        isContract: isContractWorker(w),
        present: 0,
        absent: 0,
        overtimeDays: 0,
        extManpowerDays: 0,
        annualLeave: 0,
        medicalLeave: 0,
        noWork: 0,
        otherLeave: 0,
        totalRows: 0,
        dutyHrs: 0,
        otHrs: 0,
        extHrs: 0,
        dutySalary: 0,
        otSalary: 0,
        lunchAllow: 0,
        extSalary: 0,
        compTotalSalary: 0,
        otherExp: 0,
        housingExp: 0,
        gratuityPeriod: 0,
        gratuityTotal: 0,
        yearsOfService: 0,
        siteVisits: {},
      };
    }
    return wStats[w.id];
  };
  for (const w of allWorkers) ensureWStat(w);

  // Per-month attendance counts for accurate multi-month / full-year payslip aggregation
  const wMonthBuckets = {};
  const getWMB = (wid, ym) => {
    const k = `${wid}:${ym}`;
    if (!wMonthBuckets[k]) {
      wMonthBuckets[k] = {
        presentDays: 0, absentDays: 0, noWorkDays: 0,
        ml: 0, annual: 0, casual: 0, emergency: 0, workRelated: 0, unpaid: 0, unspecified: 0,
        totalDutyHours: 0, totalOvertimeHours: 0, totalDailyWage: 0, totalOvertimeWage: 0, totalLunchAllow: 0,
      };
    }
    return wMonthBuckets[k];
  };

  for (const r of records) {
    const w = ovMap[r.w] || anWMap[r.w];
    const st = ensureWStat(w);
    const isC = st.isContract;
    const ym = r.d.slice(0, 7);
    const mb = getWMB(w.id, ym);

    const dy = safeNum(r.dy);
    const ot = safeNum(r.ot);
    const dw = safeNum(r.dw);
    const ow = safeNum(r.ow);
    const la = safeNum(r.la);
    const oe = safeNum(r.oe);
    const site = r.site || 'Unassigned Site';

    st.totalRows += 1;
    st.siteVisits[site] = (st.siteVisits[site] || 0) + 1;

    if (r.s === 'present') {
      if (isC) {
        st.extManpowerDays += 1;
      } else if (ot > 0) {
        st.present += 1;
        st.overtimeDays += 1;
      } else {
        st.present += 1;
      }
      mb.presentDays += 1;
    } else if (r.s === 'no_work') {
      st.noWork += 1;
      mb.noWorkDays += 1;
    } else {
      st.absent += 1;
      mb.absentDays += 1;
      if (r.lt === 'annual') { st.annualLeave += 1; mb.annual += 1; }
      else if (r.lt === 'ml') { st.medicalLeave += 1; mb.ml += 1; }
      else if (r.lt === 'casual') { st.otherLeave += 1; mb.casual += 1; }
      else if (r.lt === 'emergency') { st.otherLeave += 1; mb.emergency += 1; }
      else if (r.lt === 'work_related') { st.otherLeave += 1; mb.workRelated += 1; }
      else if (r.lt === 'unpaid') { st.otherLeave += 1; mb.unpaid += 1; }
      else { st.otherLeave += 1; mb.unspecified += 1; }
    }

    st.otherExp += oe;
    mb.totalDutyHours += dy;
    mb.totalOvertimeHours += ot;
    mb.totalDailyWage += dw;
    mb.totalOvertimeWage += ow;
    mb.totalLunchAllow += la;

    if (isC) {
      st.extHrs += dy + ot;
      st.extSalary += dw + ow;
    } else {
      st.dutyHrs += dy;
      st.otHrs += ot;
      st.dutySalary += dw;
      st.otSalary += ow;
      st.lunchAllow += la;
      st.compTotalSalary += dw + ow + la;
    }
  }

  // Round accumulated attendance money & compute per-worker housing + UAE gratuity across overlapping month slices
  for (const w of allWorkers) {
    const st = ensureWStat(w);
    st.dutyHrs = round2(st.dutyHrs);
    st.otHrs = round2(st.otHrs);
    st.extHrs = round2(st.extHrs);
    st.dutySalary = round2(st.dutySalary);
    st.otSalary = round2(st.otSalary);
    st.lunchAllow = round2(st.lunchAllow);
    st.extSalary = round2(st.extSalary);
    st.compTotalSalary = round2(st.compTotalSalary);
    st.otherExp = round2(st.otherExp);

    const endGrat = computeWorkerGratuity(w, spec.end);
    st.yearsOfService = round2(endGrat.yearsOfService);
    st.gratuityTotal = endGrat.totalGratuity;

    let hSum = 0;
    let gSum = 0;
    for (const sl of monthSlices) {
      const hMo = getEffectiveMonthHousing(w, housingOverridesByMonth, sl.ym);
      hSum += hMo * sl.ratio;
      const gMo = computeWorkerGratuity(w, sl.moEnd).monthlyAccrual;
      gSum += gMo * sl.ratio;
    }
    st.housingExp = round2(hSum);
    st.gratuityPeriod = round2(gSum);
  }

  // ── Compute Payslip Values (Payroll & SPS1) accurately for Month / Year / Weekly-Range ──
  const payslipRows = allWorkers.map((w, idx) => {
    const st = ensureWStat(w);
    const slipNo = idx + 1;

    if (spec.mode === 'month') {
      const ov = payslipOverridesByMonth?.[spec.year + '-' + spec.month]?.[w.id] || w.payslipOverride || null;
      const pv = resolvePayslipValues(w, {
        year: spec.year,
        month: spec.month,
        daysInMonth: spec.totalDays,
        mp: 1,
        override: ov,
      });
      return { worker: w, stat: st, slipNo, pv };
    }

    if (spec.mode === 'year') {
      // Sum each month that actually has attendance or a saved payslip override
      const yearMonths = buildMonthsInRange(spec.start, spec.end).filter(
        (ym) => monthsWithRecordsSet.has(ym) || Boolean(payslipOverridesByMonth?.[ym]?.[w.id])
      );
      if (!yearMonths.length) {
        const pv = resolvePayslipValues(
          { ...w, presentDays: 0, absentDays: 0, noWorkDays: 0, totalDutyHours: 0, totalOvertimeHours: 0, totalDailyWage: 0, totalOvertimeWage: 0, totalLunchAllow: 0 },
          { year: spec.year, month: '12', daysInMonth: 31, mp: 1, override: null }
        );
        return { worker: w, stat: st, slipNo, pv: { ...pv, housingExpense: 0, netPay: 0, netPayExact: 0, netPayRounded: 0, totalEarnings: 0, totalDeductions: 0 } };
      }
      let acc = {
        dutyHrs: 0, otHrs: 0, dutyPay: 0, basic: 0, allowance: 0, specialAllow: 0,
        otPay: 0, deduction: 0, housingExpense: 0, luluCharge: 0, absentDays: 0, leaveDays: 0,
        totalEarnings: 0, totalDeductions: 0, netPayExact: 0, netPay: 0,
        name: w.name, designation: w.designation || w.department || '–', doj: w.doj ? String(w.doj).slice(0, 10) : '–',
        paidIn: w.paid_in || 'Cash / WPS', wpsProvider: w.wps_provider || 'AL ANSARI EXCHANGE',
        referenceNo: w.reference_no || `PS-${slipNo}`, paySlipNo: String(slipNo), isContract: st.isContract,
      };
      for (const ym of yearMonths) {
        const [yy, mm] = ym.split('-');
        const dim = getDaysInYearMonth(Number(yy), Number(mm));
        const mb = getWMB(w.id, ym);
        const ov = payslipOverridesByMonth?.[ym]?.[w.id] || null;
        const mw = { ...w, ...mb };
        const mpv = resolvePayslipValues(mw, { year: yy, month: mm, daysInMonth: dim, mp: 1, override: ov });
        acc.dutyHrs += mpv.dutyHrs;
        acc.otHrs += mpv.otHrs;
        acc.dutyPay += mpv.dutyPay;
        acc.basic += mpv.basic;
        acc.allowance += mpv.allowance;
        acc.specialAllow += mpv.specialAllow;
        acc.otPay += mpv.otPay;
        acc.deduction += mpv.deduction;
        acc.housingExpense += mpv.housingExpense;
        acc.luluCharge += mpv.luluCharge;
        acc.absentDays += mpv.absentDays;
        acc.leaveDays += mpv.leaveDays;
        acc.totalEarnings += mpv.totalEarnings;
        acc.totalDeductions += mpv.totalDeductions;
        acc.netPayExact += mpv.netPayExact;
        acc.netPay += mpv.netPay;
      }
      acc.dutyHrs = round2(acc.dutyHrs);
      acc.otHrs = round2(acc.otHrs);
      acc.dutyPay = round2(acc.dutyPay);
      acc.basic = round2(acc.basic);
      acc.allowance = round2(acc.allowance);
      acc.specialAllow = round2(acc.specialAllow);
      acc.otPay = round2(acc.otPay);
      acc.deduction = round2(acc.deduction);
      acc.housingExpense = round2(acc.housingExpense);
      acc.luluCharge = round2(acc.luluCharge);
      acc.totalEarnings = round2(acc.totalEarnings);
      acc.totalDeductions = round2(acc.totalDeductions);
      acc.netPayExact = round2(acc.netPayExact);
      acc.netPay = round2(acc.netPay);
      acc.netPayRounded = acc.netPay;
      acc.basePay = acc.isContract ? acc.dutyPay : acc.basic;
      acc.allowancesTotal = round2(acc.allowance + acc.specialAllow);
      return { worker: w, stat: st, slipNo, pv: acc };
    }

    // Weekly / Custom sub-month range: strictly use actual attendance-earned wages (never inflate to full month basic)
    const dutyPay = st.isContract ? st.extSalary - st.otSalary : st.dutySalary;
    const baseEarned = st.isContract ? st.extSalary : st.dutySalary;
    const specialAllow = st.isContract ? 0 : st.lunchAllow;
    const otPay = st.isContract ? 0 : st.otSalary;
    const housingExp = st.housingExp;
    const totalEarnings = round2(baseEarned + specialAllow + otPay + housingExp);
    const totalDeductions = 0;
    const netPayExact = Math.max(0, totalEarnings);
    const netPay = roundSalaryHalfDown(netPayExact);
    const pv = {
      isContract: st.isContract,
      name: w.name,
      designation: w.designation || w.department || '–',
      doj: w.doj ? String(w.doj).slice(0, 10) : '–',
      absentDays: st.absent,
      leaveDays: st.annualLeave + st.medicalLeave + st.otherLeave,
      dutyHrs: st.isContract ? st.extHrs : st.dutyHrs,
      otHrs: st.isContract ? 0 : st.otHrs,
      dutyPay: round2(dutyPay),
      basic: st.isContract ? 0 : round2(st.dutySalary),
      allowance: 0,
      specialAllow: round2(specialAllow),
      otPay: round2(otPay),
      deduction: 0,
      housingExpense: round2(housingExp),
      totalEarnings,
      totalDeductions,
      netPayExact,
      netPayRounded: netPay,
      netPay,
      basePay: round2(baseEarned),
      allowancesTotal: round2(specialAllow),
      luluCharge: 0,
      paidIn: w.paid_in || 'Cash / WPS',
      wpsProvider: 'AL ANSARI EXCHANGE',
      referenceNo: w.reference_no || `PS-${slipNo}`,
      paySlipNo: String(slipNo),
    };
    return { worker: w, stat: st, slipNo, pv };
  });

  // ── Site-level Man Hours + AUTO report P&L (matching AdminAnalyticsPage proration to the exact fil) ──
  const siteRollup = {};
  const ensureSite = (sName) => {
    if (!siteRollup[sName]) {
      siteRollup[sName] = {
        site: sName,
        extHrs: 0,
        dutyHrs: 0,
        otHrs: 0,
        perDaySalary: 0,
        otSalary: 0,
        lunchAllow: 0,
        extSalary: 0,
        compTotalSalary: 0,
        otherExp: 0,
        housingExp: 0,
        gratuityPeriod: 0,
        sponsorExp: 0,
        invoiceAmount: 0,
      };
    }
    return siteRollup[sName];
  };

  const monthSiteTotals = {};
  const workerMonthSites = {};
  for (const r of records) {
    const w = anWMap[r.w] || ovMap[r.w];
    const isC = isContractWorker(w);
    const sName = r.site || 'Unassigned Site';
    const sr = ensureSite(sName);
    const dy = safeNum(r.dy);
    const ot = safeNum(r.ot);
    const dw = safeNum(r.dw);
    const ow = safeNum(r.ow);
    const la = safeNum(r.la);
    const oe = safeNum(r.oe);

    if (isC) {
      sr.extHrs += dy + ot;
      sr.extSalary += dw + ow;
    } else {
      sr.dutyHrs += dy;
      sr.otHrs += ot;
      sr.perDaySalary += dw;
      sr.otSalary += ow;
      sr.lunchAllow += la;
      sr.compTotalSalary += dw + ow + la;
    }
    sr.otherExp += oe;

    const ym = r.d.slice(0, 7);
    if (!monthSiteTotals[ym]) monthSiteTotals[ym] = {};
    monthSiteTotals[ym][sName] = (monthSiteTotals[ym][sName] || 0) + (isC ? dw + ow : dw + ow + la + oe);
    const wmKey = `${w.id}:${ym}`;
    if (!workerMonthSites[wmKey]) workerMonthSites[wmKey] = {};
    workerMonthSites[wmKey][sName] = (workerMonthSites[wmKey][sName] || 0) + 1;
  }

  // Allocate Housing + UAE Gratuity per overlapping month slice across attended sites
  for (const sl of monthSlices) {
    for (const w of allWorkers) {
      const hMo = getEffectiveMonthHousing(w, housingOverridesByMonth, sl.ym) * sl.ratio;
      const gMo = computeWorkerGratuity(w, sl.moEnd).monthlyAccrual * sl.ratio;
      if (hMo <= 0 && gMo <= 0) continue;
      const counts = workerMonthSites[`${w.id}:${sl.ym}`];
      const entries = counts ? Object.entries(counts) : [['Unassigned Site', 1]];
      const totalVisits = entries.reduce((s, [, c]) => s + c, 0) || 1;
      for (const [sName, cnt] of entries) {
        const share = cnt / totalVisits;
        const sr = ensureSite(sName);
        sr.housingExp += hMo * share;
        sr.gratuityPeriod += gMo * share;
        sr.otherExp += (hMo + gMo) * share;
      }
    }

    // Allocate Invoice Amount & Sponsor Work Expense from saved monthly statements
    const ie = incomeExpenseByMonth?.[sl.ym];
    if (!ie) continue;
    const savedSites = ie.sites || {};
    const savedKeys = Object.keys(savedSites);
    if (savedKeys.length > 0) {
      for (const sName of savedKeys) {
        const sr = ensureSite(sName);
        sr.invoiceAmount += (Number(savedSites[sName]?.invoice_amount) || 0) * sl.ratio;
        sr.sponsorExp += (Number(savedSites[sName]?.sponsor_expense) || 0) * sl.ratio;
      }
    } else if ((ie.invoice_amount || 0) > 0 || (ie.sponsor_expense || 0) > 0) {
      const sitesInMo = Object.entries(monthSiteTotals[sl.ym] || {});
      if (sitesInMo.length === 1) {
        const sr = ensureSite(sitesInMo[0][0]);
        sr.invoiceAmount += ie.invoice_amount * sl.ratio;
        sr.sponsorExp += ie.sponsor_expense * sl.ratio;
      } else if (sitesInMo.length > 1) {
        const sumCost = sitesInMo.reduce((s, [, v]) => s + v, 0);
        for (const [sName, cost] of sitesInMo) {
          const share = sumCost > 0 ? cost / sumCost : 1 / sitesInMo.length;
          const sr = ensureSite(sName);
          sr.invoiceAmount += ie.invoice_amount * sl.ratio * share;
          sr.sponsorExp += ie.sponsor_expense * sl.ratio * share;
        }
      } else {
        const sr = ensureSite('Unassigned Site');
        sr.invoiceAmount += ie.invoice_amount * sl.ratio;
        sr.sponsorExp += ie.sponsor_expense * sl.ratio;
      }
    }
  }

  const siteRows = Object.values(siteRollup)
    .map((sr) => {
      const extHrs = round2(sr.extHrs);
      const dutyHrs = round2(sr.dutyHrs);
      const otHrs = round2(sr.otHrs);
      const perDaySalary = round2(sr.perDaySalary);
      const otSalary = round2(sr.otSalary);
      const lunchAllow = round2(sr.lunchAllow);
      const extSalary = round2(sr.extSalary);
      const compTotalSalary = round2(sr.compTotalSalary);
      const otherExp = round2(sr.otherExp);
      const sponsorExp = round2(sr.sponsorExp);
      const invoiceAmount = round2(sr.invoiceAmount);
      const totalExpense = round2(extSalary + compTotalSalary + otherExp + sponsorExp);
      const balance = round2(invoiceAmount - totalExpense);
      const profitFrac = invoiceAmount > 0 ? balance / invoiceAmount : 0;
      return {
        ...sr,
        extHrs, dutyHrs, otHrs, perDaySalary, otSalary, lunchAllow,
        extSalary, compTotalSalary, otherExp,
        housingExp: round2(sr.housingExp),
        gratuityPeriod: round2(sr.gratuityPeriod),
        sponsorExp, invoiceAmount, totalExpense, balance, profitFrac,
      };
    })
    .sort((a, b) => a.site.localeCompare(b.site));

  const wb = XLSX.utils.book_new();
  const NUM2 = '#,##0.00';
  const NUM0 = '#,##0';
  const PCT2 = '0.00%';

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 1: CONTROL
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const ws = {};
    merge(ws, 0, 0, 0, 17);
    setCell(ws, 0, 0, `AL TABA TECHNICAL SERVICES L.L.C — CONTROL MASTER (${spec.periodLabel})`);
    setCell(ws, 1, 0, 'Period Start');
    setCell(ws, 1, 1, spec.start);
    setCell(ws, 1, 2, 'Period End');
    setCell(ws, 1, 3, spec.end);
    setCell(ws, 1, 4, spec.totalDays, { z: NUM0 });
    setCell(ws, 1, 5, 'Days');
    merge(ws, 1, 13, 1, 17);
    setCell(ws, 1, 13, 'Gratuity formula (UAE Labor Law)');

    setCell(ws, 3, 3, 'LUNCH');
    setCell(ws, 4, 3, 2, { z: NUM2 });
    merge(ws, 4, 13, 4, 17);
    setCell(ws, 4, 13, 'Total gratuity payout amount');

    const ctrlHeaders = [
      'Name', 'basic', 'allowance', 'Lunch Allowance', 'Duty / hour', 'OT / hours',
      'Room, office, visa, Per mo', 'Transport per month', 'Other Expense per Hour',
      'Housing per mo', 'Date of Joining', 'Designation', 'Worker Type', 'AAE Charge',
      'End of period', 'No of Year service', 'Total gratuity payout amount', 'Period payout',
    ];
    setRow(ws, 5, ctrlHeaders, 0);

    let r = 6;
    const dataStartR = 7; // 1-indexed Excel row
    for (const w of allWorkers) {
      const st = ensureWStat(w);
      const isC = st.isContract;
      const basic = safeNum(w.basic_salary);
      const allow = safeNum(w.allowance);
      const lunchMo = isC ? 0 : safeNum(w.lunch_allowance);
      const dutyHr = safeNum(w.duty_rate_hr) || (!isC && (basic + allow) > 0 ? round4((basic + allow) / 30 / 8) : 0);
      const otHr = safeNum(w.ot_rate) || (!isC && basic > 0 ? round4(basic / 30 / 8) : 0);
      const rov = safeNum(w.rov_monthly);
      const trans = safeNum(w.transport_monthly);
      const otherHr = safeNum(w.other_expense_hr) || ((rov + trans) > 0 ? round4((rov + trans) / 30 / 8) : 0);
      const housingMo = safeNum(w.housing_expense);
      const doj = w.doj ? String(w.doj).slice(0, 10) : '';
      const aae = safeNum(w.lulu_charge);

      setRow(
        ws,
        r,
        [
          w.name,
          basic,
          allow,
          lunchMo,
          round4(dutyHr),
          round4(otHr),
          rov,
          trans,
          round4(otherHr),
          housingMo,
          doj,
          w.designation || w.department || '',
          isC ? 'Ext. Manpower' : 'Company',
          aae,
          spec.end,
          st.yearsOfService,
          st.gratuityTotal,
          st.gratuityPeriod,
        ],
        0,
        { z: [null, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, null, null, null, NUM2, null, NUM2, NUM2, NUM2] }
      );
      r += 1;
    }

    const dataEndR = Math.max(dataStartR, r);
    const sumRow = r;
    setCell(ws, sumRow, 0, 'TOTAL');
    for (const [colIdx, colLetter] of [[1, 'B'], [2, 'C'], [3, 'D'], [6, 'G'], [7, 'H'], [9, 'J'], [13, 'N'], [16, 'Q'], [17, 'R']]) {
      let tot = 0;
      for (let i = 0; i < allWorkers.length; i++) {
        const w = allWorkers[i];
        const st = ensureWStat(w);
        if (colIdx === 1) tot += safeNum(w.basic_salary);
        else if (colIdx === 2) tot += safeNum(w.allowance);
        else if (colIdx === 3) tot += st.isContract ? 0 : safeNum(w.lunch_allowance);
        else if (colIdx === 6) tot += safeNum(w.rov_monthly);
        else if (colIdx === 7) tot += safeNum(w.transport_monthly);
        else if (colIdx === 9) tot += safeNum(w.housing_expense);
        else if (colIdx === 13) tot += safeNum(w.lulu_charge);
        else if (colIdx === 16) tot += st.gratuityTotal;
        else if (colIdx === 17) tot += st.gratuityPeriod;
      }
      setCell(ws, sumRow, colIdx, round2(tot), { f: `SUM(${colLetter}${dataStartR}:${colLetter}${dataEndR})`, z: NUM2 });
    }

    // Companies Name block
    let br = sumRow + 3;
    setCell(ws, br, 0, 'Companies Name');
    setCell(ws, br, 4, activeCompanies.length, { z: NUM0 });
    br += 1;
    for (const cName of activeCompanies) {
      setCell(ws, br, 0, cName);
      br += 1;
    }

    // Work Status legend block
    br += 2;
    setCell(ws, br, 0, 'Work Status');
    br += 1;
    for (const statusTxt of ['Medical leave', 'Annual leave', 'NO Work', 'Absent', 'present', 'Ext. Man Power', 'Overtime', 'Overtime(H)']) {
      setCell(ws, br, 0, statusTxt);
      br += 1;
    }

    finalizeSheet(ws, br, 17, [30, 12, 12, 14, 12, 11, 20, 16, 16, 14, 14, 22, 15, 11, 14, 14, 20, 14]);
    XLSX.utils.book_append_sheet(wb, ws, 'CONTROL');
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 2: <MON> - <YEAR> / FY - <YEAR> (Daily Attendance Log)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const ws = {};
    merge(ws, 0, 0, 0, 20);
    setCell(ws, 0, 0, `AL TABA TECHNICAL SERVICES L.L.C — Daily Attendance Log (${spec.periodLabel})`);
    const headers = [
      'sl', 'employee', 'date', 'DAY', 'STATUS', 'company', 'From ', 'TO',
      'total hours', 'Lunch', 'Duty Hours', 'Overtime', 'Per hour salary',
      'Per day salary', 'Over time  amount', 'Lunch Allow',
      'Ext. Manpower Supply Hours', 'Ext.Manpower Supply salary',
      'Comp. Emp. Total salary', 'Other Expense', 'remark',
    ];
    setRow(ws, 1, headers, 0);

    let r = 2;
    let sumTotalH = 0, sumLunchH = 0, sumDutyH = 0, sumOtH = 0, sumDaySal = 0, sumOtAmt = 0;
    let sumLunchAllow = 0, sumExtH = 0, sumExtSal = 0, sumCompSal = 0, sumOtherExp = 0;

    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      const w = ovMap[rec.w] || anWMap[rec.w];
      const isC = isContractWorker(w);
      const det = attDetailMap[`${w.id}:${rec.d}`] || {};
      const [yy, mm, dd] = rec.d.split('-').map(Number);
      const dayName = WEEKDAYS[new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay()];
      const statusLabel = excelStatusLabel(rec, isC);

      const dy = safeNum(rec.dy);
      const ot = safeNum(rec.ot);
      const dw = safeNum(rec.dw);
      const ow = safeNum(rec.ow);
      const la = safeNum(rec.la);
      const oe = safeNum(rec.oe);

      const fromVal = det.timeIn ? formatExcelTime(det.timeIn) : '';
      const toVal = det.timeOut ? formatExcelTime(det.timeOut) : '';
      const workedHrs = round2(dy + ot);
      const lunchH = rec.s === 'present' && workedHrs >= 5 ? lunchBreakDefault : 0;
      let totalShiftH = workedHrs > 0 ? round2(workedHrs + lunchH) : 0;
      const fh = parseTimeToHours(det.timeIn);
      const th = parseTimeToHours(det.timeOut);
      if (fh != null && th != null && th > fh) {
        totalShiftH = round2(th - fh);
      }

      const perHrSal = isC
        ? round2(safeNum(w.duty_rate_hr) || (workedHrs > 0 ? (dw + ow) / workedHrs : 0))
        : round2(dy > 0 ? dw / dy : safeNum(w.duty_rate_hr));

      const daySal = isC ? 0 : round2(dw);
      const otAmt = isC ? 0 : round2(ow);
      const lunchAmt = isC ? 0 : round2(la);
      const extH = isC ? workedHrs : 0;
      const extSal = isC ? round2(dw + ow) : 0;
      const compSal = isC ? 0 : round2(dw + ow + la);

      const remarkParts = [];
      if (det.otType === 'full_ot') remarkParts.push('Full Day OT');
      if (rec.s === 'absent' && rec.lt && !['annual', 'ml', 'unspecified'].includes(rec.lt)) {
        remarkParts.push(String(rec.lt).replace(/_/g, ' '));
      }
      if (det.notes) remarkParts.push(String(det.notes).trim());

      setRow(
        ws,
        r,
        [
          i + 1,
          w.name,
          rec.d,
          dayName,
          statusLabel,
          rec.site || 'Unassigned Site',
          fromVal === '' ? '' : fromVal,
          toVal === '' ? '' : toVal,
          totalShiftH,
          lunchH,
          dy,
          ot,
          perHrSal,
          daySal,
          otAmt,
          lunchAmt,
          extH,
          extSal,
          compSal,
          round2(oe),
          remarkParts.join(' · '),
        ],
        0,
        {
          z: [NUM0, null, null, null, null, null, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, null],
        }
      );

      sumTotalH += totalShiftH;
      sumLunchH += lunchH;
      sumDutyH += dy;
      sumOtH += ot;
      sumDaySal += daySal;
      sumOtAmt += otAmt;
      sumLunchAllow += lunchAmt;
      sumExtH += extH;
      sumExtSal += extSal;
      sumCompSal += compSal;
      sumOtherExp += oe;
      r += 1;
    }

    const lastR = Math.max(3, r);
    setCell(ws, r, 1, 'GRAND TOTAL');
    const logSums = [
      [8, 'I', sumTotalH], [9, 'J', sumLunchH], [10, 'K', sumDutyH], [11, 'L', sumOtH],
      [13, 'N', sumDaySal], [14, 'O', sumOtAmt], [15, 'P', sumLunchAllow],
      [16, 'Q', sumExtH], [17, 'R', sumExtSal], [18, 'S', sumCompSal], [19, 'T', sumOtherExp],
    ];
    for (const [colIdx, colLetter, val] of logSums) {
      setCell(ws, r, colIdx, round2(val), { f: `SUM(${colLetter}3:${colLetter}${lastR})`, z: NUM2 });
    }

    finalizeSheet(ws, r, 20, [6, 28, 12, 11, 16, 24, 8, 8, 11, 8, 11, 10, 14, 14, 15, 11, 16, 17, 17, 13, 24]);
    XLSX.utils.book_append_sheet(wb, ws, spec.logSheetName);
  }

  // Helper lists split by Group1 (company) & Ext. Manpower (contract)
  const companyWorkers = allWorkers.filter((w) => !isContractWorker(w));
  const contractWorkers = allWorkers.filter((w) => isContractWorker(w));

  function writeTimeSheetBlock(ws, startR, { absentFirst = false } = {}) {
    let r = startR;
    setCell(ws, r, 1, 'Time Sheet');
    setCell(ws, r, 6, spec.periodLabel);
    r += 1;
    const cols = absentFirst
      ? ['employee2', 'employee', 'Absent', 'present', 'Overtime', 'Ext. Man Power', 'Annual leave', 'Medical leave', 'No Work', 'Grand Total']
      : ['employee2', 'employee', 'present', 'Absent', 'Overtime', 'Ext. Man Power', 'Annual leave', 'Medical leave', 'No Work', 'Grand Total'];
    setRow(ws, r, cols, 1);
    r += 1;

    const sumGroup = (list) => list.reduce(
      (acc, w) => {
        const st = ensureWStat(w);
        return {
          present: acc.present + st.present,
          absent: acc.absent + st.absent,
          otDays: acc.otDays + st.overtimeDays,
          ext: acc.ext + st.extManpowerDays,
          annual: acc.annual + st.annualLeave,
          ml: acc.ml + st.medicalLeave,
          nw: acc.nw + st.noWork,
          total: acc.total + st.totalRows,
        };
      },
      { present: 0, absent: 0, otDays: 0, ext: 0, annual: 0, ml: 0, nw: 0, total: 0 }
    );

    const writeGroup = (groupName, list) => {
      list.forEach((w, idx) => {
        const st = ensureWStat(w);
        const vals = absentFirst
          ? [idx === 0 ? groupName : '', w.name, st.absent, st.present, st.overtimeDays, st.extManpowerDays, st.annualLeave, st.medicalLeave, st.noWork, st.totalRows]
          : [idx === 0 ? groupName : '', w.name, st.present, st.absent, st.overtimeDays, st.extManpowerDays, st.annualLeave, st.medicalLeave, st.noWork, st.totalRows];
        setRow(ws, r, vals, 1, { z: [null, null, NUM0, NUM0, NUM0, NUM0, NUM0, NUM0, NUM0, NUM0] });
        r += 1;
      });
      const g = sumGroup(list);
      const tVals = absentFirst
        ? [`${groupName} Total`, '', g.absent, g.present, g.otDays, g.ext, g.annual, g.ml, g.nw, g.total]
        : [`${groupName} Total`, '', g.present, g.absent, g.otDays, g.ext, g.annual, g.ml, g.nw, g.total];
      setRow(ws, r, tVals, 1, { z: [null, null, NUM0, NUM0, NUM0, NUM0, NUM0, NUM0, NUM0, NUM0] });
      r += 1;
      return g;
    };

    const g1 = writeGroup('Group1', companyWorkers);
    const g2 = writeGroup('Ext. Manpower', contractWorkers);
    const gt = {
      present: g1.present + g2.present,
      absent: g1.absent + g2.absent,
      otDays: g1.otDays + g2.otDays,
      ext: g1.ext + g2.ext,
      annual: g1.annual + g2.annual,
      ml: g1.ml + g2.ml,
      nw: g1.nw + g2.nw,
      total: g1.total + g2.total,
    };
    const gtVals = absentFirst
      ? ['Grand Total', '', gt.absent, gt.present, gt.otDays, gt.ext, gt.annual, gt.ml, gt.nw, gt.total]
      : ['Grand Total', '', gt.present, gt.absent, gt.otDays, gt.ext, gt.annual, gt.ml, gt.nw, gt.total];
    setRow(ws, r, gtVals, 1, { z: [null, null, NUM0, NUM0, NUM0, NUM0, NUM0, NUM0, NUM0, NUM0] });
    return r + 1;
  }

  function writeSalaryBlock(ws, startR) {
    let r = startR;
    setCell(ws, r, 1, 'Salary amount');
    setCell(ws, r, 6, spec.periodLabel);
    r += 1;
    setRow(
      ws,
      r,
      [
        'employee2', 'employee', 'Total Ext. Manpower Hours', 'Total Ext. Manpower salary',
        'Total of Duty Hours', 'Total Overtime', 'total per day salary',
        'Total Over time amount', 'Lunch Allow', 'Company Emp. Total salary',
      ],
      1
    );
    r += 1;

    const sumSal = (list) => list.reduce(
      (a, w) => {
        const st = ensureWStat(w);
        return {
          extHrs: round2(a.extHrs + st.extHrs),
          extSalary: round2(a.extSalary + st.extSalary),
          dutyHrs: round2(a.dutyHrs + st.dutyHrs),
          otHrs: round2(a.otHrs + st.otHrs),
          dutySalary: round2(a.dutySalary + st.dutySalary),
          otSalary: round2(a.otSalary + st.otSalary),
          lunchAllow: round2(a.lunchAllow + st.lunchAllow),
          compTotal: round2(a.compTotal + st.compTotalSalary),
        };
      },
      { extHrs: 0, extSalary: 0, dutyHrs: 0, otHrs: 0, dutySalary: 0, otSalary: 0, lunchAllow: 0, compTotal: 0 }
    );

    const writeGroup = (groupName, list) => {
      list.forEach((w, idx) => {
        const st = ensureWStat(w);
        setRow(
          ws,
          r,
          [
            idx === 0 ? groupName : '', w.name,
            st.extHrs, st.extSalary, st.dutyHrs, st.otHrs,
            st.dutySalary, st.otSalary, st.lunchAllow, st.compTotalSalary,
          ],
          1,
          { z: [null, null, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2] }
        );
        r += 1;
      });
      const g = sumSal(list);
      setRow(
        ws,
        r,
        [`${groupName} Total`, '', g.extHrs, g.extSalary, g.dutyHrs, g.otHrs, g.dutySalary, g.otSalary, g.lunchAllow, g.compTotal],
        1,
        { z: [null, null, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2] }
      );
      r += 1;
      return g;
    };

    const g1 = writeGroup('Group1', companyWorkers);
    const g2 = writeGroup('Ext. Manpower', contractWorkers);
    setRow(
      ws,
      r,
      [
        'Grand Total', '',
        round2(g1.extHrs + g2.extHrs), round2(g1.extSalary + g2.extSalary),
        round2(g1.dutyHrs + g2.dutyHrs), round2(g1.otHrs + g2.otHrs),
        round2(g1.dutySalary + g2.dutySalary), round2(g1.otSalary + g2.otSalary),
        round2(g1.lunchAllow + g2.lunchAllow), round2(g1.compTotal + g2.compTotal),
      ],
      1,
      { z: [null, null, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2] }
    );
    return r + 1;
  }

  function writeManHoursBlock(ws, startR) {
    let r = startR;
    setCell(ws, r, 1, 'Man Hours');
    setCell(ws, r, 6, spec.periodLabel);
    r += 1;
    setRow(
      ws,
      r,
      [
        'company', 'Total Ext. Manpower Hours', 'Total Duty Hours', 'Overtime Hours',
        'Total Per day salary', 'Total Over time amount', 'Lunch Allowance',
        'Total Ext. Manpower salary', 'Company Emp. Total salary', 'Total Other Expense',
      ],
      1
    );
    r += 1;
    const gt = { extHrs: 0, dutyHrs: 0, otHrs: 0, perDay: 0, otSal: 0, lunch: 0, extSal: 0, compSal: 0, oe: 0 };
    for (const sr of siteRows) {
      setRow(
        ws,
        r,
        [sr.site, sr.extHrs, sr.dutyHrs, sr.otHrs, sr.perDaySalary, sr.otSalary, sr.lunchAllow, sr.extSalary, sr.compTotalSalary, sr.otherExp],
        1,
        { z: [null, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2] }
      );
      gt.extHrs += sr.extHrs;
      gt.dutyHrs += sr.dutyHrs;
      gt.otHrs += sr.otHrs;
      gt.perDay += sr.perDaySalary;
      gt.otSal += sr.otSalary;
      gt.lunch += sr.lunchAllow;
      gt.extSal += sr.extSalary;
      gt.compSal += sr.compTotalSalary;
      gt.oe += sr.otherExp;
      r += 1;
    }
    setRow(
      ws,
      r,
      [
        'Grand Total', round2(gt.extHrs), round2(gt.dutyHrs), round2(gt.otHrs),
        round2(gt.perDay), round2(gt.otSal), round2(gt.lunch),
        round2(gt.extSal), round2(gt.compSal), round2(gt.oe),
      ],
      1,
      { z: [null, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2] }
    );
    return r + 1;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 3: PIVOT TABLE
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const ws = {};
    merge(ws, 0, 1, 0, 10);
    setCell(ws, 0, 1, `AL TABA TECHNICAL SERVICES L.L.C — PIVOT SUMMARY (${spec.periodLabel})`);
    let r = 2;
    r = writeTimeSheetBlock(ws, r) + 2;
    r = writeSalaryBlock(ws, r) + 2;
    r = writeManHoursBlock(ws, r) + 2;

    // Section 4: Transport calculation (STATUS × date × site headcount pivot)
    setCell(ws, r, 1, 'Transport calculation');
    setCell(ws, r, 6, spec.periodLabel);
    r += 1;
    const trSites = [...new Set(records.map((rec) => rec.site || 'Unassigned Site'))].sort((a, b) => a.localeCompare(b));
    setRow(ws, r, ['STATUS', 'date', ...trSites, 'Grand Total'], 1);
    r += 1;

    const trMap = {};
    for (const rec of records) {
      const w = anWMap[rec.w] || ovMap[rec.w];
      const lbl = excelStatusLabel(rec, isContractWorker(w));
      const site = rec.site || 'Unassigned Site';
      const key = `${lbl}|${rec.d}`;
      if (!trMap[key]) trMap[key] = { status: lbl, date: rec.d, counts: {}, total: 0 };
      trMap[key].counts[site] = (trMap[key].counts[site] || 0) + 1;
      trMap[key].total += 1;
    }
    const trRows = Object.values(trMap).sort((a, b) => (a.status !== b.status ? a.status.localeCompare(b.status) : a.date.localeCompare(b.date)));
    const trColTotals = Object.fromEntries(trSites.map((s) => [s, 0]));
    let trGrandTotal = 0;
    let prevStatus = '';
    for (const tr of trRows) {
      const rowVals = [tr.status !== prevStatus ? tr.status : '', tr.date];
      prevStatus = tr.status;
      for (const s of trSites) {
        const cnt = tr.counts[s] || 0;
        trColTotals[s] += cnt;
        rowVals.push(cnt || '');
      }
      rowVals.push(tr.total);
      trGrandTotal += tr.total;
      setRow(ws, r, rowVals, 1);
      r += 1;
    }
    setRow(ws, r, ['Grand Total', '', ...trSites.map((s) => trColTotals[s]), trGrandTotal], 1);

    const maxCol = Math.max(11, 2 + trSites.length + 1);
    finalizeSheet(ws, r, maxCol, [4, 20, 28, 16, 16, 16, 16, 16, 16, 16, 18, ...trSites.map(() => 18)]);
    XLSX.utils.book_append_sheet(wb, ws, 'PIVOT TABLE');
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 4: Payroll
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const ws = {};
    merge(ws, 0, 1, 0, 18);
    setCell(ws, 0, 1, `Company Employees Payroll — ${spec.periodLabel}`);

    let r = 2;
    r = writeTimeSheetBlock(ws, r, { absentFirst: true }) + 2;

    const totalNetRounded = round2(payslipRows.reduce((s, p) => s + safeNum(p.pv.netPay), 0));
    const totalGratPeriod = round2(allWorkers.reduce((s, w) => s + ensureWStat(w).gratuityPeriod, 0));
    const totalHousing = round2(payslipRows.reduce((s, p) => s + safeNum(p.pv.housingExpense), 0));
    const totalAaeCharge = round2(payslipRows.reduce((s, p) => s + safeNum(p.pv.luluCharge), 0));

    // Summary KPI box (matching sample Excel Payroll R57..R58)
    setCell(ws, r, 12, 'Payroll payment (Rounded)');
    setCell(ws, r, 14, totalNetRounded, { z: NUM2 });
    setCell(ws, r + 1, 12, 'Period gratuity amount');
    setCell(ws, r + 1, 14, totalGratPeriod, { z: NUM2 });
    setCell(ws, r + 2, 12, 'Total Housing Expense');
    setCell(ws, r + 2, 14, totalHousing, { z: NUM2 });
    setCell(ws, r + 3, 12, 'AL ANSARI EXCHANGE Charge');
    setCell(ws, r + 3, 14, totalAaeCharge, { z: NUM2 });
    r += 5;

    // Salary amount table (left) + Payslip Index (right) side-by-side
    const salStartR = r;
    setCell(ws, salStartR, 1, 'Salary amount');
    setCell(ws, salStartR, 6, spec.periodLabel);
    setCell(ws, salStartR, 13, 'Total days');
    setCell(ws, salStartR, 15, spec.totalDays, { z: NUM0 });

    const hdrR = salStartR + 1;
    setRow(
      ws,
      hdrR,
      [
        'employee2', 'employee', 'Total of Duty Hours', 'Total Overtime',
        'total per day salary', 'Total Over time amount', 'Lunch Allow',
        'Housing Expense', 'Gratuity / Period', 'Company Emp. Total (incl. Housing)',
      ],
      1
    );
    setRow(
      ws,
      hdrR,
      ['PAY slip no', 'employee', 'Present', 'Absent', 'Total over time amount', 'Housing', 'Deduction', 'Net Salary (Rounded)'],
      12
    );

    let sr = hdrR + 1;
    let tDutyH = 0, tOtH = 0, tDaySal = 0, tOtAmt = 0, tLunch = 0, tHsg = 0, tGrat = 0, tComp = 0;
    payslipRows.forEach((pr, idx) => {
      const st = pr.stat;
      const pv = pr.pv;
      const grp = idx === 0 ? 'Group1' : '';
      const dispDutyH = st.isContract ? st.extHrs : st.dutyHrs;
      const dispDaySal = st.isContract ? st.extSalary : st.dutySalary;
      setRow(
        ws,
        sr,
        [
          st.isContract && idx > 0 && !payslipRows[idx - 1].stat.isContract ? 'Ext. Manpower' : grp,
          pr.worker.name,
          dispDutyH, st.otHrs, dispDaySal, st.otSalary, st.lunchAllow,
          pv.housingExpense, st.gratuityPeriod,
          st.isContract ? st.extSalary : round2(st.compTotalSalary + pv.housingExpense),
        ],
        1,
        { z: [null, null, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2] }
      );
      setRow(
        ws,
        sr,
        [
          pr.slipNo, pr.worker.name,
          st.present + st.extManpowerDays, st.absent,
          pv.otPay, pv.housingExpense, pv.deduction, pv.netPay,
        ],
        12,
        { z: [NUM0, null, NUM0, NUM0, NUM2, NUM2, NUM2, NUM2] }
      );
      tDutyH += dispDutyH;
      tOtH += st.otHrs;
      tDaySal += dispDaySal;
      tOtAmt += st.otSalary;
      tLunch += st.lunchAllow;
      tHsg += pv.housingExpense;
      tGrat += st.gratuityPeriod;
      tComp += st.isContract ? st.extSalary : st.compTotalSalary + pv.housingExpense;
      sr += 1;
    });

    setRow(
      ws,
      sr,
      ['Grand Total', '', round2(tDutyH), round2(tOtH), round2(tDaySal), round2(tOtAmt), round2(tLunch), round2(tHsg), round2(tGrat), round2(tComp)],
      1,
      { z: [null, null, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2] }
    );
    const tDed = round2(payslipRows.reduce((s, p) => s + safeNum(p.pv.deduction), 0));
    const tPresent = payslipRows.reduce((s, p) => s + p.stat.present + p.stat.extManpowerDays, 0);
    const tAbsent = payslipRows.reduce((s, p) => s + p.stat.absent, 0);
    const tPvOt = round2(payslipRows.reduce((s, p) => s + safeNum(p.pv.otPay), 0));
    setRow(ws, sr, ['TOTAL', '', tPresent, tAbsent, tPvOt, round2(tHsg), tDed, totalNetRounded], 12, {
      z: [null, null, NUM0, NUM0, NUM2, NUM2, NUM2, NUM2],
    });

    finalizeSheet(ws, sr, 20, [3, 16, 26, 14, 13, 15, 15, 12, 14, 14, 18, 3, 11, 26, 10, 10, 16, 13, 13, 18]);
    XLSX.utils.book_append_sheet(wb, ws, 'Payroll');
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 5: SPS1 (Individual AL TABA Salary Pay Slips — NO blanks, AL ANSARI EXCHANGE)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const ws = {};
    let r = 0;
    const merges = [];
    for (const pr of payslipRows) {
      const pv = pr.pv;
      const w = pr.worker;
      const blockStart = r;

      // Company Header
      merge(ws, r, 0, r, 14);
      setCell(ws, r, 0, 'AL TABA TECHNICAL SERVICES L.L.C');
      merge(ws, r + 1, 0, r + 1, 14);
      setCell(ws, r + 1, 0, 'P.O. Box: 410634, Deira Murar Building No. 14, Flat No. 204, Frij Al Murra, Deira Dubai – UAE  |  +971 4 3470252  |  altabadubai@gmail.com');
      r += 3;

      // Title Row
      merge(ws, r, 0, r, 9);
      setCell(ws, r, 0, 'SALARY PAY SLIP');
      merge(ws, r, 10, r, 12);
      setCell(ws, r, 10, 'PAY SLIP NO');
      merge(ws, r, 13, r, 14);
      setCell(ws, r, 13, pv.paySlipNo || pr.slipNo);
      r += 2;

      // Employee Meta Rows
      merge(ws, r, 0, r, 1);
      setCell(ws, r, 0, 'Name :');
      merge(ws, r, 2, r, 6);
      setCell(ws, r, 2, pv.name || w.name);
      merge(ws, r, 7, r, 8);
      setCell(ws, r, 7, 'Month :');
      merge(ws, r, 9, r, 14);
      setCell(ws, r, 9, spec.periodLabel);
      r += 1;

      merge(ws, r, 0, r, 1);
      setCell(ws, r, 0, 'Designation :');
      merge(ws, r, 2, r, 6);
      setCell(ws, r, 2, pv.designation || w.designation || '–');
      setCell(ws, r, 7, 'DOJ :');
      merge(ws, r, 8, r, 10);
      setCell(ws, r, 8, pv.doj && pv.doj !== '–' ? pv.doj : '–');
      setCell(ws, r, 11, 'Absent :');
      merge(ws, r, 12, r, 14);
      setCell(ws, r, 12, safeNum(pv.absentDays), { z: NUM0 });
      r += 1;

      // Hours summary strip
      merge(ws, r, 0, r, 2);
      setCell(ws, r, 0, 'Working Hours');
      merge(ws, r, 3, r, 4);
      setCell(ws, r, 3, round2(pv.dutyHrs), { z: NUM2 });
      merge(ws, r, 5, r, 7);
      setCell(ws, r, 5, 'Overtime Hours');
      merge(ws, r, 8, r, 9);
      setCell(ws, r, 8, round2(pv.otHrs), { z: NUM2 });
      merge(ws, r, 10, r, 12);
      setCell(ws, r, 10, 'Leave Days');
      merge(ws, r, 13, r, 14);
      setCell(ws, r, 13, safeNum(pv.leaveDays), { z: NUM0 });
      r += 1;

      // Particulars / Amount breakdown (matching website payslip template + Housing in Earnings!)
      const lineItems = [
        ['EARNINGS', null, false],
        ...(pv.isContract ? [['Duty Hours Wage', pv.dutyPay, true]] : []),
        ['Basic', pv.basic, true],
        ['Allowance', pv.allowance, true],
        ['Special Allowance', pv.specialAllow, true],
        [`Over time (${round2(pv.otHrs)} Hrs)`, pv.otPay, true],
        ['HOUSING', null, false],
        ['Housing Expense', pv.housingExpense, true],
        ['DEDUCTIONS', null, false],
        ['Deduction', pv.deduction, true],
      ];
      for (const [label, amt, isAmt] of lineItems) {
        merge(ws, r, 0, r, 8);
        setCell(ws, r, 0, label);
        if (isAmt) {
          setCell(ws, r, 9, 'AED.');
          merge(ws, r, 10, r, 14);
          setCell(ws, r, 10, round2(amt), { z: NUM2 });
        }
        r += 1;
      }

      // Totals strip
      merge(ws, r, 0, r, 3);
      setCell(ws, r, 0, 'Total Earnings :');
      merge(ws, r, 4, r, 5);
      setCell(ws, r, 4, round2(pv.totalEarnings), { z: NUM2 });
      merge(ws, r, 6, r, 8);
      setCell(ws, r, 6, 'Total Deductions :');
      setCell(ws, r, 9, round2(pv.totalDeductions), { z: NUM2 });
      merge(ws, r, 10, r, 11);
      setCell(ws, r, 10, 'Total Salary :');
      merge(ws, r, 12, r, 14);
      setCell(ws, r, 12, round2(pv.netPay), { z: NUM2 });
      r += 1;

      // Amount in Words
      merge(ws, r, 0, r, 2);
      setCell(ws, r, 0, 'Amount in Words :');
      merge(ws, r, 3, r, 14);
      setCell(ws, r, 3, numToWords(pv.netPay));
      r += 1;

      // Paid in | WPS AL ANSARI EXCHANGE | Reference no
      merge(ws, r, 0, r, 3);
      setCell(ws, r, 0, `Paid in: ${pv.paidIn || 'Cash / WPS'}`);
      merge(ws, r, 4, r, 8);
      const wpsTxt = pv.wpsProvider && pv.wpsProvider !== '–' && !/lulu/i.test(pv.wpsProvider)
        ? pv.wpsProvider
        : 'AL ANSARI EXCHANGE';
      setCell(ws, r, 4, `WPS: ${wpsTxt}`);
      merge(ws, r, 9, r, 14);
      setCell(ws, r, 9, `Reference no: ${pv.referenceNo && pv.referenceNo !== '–' ? pv.referenceNo : ''}`);
      r += 1;

      // Signatures
      merge(ws, r, 0, r, 6);
      setCell(ws, r, 0, 'Manager Signature');
      merge(ws, r, 7, r, 14);
      setCell(ws, r, 7, 'Employee Signature');
      r += 3; // Blank spacer rows between payslips
      void blockStart;
    }
    void merges;
    finalizeSheet(ws, Math.max(0, r - 1), 14, [10, 10, 10, 10, 10, 10, 10, 10, 10, 8, 10, 10, 10, 10, 10]);
    XLSX.utils.book_append_sheet(wb, ws, 'SPS1');
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 6: AUTO report (Time Sheet, Salary + AAE Charge, Man Hours, P&L Statement)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const ws = {};
    merge(ws, 0, 1, 0, 24);
    setCell(ws, 0, 1, `AL TABA TECHNICAL SERVICES L.L.C — AUTO REPORT (${spec.periodLabel})`);

    let r = 2;
    r = writeTimeSheetBlock(ws, r) + 2;

    // Salary amount (left cols B..K) + AL ANSARI EXCHANGE charge table (right cols N..Q)
    const salStartR = r;
    const salEndR = writeSalaryBlock(ws, salStartR);

    setCell(ws, salStartR, 13, 'Employees Salary — AL ANSARI EXCHANGE (AAE)');
    const aaeChargeSum = round2(payslipRows.reduce((s, p) => s + safeNum(p.pv.luluCharge), 0));
    setRow(ws, salStartR + 1, ['Employee', 'AAE Charge', 'Net Salary (Rounded)', 'Total Payment (incl. AAE)'], 13);
    let ar = salStartR + 2;
    let totalAaePayment = 0;
    for (const pr of payslipRows) {
      if (pr.stat.isContract) continue;
      const charge = safeNum(pr.pv.luluCharge);
      const net = safeNum(pr.pv.netPay);
      const totPay = round2(net + charge);
      totalAaePayment += totPay;
      setRow(ws, ar, [pr.worker.name, charge, net, totPay], 13, { z: [null, NUM2, NUM2, NUM2] });
      ar += 1;
    }
    setRow(ws, ar, ['Total Payment for AL ANSARI EXCHANGE', aaeChargeSum, round2(totalAaePayment - aaeChargeSum), round2(totalAaePayment)], 13, {
      z: [null, NUM2, NUM2, NUM2],
    });

    // Man Hours (left cols B..K) + Income & Expense Statement (right cols N..V)
    const mhStartR = Math.max(salEndR, ar + 1) + 2;
    const mhEndR = writeManHoursBlock(ws, mhStartR);

    merge(ws, mhStartR, 13, mhStartR, 21);
    setCell(ws, mhStartR, 13, spec.mode === 'month' ? 'Monthly Income & expense statement' : `Income & expense statement (${spec.periodLabel})`);
    setRow(
      ws,
      mhStartR + 1,
      [
        'Site Name',
        'Total Ext. Manpower salary',
        'Company Emp. Total salary',
        'other Expense',
        'Sponsor Work expense',
        'Total Expense',
        'Invoice amount',
        'Balance',
        'Profit %',
      ],
      13
    );
    let pr = mhStartR + 2;
    const gtPnl = { extSal: 0, compSal: 0, otherExp: 0, sponsorExp: 0, totalExp: 0, invoice: 0, balance: 0 };
    for (const sr of siteRows) {
      setRow(
        ws,
        pr,
        [
          sr.site,
          sr.extSalary,
          sr.compTotalSalary,
          sr.otherExp,
          sr.sponsorExp,
          sr.totalExpense,
          sr.invoiceAmount,
          sr.balance,
          sr.profitFrac,
        ],
        13,
        { z: [null, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, PCT2] }
      );
      gtPnl.extSal += sr.extSalary;
      gtPnl.compSal += sr.compTotalSalary;
      gtPnl.otherExp += sr.otherExp;
      gtPnl.sponsorExp += sr.sponsorExp;
      gtPnl.totalExp += sr.totalExpense;
      gtPnl.invoice += sr.invoiceAmount;
      gtPnl.balance += sr.balance;
      pr += 1;
    }
    const gtProfitFrac = gtPnl.invoice > 0 ? gtPnl.balance / gtPnl.invoice : 0;
    setRow(
      ws,
      pr,
      [
        'Grand Total',
        round2(gtPnl.extSal),
        round2(gtPnl.compSal),
        round2(gtPnl.otherExp),
        round2(gtPnl.sponsorExp),
        round2(gtPnl.totalExp),
        round2(gtPnl.invoice),
        round2(gtPnl.balance),
        gtProfitFrac,
      ],
      13,
      { z: [null, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, NUM2, PCT2] }
    );

    // Note on Other Expense breakdown
    const noteR = Math.max(mhEndR, pr + 1) + 1;
    const sumGratInPnl = round2(siteRows.reduce((s, x) => s + x.gratuityPeriod, 0));
    const sumHsgInPnl = round2(siteRows.reduce((s, x) => s + x.housingExp, 0));
    merge(ws, noteR, 13, noteR, 21);
    setCell(
      ws,
      noteR,
      13,
      `Note: "other Expense" includes ROV + Transport overhead, Housing Expense (AED ${sumHsgInPnl.toFixed(2)}), and UAE Gratuity accrual (AED ${sumGratInPnl.toFixed(2)}).`
    );

    finalizeSheet(
      ws,
      noteR,
      21,
      [3, 18, 28, 16, 16, 15, 14, 15, 16, 13, 18, 3, 3, 26, 18, 18, 14, 15, 15, 15, 14, 11]
    );
    XLSX.utils.book_append_sheet(wb, ws, 'AUTO report');
  }

  return wb;
}

/**
 * Fetches live data from the backend for any period (Weekly / Monthly / Yearly / Custom range)
 * and triggers an immediate browser download of the 6-sheet Excel master workbook.
 */
export async function generateMonthlyMasterExcel(options = {}) {
  const spec = resolvePeriodSpec(options);
  const today = todayStr();

  const monthsToFetchOverrides = spec.mode === 'month'
    ? [`${spec.year}-${spec.month}`]
    : buildMonthsInRange(spec.start, spec.end);

  const [ovRes, attRes, anRes, compRes, ovResults, XLSX] = await Promise.all([
    api.overview(spec.year, spec.mode === 'month' ? spec.month : '', today),
    api.attendanceDetails(spec.start, spec.end, today),
    api.analytics(spec.start, spec.end, today),
    api.companies(false).catch(() => ({ companies: [] })),
    Promise.all(
      monthsToFetchOverrides.map((ym) => {
        const [yy, mm] = ym.split('-');
        return api.getPayslipOverrides(yy, mm)
          .then((res) => [ym, res?.overrides || {}])
          .catch(() => [ym, {}]);
      })
    ),
    import('xlsx'),
  ]);

  const payslipOverridesByMonth = {};
  for (const [ym, map] of ovResults) {
    payslipOverridesByMonth[ym] = map;
  }

  const companiesList = Array.isArray(compRes) ? compRes : (compRes?.companies || []);

  const wb = buildMasterWorkbook(XLSX, spec, {
    ovWorkers: ovRes?.rows || [],
    anWorkers: anRes?.workers || [],
    anRecords: anRes?.records || [],
    attWorkers: attRes?.workers || [],
    companies: companiesList,
    shiftConfig: ovRes?.shiftConfig || anRes?.shiftConfig || {},
    incomeExpenseByMonth: anRes?.incomeExpenseByMonth || {},
    housingOverridesByMonth: anRes?.housingOverridesByMonth || {},
    payslipOverridesByMonth,
    activeMonths: anRes?.activeMonths || monthsToFetchOverrides,
  });

  XLSX.writeFile(wb, spec.fileName, { bookType: 'xlsx' });
  return { fileName: spec.fileName, sheetNames: wb.SheetNames };
}
