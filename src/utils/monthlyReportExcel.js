/**
 * Styled Multi-Sheet Master Excel Generator (ExcelJS) matching the client's exact sample workbook:
 *   1. CONTROL       — Red tab. Employee master table, UAE Gratuity formula table, Active Sites & Work Status legend
 *   2. <MON> - <YR>  — Green tab. Daily attendance log (frozen headers, autofilter, color-coded DAY/STATUS, SUM totals)
 *   3. PIVOT TABLE   — Red tab. Time Sheet, Salary amount, Man Hours by site, and Transport calculation pivots
 *   4. Payroll       — Lime tab. Cyan banner, Time Sheet, KPI box, Salary amount + Payslip Index side-by-side
 *   5. SPS1          — Sky-blue tab. Stacked AL TABA Salary Pay Slips with logo, navy headers, Housing, AL ANSARI EXCHANGE
 *   6. AUTO report   — Orange tab. Time Sheet, Salary + AAE Charge, Man Hours, Income & Expense Statement + Turnover Chart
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

// Exact ARGB Palette extracted from client's sample Excel (media_1798552887299_6fb09bd5.xlsx)
const CLR = {
  navy: 'FF17365D',
  navyMid: 'FF1B4170',
  navyDeep: 'FF002060',
  cyanBanner: 'FF92CDDC',
  skyIce: 'FFB6DDE8',
  iceAlt: 'FFDCE6F1',
  steelBlue: 'FF95B3D7',
  hdrBlue: 'FFB8CCE4',
  yellow: 'FFFFFF00',
  softYellow: 'FFFFF2CC',
  limeTotal: 'FFCCFF33',
  softLime: 'FFCCFF99',
  mint: 'FFEAF1DD',
  softGreen: 'FFE2EFDA',
  greenInvoice: 'FF92D050',
  sage: 'FFC2D69B',
  peach: 'FFFBD4B4',
  orangeHdr: 'FFFABF8F',
  softPeach: 'FFFCE4D6',
  pinkDay: 'FFFFCCCC',
  pinkGrand: 'FFFFCCFF',
  purpleSoft: 'FFE4DFEC',
  noWorkBlue: 'FFD9E1F2',
  black: 'FF000000',
  white: 'FFFFFFFF',
  grayBorder: 'FF94A3B8',
  darkBorder: 'FF1E293B',
  subtleRow: 'FFF8FAFC',
};

const THIN_BORDER = {
  top: { style: 'thin', color: { argb: CLR.darkBorder } },
  left: { style: 'thin', color: { argb: CLR.darkBorder } },
  bottom: { style: 'thin', color: { argb: CLR.darkBorder } },
  right: { style: 'thin', color: { argb: CLR.darkBorder } },
};

const MED_NAVY_SIDE = { style: 'medium', color: { argb: CLR.navy } };

function fill(argb) {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

function font({ size = 10, bold = false, italic = false, color = CLR.black, name = 'Calibri' } = {}) {
  return { name, size, bold, italic, color: { argb: color } };
}

function styleRange(ws, r1, c1, r2, c2, { bg, fnt, align, border, numFmt } = {}) {
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      const cell = ws.getCell(r, c);
      if (bg) cell.fill = fill(bg);
      if (fnt) cell.font = fnt;
      if (align) cell.alignment = align;
      if (border) cell.border = border;
      if (numFmt) cell.numFmt = numFmt;
    }
  }
}

function applyOuterBoxBorder(ws, r1, c1, r2, c2, side = MED_NAVY_SIDE) {
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      const cell = ws.getCell(r, c);
      const cur = cell.border || {};
      cell.border = {
        top: r === r1 ? side : cur.top,
        bottom: r === r2 ? side : cur.bottom,
        left: c === c1 ? side : cur.left,
        right: c === c2 ? side : cur.right,
      };
    }
  }
}

function setCols(ws, widths) {
  widths.forEach((w, idx) => {
    ws.getColumn(idx + 1).width = w;
  });
}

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
  if (rec.s === 'present') return isContract ? 'Ext. Man Power' : 'present';
  if (rec.lt === 'annual') return 'Annual leave';
  if (rec.lt === 'ml') return 'Medical leave';
  return 'Absent';
}

function colLetter(n) {
  let s = '';
  let x = n;
  while (x > 0) {
    const m = (x - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s;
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
    if (m > 12) { m = 1; y += 1; }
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
    const [sy, sm] = s.split('-').map(Number);
    const dim = getDaysInYearMonth(sy, sm);
    const isFullSingleMonth = s.slice(0, 7) === e.slice(0, 7) && s.endsWith('-01') && e.endsWith(`-${String(dim).padStart(2, '0')}`);
    const isFullYear = s === `${sy}-01-01` && e === `${sy}-12-31`;
    if (isFullSingleMonth) {
      const mStr = String(sm).padStart(2, '0');
      return {
        mode: 'month', year: String(sy), month: mStr, start: s, end: e, totalDays: dim,
        logSheetName: sanitizeSheetName(`${MONTHS_SHORT[sm]} - ${sy}`),
        periodLabel: label || `${MONTHS_FULL[sm]} ${sy}`,
        fileName: `AL_TABA_Master_Report_${MONTHS_FULL[sm]}_${sy}.xlsx`,
      };
    }
    if (isFullYear) {
      return {
        mode: 'year', year: String(sy), month: '', start: s, end: e, totalDays: daysBetweenInclusive(s, e),
        logSheetName: sanitizeSheetName(`FY - ${sy}`),
        periodLabel: label || `Full Year ${sy}`,
        fileName: `AL_TABA_Master_Report_Full_Year_${sy}.xlsx`,
      };
    }
    const safeTag = String(label || `${s}_to_${e}`).replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '');
    return {
      mode: 'range', year: String(sy), month: '', start: s, end: e, totalDays: daysBetweenInclusive(s, e),
      logSheetName: sanitizeSheetName(label || `${s.slice(5)} to ${e.slice(5)}`),
      periodLabel: label || `${s} to ${e}`,
      fileName: `AL_TABA_Master_Report_${safeTag || `${s}_${e}`}.xlsx`,
    };
  }

  if (mNum >= 1 && mNum <= 12) {
    const mStr = String(mNum).padStart(2, '0');
    const dim = getDaysInYearMonth(Number(yStr), mNum);
    return {
      mode: 'month', year: yStr, month: mStr, start: `${yStr}-${mStr}-01`, end: getMonthEndDateIso(yStr, mStr), totalDays: dim,
      logSheetName: sanitizeSheetName(`${MONTHS_SHORT[mNum]} - ${yStr}`),
      periodLabel: label || `${MONTHS_FULL[mNum]} ${yStr}`,
      fileName: `AL_TABA_Master_Report_${MONTHS_FULL[mNum]}_${yStr}.xlsx`,
    };
  }

  const s = `${yStr}-01-01`;
  const e = `${yStr}-12-31`;
  return {
    mode: 'year', year: yStr, month: '', start: s, end: e, totalDays: daysBetweenInclusive(s, e),
    logSheetName: sanitizeSheetName(`FY - ${yStr}`),
    periodLabel: label || `Full Year ${yStr}`,
    fileName: `AL_TABA_Master_Report_Full_Year_${yStr}.xlsx`,
  };
}

/** Browser helper: load company logo PNG as ArrayBuffer for embedding into SPS1 payslips */
async function fetchLogoBuffer() {
  if (typeof fetch !== 'function' || typeof window === 'undefined') return null;
  try {
    const res = await fetch('/client-logo.png');
    if (!res.ok) return null;
    return await res.arrayBuffer();
  } catch {
    return null;
  }
}

/** Browser helper: render the Monthly Turnover Chart matching the client's AUTO report email screenshot */
async function renderTurnoverChartPng(siteRows, gtPnl, periodLabel) {
  if (typeof document === 'undefined') return null;
  try {
    const W = 1260;
    const H = 560;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Sky-ice framed card background matching client's AUTO report chart screenshot
    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, '#E0F2FE');
    bgGrad.addColorStop(1, '#BAE6FD');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#0284C7';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, W - 4, H - 4);

    // Chart title
    ctx.fillStyle = '#002060';
    ctx.font = 'bold 28px Calibri, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`Monthly Turnover Chart — ${periodLabel}`, W / 2, 48);

    const groups = [
      ...siteRows.map((s) => ({
        label: s.site,
        invoice: s.invoiceAmount,
        expense: s.totalExpense,
        balance: s.balance,
      })),
      {
        label: 'Grand Total',
        invoice: round2(gtPnl.invoice),
        expense: round2(gtPnl.totalExp),
        balance: round2(gtPnl.balance),
      },
    ];

    const pL = 104;
    const pR = 46;
    const pT = 82;
    const pB = 112;
    const cw = W - pL - pR;
    const ch = H - pT - pB;

    const vals = groups.flatMap((g) => [g.invoice, g.expense, g.balance, 0]);
    const rawMin = Math.min(...vals, 0);
    const rawMax = Math.max(...vals, 100);
    const pad = Math.max(100, (rawMax - rawMin) * 0.14);
    const minY = rawMin < 0 ? Math.floor((rawMin - pad) / 5000) * 5000 : 0;
    const maxY = Math.ceil((rawMax + pad) / 5000) * 5000;
    const span = Math.max(1, maxY - minY);
    const yOf = (v) => pT + ((maxY - v) / span) * ch;
    const zeroY = yOf(0);

    // Gridlines + Y labels
    ctx.fillStyle = '#FFFFFF';
    ctx.globalAlpha = 0.7;
    ctx.fillRect(pL, pT, cw, ch);
    ctx.globalAlpha = 1;

    const ticks = 6;
    ctx.font = 'bold 16px Calibri, Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= ticks; i++) {
      const v = minY + (span * i) / ticks;
      const y = yOf(v);
      ctx.strokeStyle = Math.abs(v) < 0.01 ? '#1E293B' : '#CBD5E1';
      ctx.lineWidth = Math.abs(v) < 0.01 ? 2.5 : 1.2;
      ctx.beginPath();
      ctx.moveTo(pL, y);
      ctx.lineTo(pL + cw, y);
      ctx.stroke();
      ctx.fillStyle = '#0F172A';
      ctx.fillText(Math.round(v).toLocaleString('en-US'), pL - 12, y);
    }

    // Y-axis caption
    ctx.save();
    ctx.translate(28, pT + ch / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#002060';
    ctx.font = 'bold 17px Calibri, Arial, sans-serif';
    ctx.fillText('AED', 0, 0);
    ctx.restore();

    // Grouped bars (Cyan Invoice, Purple Total Expense, Amber/Orange Balance)
    const gW = cw / Math.max(1, groups.length);
    const barW = Math.min(48, Math.max(12, (gW * 0.68) / 3));
    const bGap = Math.max(4, barW * 0.16);
    const clusterW = barW * 3 + bGap * 2;
    const series = [
      { key: 'invoice', color: '#0EA5E9', stroke: '#0369A1', label: 'Invoice amount' },
      { key: 'expense', color: '#7C3AED', stroke: '#5B21B6', label: 'Total Expense' },
      { key: 'balance', color: '#F97316', stroke: '#C2410C', label: 'Balance' },
    ];

    groups.forEach((g, idx) => {
      const gx = pL + idx * gW + (gW - clusterW) / 2;
      series.forEach((s, si) => {
        const val = safeNum(g[s.key]);
        const bx = gx + si * (barW + bGap);
        const by = val >= 0 ? yOf(val) : zeroY;
        const bh = Math.max(2, Math.abs(yOf(val) - zeroY));
        ctx.fillStyle = s.color;
        ctx.fillRect(bx, by, barW, bh);
        ctx.strokeStyle = s.stroke;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(bx, by, barW, bh);

        // Value label above/below bar when space allows
        if (groups.length <= 6) {
          ctx.fillStyle = '#0F172A';
          ctx.font = 'bold 13px Calibri, Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = val >= 0 ? 'bottom' : 'top';
          const shortV = Math.abs(val) >= 1000 ? `${(val / 1000).toFixed(1)}k` : `${Math.round(val)}`;
          ctx.fillText(shortV, bx + barW / 2, val >= 0 ? by - 4 : by + bh + 4);
        }
      });

      // X-axis label
      ctx.fillStyle = '#002060';
      ctx.font = idx === groups.length - 1 ? 'bold 16px Calibri, Arial, sans-serif' : '600 15px Calibri, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const lbl = g.label.length > 22 ? `${g.label.slice(0, 20)}…` : g.label;
      ctx.fillText(lbl, pL + idx * gW + gW / 2, pT + ch + 14);
    });

    // Legend row at bottom
    const legY = H - 34;
    const legItemW = 210;
    const startLX = W / 2 - (series.length * legItemW) / 2;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 17px Calibri, Arial, sans-serif';
    series.forEach((s, i) => {
      const lx = startLX + i * legItemW;
      ctx.fillStyle = s.color;
      ctx.fillRect(lx, legY - 9, 22, 18);
      ctx.strokeStyle = s.stroke;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(lx, legY - 9, 22, 18);
      ctx.fillStyle = '#0F172A';
      ctx.fillText(s.label, lx + 30, legY);
    });

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return blob ? await blob.arrayBuffer() : null;
  } catch {
    return null;
  }
}

