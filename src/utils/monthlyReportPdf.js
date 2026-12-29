import { api, todayStr } from '../api.js';
import {
  computeWorkerGratuity,
  computeWorkerOverhead,
  getMonthEndDateIso,
  resolvePayslipValues,
} from './payrollCalc.js';

const MONTHS = [
  '', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function fmtMoney(n) {
  return (Number(n) || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getEffectiveHousing(w, mp = 1) {
  if (w?.effectiveHousingExpense != null && Number.isFinite(Number(w.effectiveHousingExpense))) {
    return round2(Math.max(0, Number(w.effectiveHousingExpense)));
  }
  const ov = w?.payslipOverride;
  if (ov && ov.housingExpense != null && ov.housingExpense !== '' && Number.isFinite(Number(ov.housingExpense))) {
    return round2(Math.max(0, Number(ov.housingExpense)));
  }
  return round2(Math.max(0, Number(w?.housing_expense || 0)) * mp);
}

/**
 * Generates a single one-click Monthly Executive PDF Report containing:
 *   1. Present / Absent Employee Summary (all employees)
 *   2. Salary + UAE Gratuity Report (all employees)
 *   3. Profit & Loss Statement (per site + Grand Total, incl. Gratuity & Housing in Other Expense) + Turnover Chart
 */
export async function generateMonthlyMasterPdf({ year, month }) {
  const yStr = String(year || new Date().getFullYear()).slice(0, 4);
  const mNum = Number(month);
  if (!mNum || mNum < 1 || mNum > 12) {
    throw new Error('Please select a specific month (January–December) to generate the Monthly PDF Report.');
  }
  const mStr = String(mNum).padStart(2, '0');
  const start = `${yStr}-${mStr}-01`;
  const end = getMonthEndDateIso(yStr, mStr);
  const periodTitle = `${MONTHS[mNum]} ${yStr}`;
  const today = todayStr();

  const [ovRes, attRes, anRes, poRes, [{ default: jsPDF }, { default: autoTable }]] = await Promise.all([
    api.overview(yStr, mStr, today),
    api.attendanceDetails(start, end, today),
    api.analytics(start, end, today),
    api.getPayslipOverrides(yStr, mStr).catch(() => ({ overrides: {} })),
    Promise.all([import('jspdf'), import('jspdf-autotable')]),
  ]);

  const ovWorkers = ovRes?.rows || [];
  const attWorkers = attRes?.workers || [];
  const overrides = poRes?.overrides || {};
  const anWorkers = anRes?.workers || [];
  const anRecords = anRes?.records || [];
  const ym = `${yStr}-${mStr}`;
  const savedIE = anRes?.incomeExpenseByMonth?.[ym] || { invoice_amount: 0, sponsor_expense: 0, sites: {} };
  const housingOverrides = anRes?.housingOverridesByMonth?.[ym] || {};

  // ── Section 1 Data: Present / Absent Employee Summary ──
  const attRows = attWorkers.map((w, idx) => {
    const otherLeaves =
      (w.leaves?.emergency || 0) +
      (w.leaves?.work_related || 0) +
      (w.leaves?.casual || 0) +
      (w.leaves?.unpaid || 0) +
      (w.leaves?.unspecified || 0);
    return [
      idx + 1,
      w.id,
      w.name,
      w.department || '–',
      w.worker_type === 'contract' ? 'Contract' : 'Company',
      w.primarySite || '–',
      w.summary?.present || 0,
      w.summary?.onTime || 0,
      w.summary?.late || 0,
      w.summary?.absent || 0,
      w.summary?.noWork || 0,
      w.summary?.unmarked || 0,
      `${w.leaves?.ml || 0} / ${w.leaves?.annual || 0} / ${otherLeaves}`,
      `${(w.summary?.totalDutyHours || 0).toFixed(1)}h`,
      `${(w.summary?.totalOvertimeHours || 0).toFixed(1)}h`,
      w.summary?.attendancePct != null ? `${w.summary.attendancePct}%` : '–',
    ];
  });
  const totPresent = attWorkers.reduce((s, w) => s + (w.summary?.present || 0), 0);
  const totOnTime = attWorkers.reduce((s, w) => s + (w.summary?.onTime || 0), 0);
  const totLate = attWorkers.reduce((s, w) => s + (w.summary?.late || 0), 0);
  const totAbsent = attWorkers.reduce((s, w) => s + (w.summary?.absent || 0), 0);
  const totNoWork = attWorkers.reduce((s, w) => s + (w.summary?.noWork || 0), 0);
  const totUnmarked = attWorkers.reduce((s, w) => s + (w.summary?.unmarked || 0), 0);
  const totDutyH = round2(attWorkers.reduce((s, w) => s + (w.summary?.totalDutyHours || 0), 0));
  const totOtH = round2(attWorkers.reduce((s, w) => s + (w.summary?.totalOvertimeHours || 0), 0));
  const overallAttPct = totPresent + totAbsent > 0 ? round2((totPresent / (totPresent + totAbsent)) * 100) : 0;

  // ── Section 2 Data: Salary + UAE Gratuity Report ──
  let sumBase = 0;
  let sumAllow = 0;
  let sumLunch = 0;
  let sumOtPay = 0;
  let sumDed = 0;
  let sumHousing = 0;
  let sumAae = 0;
  let sumNet = 0;
  let sumGratMo = 0;
  let sumGratTotal = 0;
  let sumOverheadBase = 0;

  const salRows = ovWorkers.map((w, idx) => {
    const pv = resolvePayslipValues(w, {
      year: yStr,
      month: mStr,
      mp: 1,
      override: overrides[w.id] || w.payslipOverride || null,
    });
    const grat = computeWorkerGratuity(w, end);
    const totalHrs = (w.totalDutyHours || 0) + (w.totalOvertimeHours || 0);
    const { overheadTotal } = computeWorkerOverhead(w, { mp: 1, totalHrs });
    const housingExp = getEffectiveHousing(w, 1);

    sumBase += pv.basePay;
    sumAllow += pv.allowancesTotal;
    sumLunch += pv.lunchAllow;
    sumOtPay += pv.otPay;
    sumDed += pv.deduction;
    sumHousing += housingExp;
    sumAae += pv.luluCharge;
    sumNet += pv.netPay;
    sumGratMo += grat.monthlyAccrual;
    sumGratTotal += grat.totalGratuity;
    sumOverheadBase += overheadTotal;

    return [
      idx + 1,
      w.id,
      pv.name,
      pv.isContract ? 'Contract' : 'Company',
      (pv.dutyHrs || 0).toFixed(1),
      (pv.otHrs || 0).toFixed(1),
      fmtMoney(pv.basePay),
      fmtMoney(pv.allowancesTotal),
      fmtMoney(pv.otPay),
      fmtMoney(pv.deduction),
      fmtMoney(housingExp),
      fmtMoney(pv.luluCharge),
      fmtMoney(pv.netPay),
      grat.yearsOfService > 0 ? `${grat.yearsOfService.toFixed(1)}y` : '–',
      fmtMoney(grat.monthlyAccrual),
      fmtMoney(grat.totalGratuity),
    ];
  });

  // ── Section 3 Data: Profit & Loss Statement (per site + Grand Total, incl. Housing & Gratuity in Other Exp.) ──
  const wMap = Object.fromEntries(anWorkers.map((w) => [w.id, w]));
  const siteMap = {};
  const ensureSite = (sName) => {
    if (!siteMap[sName]) {
      siteMap[sName] = {
        site: sName,
        extSalary: 0,
        companySalary: 0,
        otherExpense: 0,
        gratuityMo: 0,
        housingMo: 0,
        sponsorExpense: 0,
        invoiceAmount: 0,
      };
    }
    return siteMap[sName];
  };

  const workerSiteVisits = {};
  for (const r of anRecords) {
    const w = wMap[r.w];
    if (!w) continue;
    const sName = r.site || 'Unassigned Site';
    const row = ensureSite(sName);
    if (w.worker_type === 'contract') {
      row.extSalary += (r.dw || 0) + (r.ow || 0);
    } else {
      row.companySalary += (r.dw || 0) + (r.ow || 0) + (r.la || 0);
    }
    row.otherExpense += r.oe || 0;
    if (!workerSiteVisits[w.id]) workerSiteVisits[w.id] = {};
    workerSiteVisits[w.id][sName] = (workerSiteVisits[w.id][sName] || 0) + 1;
  }

  for (const w of anWorkers) {
    const ovVal = housingOverrides[w.id];
    const housingMo = ovVal != null && ovVal !== '' && Number.isFinite(Number(ovVal))
      ? Math.max(0, Number(ovVal))
      : Math.max(0, Number(w.housing_expense) || 0);
    const gratMo = computeWorkerGratuity(w, end).monthlyAccrual;
    if (housingMo <= 0 && gratMo <= 0) continue;

    const counts = workerSiteVisits[w.id];
    const entries = counts ? Object.entries(counts) : [['Unassigned Site', 1]];
    const totalVisits = entries.reduce((s, [, c]) => s + c, 0) || 1;
    for (const [sName, cnt] of entries) {
      const share = cnt / totalVisits;
      const row = ensureSite(sName);
      row.otherExpense += (housingMo + gratMo) * share;
      row.housingMo += housingMo * share;
      row.gratuityMo += gratMo * share;
    }
  }

  const savedSites = savedIE.sites || {};
  const siteNames = [...new Set([...Object.keys(siteMap), ...Object.keys(savedSites)])].sort();
  for (const sName of siteNames) ensureSite(sName);
  const hasPerSiteKeys = Object.keys(savedSites).length > 0;
  for (const sName of siteNames) {
    const row = siteMap[sName];
    if (savedSites[sName]) {
      row.invoiceAmount = Number(savedSites[sName].invoice_amount) || 0;
      row.sponsorExpense = Number(savedSites[sName].sponsor_expense) || 0;
    } else if (!hasPerSiteKeys && siteNames.length === 1) {
      row.invoiceAmount = Number(savedIE.invoice_amount) || 0;
      row.sponsorExpense = Number(savedIE.sponsor_expense) || 0;
    }
  }

  const pnlList = siteNames.map((sName) => {
    const r = siteMap[sName];
    const extSalary = round2(r.extSalary);
    const companySalary = round2(r.companySalary);
    const otherExpense = round2(r.otherExpense);
    const sponsorExpense = round2(r.sponsorExpense);
    const invoiceAmount = round2(r.invoiceAmount);
    const totalExpense = round2(extSalary + companySalary + otherExpense + sponsorExpense);
    const balance = round2(invoiceAmount - totalExpense);
    const profitPct = invoiceAmount > 0 ? round2((balance / invoiceAmount) * 100) : 0;
    return {
      site: sName,
      extSalary,
      companySalary,
      otherExpense,
      gratuityMo: round2(r.gratuityMo),
      housingMo: round2(r.housingMo),
      sponsorExpense,
      totalExpense,
      invoiceAmount,
      balance,
      profitPct,
    };
  });

  const gt = pnlList.reduce(
    (acc, r) => ({
      extSalary: round2(acc.extSalary + r.extSalary),
      companySalary: round2(acc.companySalary + r.companySalary),
      otherExpense: round2(acc.otherExpense + r.otherExpense),
      gratuityMo: round2(acc.gratuityMo + r.gratuityMo),
      housingMo: round2(acc.housingMo + r.housingMo),
      sponsorExpense: round2(acc.sponsorExpense + r.sponsorExpense),
      totalExpense: round2(acc.totalExpense + r.totalExpense),
      invoiceAmount: round2(acc.invoiceAmount + r.invoiceAmount),
    }),
    { extSalary: 0, companySalary: 0, otherExpense: 0, gratuityMo: 0, housingMo: 0, sponsorExpense: 0, totalExpense: 0, invoiceAmount: 0 }
  );
  gt.balance = round2(gt.invoiceAmount - gt.totalExpense);
  gt.profitPct = gt.invoiceAmount > 0 ? round2((gt.balance / gt.invoiceAmount) * 100) : 0;

  // ── Render Executive Landscape A4 PDF ──
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const NAVY = [10, 34, 89];
  const BLUE = [2, 132, 199];
  const SLATE = [71, 85, 105];

  const drawPageHeader = (subtitle) => {
    doc.setFillColor(...NAVY);
    doc.rect(0, 0, W, 19, 'F');
    doc.setFillColor(...BLUE);
    doc.rect(0, 19, W, 1.2, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text('AL TABA TECHNICAL SERVICES L.L.C', 14, 9);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(203, 213, 225);
    doc.text(subtitle, 14, 15);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(255, 255, 255);
    doc.text(`Monthly Report — ${periodTitle}`, W - 14, 11, { align: 'right' });
  };

  // PAGE 1: KPI Strip + Section 1 (Present / Absent Summary)
  drawPageHeader('Section 1 · Complete Monthly Present / Absent Employee Summary');

  const kpis = [
    ['Employees', String(attWorkers.length), `${totDutyH}h Duty · ${totOtH}h OT`],
    ['Attendance Rate', `${overallAttPct}%`, `${totPresent} Present · ${totAbsent} Absent`],
    ['Net Payroll', `AED ${Math.round(sumNet).toLocaleString()}`, `Gratuity/mo: AED ${fmtMoney(sumGratMo)}`],
    ['Total Expense', `AED ${fmtMoney(gt.totalExpense)}`, 'Incl. Overhead, Housing & Gratuity'],
    ['Invoice & Balance', `AED ${fmtMoney(gt.invoiceAmount)}`, `Net: AED ${fmtMoney(gt.balance)} (${gt.profitPct}%)`],
  ];
  const gap = 3.5;
  const cardW = (W - 28 - gap * (kpis.length - 1)) / kpis.length;
  kpis.forEach(([lbl, val, sub], i) => {
    const cx = 14 + i * (cardW + gap);
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(cx, 24, cardW, 18, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...SLATE);
    doc.text(lbl.toUpperCase(), cx + 3, 29);
    doc.setFontSize(10.5);
    doc.setTextColor(...NAVY);
    doc.text(val, cx + 3, 35.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.3);
    doc.setTextColor(100, 116, 139);
    doc.text(sub, cx + 3, 39.8, { maxWidth: cardW - 6 });
  });

  autoTable(doc, {
    startY: 47,
    head: [[
      '#', 'ID', 'Employee', 'Department', 'Type', 'Primary Site',
      'Present', 'On-Time', 'Late', 'Absent', 'No Work', 'Unmarked',
      'ML / AN / Oth', 'Duty Hrs', 'OT Hrs', 'Rate %',
    ]],
    body: attRows,
    foot: [[
      '', '', `Total (${attWorkers.length})`, '', '', '',
      totPresent, totOnTime, totLate, totAbsent, totNoWork, totUnmarked,
      '', `${totDutyH.toFixed(1)}h`, `${totOtH.toFixed(1)}h`, `${overallAttPct}%`,
    ]],
    styles: { fontSize: 6.7, cellPadding: 1.7, valign: 'middle' },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
    footStyles: { fillColor: [226, 232, 240], textColor: NAVY, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 14, right: 14, bottom: 14 },
  });

  // PAGE 2: Section 2 (Salary + Gratuity)
  doc.addPage('a4', 'landscape');
  drawPageHeader('Section 2 · Monthly Salary, Housing & UAE Gratuity Report (All Employees)');
  autoTable(doc, {
    startY: 26,
    head: [[
      '#', 'ID', 'Employee', 'Type', 'Duty h', 'OT h',
      'Base Pay', 'Allowances', 'OT Pay', 'Deduction', 'Housing', 'AAE',
      'Net Pay (AED)', 'Service', 'Gratuity/Mo', 'Total Gratuity',
    ]],
    body: salRows,
    foot: [[
      '', '', `Total (${ovWorkers.length})`, '', '', '',
      fmtMoney(sumBase), fmtMoney(sumAllow), fmtMoney(sumOtPay), fmtMoney(sumDed),
      fmtMoney(sumHousing), fmtMoney(sumAae), fmtMoney(sumNet), '',
      fmtMoney(sumGratMo), fmtMoney(sumGratTotal),
    ]],
    styles: { fontSize: 6.7, cellPadding: 1.7, valign: 'middle' },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
    footStyles: { fillColor: [226, 232, 240], textColor: NAVY, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 14, right: 14, bottom: 20 },
  });
  const s2Y = Math.min(H - 12, (doc.lastAutoTable?.finalY || 120) + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...SLATE);
  doc.text(
    `UAE Labor Law Gratuity as of ${end}: Monthly accrual AED ${fmtMoney(sumGratMo)}/mo (included in Other Expense / Overhead). Total accrued: AED ${fmtMoney(sumGratTotal)}. Fixed ROV/Trans/Other OH: AED ${fmtMoney(sumOverheadBase)}. Lunch Allow: AED ${fmtMoney(sumLunch)}.`,
    14,
    s2Y
  );

  // PAGE 3: Section 3 (Profit & Loss Statement + Turnover Bar Chart)
  doc.addPage('a4', 'landscape');
  drawPageHeader('Section 3 · Monthly Income & Expense Statement (P&L / AUTO Report) & Turnover Chart');

  autoTable(doc, {
    startY: 26,
    head: [[
      'Work Site', 'Ext. Manpower', 'Company Salary', 'Other Exp. (OH + Housing + Gratuity)',
      'Sponsor Exp.', 'Total Expense', 'Invoice Amount', 'Balance', 'Profit %',
    ]],
    body: pnlList.map((r) => [
      r.site,
      fmtMoney(r.extSalary),
      fmtMoney(r.companySalary),
      fmtMoney(r.otherExpense),
      fmtMoney(r.sponsorExpense),
      fmtMoney(r.totalExpense),
      fmtMoney(r.invoiceAmount),
      fmtMoney(r.balance),
      `${r.profitPct.toFixed(2)}%`,
    ]),
    foot: [[
      'Grand Total',
      fmtMoney(gt.extSalary),
      fmtMoney(gt.companySalary),
      fmtMoney(gt.otherExpense),
      fmtMoney(gt.sponsorExpense),
      fmtMoney(gt.totalExpense),
      fmtMoney(gt.invoiceAmount),
      fmtMoney(gt.balance),
      `${gt.profitPct.toFixed(2)}%`,
    ]],
    styles: { fontSize: 8.5, cellPadding: 2.8, valign: 'middle' },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold' },
    footStyles: { fillColor: [226, 232, 240], textColor: NAVY, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 14, right: 14 },
  });

  const pnlEndY = (doc.lastAutoTable?.finalY || 65) + 5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...SLATE);
  doc.text(
    `Other Expense breakdown — Overhead (ROV/Transport/Other): AED ${fmtMoney(Math.max(0, gt.otherExpense - gt.housingMo - gt.gratuityMo))} · Housing: AED ${fmtMoney(gt.housingMo)} · Monthly Gratuity: AED ${fmtMoney(gt.gratuityMo)}`,
    14,
    pnlEndY
  );

  // Vector Monthly Turnover Bar Chart (supports negative Balance below AED 0!)
  const chartTop = pnlEndY + 10;
  const chartH = Math.min(82, H - chartTop - 22);
  if (chartH >= 40) {
    const chartLeft = 34;
    const chartW = W - chartLeft - 20;
    const groups = [...pnlList, { site: 'Grand Total', ...gt }];
    const maxVal = Math.max(1000, ...groups.flatMap((g) => [g.invoiceAmount, g.totalExpense, g.balance]));
    const minVal = Math.min(0, ...groups.map((g) => g.balance));
    const range = maxVal - minVal || 1;
    const yOf = (v) => chartTop + ((maxVal - v) / range) * chartH;
    const yZero = yOf(0);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...NAVY);
    doc.text(`Monthly Turnover Chart — ${periodTitle}`, chartLeft, chartTop - 3);

    // Chart backdrop
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.rect(chartLeft, chartTop, chartW, chartH, 'FD');

    // Grid lines
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(...SLATE);
    for (let t = 0; t <= 4; t++) {
      const val = minVal + (range * t) / 4;
      const gy = yOf(val);
      doc.setDrawColor(226, 232, 240);
      doc.line(chartLeft, gy, chartLeft + chartW, gy);
      doc.text(Math.round(val).toLocaleString(), chartLeft - 2, gy + 1, { align: 'right' });
    }
    doc.setDrawColor(100, 116, 139);
    doc.line(chartLeft, yZero, chartLeft + chartW, yZero);

    // Grouped bars
    const gSlot = chartW / Math.max(1, groups.length);
    const barW = Math.min(18, (gSlot * 0.68) / 3);
    groups.forEach((g, idx) => {
      const gx = chartLeft + idx * gSlot + (gSlot - barW * 3 - 4) / 2;
      const bars = [
        { val: g.invoiceAmount, color: [14, 165, 233] },
        { val: g.totalExpense, color: [139, 92, 246] },
        { val: g.balance, color: g.balance >= 0 ? [16, 185, 129] : [249, 115, 22] },
      ];
      bars.forEach((b, bi) => {
        const bx = gx + bi * (barW + 2);
        const byTop = Math.min(yZero, yOf(b.val));
        const bh = Math.max(0.6, Math.abs(yOf(b.val) - yZero));
        doc.setFillColor(...b.color);
        doc.rect(bx, byTop, barW, bh, 'F');
      });
      doc.setFont('helvetica', idx === groups.length - 1 ? 'bold' : 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(...NAVY);
      doc.text(g.site.slice(0, 22), chartLeft + idx * gSlot + gSlot / 2, chartTop + chartH + 4.5, { align: 'center' });
    });

    // Legend
    const legY = chartTop + chartH + 11;
    const legends = [
      ['Invoice Amount', [14, 165, 233]],
      ['Total Expense', [139, 92, 246]],
      ['Balance (Profit / Loss)', [16, 185, 129]],
    ];
    let lx = chartLeft;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    legends.forEach(([lbl, col]) => {
      doc.setFillColor(...col);
      doc.rect(lx, legY - 2.6, 3.5, 3.2, 'F');
      doc.setTextColor(...NAVY);
      doc.text(lbl, lx + 5, legY);
      lx += 42;
    });
  }

  // Footer with page numbers across all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(`Generated ${new Date().toLocaleString('en-GB')} · AL TABA Technical Services L.L.C`, 14, H - 5);
    doc.text(`Page ${p} of ${totalPages}`, W - 14, H - 5, { align: 'right' });
  }

  const fname = `AL_TABA_Monthly_Report_${MONTHS[mNum]}_${yStr}.pdf`;
  doc.save(fname);
  return { filename: fname, totalExpense: gt.totalExpense, gratuityMo: sumGratMo, balance: gt.balance };
}