/**
 * Pure ExcelJS workbook builder (shared between browser download & Node unit verification).
 */
export async function buildMasterWorkbook(ExcelJS, spec, data, assets = {}) {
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

  const attDetailMap = {};
  for (const aw of attWorkers) {
    const rbd = aw.recordsByDate || {};
    for (const [d, rec] of Object.entries(rbd)) {
      attDetailMap[`${aw.id}:${d}`] = rec;
    }
  }

  const records = anRecords
    .filter((r) => r && r.d >= spec.start && r.d <= spec.end && (anWMap[r.w] || ovMap[r.w]))
    .slice()
    .sort((a, b) => (a.d !== b.d ? a.d.localeCompare(b.d) : String((anWMap[a.w] || ovMap[a.w])?.name || '').localeCompare(String((anWMap[b.w] || ovMap[b.w])?.name || ''))));

  const fallbackMonths = activeMonths.length ? activeMonths : buildMonthsInRange(spec.start, spec.end);
  const monthSlices = getMonthRangesOverlap(spec.start, spec.end, fallbackMonths);
  const monthsWithRecordsSet = new Set(records.map((r) => r.d.slice(0, 7)));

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

  // ── Per-worker attendance & wage rollups ──
  const wStats = {};
  const ensureWStat = (w) => {
    if (!wStats[w.id]) {
      wStats[w.id] = {
        worker: w, isContract: isContractWorker(w),
        present: 0, absent: 0, overtimeDays: 0, extManpowerDays: 0,
        annualLeave: 0, medicalLeave: 0, noWork: 0, otherLeave: 0, totalRows: 0,
        dutyHrs: 0, otHrs: 0, extHrs: 0,
        dutySalary: 0, otSalary: 0, lunchAllow: 0, extSalary: 0, compTotalSalary: 0,
        otherExp: 0, housingExp: 0, gratuityPeriod: 0, gratuityTotal: 0, yearsOfService: 0,
      };
    }
    return wStats[w.id];
  };
  for (const w of allWorkers) ensureWStat(w);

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
    const mb = getWMB(w.id, r.d.slice(0, 7));

    const dy = safeNum(r.dy), ot = safeNum(r.ot), dw = safeNum(r.dw), ow = safeNum(r.ow), la = safeNum(r.la), oe = safeNum(r.oe);
    st.totalRows += 1;
    if (r.s === 'present') {
      if (isC) st.extManpowerDays += 1;
      else if (ot > 0) { st.present += 1; st.overtimeDays += 1; }
      else st.present += 1;
      mb.presentDays += 1;
    } else if (r.s === 'no_work') {
      st.noWork += 1; mb.noWorkDays += 1;
    } else {
      st.absent += 1; mb.absentDays += 1;
      if (r.lt === 'annual') { st.annualLeave += 1; mb.annual += 1; }
      else if (r.lt === 'ml') { st.medicalLeave += 1; mb.ml += 1; }
      else if (r.lt === 'casual') { st.otherLeave += 1; mb.casual += 1; }
      else if (r.lt === 'emergency') { st.otherLeave += 1; mb.emergency += 1; }
      else if (r.lt === 'work_related') { st.otherLeave += 1; mb.workRelated += 1; }
      else if (r.lt === 'unpaid') { st.otherLeave += 1; mb.unpaid += 1; }
      else { st.otherLeave += 1; mb.unspecified += 1; }
    }
    st.otherExp += oe;
    mb.totalDutyHours += dy; mb.totalOvertimeHours += ot; mb.totalDailyWage += dw; mb.totalOvertimeWage += ow; mb.totalLunchAllow += la;
    if (isC) { st.extHrs += dy + ot; st.extSalary += dw + ow; }
    else { st.dutyHrs += dy; st.otHrs += ot; st.dutySalary += dw; st.otSalary += ow; st.lunchAllow += la; st.compTotalSalary += dw + ow + la; }
  }

  for (const w of allWorkers) {
    const st = ensureWStat(w);
    st.dutyHrs = round2(st.dutyHrs); st.otHrs = round2(st.otHrs); st.extHrs = round2(st.extHrs);
    st.dutySalary = round2(st.dutySalary); st.otSalary = round2(st.otSalary); st.lunchAllow = round2(st.lunchAllow);
    st.extSalary = round2(st.extSalary); st.compTotalSalary = round2(st.compTotalSalary); st.otherExp = round2(st.otherExp);

    const endGrat = computeWorkerGratuity(w, spec.end);
    st.yearsOfService = round2(endGrat.yearsOfService);
    st.gratuityTotal = endGrat.totalGratuity;
    let hSum = 0, gSum = 0;
    for (const sl of monthSlices) {
      hSum += getEffectiveMonthHousing(w, housingOverridesByMonth, sl.ym) * sl.ratio;
      gSum += computeWorkerGratuity(w, sl.moEnd).monthlyAccrual * sl.ratio;
    }
    st.housingExp = round2(hSum);
    st.gratuityPeriod = round2(gSum);
  }

  // ── Per-worker Payslip values ──
  const payslipRows = allWorkers.map((w, idx) => {
    const st = ensureWStat(w);
    const slipNo = idx + 1;
    if (spec.mode === 'month') {
      const ov = payslipOverridesByMonth?.[`${spec.year}-${spec.month}`]?.[w.id] || w.payslipOverride || null;
      const pv = resolvePayslipValues(w, { year: spec.year, month: spec.month, daysInMonth: spec.totalDays, mp: 1, override: ov });
      return { worker: w, stat: st, slipNo, pv };
    }
    if (spec.mode === 'year') {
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
      const acc = {
        dutyHrs: 0, otHrs: 0, dutyPay: 0, basic: 0, allowance: 0, specialAllow: 0, otPay: 0, deduction: 0,
        housingExpense: 0, luluCharge: 0, absentDays: 0, leaveDays: 0, totalEarnings: 0, totalDeductions: 0, netPayExact: 0, netPay: 0,
        name: w.name, designation: w.designation || w.department || '–', doj: w.doj ? String(w.doj).slice(0, 10) : '–',
        paidIn: w.paid_in || 'Cash / WPS', wpsProvider: w.wps_provider || 'AL ANSARI EXCHANGE',
        referenceNo: w.reference_no || `PS-${slipNo}`, paySlipNo: String(slipNo), isContract: st.isContract,
      };
      for (const ym of yearMonths) {
        const [yy, mm] = ym.split('-');
        const mpv = resolvePayslipValues(
          { ...w, ...getWMB(w.id, ym) },
          { year: yy, month: mm, daysInMonth: getDaysInYearMonth(Number(yy), Number(mm)), mp: 1, override: payslipOverridesByMonth?.[ym]?.[w.id] || null }
        );
        acc.dutyHrs += mpv.dutyHrs; acc.otHrs += mpv.otHrs; acc.dutyPay += mpv.dutyPay;
        acc.basic += mpv.basic; acc.allowance += mpv.allowance; acc.specialAllow += mpv.specialAllow;
        acc.otPay += mpv.otPay; acc.deduction += mpv.deduction; acc.housingExpense += mpv.housingExpense;
        acc.luluCharge += mpv.luluCharge; acc.absentDays += mpv.absentDays; acc.leaveDays += mpv.leaveDays;
        acc.totalEarnings += mpv.totalEarnings; acc.totalDeductions += mpv.totalDeductions;
        acc.netPayExact += mpv.netPayExact; acc.netPay += mpv.netPay;
      }
      for (const k of ['dutyHrs', 'otHrs', 'dutyPay', 'basic', 'allowance', 'specialAllow', 'otPay', 'deduction', 'housingExpense', 'luluCharge', 'totalEarnings', 'totalDeductions', 'netPayExact', 'netPay']) {
        acc[k] = round2(acc[k]);
      }
      acc.netPayRounded = acc.netPay;
      acc.basePay = acc.isContract ? acc.dutyPay : acc.basic;
      acc.allowancesTotal = round2(acc.allowance + acc.specialAllow);
      return { worker: w, stat: st, slipNo, pv: acc };
    }
    const baseEarned = st.isContract ? st.extSalary : st.dutySalary;
    const specialAllow = st.isContract ? 0 : st.lunchAllow;
    const otPay = st.isContract ? 0 : st.otSalary;
    const totalEarnings = round2(baseEarned + specialAllow + otPay + st.housingExp);
    const netPay = roundSalaryHalfDown(Math.max(0, totalEarnings));
    return {
      worker: w, stat: st, slipNo,
      pv: {
        isContract: st.isContract, name: w.name, designation: w.designation || w.department || '–',
        doj: w.doj ? String(w.doj).slice(0, 10) : '–',
        absentDays: st.absent, leaveDays: st.annualLeave + st.medicalLeave + st.otherLeave,
        dutyHrs: st.isContract ? st.extHrs : st.dutyHrs, otHrs: st.isContract ? 0 : st.otHrs,
        dutyPay: round2(st.isContract ? st.extSalary - st.otSalary : st.dutySalary),
        basic: st.isContract ? 0 : round2(st.dutySalary), allowance: 0, specialAllow: round2(specialAllow),
        otPay: round2(otPay), deduction: 0, housingExpense: round2(st.housingExp),
        totalEarnings, totalDeductions: 0, netPayExact: totalEarnings, netPayRounded: netPay, netPay,
        basePay: round2(baseEarned), allowancesTotal: round2(specialAllow), luluCharge: 0,
        paidIn: w.paid_in || 'Cash / WPS', wpsProvider: 'AL ANSARI EXCHANGE',
        referenceNo: w.reference_no || `PS-${slipNo}`, paySlipNo: String(slipNo),
      },
    };
  });

  // ── Site-level Man Hours + AUTO report P&L ──
  const siteRollup = {};
  const ensureSite = (sName) => {
    if (!siteRollup[sName]) {
      siteRollup[sName] = {
        site: sName, extHrs: 0, dutyHrs: 0, otHrs: 0, perDaySalary: 0, otSalary: 0, lunchAllow: 0,
        extSalary: 0, compTotalSalary: 0, otherExp: 0, housingExp: 0, gratuityPeriod: 0, sponsorExp: 0, invoiceAmount: 0,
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
    const dy = safeNum(r.dy), ot = safeNum(r.ot), dw = safeNum(r.dw), ow = safeNum(r.ow), la = safeNum(r.la), oe = safeNum(r.oe);
    if (isC) { sr.extHrs += dy + ot; sr.extSalary += dw + ow; }
    else { sr.dutyHrs += dy; sr.otHrs += ot; sr.perDaySalary += dw; sr.otSalary += ow; sr.lunchAllow += la; sr.compTotalSalary += dw + ow + la; }
    sr.otherExp += oe;
    const ym = r.d.slice(0, 7);
    if (!monthSiteTotals[ym]) monthSiteTotals[ym] = {};
    monthSiteTotals[ym][sName] = (monthSiteTotals[ym][sName] || 0) + (isC ? dw + ow : dw + ow + la + oe);
    const wk = `${w.id}:${ym}`;
    if (!workerMonthSites[wk]) workerMonthSites[wk] = {};
    workerMonthSites[wk][sName] = (workerMonthSites[wk][sName] || 0) + 1;
  }

  for (const sl of monthSlices) {
    for (const w of allWorkers) {
      const hMo = getEffectiveMonthHousing(w, housingOverridesByMonth, sl.ym) * sl.ratio;
      const gMo = computeWorkerGratuity(w, sl.moEnd).monthlyAccrual * sl.ratio;
      if (hMo <= 0 && gMo <= 0) continue;
      const counts = workerMonthSites[`${w.id}:${sl.ym}`];
      const entries = counts ? Object.entries(counts) : [['Unassigned Site', 1]];
      const totalV = entries.reduce((s, [, c]) => s + c, 0) || 1;
      for (const [sName, cnt] of entries) {
        const share = cnt / totalV;
        const sr = ensureSite(sName);
        sr.housingExp += hMo * share; sr.gratuityPeriod += gMo * share; sr.otherExp += (hMo + gMo) * share;
      }
    }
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
      const extHrs = round2(sr.extHrs), dutyHrs = round2(sr.dutyHrs), otHrs = round2(sr.otHrs);
      const perDaySalary = round2(sr.perDaySalary), otSalary = round2(sr.otSalary), lunchAllow = round2(sr.lunchAllow);
      const extSalary = round2(sr.extSalary), compTotalSalary = round2(sr.compTotalSalary);
      const otherExp = round2(sr.otherExp), sponsorExp = round2(sr.sponsorExp), invoiceAmount = round2(sr.invoiceAmount);
      const totalExpense = round2(extSalary + compTotalSalary + otherExp + sponsorExp);
      const balance = round2(invoiceAmount - totalExpense);
      return {
        ...sr, extHrs, dutyHrs, otHrs, perDaySalary, otSalary, lunchAllow,
        extSalary, compTotalSalary, otherExp, housingExp: round2(sr.housingExp), gratuityPeriod: round2(sr.gratuityPeriod),
        sponsorExp, invoiceAmount, totalExpense, balance, profitFrac: invoiceAmount > 0 ? balance / invoiceAmount : 0,
      };
    })
    .sort((a, b) => a.site.localeCompare(b.site));

  const companyWorkers = allWorkers.filter((w) => !isContractWorker(w));
  const contractWorkers = allWorkers.filter((w) => isContractWorker(w));

  const wb = new ExcelJS.Workbook();
  wb.creator = 'AL TABA Technical Services L.L.C';
  wb.created = new Date();
  const NUM2 = '#,##0.00';
  const NUM0 = '#,##0';
  const PCT2 = '0.00%';

  // ── Shared table builders matching sample workbook styling ──
  function writeTimeSheetBlock(ws, startR, { absentFirst = false, titleBg = CLR.yellow, hdrBg = CLR.steelBlue, labelBarBg = CLR.steelBlue } = {}) {
    let r = startR;
    ws.getCell(r, 2).value = 'company';
    ws.getCell(r, 3).value = activeCompanies.length === 1 ? activeCompanies[0] : `${activeCompanies.length} Active Sites`;
    styleRange(ws, r, 2, r, 4, { bg: CLR.mint, fnt: font({ bold: true }), align: { vertical: 'middle' }, border: THIN_BORDER });

    ws.mergeCells(r, 5, r, 8);
    ws.getCell(r, 5).value = 'Time Sheet';
    styleRange(ws, r, 5, r, 8, { bg: titleBg, fnt: font({ size: 15, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });

    ws.mergeCells(r, 9, r, 11);
    ws.getCell(r, 9).value = spec.periodLabel;
    styleRange(ws, r, 9, r, 11, { bg: titleBg, fnt: font({ size: 12, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.getRow(r).height = 28;
    r += 1;

    ws.mergeCells(r, 2, r, 3);
    ws.getCell(r, 2).value = 'Count of STATUS';
    ws.mergeCells(r, 4, r, 11);
    ws.getCell(r, 4).value = 'STATUS';
    styleRange(ws, r, 2, r, 11, { bg: labelBarBg, fnt: font({ bold: true }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.getRow(r).height = 20;
    r += 1;

    const cols = absentFirst
      ? ['employee2', 'employee', 'Absent', 'present', 'Overtime', 'Ext. Man Power', 'Annual leave', 'Medical leave', 'No Work', 'Grand Total']
      : ['employee2', 'employee', 'present', 'Absent', 'Overtime', 'Ext. Man Power', 'Annual leave', 'Medical leave', 'No Work', 'Grand Total'];
    cols.forEach((h, i) => {
      const c = ws.getCell(r, 2 + i);
      c.value = h;
      c.fill = fill(hdrBg);
      c.font = font({ bold: true, size: 10 });
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      c.border = THIN_BORDER;
    });
    ws.getRow(r).height = 26;
    r += 1;

    const sumGrp = (list) => list.reduce((a, w) => {
      const st = ensureWStat(w);
      return {
        present: a.present + st.present, absent: a.absent + st.absent, otDays: a.otDays + st.overtimeDays,
        ext: a.ext + st.extManpowerDays, annual: a.annual + st.annualLeave, ml: a.ml + st.medicalLeave,
        nw: a.nw + st.noWork, total: a.total + st.totalRows,
      };
    }, { present: 0, absent: 0, otDays: 0, ext: 0, annual: 0, ml: 0, nw: 0, total: 0 });

    const writeGroup = (groupName, list) => {
      if (!list.length) return sumGrp([]);
      const gStart = r;
      list.forEach((w, idx) => {
        const st = ensureWStat(w);
        const bg = idx % 2 === 0 ? CLR.skyIce : CLR.iceAlt;
        const vals = absentFirst
          ? [st.absent, st.present, st.overtimeDays, st.extManpowerDays, st.annualLeave, st.medicalLeave, st.noWork, st.totalRows]
          : [st.present, st.absent, st.overtimeDays, st.extManpowerDays, st.annualLeave, st.medicalLeave, st.noWork, st.totalRows];
        const grpCell = ws.getCell(r, 2);
        grpCell.fill = fill(CLR.navy);
        grpCell.font = font({ bold: true, color: CLR.white });
        grpCell.border = THIN_BORDER;
        grpCell.alignment = { horizontal: 'center', vertical: 'middle' };
        if (idx === 0) grpCell.value = groupName;

        const nm = ws.getCell(r, 3);
        nm.value = w.name; nm.fill = fill(bg); nm.font = font({ bold: true }); nm.border = THIN_BORDER; nm.alignment = { vertical: 'middle' };

        vals.forEach((v, i) => {
          const cell = ws.getCell(r, 4 + i);
          cell.value = v; cell.fill = fill(bg); cell.font = font({}); cell.border = THIN_BORDER;
          cell.numFmt = NUM0; cell.alignment = { horizontal: 'center', vertical: 'middle' };
        });
        ws.getRow(r).height = 19;
        r += 1;
      });
      if (r - gStart > 1) ws.mergeCells(gStart, 2, r - 1, 2);

      const g = sumGrp(list);
      const tVals = absentFirst
        ? [g.absent, g.present, g.otDays, g.ext, g.annual, g.ml, g.nw, g.total]
        : [g.present, g.absent, g.otDays, g.ext, g.annual, g.ml, g.nw, g.total];
      ws.mergeCells(r, 2, r, 3);
      ws.getCell(r, 2).value = `${groupName} Total`;
      styleRange(ws, r, 2, r, 3, { bg: CLR.noWorkBlue, fnt: font({ bold: true }), align: { vertical: 'middle' }, border: THIN_BORDER });
      tVals.forEach((v, i) => {
        const col = colLetter(4 + i);
        const cell = ws.getCell(r, 4 + i);
        cell.value = { formula: `SUM(${col}${gStart}:${col}${r - 1})`, result: v };
        cell.fill = fill(CLR.noWorkBlue); cell.font = font({ bold: true }); cell.border = THIN_BORDER;
        cell.numFmt = NUM0; cell.alignment = { horizontal: 'center', vertical: 'middle' };
      });
      ws.getRow(r).height = 20;
      r += 1;
      return { ...g, totRow: r - 1 };
    };

    const g1 = writeGroup('Group1', companyWorkers);
    const g2 = writeGroup('Ext. Manpower', contractWorkers);
    const gtArr = absentFirst
      ? [g1.absent + g2.absent, g1.present + g2.present, g1.otDays + g2.otDays, g1.ext + g2.ext, g1.annual + g2.annual, g1.ml + g2.ml, g1.nw + g2.nw, g1.total + g2.total]
      : [g1.present + g2.present, g1.absent + g2.absent, g1.otDays + g2.otDays, g1.ext + g2.ext, g1.annual + g2.annual, g1.ml + g2.ml, g1.nw + g2.nw, g1.total + g2.total];

    ws.mergeCells(r, 2, r, 3);
    ws.getCell(r, 2).value = 'Grand Total';
    styleRange(ws, r, 2, r, 3, { bg: CLR.limeTotal, fnt: font({ bold: true, size: 11 }), align: { vertical: 'middle' }, border: THIN_BORDER });
    gtArr.forEach((v, i) => {
      const col = colLetter(4 + i);
      const cell = ws.getCell(r, 4 + i);
      const parts = [g1.totRow, g2.totRow].filter(Boolean).map((rn) => `${col}${rn}`);
      cell.value = parts.length ? { formula: parts.join('+'), result: v } : v;
      cell.fill = fill(CLR.limeTotal); cell.font = font({ bold: true, size: 11 }); cell.border = THIN_BORDER;
      cell.numFmt = NUM0; cell.alignment = { horizontal: 'center', vertical: 'middle' };
    });
    ws.getRow(r).height = 22;
    return r + 1;
  }

  function writeSalaryBlock(ws, startR) {
    let r = startR;
    ws.getCell(r, 2).value = 'DAY'; ws.getCell(r, 3).value = '(All)';
    styleRange(ws, r, 2, r, 4, { bg: CLR.softLime, fnt: font({ bold: true }), align: { vertical: 'middle' }, border: THIN_BORDER });
    ws.mergeCells(r, 5, r, 8); ws.getCell(r, 5).value = 'Salary amount';
    styleRange(ws, r, 5, r, 8, { bg: CLR.yellow, fnt: font({ size: 15, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.mergeCells(r, 9, r, 11); ws.getCell(r, 9).value = spec.periodLabel;
    styleRange(ws, r, 9, r, 11, { bg: CLR.yellow, fnt: font({ size: 12, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.getRow(r).height = 28;
    r += 1;

    const headers = [
      'employee2', 'employee', 'Total Ext. Manpower Hours', 'Total Ext. Manpower salary',
      'Total of Duty Hours', 'Total Overtime', 'total per day salary',
      'Total Over time amount', 'Lunch Allow', 'Company Emp. Total salary',
    ];
    headers.forEach((h, i) => {
      const c = ws.getCell(r, 2 + i);
      c.value = h; c.fill = fill(CLR.hdrBlue); c.font = font({ bold: true, size: 9.5 });
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = THIN_BORDER;
    });
    ws.getRow(r).height = 30;
    r += 1;

    const sumSal = (list) => list.reduce((a, w) => {
      const st = ensureWStat(w);
      return {
        extHrs: round2(a.extHrs + st.extHrs), extSalary: round2(a.extSalary + st.extSalary),
        dutyHrs: round2(a.dutyHrs + st.dutyHrs), otHrs: round2(a.otHrs + st.otHrs),
        dutySalary: round2(a.dutySalary + st.dutySalary), otSalary: round2(a.otSalary + st.otSalary),
        lunchAllow: round2(a.lunchAllow + st.lunchAllow), compTotal: round2(a.compTotal + st.compTotalSalary),
      };
    }, { extHrs: 0, extSalary: 0, dutyHrs: 0, otHrs: 0, dutySalary: 0, otSalary: 0, lunchAllow: 0, compTotal: 0 });

    const writeGroup = (groupName, list) => {
      if (!list.length) return sumSal([]);
      const gStart = r;
      list.forEach((w, idx) => {
        const st = ensureWStat(w);
        const bg = idx % 2 === 0 ? CLR.skyIce : CLR.iceAlt;
        const gCell = ws.getCell(r, 2);
        gCell.fill = fill(CLR.navy); gCell.font = font({ bold: true, color: CLR.white }); gCell.border = THIN_BORDER; gCell.alignment = { horizontal: 'center', vertical: 'middle' };
        if (idx === 0) gCell.value = groupName;
        const nm = ws.getCell(r, 3);
        nm.value = w.name; nm.fill = fill(bg); nm.font = font({ bold: true }); nm.border = THIN_BORDER; nm.alignment = { vertical: 'middle' };
        [st.extHrs, st.extSalary, st.dutyHrs, st.otHrs, st.dutySalary, st.otSalary, st.lunchAllow, st.compTotalSalary].forEach((v, i) => {
          const cell = ws.getCell(r, 4 + i);
          cell.value = v; cell.fill = fill(bg); cell.font = font({}); cell.border = THIN_BORDER;
          cell.numFmt = NUM2; cell.alignment = { horizontal: 'right', vertical: 'middle' };
        });
        ws.getRow(r).height = 19;
        r += 1;
      });
      if (r - gStart > 1) ws.mergeCells(gStart, 2, r - 1, 2);
      const g = sumSal(list);
      ws.mergeCells(r, 2, r, 3); ws.getCell(r, 2).value = `${groupName} Total`;
      styleRange(ws, r, 2, r, 3, { bg: CLR.noWorkBlue, fnt: font({ bold: true }), align: { vertical: 'middle' }, border: THIN_BORDER });
      [g.extHrs, g.extSalary, g.dutyHrs, g.otHrs, g.dutySalary, g.otSalary, g.lunchAllow, g.compTotal].forEach((v, i) => {
        const col = colLetter(4 + i);
        const cell = ws.getCell(r, 4 + i);
        cell.value = { formula: `SUM(${col}${gStart}:${col}${r - 1})`, result: v };
        cell.fill = fill(CLR.noWorkBlue); cell.font = font({ bold: true }); cell.border = THIN_BORDER;
        cell.numFmt = NUM2; cell.alignment = { horizontal: 'right', vertical: 'middle' };
      });
      ws.getRow(r).height = 20;
      r += 1;
      return { ...g, totRow: r - 1 };
    };

    const g1 = writeGroup('Group1', companyWorkers);
    const g2 = writeGroup('Ext. Manpower', contractWorkers);
    ws.mergeCells(r, 2, r, 3); ws.getCell(r, 2).value = 'Grand Total';
    styleRange(ws, r, 2, r, 3, { bg: CLR.limeTotal, fnt: font({ bold: true, size: 10.5 }), align: { vertical: 'middle' }, border: THIN_BORDER });
    [
      round2(g1.extHrs + g2.extHrs), round2(g1.extSalary + g2.extSalary),
      round2(g1.dutyHrs + g2.dutyHrs), round2(g1.otHrs + g2.otHrs),
      round2(g1.dutySalary + g2.dutySalary), round2(g1.otSalary + g2.otSalary),
      round2(g1.lunchAllow + g2.lunchAllow), round2(g1.compTotal + g2.compTotal),
    ].forEach((v, i) => {
      const col = colLetter(4 + i);
      const parts = [g1.totRow, g2.totRow].filter(Boolean).map((rn) => `${col}${rn}`);
      const cell = ws.getCell(r, 4 + i);
      cell.value = parts.length ? { formula: parts.join('+'), result: v } : v;
      cell.fill = fill(CLR.limeTotal); cell.font = font({ bold: true, size: 10.5 }); cell.border = THIN_BORDER;
      cell.numFmt = NUM2; cell.alignment = { horizontal: 'right', vertical: 'middle' };
    });
    ws.getRow(r).height = 22;
    return r + 1;
  }

  function writeManHoursBlock(ws, startR) {
    let r = startR;
    ws.mergeCells(r, 2, r, 8); ws.getCell(r, 2).value = 'Man Hours';
    styleRange(ws, r, 2, r, 8, { bg: CLR.yellow, fnt: font({ size: 14, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.mergeCells(r, 9, r, 11); ws.getCell(r, 9).value = spec.periodLabel;
    styleRange(ws, r, 9, r, 11, { bg: CLR.yellow, fnt: font({ size: 11, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.getRow(r).height = 26;
    r += 1;

    const headers = [
      'company', 'Total Ext. Manpower Hours', 'Total Duty Hours', 'Overtime Hours',
      'Total Per day salary', 'Total Over time amount', 'Lunch Allowance',
      'Total Ext. Manpower salary', 'Company Emp. Total salary', 'Total Other Expense',
    ];
    headers.forEach((h, i) => {
      const c = ws.getCell(r, 2 + i);
      c.value = h; c.fill = fill(CLR.steelBlue); c.font = font({ bold: true, size: 9.5 });
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = THIN_BORDER;
    });
    ws.getRow(r).height = 30;
    r += 1;

    const dStart = r;
    const gt = { extHrs: 0, dutyHrs: 0, otHrs: 0, perDay: 0, otSal: 0, lunch: 0, extSal: 0, compSal: 0, oe: 0 };
    siteRows.forEach((sr, idx) => {
      const bg = idx % 2 === 0 ? CLR.skyIce : CLR.white;
      const nm = ws.getCell(r, 2);
      nm.value = sr.site; nm.fill = fill(bg); nm.font = font({ bold: true }); nm.border = THIN_BORDER; nm.alignment = { vertical: 'middle' };
      [sr.extHrs, sr.dutyHrs, sr.otHrs, sr.perDaySalary, sr.otSalary, sr.lunchAllow, sr.extSalary, sr.compTotalSalary, sr.otherExp].forEach((v, i) => {
        const cell = ws.getCell(r, 3 + i);
        cell.value = v; cell.fill = fill(bg); cell.font = font({}); cell.border = THIN_BORDER;
        cell.numFmt = NUM2; cell.alignment = { horizontal: 'right', vertical: 'middle' };
      });
      gt.extHrs += sr.extHrs; gt.dutyHrs += sr.dutyHrs; gt.otHrs += sr.otHrs;
      gt.perDay += sr.perDaySalary; gt.otSal += sr.otSalary; gt.lunch += sr.lunchAllow;
      gt.extSal += sr.extSalary; gt.compSal += sr.compTotalSalary; gt.oe += sr.otherExp;
      ws.getRow(r).height = 20;
      r += 1;
    });

    const nm = ws.getCell(r, 2);
    nm.value = 'Grand Total'; nm.fill = fill(CLR.limeTotal); nm.font = font({ bold: true }); nm.border = THIN_BORDER;
    [gt.extHrs, gt.dutyHrs, gt.otHrs, gt.perDay, gt.otSal, gt.lunch, gt.extSal, gt.compSal, gt.oe].forEach((v, i) => {
      const col = colLetter(3 + i);
      const cell = ws.getCell(r, 3 + i);
      cell.value = r > dStart ? { formula: `SUM(${col}${dStart}:${col}${r - 1})`, result: round2(v) } : round2(v);
      cell.fill = fill(CLR.limeTotal); cell.font = font({ bold: true }); cell.border = THIN_BORDER;
      cell.numFmt = NUM2; cell.alignment = { horizontal: 'right', vertical: 'middle' };
    });
    ws.getRow(r).height = 22;
    return r + 1;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 1: CONTROL (Tab: RED)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const ws = wb.addWorksheet('CONTROL', {
      properties: { tabColor: { argb: 'FFFF0000' } },
      views: [{ showGridLines: true }],
    });

    ws.mergeCells(1, 1, 1, 18);
    ws.getCell(1, 1).value = `AL TABA TECHNICAL SERVICES L.L.C — CONTROL MASTER (${spec.periodLabel})`;
    styleRange(ws, 1, 1, 1, 18, { bg: CLR.navy, fnt: font({ size: 15, bold: true, color: CLR.white }), align: { horizontal: 'center', vertical: 'middle' } });
    ws.getRow(1).height = 30;

    ws.mergeCells(2, 2, 2, 4);
    ws.getCell(2, 2).value = `${spec.start}  to  ${spec.end}`;
    styleRange(ws, 2, 2, 2, 4, { bg: CLR.yellow, fnt: font({ size: 12, bold: true, color: CLR.black }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });

    ws.mergeCells(2, 6, 2, 7);
    ws.getCell(2, 6).value = `${spec.totalDays} Days`;
    styleRange(ws, 2, 6, 2, 7, { bg: CLR.black, fnt: font({ size: 12, bold: true, color: CLR.white }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });

    ws.mergeCells(2, 15, 2, 18);
    ws.getCell(2, 15).value = 'Gratuity formula (UAE Labor Law)';
    styleRange(ws, 2, 15, 2, 18, { bg: CLR.orangeHdr, fnt: font({ size: 11, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.getRow(2).height = 24;

    ws.getCell(4, 4).value = 'LUNCH';
    styleRange(ws, 4, 4, 4, 4, { bg: CLR.orangeHdr, fnt: font({ bold: true }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.getCell(5, 4).value = 2;
    styleRange(ws, 5, 4, 5, 4, { bg: CLR.yellow, fnt: font({ bold: true }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER, numFmt: NUM2 });
    ws.mergeCells(5, 15, 5, 18);
    ws.getCell(5, 15).value = 'Total gratuity payout amount';
    styleRange(ws, 5, 15, 5, 18, { bg: CLR.orangeHdr, fnt: font({ size: 12, bold: true, color: CLR.black }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.getRow(5).height = 22;

    const ctrlHeaders = [
      'Name', 'basic', 'allowance', 'Lunch Allowance', 'Duty / hour', 'OT / hours',
      'Room, office, visa, Per mo', 'Transport per month', 'Other Expense per Hour',
      'Housing per mo', 'Date of Joining', 'Designation', 'Worker Type', 'AAE Charge',
      'End of period', 'No of Year service', 'Total gratuity payout amount', 'Period payout',
    ];
    ctrlHeaders.forEach((h, i) => {
      const c = ws.getCell(6, i + 1);
      c.value = h; c.fill = fill(CLR.navy); c.font = font({ bold: true, color: CLR.white, size: 10 });
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = THIN_BORDER;
    });
    ws.getRow(6).height = 32;

    const dStart = 7;
    let r = dStart;
    for (const w of allWorkers) {
      const st = ensureWStat(w);
      const isC = st.isContract;
      const basic = safeNum(w.basic_salary), allow = safeNum(w.allowance);
      const lunchMo = isC ? 0 : safeNum(w.lunch_allowance);
      const dutyHr = safeNum(w.duty_rate_hr) || (!isC && (basic + allow) > 0 ? round4((basic + allow) / 30 / 8) : 0);
      const otHr = safeNum(w.ot_rate) || (!isC && basic > 0 ? round4(basic / 30 / 8) : 0);
      const rov = safeNum(w.rov_monthly), trans = safeNum(w.transport_monthly);
      const otherHr = safeNum(w.other_expense_hr) || ((rov + trans) > 0 ? round4((rov + trans) / 30 / 8) : 0);
      const housingMo = safeNum(w.housing_expense), doj = w.doj ? String(w.doj).slice(0, 10) : '', aae = safeNum(w.lulu_charge);

      const vals = [w.name, basic, allow, lunchMo, round4(dutyHr), round4(otHr), rov, trans, round4(otherHr), housingMo, doj, w.designation || w.department || '', isC ? 'Ext. Manpower' : 'Company', aae, spec.end, st.yearsOfService, st.gratuityTotal, st.gratuityPeriod];
      const bgs = [isC ? CLR.sage : CLR.peach, CLR.softYellow, CLR.softYellow, CLR.softPeach, CLR.white, CLR.white, CLR.softYellow, CLR.softYellow, CLR.white, CLR.softYellow, CLR.softLime, CLR.softLime, isC ? CLR.sage : CLR.skyIce, CLR.white, CLR.softGreen, CLR.softGreen, CLR.softGreen, CLR.softGreen];
      vals.forEach((v, i) => {
        const c = ws.getCell(r, i + 1);
        c.value = v; c.fill = fill(bgs[i]);
        c.font = font({ bold: i === 0 || i >= 16, size: 10 });
        c.border = THIN_BORDER;
        if ([1, 2, 3, 4, 5, 6, 7, 8, 9, 13, 15, 16, 17].includes(i)) {
          c.numFmt = NUM2; c.alignment = { horizontal: 'right', vertical: 'middle' };
        } else if (i === 10 || i === 12 || i === 14) {
          c.alignment = { horizontal: 'center', vertical: 'middle' };
        } else {
          c.alignment = { vertical: 'middle' };
        }
      });
      ws.getRow(r).height = 20;
      r += 1;
    }

    const sumRow = r;
    ws.getCell(sumRow, 1).value = 'TOTAL';
    styleRange(ws, sumRow, 1, sumRow, 18, { bg: CLR.limeTotal, fnt: font({ bold: true, size: 10.5 }), align: { horizontal: 'right', vertical: 'middle' }, border: THIN_BORDER });
    ws.getCell(sumRow, 1).alignment = { horizontal: 'left', vertical: 'middle' };
    for (const ci of [2, 3, 4, 7, 8, 10, 14, 17, 18]) {
      const col = colLetter(ci);
      let tot = 0;
      for (const w of allWorkers) {
        const st = ensureWStat(w);
        if (ci === 2) tot += safeNum(w.basic_salary);
        else if (ci === 3) tot += safeNum(w.allowance);
        else if (ci === 4) tot += st.isContract ? 0 : safeNum(w.lunch_allowance);
        else if (ci === 7) tot += safeNum(w.rov_monthly);
        else if (ci === 8) tot += safeNum(w.transport_monthly);
        else if (ci === 10) tot += safeNum(w.housing_expense);
        else if (ci === 14) tot += safeNum(w.lulu_charge);
        else if (ci === 17) tot += st.gratuityTotal;
        else if (ci === 18) tot += st.gratuityPeriod;
      }
      const c = ws.getCell(sumRow, ci);
      c.value = r > dStart ? { formula: `SUM(${col}${dStart}:${col}${r - 1})`, result: round2(tot) } : round2(tot);
      c.numFmt = NUM2;
    }
    ws.getRow(sumRow).height = 23;

    // Companies Name block
    let br = sumRow + 3;
    ws.mergeCells(br, 1, br, 2); ws.getCell(br, 1).value = 'Companies Name';
    styleRange(ws, br, 1, br, 2, { bg: CLR.navy, fnt: font({ bold: true, color: CLR.white }), align: { vertical: 'middle' }, border: THIN_BORDER });
    ws.getCell(br, 3).value = activeCompanies.length;
    styleRange(ws, br, 3, br, 3, { bg: CLR.yellow, fnt: font({ bold: true }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER, numFmt: NUM0 });
    br += 1;
    activeCompanies.forEach((cn, i) => {
      ws.mergeCells(br, 1, br, 3); ws.getCell(br, 1).value = cn;
      styleRange(ws, br, 1, br, 3, { bg: i % 2 === 0 ? CLR.skyIce : CLR.white, fnt: font({ bold: true }), align: { vertical: 'middle' }, border: THIN_BORDER });
      ws.getRow(br).height = 19;
      br += 1;
    });

    // Work Status legend
    br += 2;
    ws.mergeCells(br, 1, br, 2); ws.getCell(br, 1).value = 'Work Status';
    styleRange(ws, br, 1, br, 2, { bg: CLR.navy, fnt: font({ bold: true, color: CLR.white }), align: { vertical: 'middle' }, border: THIN_BORDER });
    br += 1;
    [
      ['Medical leave', CLR.purpleSoft], ['Annual leave', CLR.softYellow], ['NO Work', CLR.noWorkBlue],
      ['Absent', CLR.softPeach], ['present', CLR.mint], ['Ext. Man Power', CLR.sage],
      ['Overtime', CLR.orangeHdr], ['Overtime(H)', CLR.orangeHdr],
    ].forEach(([lbl, bg]) => {
      ws.mergeCells(br, 1, br, 2); ws.getCell(br, 1).value = lbl;
      styleRange(ws, br, 1, br, 2, { bg, fnt: font({ bold: true }), align: { vertical: 'middle' }, border: THIN_BORDER });
      br += 1;
    });

    setCols(ws, [30, 12, 12, 14, 12, 11, 20, 16, 16, 14, 14, 22, 15, 11, 14, 14, 20, 14]);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 2: <MON> - <YEAR> / FY - <YEAR> (Tab: GREEN)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const ws = wb.addWorksheet(spec.logSheetName, {
      properties: { tabColor: { argb: 'FF00B050' } },
      views: [{ state: 'frozen', ySplit: 2, showGridLines: true }],
    });

    ws.mergeCells(1, 1, 1, 21);
    ws.getCell(1, 1).value = `AL TABA TECHNICAL SERVICES L.L.C — Daily Attendance Log (${spec.periodLabel})`;
    styleRange(ws, 1, 1, 1, 21, { bg: CLR.navy, fnt: font({ size: 13, bold: true, color: CLR.white }), align: { horizontal: 'center', vertical: 'middle' } });
    ws.getRow(1).height = 26;

    const headers = [
      'sl', 'employee', 'date', 'DAY', 'STATUS', 'company', 'From ', 'TO',
      'total hours', 'Lunch', 'Duty Hours', 'Overtime', 'Per hour salary',
      'Per day salary', 'Over time amount', 'Lunch Allow',
      'Ext. Manpower Supply Hours', 'Ext. Manpower Supply salary',
      'Comp. Emp. Total salary', 'Other Expense', 'remark',
    ];
    headers.forEach((h, i) => {
      const c = ws.getCell(2, i + 1);
      c.value = h;
      c.fill = fill(i === 3 ? CLR.pinkDay : CLR.yellow);
      c.font = font({ bold: true, size: 10 });
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      c.border = THIN_BORDER;
    });
    ws.getRow(2).height = 30;
    ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: 21 } };

    let r = 3;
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

      const dy = safeNum(rec.dy), ot = safeNum(rec.ot), dw = safeNum(rec.dw), ow = safeNum(rec.ow), la = safeNum(rec.la), oe = safeNum(rec.oe);
      const fromVal = det.timeIn ? formatExcelTime(det.timeIn) : '';
      const toVal = det.timeOut ? formatExcelTime(det.timeOut) : '';
      const workedHrs = round2(dy + ot);
      const lunchH = rec.s === 'present' && workedHrs >= 5 ? lunchBreakDefault : 0;
      let totalShiftH = workedHrs > 0 ? round2(workedHrs + lunchH) : 0;
      const fh = parseTimeToHours(det.timeIn);
      const th = parseTimeToHours(det.timeOut);
      if (fh != null && th != null && th > fh) totalShiftH = round2(th - fh);

      const perHrSal = isC ? round2(safeNum(w.duty_rate_hr) || (workedHrs > 0 ? (dw + ow) / workedHrs : 0)) : round2(dy > 0 ? dw / dy : safeNum(w.duty_rate_hr));
      const daySal = isC ? 0 : round2(dw), otAmt = isC ? 0 : round2(ow), lunchAmt = isC ? 0 : round2(la);
      const extH = isC ? workedHrs : 0, extSal = isC ? round2(dw + ow) : 0, compSal = isC ? 0 : round2(dw + ow + la);

      const rem = [];
      if (det.otType === 'full_ot') rem.push('Full Day OT');
      if (rec.s === 'absent' && rec.lt && !['annual', 'ml', 'unspecified'].includes(rec.lt)) rem.push(String(rec.lt).replace(/_/g, ' '));
      if (det.notes) rem.push(String(det.notes).trim());

      const statusBg = statusLabel === 'present' ? CLR.mint
        : statusLabel === 'Absent' ? CLR.softPeach
        : statusLabel === 'Annual leave' ? CLR.softYellow
        : statusLabel === 'Medical leave' ? CLR.purpleSoft
        : statusLabel === 'NO Work' ? CLR.noWorkBlue
        : CLR.sage;
      const rowBg = i % 2 === 0 ? CLR.white : CLR.subtleRow;

      const rowVals = [i + 1, w.name, rec.d, dayName, statusLabel, rec.site || 'Unassigned Site', fromVal === '' ? '' : fromVal, toVal === '' ? '' : toVal, totalShiftH, lunchH, dy, ot, perHrSal, daySal, otAmt, lunchAmt, extH, extSal, compSal, round2(oe), rem.join(' · ')];
      rowVals.forEach((v, ci) => {
        const c = ws.getCell(r, ci + 1);
        c.value = v;
        c.fill = fill(ci === 3 ? CLR.pinkDay : ci === 4 ? statusBg : rowBg);
        c.font = font({ bold: ci === 1 || ci === 4, size: 9.5 });
        c.border = THIN_BORDER;
        if (ci === 0) { c.numFmt = NUM0; c.alignment = { horizontal: 'center', vertical: 'middle' }; }
        else if (ci >= 6 && ci <= 19) { c.numFmt = NUM2; c.alignment = { horizontal: 'right', vertical: 'middle' }; }
        else if (ci === 2 || ci === 3 || ci === 4) c.alignment = { horizontal: 'center', vertical: 'middle' };
        else c.alignment = { vertical: 'middle' };
      });
      ws.getRow(r).height = 18;

      sumTotalH += totalShiftH; sumLunchH += lunchH; sumDutyH += dy; sumOtH += ot;
      sumDaySal += daySal; sumOtAmt += otAmt; sumLunchAllow += lunchAmt;
      sumExtH += extH; sumExtSal += extSal; sumCompSal += compSal; sumOtherExp += oe;
      r += 1;
    }

    const lastR = Math.max(3, r - 1);
    ws.getCell(r, 2).value = 'GRAND TOTAL';
    styleRange(ws, r, 1, r, 21, { bg: CLR.limeTotal, fnt: font({ bold: true, size: 10.5 }), align: { vertical: 'middle' }, border: THIN_BORDER });
    [
      [9, sumTotalH], [10, sumLunchH], [11, sumDutyH], [12, sumOtH],
      [14, sumDaySal], [15, sumOtAmt], [16, sumLunchAllow],
      [17, sumExtH], [18, sumExtSal], [19, sumCompSal], [20, sumOtherExp],
    ].forEach(([ci, val]) => {
      const col = colLetter(ci);
      const cell = ws.getCell(r, ci);
      cell.value = r > 3 ? { formula: `SUM(${col}3:${col}${lastR})`, result: round2(val) } : round2(val);
      cell.numFmt = NUM2;
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
    });
    ws.getRow(r).height = 22;

    setCols(ws, [6, 28, 12, 11, 16, 24, 8, 8, 11, 8, 11, 10, 14, 14, 15, 11, 16, 17, 17, 13, 24]);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 3: PIVOT TABLE (Tab: RED)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const ws = wb.addWorksheet('PIVOT TABLE', {
      properties: { tabColor: { argb: 'FFFF0000' } },
      views: [{ showGridLines: true }],
    });

    ws.mergeCells(1, 2, 1, 11);
    ws.getCell(1, 2).value = `AL TABA TECHNICAL SERVICES L.L.C — PIVOT SUMMARY (${spec.periodLabel})`;
    styleRange(ws, 1, 2, 1, 11, { bg: CLR.skyIce, fnt: font({ size: 14, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.getRow(1).height = 28;

    let r = 3;
    r = writeTimeSheetBlock(ws, r) + 2;
    r = writeSalaryBlock(ws, r) + 2;
    r = writeManHoursBlock(ws, r) + 2;

    // Transport calculation (STATUS × date × site)
    const trSites = [...new Set(records.map((rec) => rec.site || 'Unassigned Site'))].sort((a, b) => a.localeCompare(b));
    const endCol = Math.max(11, 3 + trSites.length + 1);
    ws.mergeCells(r, 2, r, Math.min(endCol, 8));
    ws.getCell(r, 2).value = 'Transport calculation';
    styleRange(ws, r, 2, r, Math.min(endCol, 8), { bg: CLR.yellow, fnt: font({ size: 14, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.mergeCells(r, 9, r, endCol);
    ws.getCell(r, 9).value = spec.periodLabel;
    styleRange(ws, r, 9, r, endCol, { bg: CLR.yellow, fnt: font({ size: 11, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.getRow(r).height = 24;
    r += 1;

    ['STATUS', 'date', ...trSites, 'Grand Total'].forEach((h, i) => {
      const c = ws.getCell(r, 2 + i);
      c.value = h; c.fill = fill(CLR.hdrBlue); c.font = font({ bold: true });
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = THIN_BORDER;
    });
    ws.getRow(r).height = 24;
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
    let trGrand = 0, prevSt = '';
    const trStart = r;
    trRows.forEach((tr, idx) => {
      const bg = idx % 2 === 0 ? CLR.white : CLR.iceAlt;
      const stCell = ws.getCell(r, 2);
      stCell.value = tr.status !== prevSt ? tr.status : ''; stCell.fill = fill(CLR.mint); stCell.font = font({ bold: true }); stCell.border = THIN_BORDER;
      prevSt = tr.status;
      const dCell = ws.getCell(r, 3);
      dCell.value = tr.date; dCell.fill = fill(bg); dCell.font = font({}); dCell.border = THIN_BORDER; dCell.alignment = { horizontal: 'center' };
      trSites.forEach((s, si) => {
        const cnt = tr.counts[s] || 0; trColTotals[s] += cnt;
        const c = ws.getCell(r, 4 + si);
        c.value = cnt || ''; c.fill = fill(bg); c.border = THIN_BORDER; c.numFmt = NUM0; c.alignment = { horizontal: 'center' };
      });
      const tc = ws.getCell(r, 4 + trSites.length);
      tc.value = tr.total; tc.fill = fill(CLR.noWorkBlue); tc.font = font({ bold: true }); tc.border = THIN_BORDER; tc.numFmt = NUM0; tc.alignment = { horizontal: 'center' };
      trGrand += tr.total;
      ws.getRow(r).height = 18;
      r += 1;
    });

    ws.mergeCells(r, 2, r, 3); ws.getCell(r, 2).value = 'Grand Total';
    styleRange(ws, r, 2, r, 3, { bg: CLR.limeTotal, fnt: font({ bold: true }), border: THIN_BORDER });
    [...trSites.map((s) => trColTotals[s]), trGrand].forEach((v, i) => {
      const col = colLetter(4 + i);
      const c = ws.getCell(r, 4 + i);
      c.value = r > trStart ? { formula: `SUM(${col}${trStart}:${col}${r - 1})`, result: v } : v;
      c.fill = fill(CLR.limeTotal); c.font = font({ bold: true }); c.border = THIN_BORDER; c.numFmt = NUM0; c.alignment = { horizontal: 'center' };
    });
    ws.getRow(r).height = 21;

    setCols(ws, [3, 18, 28, 15, 15, 15, 15, 15, 15, 15, 18, ...trSites.map(() => 18)]);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 4: Payroll (Tab: LIME GREEN)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const ws = wb.addWorksheet('Payroll', {
      properties: { tabColor: { argb: 'FF92D050' } },
      views: [{ showGridLines: true }],
    });

    ws.mergeCells(2, 2, 4, 10);
    ws.getCell(2, 2).value = `Company Employees Payroll — ${spec.periodLabel}`;
    styleRange(ws, 2, 2, 4, 10, { bg: CLR.cyanBanner, fnt: font({ size: 22, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    applyOuterBoxBorder(ws, 2, 2, 4, 10);
    ws.getRow(2).height = 22; ws.getRow(3).height = 22; ws.getRow(4).height = 22;

    let r = 6;
    r = writeTimeSheetBlock(ws, r, { absentFirst: true, labelBarBg: CLR.orangeHdr, hdrBg: CLR.hdrBlue }) + 2;

    const totalNetRounded = round2(payslipRows.reduce((s, p) => s + safeNum(p.pv.netPay), 0));
    const totalGratPeriod = round2(allWorkers.reduce((s, w) => s + ensureWStat(w).gratuityPeriod, 0));
    const totalHousing = round2(payslipRows.reduce((s, p) => s + safeNum(p.pv.housingExpense), 0));
    const totalAaeCharge = round2(payslipRows.reduce((s, p) => s + safeNum(p.pv.luluCharge), 0));

    [
      ['Payroll payment (Rounded)', totalNetRounded, CLR.limeTotal],
      ['Period gratuity amount', totalGratPeriod, CLR.yellow],
      ['Total Housing Expense', totalHousing, CLR.softLime],
      ['AL ANSARI EXCHANGE Charge', totalAaeCharge, CLR.skyIce],
    ].forEach(([lbl, val, vBg], i) => {
      ws.mergeCells(r + i, 13, r + i, 15);
      ws.getCell(r + i, 13).value = lbl;
      styleRange(ws, r + i, 13, r + i, 15, { bg: CLR.navy, fnt: font({ bold: true, color: CLR.white }), align: { vertical: 'middle' }, border: THIN_BORDER });
      ws.mergeCells(r + i, 16, r + i, 17);
      ws.getCell(r + i, 16).value = val;
      styleRange(ws, r + i, 16, r + i, 17, { bg: vBg, fnt: font({ bold: true, size: 11 }), align: { horizontal: 'right', vertical: 'middle' }, border: THIN_BORDER, numFmt: NUM2 });
      ws.getRow(r + i).height = 21;
    });
    r += 5;

    // Side-by-side Salary amount (left B..K) + Payslip Index (right M..T)
    ws.mergeCells(r, 2, r, 7); ws.getCell(r, 2).value = 'Salary amount';
    styleRange(ws, r, 2, r, 7, { bg: CLR.yellow, fnt: font({ size: 14, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.mergeCells(r, 8, r, 11); ws.getCell(r, 8).value = spec.periodLabel;
    styleRange(ws, r, 8, r, 11, { bg: CLR.yellow, fnt: font({ size: 11, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });

    ws.mergeCells(r, 13, r, 18); ws.getCell(r, 13).value = 'Payslip Index (Rounded Net Salary)';
    styleRange(ws, r, 13, r, 18, { bg: CLR.orangeHdr, fnt: font({ bold: true, size: 12 }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.getCell(r, 19).value = 'Total days';
    ws.getCell(r, 20).value = spec.totalDays;
    styleRange(ws, r, 19, r, 20, { bg: CLR.yellow, fnt: font({ bold: true }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.getRow(r).height = 26;
    r += 1;

    const leftHdr = ['employee2', 'employee', 'Total of Duty Hours', 'Total Overtime', 'total per day salary', 'Total Over time amount', 'Lunch Allow', 'Housing Expense', 'Gratuity / Period', 'Company Total (incl. Housing)'];
    leftHdr.forEach((h, i) => {
      const c = ws.getCell(r, 2 + i);
      c.value = h; c.fill = fill(CLR.hdrBlue); c.font = font({ bold: true, size: 9.5 });
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = THIN_BORDER;
    });
    const rightHdr = ['PAY slip no', 'employee', 'Present', 'Absent', 'OT Amount', 'Housing', 'Deduction', 'Net Salary (Rounded)'];
    rightHdr.forEach((h, i) => {
      const c = ws.getCell(r, 13 + i);
      c.value = h; c.fill = fill(CLR.steelBlue); c.font = font({ bold: true, size: 9.5 });
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = THIN_BORDER;
    });
    ws.getRow(r).height = 30;
    r += 1;

    const dStart = r;
    let tDutyH = 0, tOtH = 0, tDaySal = 0, tOtAmt = 0, tLunch = 0, tHsg = 0, tGrat = 0, tComp = 0;
    let tPres = 0, tAbs = 0, tPvOt = 0, tDed = 0;
    payslipRows.forEach((pr, idx) => {
      const st = pr.stat, pv = pr.pv;
      const bg = idx % 2 === 0 ? CLR.skyIce : CLR.white;
      const dispDutyH = st.isContract ? st.extHrs : st.dutyHrs;
      const dispDaySal = st.isContract ? st.extSalary : st.dutySalary;
      const dispComp = st.isContract ? st.extSalary : round2(st.compTotalSalary + pv.housingExpense);

      const gCell = ws.getCell(r, 2);
      gCell.value = st.isContract ? 'Ext. Manpower' : 'Group1';
      gCell.fill = fill(st.isContract ? CLR.sage : CLR.navy);
      gCell.font = font({ bold: true, color: st.isContract ? CLR.black : CLR.white, size: 9.5 });
      gCell.alignment = { horizontal: 'center', vertical: 'middle' }; gCell.border = THIN_BORDER;

      const nmL = ws.getCell(r, 3);
      nmL.value = pr.worker.name; nmL.fill = fill(bg); nmL.font = font({ bold: true }); nmL.border = THIN_BORDER;
      [dispDutyH, st.otHrs, dispDaySal, st.otSalary, st.lunchAllow, pv.housingExpense, st.gratuityPeriod, dispComp].forEach((v, i) => {
        const c = ws.getCell(r, 4 + i);
        c.value = v; c.fill = fill(bg); c.font = font({ bold: i === 7 }); c.border = THIN_BORDER;
        c.numFmt = NUM2; c.alignment = { horizontal: 'right', vertical: 'middle' };
      });

      const slNo = ws.getCell(r, 13);
      slNo.value = pr.slipNo; slNo.fill = fill(CLR.mint); slNo.font = font({ bold: true }); slNo.border = THIN_BORDER; slNo.alignment = { horizontal: 'center' };
      const nmR = ws.getCell(r, 14);
      nmR.value = pr.worker.name; nmR.fill = fill(bg); nmR.font = font({ bold: true }); nmR.border = THIN_BORDER;
      [st.present + st.extManpowerDays, st.absent, pv.otPay, pv.housingExpense, pv.deduction, pv.netPay].forEach((v, i) => {
        const c = ws.getCell(r, 15 + i);
        c.value = v; c.fill = fill(i === 5 ? CLR.softLime : bg); c.font = font({ bold: i === 5 }); c.border = THIN_BORDER;
        c.numFmt = i < 2 ? NUM0 : NUM2; c.alignment = { horizontal: i < 2 ? 'center' : 'right', vertical: 'middle' };
      });

      tDutyH += dispDutyH; tOtH += st.otHrs; tDaySal += dispDaySal; tOtAmt += st.otSalary;
      tLunch += st.lunchAllow; tHsg += pv.housingExpense; tGrat += st.gratuityPeriod; tComp += dispComp;
      tPres += st.present + st.extManpowerDays; tAbs += st.absent; tPvOt += pv.otPay; tDed += pv.deduction;
      ws.getRow(r).height = 19;
      r += 1;
    });

    ws.mergeCells(r, 2, r, 3); ws.getCell(r, 2).value = 'Grand Total';
    styleRange(ws, r, 2, r, 3, { bg: CLR.limeTotal, fnt: font({ bold: true }), border: THIN_BORDER });
    [tDutyH, tOtH, tDaySal, tOtAmt, tLunch, tHsg, tGrat, tComp].forEach((v, i) => {
      const col = colLetter(4 + i);
      const c = ws.getCell(r, 4 + i);
      c.value = r > dStart ? { formula: `SUM(${col}${dStart}:${col}${r - 1})`, result: round2(v) } : round2(v);
      c.fill = fill(CLR.limeTotal); c.font = font({ bold: true }); c.border = THIN_BORDER; c.numFmt = NUM2; c.alignment = { horizontal: 'right' };
    });
    ws.mergeCells(r, 13, r, 14); ws.getCell(r, 13).value = 'TOTAL';
    styleRange(ws, r, 13, r, 14, { bg: CLR.limeTotal, fnt: font({ bold: true }), border: THIN_BORDER });
    [tPres, tAbs, tPvOt, tHsg, tDed, totalNetRounded].forEach((v, i) => {
      const col = colLetter(15 + i);
      const c = ws.getCell(r, 15 + i);
      c.value = r > dStart ? { formula: `SUM(${col}${dStart}:${col}${r - 1})`, result: round2(v) } : round2(v);
      c.fill = fill(CLR.limeTotal); c.font = font({ bold: true }); c.border = THIN_BORDER;
      c.numFmt = i < 2 ? NUM0 : NUM2; c.alignment = { horizontal: i < 2 ? 'center' : 'right' };
    });
    ws.getRow(r).height = 22;

    setCols(ws, [3, 16, 26, 13, 12, 14, 14, 12, 13, 13, 17, 3, 10, 26, 9, 9, 13, 12, 12, 16]);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 5: SPS1 (Tab: SKY BLUE — Exact AL TABA Pay Slip Cards with Logo)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const ws = wb.addWorksheet('SPS1', {
      properties: { tabColor: { argb: 'FF00B0F0' } },
      views: [{ showGridLines: false }],
      pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });

    const logoId = assets.logoBuffer ? wb.addImage({ buffer: assets.logoBuffer, extension: 'png' }) : null;
    let r = 1;
    payslipRows.forEach((pr, idx) => {
      const pv = pr.pv;
      const w = pr.worker;
      const topR = r;

      // Company header banner (dark navy #17365D)
      ws.mergeCells(r, 1, r, 11);
      ws.getCell(r, 1).value = 'AL TABA TECHNICAL SERVICES L.L.C';
      styleRange(ws, r, 1, r, 11, { bg: CLR.navy, fnt: font({ size: 16, bold: true, color: CLR.white }), align: { horizontal: 'center', vertical: 'middle' } });
      ws.getRow(r).height = 28;
      if (logoId != null) {
        ws.addImage(logoId, { tl: { col: 0.15, row: r - 0.92 }, ext: { width: 42, height: 42 } });
      }
      r += 1;

      ws.mergeCells(r, 1, r, 11);
      ws.getCell(r, 1).value = 'P.O. Box: 410634, Deira Murar Building No. 14, Flat No. 204, Frij Al Murra, Deira Dubai – UAE  |  +971 4 3470252  |  altabadubai@gmail.com';
      styleRange(ws, r, 1, r, 11, { bg: CLR.iceAlt, fnt: font({ size: 9, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle', wrapText: true } });
      ws.getRow(r).height = 20;
      r += 1;

      // Title row
      ws.mergeCells(r, 1, r, 7);
      ws.getCell(r, 1).value = 'SALARY PAY SLIP';
      styleRange(ws, r, 1, r, 7, { bg: CLR.navyMid, fnt: font({ size: 14, bold: true, color: CLR.white }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      ws.mergeCells(r, 8, r, 9);
      ws.getCell(r, 8).value = 'PAY SLIP NO';
      styleRange(ws, r, 8, r, 9, { bg: CLR.navy, fnt: font({ size: 10, bold: true, color: CLR.white }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      ws.mergeCells(r, 10, r, 11);
      ws.getCell(r, 10).value = pv.paySlipNo || pr.slipNo;
      styleRange(ws, r, 10, r, 11, { bg: CLR.yellow, fnt: font({ size: 12, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      ws.getRow(r).height = 24;
      r += 1;

      // Name + Month
      ws.mergeCells(r, 1, r, 2); ws.getCell(r, 1).value = 'Name :';
      styleRange(ws, r, 1, r, 2, { bg: CLR.navy, fnt: font({ size: 11, bold: true, color: CLR.white }), align: { vertical: 'middle' }, border: THIN_BORDER });
      ws.mergeCells(r, 3, r, 7); ws.getCell(r, 3).value = pv.name || w.name;
      styleRange(ws, r, 3, r, 7, { bg: CLR.white, fnt: font({ size: 13, bold: true, color: CLR.navyDeep }), align: { vertical: 'middle' }, border: THIN_BORDER });
      ws.mergeCells(r, 8, r, 9); ws.getCell(r, 8).value = 'Month :';
      styleRange(ws, r, 8, r, 9, { bg: CLR.navy, fnt: font({ size: 11, bold: true, color: CLR.white }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      ws.mergeCells(r, 10, r, 11); ws.getCell(r, 10).value = spec.periodLabel;
      styleRange(ws, r, 10, r, 11, { bg: CLR.skyIce, fnt: font({ size: 11, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      ws.getRow(r).height = 24;
      r += 1;

      // Designation + DOJ + Absent
      ws.mergeCells(r, 1, r, 2); ws.getCell(r, 1).value = 'Designation :';
      styleRange(ws, r, 1, r, 2, { bg: CLR.navy, fnt: font({ size: 11, bold: true, color: CLR.white }), align: { vertical: 'middle' }, border: THIN_BORDER });
      ws.mergeCells(r, 3, r, 5); ws.getCell(r, 3).value = pv.designation || w.designation || '–';
      styleRange(ws, r, 3, r, 5, { bg: CLR.white, fnt: font({ size: 11.5, bold: true, color: CLR.navyDeep }), align: { vertical: 'middle' }, border: THIN_BORDER });
      ws.getCell(r, 6).value = 'DOJ :';
      styleRange(ws, r, 6, r, 6, { bg: CLR.navy, fnt: font({ size: 10, bold: true, color: CLR.white }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      ws.mergeCells(r, 7, r, 8); ws.getCell(r, 7).value = pv.doj && pv.doj !== '–' ? pv.doj : '–';
      styleRange(ws, r, 7, r, 8, { bg: CLR.white, fnt: font({ size: 11, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      ws.getCell(r, 9).value = 'Absent :';
      styleRange(ws, r, 9, r, 9, { bg: CLR.navy, fnt: font({ size: 10, bold: true, color: CLR.white }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      ws.mergeCells(r, 10, r, 11); ws.getCell(r, 10).value = safeNum(pv.absentDays);
      styleRange(ws, r, 10, r, 11, { bg: CLR.softPeach, fnt: font({ size: 12, bold: true, color: CLR.black }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER, numFmt: NUM0 });
      ws.getRow(r).height = 23;
      r += 1;

      // Working / OT / Leave strip
      ws.mergeCells(r, 1, r, 2); ws.getCell(r, 1).value = 'Working Hrs';
      ws.mergeCells(r, 3, r, 4); ws.getCell(r, 3).value = round2(pv.dutyHrs);
      ws.mergeCells(r, 5, r, 6); ws.getCell(r, 5).value = 'Overtime Hrs';
      ws.getCell(r, 7).value = round2(pv.otHrs);
      ws.mergeCells(r, 8, r, 9); ws.getCell(r, 8).value = 'Leave Days';
      ws.mergeCells(r, 10, r, 11); ws.getCell(r, 10).value = safeNum(pv.leaveDays);
      styleRange(ws, r, 1, r, 2, { bg: CLR.steelBlue, fnt: font({ bold: true }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      styleRange(ws, r, 3, r, 4, { bg: CLR.subtleRow, fnt: font({ bold: true }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER, numFmt: NUM2 });
      styleRange(ws, r, 5, r, 6, { bg: CLR.steelBlue, fnt: font({ bold: true }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      styleRange(ws, r, 7, r, 7, { bg: CLR.subtleRow, fnt: font({ bold: true }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER, numFmt: NUM2 });
      styleRange(ws, r, 8, r, 9, { bg: CLR.steelBlue, fnt: font({ bold: true }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      styleRange(ws, r, 10, r, 11, { bg: CLR.subtleRow, fnt: font({ bold: true }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER, numFmt: NUM0 });
      ws.getRow(r).height = 20;
      r += 1;

      const items = [
        ['EARNINGS', null, 'section'],
        ...(pv.isContract ? [['Duty Hours Wage', pv.dutyPay, 'item']] : []),
        ['Basic', pv.basic, 'item'],
        ['Allowance', pv.allowance, 'item'],
        ['Special Allowance', pv.specialAllow, 'item'],
        [`Over time (${round2(pv.otHrs)} Hrs)`, pv.otPay, 'item'],
        ['HOUSING', null, 'section'],
        ['Housing Expense', pv.housingExpense, 'item'],
        ['DEDUCTIONS', null, 'section'],
        ['Deduction', pv.deduction, 'ded'],
      ];
      for (const [label, amt, kind] of items) {
        if (kind === 'section') {
          ws.mergeCells(r, 1, r, 11); ws.getCell(r, 1).value = label;
          styleRange(ws, r, 1, r, 11, { bg: CLR.skyIce, fnt: font({ bold: true, italic: true, color: CLR.navyDeep }), align: { vertical: 'middle' }, border: THIN_BORDER });
          ws.getRow(r).height = 18;
        } else {
          ws.mergeCells(r, 1, r, 7); ws.getCell(r, 1).value = label;
          styleRange(ws, r, 1, r, 7, { bg: CLR.navyMid, fnt: font({ bold: true, color: CLR.white }), align: { vertical: 'middle' }, border: THIN_BORDER });
          ws.getCell(r, 8).value = 'AED.';
          styleRange(ws, r, 8, r, 8, { bg: CLR.navyMid, fnt: font({ bold: true, color: CLR.white }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
          ws.mergeCells(r, 9, r, 11); ws.getCell(r, 9).value = round2(amt);
          styleRange(ws, r, 9, r, 11, { bg: kind === 'ded' && amt > 0 ? CLR.softPeach : CLR.white, fnt: font({ bold: true, size: 11, color: CLR.navyDeep }), align: { horizontal: 'right', vertical: 'middle' }, border: THIN_BORDER, numFmt: NUM2 });
          ws.getRow(r).height = 20;
        }
        r += 1;
      }

      // Totals strip
      ws.mergeCells(r, 1, r, 2); ws.getCell(r, 1).value = 'Total Earnings';
      styleRange(ws, r, 1, r, 2, { bg: CLR.iceAlt, fnt: font({ bold: true }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      ws.mergeCells(r, 3, r, 4); ws.getCell(r, 3).value = round2(pv.totalEarnings);
      styleRange(ws, r, 3, r, 4, { bg: CLR.white, fnt: font({ bold: true, size: 11 }), align: { horizontal: 'right', vertical: 'middle' }, border: THIN_BORDER, numFmt: NUM2 });
      ws.mergeCells(r, 5, r, 6); ws.getCell(r, 5).value = 'Total Deductions';
      styleRange(ws, r, 5, r, 6, { bg: CLR.iceAlt, fnt: font({ bold: true }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      ws.getCell(r, 7).value = round2(pv.totalDeductions);
      styleRange(ws, r, 7, r, 7, { bg: CLR.white, fnt: font({ bold: true, size: 11 }), align: { horizontal: 'right', vertical: 'middle' }, border: THIN_BORDER, numFmt: NUM2 });
      ws.mergeCells(r, 8, r, 9); ws.getCell(r, 8).value = 'Total Salary';
      styleRange(ws, r, 8, r, 9, { bg: CLR.navy, fnt: font({ bold: true, size: 12, color: CLR.white }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      ws.mergeCells(r, 10, r, 11); ws.getCell(r, 10).value = round2(pv.netPay);
      styleRange(ws, r, 10, r, 11, { bg: CLR.limeTotal, fnt: font({ bold: true, size: 13.5, color: CLR.navyDeep }), align: { horizontal: 'right', vertical: 'middle' }, border: THIN_BORDER, numFmt: NUM2 });
      ws.getRow(r).height = 25;
      r += 1;

      // Amount in Words
      ws.mergeCells(r, 1, r, 2); ws.getCell(r, 1).value = 'Amount in Words :';
      styleRange(ws, r, 1, r, 2, { bg: CLR.skyIce, fnt: font({ bold: true, size: 10.5 }), align: { vertical: 'middle' }, border: THIN_BORDER });
      ws.mergeCells(r, 3, r, 11); ws.getCell(r, 3).value = numToWords(pv.netPay);
      styleRange(ws, r, 3, r, 11, { bg: CLR.white, fnt: font({ bold: true, size: 11, color: CLR.navyDeep }), align: { vertical: 'middle', wrapText: true }, border: THIN_BORDER });
      ws.getRow(r).height = 22;
      r += 1;

      // Payment info bar (AL ANSARI EXCHANGE)
      const wpsTxt = pv.wpsProvider && pv.wpsProvider !== '–' && !/lulu/i.test(pv.wpsProvider) ? pv.wpsProvider : 'AL ANSARI EXCHANGE';
      ws.mergeCells(r, 1, r, 3); ws.getCell(r, 1).value = `Paid in: ${pv.paidIn || 'Cash / WPS'}`;
      ws.mergeCells(r, 4, r, 7); ws.getCell(r, 4).value = `WPS: ${wpsTxt}`;
      ws.mergeCells(r, 8, r, 11); ws.getCell(r, 8).value = `Reference no: ${pv.referenceNo && pv.referenceNo !== '–' ? pv.referenceNo : ''}`;
      styleRange(ws, r, 1, r, 11, { bg: CLR.iceAlt, fnt: font({ bold: true, size: 10, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      ws.getRow(r).height = 21;
      r += 1;

      // Signatures
      ws.mergeCells(r, 1, r, 5); ws.getCell(r, 1).value = 'Manager Signature';
      ws.mergeCells(r, 6, r, 11); ws.getCell(r, 6).value = 'Employee Signature';
      styleRange(ws, r, 1, r, 11, { bg: CLR.navyMid, fnt: font({ bold: true, color: CLR.white }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
      ws.getRow(r).height = 19;
      r += 1;

      ws.mergeCells(r, 1, r, 5);
      ws.mergeCells(r, 6, r, 11);
      styleRange(ws, r, 1, r, 11, { bg: CLR.white, border: THIN_BORDER });
      ws.getRow(r).height = 30;
      applyOuterBoxBorder(ws, topR, 1, r, 11);

      // Spacer + page break every 2 payslips
      r += 2;
      if ((idx + 1) % 2 === 0 && idx < payslipRows.length - 1) {
        ws.getRow(r - 1).addPageBreak();
      }
    });

    setCols(ws, [10, 10, 11, 11, 10, 10, 11, 9, 10, 12, 12]);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SHEET 6: AUTO report (Tab: ORANGE — EXACT P&L + Embedded Turnover Chart)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const ws = wb.addWorksheet('AUTO report', {
      properties: { tabColor: { argb: 'FFC96009' } },
      views: [{ showGridLines: true }],
    });

    ws.mergeCells(1, 2, 1, 21);
    ws.getCell(1, 2).value = `AL TABA TECHNICAL SERVICES L.L.C — AUTO REPORT (${spec.periodLabel})`;
    styleRange(ws, 1, 2, 1, 21, { bg: CLR.skyIce, fnt: font({ size: 15, bold: true, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ws.getRow(1).height = 30;

    let r = 3;
    r = writeTimeSheetBlock(ws, r) + 2;

    const salStartR = r;
    const salEndR = writeSalaryBlock(ws, salStartR);

    // Right side: AL ANSARI EXCHANGE (AAE) Charge table
    ws.mergeCells(salStartR, 13, salStartR, 16);
    ws.getCell(salStartR, 13).value = 'Employees Salary — AL ANSARI EXCHANGE (AAE)';
    styleRange(ws, salStartR, 13, salStartR, 16, { bg: CLR.navy, fnt: font({ bold: true, color: CLR.white, size: 11 }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    ['Employee', 'AAE Charge', 'Net Salary (Rounded)', 'Total Payment'].forEach((h, i) => {
      const c = ws.getCell(salStartR + 1, 13 + i);
      c.value = h; c.fill = fill(CLR.hdrBlue); c.font = font({ bold: true, size: 9.5 });
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = THIN_BORDER;
    });
    let ar = salStartR + 2;
    const aaeStart = ar;
    let totalAaeChg = 0, totalAaeNet = 0, totalAaePay = 0;
    for (const pr of payslipRows) {
      if (pr.stat.isContract) continue;
      const charge = safeNum(pr.pv.luluCharge), net = safeNum(pr.pv.netPay), tot = round2(net + charge);
      const bg = (ar - aaeStart) % 2 === 0 ? CLR.skyIce : CLR.white;
      ws.getCell(ar, 13).value = pr.worker.name; ws.getCell(ar, 13).fill = fill(bg); ws.getCell(ar, 13).font = font({ bold: true }); ws.getCell(ar, 13).border = THIN_BORDER;
      [charge, net, tot].forEach((v, i) => {
        const c = ws.getCell(ar, 14 + i);
        c.value = v; c.fill = fill(bg); c.border = THIN_BORDER; c.numFmt = NUM2; c.alignment = { horizontal: 'right' };
      });
      totalAaeChg += charge; totalAaeNet += net; totalAaePay += tot;
      ar += 1;
    }
    ws.getCell(ar, 13).value = 'Total Payment for AL ANSARI EXCHANGE';
    styleRange(ws, ar, 13, ar, 16, { bg: CLR.limeTotal, fnt: font({ bold: true }), border: THIN_BORDER });
    [totalAaeChg, totalAaeNet, totalAaePay].forEach((v, i) => {
      const col = colLetter(14 + i);
      const c = ws.getCell(ar, 14 + i);
      c.value = ar > aaeStart ? { formula: `SUM(${col}${aaeStart}:${col}${ar - 1})`, result: round2(v) } : round2(v);
      c.numFmt = NUM2; c.alignment = { horizontal: 'right' };
    });

    // Man Hours (left B..K) + Monthly Income & expense statement (right M..U)
    const mhStartR = Math.max(salEndR, ar + 1) + 2;
    const mhEndR = writeManHoursBlock(ws, mhStartR);

    ws.mergeCells(mhStartR, 13, mhStartR, 21);
    ws.getCell(mhStartR, 13).value = spec.mode === 'month' ? 'Monthly Income & expense statement' : `Income & expense statement (${spec.periodLabel})`;
    styleRange(ws, mhStartR, 13, mhStartR, 21, { bg: CLR.softLime, fnt: font({ bold: true, size: 13, color: CLR.navyDeep }), align: { horizontal: 'center', vertical: 'middle' }, border: THIN_BORDER });
    const pnlHdrs = [
      'Site Name', 'Total Ext. Manpower salary', 'Company Emp. Total salary', 'other Expense',
      'Sponsor Work expense', 'Total Expense', 'Invoice amount', 'Balance', 'Profit %',
    ];
    pnlHdrs.forEach((h, i) => {
      const c = ws.getCell(mhStartR + 1, 13 + i);
      c.value = h;
      c.fill = fill(i === 6 ? CLR.greenInvoice : i === 7 ? CLR.yellow : CLR.hdrBlue);
      c.font = font({ bold: true, size: 9.5 });
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; c.border = THIN_BORDER;
    });

    let prRow = mhStartR + 2;
    const pStart = prRow;
    const gtPnl = { extSal: 0, compSal: 0, otherExp: 0, sponsorExp: 0, totalExp: 0, invoice: 0, balance: 0 };
    siteRows.forEach((sr, idx) => {
      const bg = idx % 2 === 0 ? CLR.white : CLR.subtleRow;
      ws.getCell(prRow, 13).value = sr.site;
      ws.getCell(prRow, 13).fill = fill(bg); ws.getCell(prRow, 13).font = font({ bold: true }); ws.getCell(prRow, 13).border = THIN_BORDER;
      [sr.extSalary, sr.compTotalSalary, sr.otherExp, sr.sponsorExp, sr.totalExpense, sr.invoiceAmount, sr.balance, sr.profitFrac].forEach((v, i) => {
        const c = ws.getCell(prRow, 14 + i);
        if (i === 4) c.value = { formula: `SUM(N${prRow}:Q${prRow})`, result: v };
        else if (i === 6) c.value = { formula: `S${prRow}-R${prRow}`, result: v };
        else if (i === 7) c.value = { formula: `IF(S${prRow}>0,T${prRow}/S${prRow},0)`, result: v };
        else c.value = v;
        c.fill = fill(i === 5 ? 'FFE2EFDA' : i === 6 ? CLR.softYellow : bg);
        c.font = font({ bold: i >= 4 });
        c.border = THIN_BORDER;
        c.numFmt = i === 7 ? PCT2 : NUM2;
        c.alignment = { horizontal: 'right', vertical: 'middle' };
      });
      gtPnl.extSal += sr.extSalary; gtPnl.compSal += sr.compTotalSalary; gtPnl.otherExp += sr.otherExp;
      gtPnl.sponsorExp += sr.sponsorExp; gtPnl.totalExp += sr.totalExpense; gtPnl.invoice += sr.invoiceAmount; gtPnl.balance += sr.balance;
      prRow += 1;
    });

    const gtProfitFrac = gtPnl.invoice > 0 ? gtPnl.balance / gtPnl.invoice : 0;
    ws.getCell(prRow, 13).value = 'Grand Total';
    styleRange(ws, prRow, 13, prRow, 21, { bg: CLR.pinkGrand, fnt: font({ bold: true, size: 10.5 }), border: THIN_BORDER });
    [
      [14, gtPnl.extSal], [15, gtPnl.compSal], [16, gtPnl.otherExp], [17, gtPnl.sponsorExp],
      [18, gtPnl.totalExp], [19, gtPnl.invoice], [20, gtPnl.balance],
    ].forEach(([ci, val]) => {
      const col = colLetter(ci);
      const c = ws.getCell(prRow, ci);
      c.value = prRow > pStart ? { formula: `SUM(${col}${pStart}:${col}${prRow - 1})`, result: round2(val) } : round2(val);
      c.numFmt = NUM2; c.alignment = { horizontal: 'right', vertical: 'middle' };
    });
    const profC = ws.getCell(prRow, 21);
    profC.value = { formula: `IF(S${prRow}>0,T${prRow}/S${prRow},0)`, result: gtProfitFrac };
    profC.numFmt = PCT2; profC.alignment = { horizontal: 'right', vertical: 'middle' };
    ws.getRow(prRow).height = 23;

    const noteR = prRow + 1;
    const sumGratInPnl = round2(siteRows.reduce((s, x) => s + x.gratuityPeriod, 0));
    const sumHsgInPnl = round2(siteRows.reduce((s, x) => s + x.housingExp, 0));
    ws.mergeCells(noteR, 13, noteR, 21);
    ws.getCell(noteR, 13).value = `Note: "other Expense" includes ROV + Transport overhead, Housing Expense (AED ${sumHsgInPnl.toFixed(2)}), and UAE Gratuity accrual (AED ${sumGratInPnl.toFixed(2)}).`;
    styleRange(ws, noteR, 13, noteR, 21, { bg: CLR.subtleRow, fnt: font({ italic: true, size: 9.5, color: CLR.navy }), align: { vertical: 'middle', wrapText: true }, border: THIN_BORDER });
    ws.getRow(noteR).height = 20;

    // Embed crisp Turnover Chart right underneath the P&L statement (matching client's AUTO report!)
    const chartPng = assets.turnoverChartBuffer ?? (await renderTurnoverChartPng(siteRows, gtPnl, spec.periodLabel));
    if (chartPng) {
      const chartId = wb.addImage({ buffer: chartPng, extension: 'png' });
      ws.addImage(chartId, {
        tl: { col: 12, row: noteR + 1 },
        ext: { width: 920, height: 410 },
      });
    }
    void mhEndR;
    setCols(ws, [3, 18, 28, 15, 15, 14, 13, 14, 15, 13, 17, 3, 25, 17, 17, 14, 14, 15, 15, 14, 11]);
  }

  return wb;
}

/**
 * Fetches live data and downloads the styled 6-sheet Master Excel workbook (with Logo + Turnover Chart).
 */
export async function generateMonthlyMasterExcel(options = {}) {
  const spec = resolvePeriodSpec(options);
  const today = todayStr();

  const monthsToFetchOverrides = spec.mode === 'month'
    ? [`${spec.year}-${spec.month}`]
    : buildMonthsInRange(spec.start, spec.end);

  const [ovRes, attRes, anRes, compRes, ovResults, logoBuffer, ExcelJSMod] = await Promise.all([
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
    fetchLogoBuffer(),
    import('exceljs'),
  ]);

  const ExcelJS = ExcelJSMod.default || ExcelJSMod;
  const payslipOverridesByMonth = {};
  for (const [ym, map] of ovResults) payslipOverridesByMonth[ym] = map;
  const companiesList = Array.isArray(compRes) ? compRes : (compRes?.companies || []);

  const wb = await buildMasterWorkbook(
    ExcelJS,
    spec,
    {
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
    },
    { logoBuffer }
  );

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = spec.fileName;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);

  return { fileName: spec.fileName, sheetNames: wb.worksheets.map((s) => s.name) };
}
