// Shared calibrated A4 Payslip PDF generator using the AL TABA royal-blue template
// Template native pixel dimensions: 724 x 1024 (exact A4 proportion 210mm x 297.01mm)
import { computeWorkerPayroll } from './payrollCalc.js';

const TPL_W = 724;
const TPL_H = 1024;
const P = 210 / TPL_W;
const IMG_H = TPL_H * P;

const MONTHS = [
  '', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

export function numToWords(n) {
  if (!n || n === 0) return 'AED Zero Only';
  const ones = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  function convert(num) {
    if (num < 20) return ones[num];
    if (num < 100) return tens[Math.floor(num / 10)] + (num % 10 ? ' ' + ones[num % 10] : '');
    if (num < 1000) return ones[Math.floor(num / 100)] + ' Hundred' + (num % 100 ? ' and ' + convert(num % 100) : '');
    if (num < 100000) return convert(Math.floor(num / 1000)) + ' Thousand' + (num % 1000 ? ' ' + convert(num % 1000) : '');
    if (num < 10000000) return convert(Math.floor(num / 100000)) + ' Lakh' + (num % 100000 ? ' ' + convert(num % 100000) : '');
    return convert(Math.floor(num / 10000000)) + ' Crore' + (num % 10000000 ? ' ' + convert(num % 10000000) : '');
  }
  const whole = Math.floor(Math.abs(n));
  const fils = Math.round((Math.abs(n) - whole) * 100);
  let result = 'AED ' + convert(whole);
  if (fils > 0) result += ' and ' + convert(fils) + ' Fils';
  return result + ' Only';
}

let _assetCachePromise = null;

async function fetchAsDataUrl(url) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Failed to fetch ${url}`);
  const blob = await resp.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function fetchFontBase64(url) {
  const resp = await fetch(url);
  if (!resp.ok) return null;
  const buf = await resp.arrayBuffer();
  return arrayBufferToBase64(buf);
}

export async function loadPayslipAssets() {
  if (!_assetCachePromise) {
    _assetCachePromise = Promise.all([
      fetchAsDataUrl('/payslip-template.png?v=2'),
      fetchFontBase64('/fonts/PlusJakartaSans-Medium.ttf').catch(() => null),
      fetchFontBase64('/fonts/PlusJakartaSans-SemiBold.ttf').catch(() => null),
      fetchFontBase64('/fonts/PlusJakartaSans-Bold.ttf').catch(() => null),
    ]).then(([tplImg, fMedium, fSemi, fBold]) => ({
      tplImg,
      fonts: fMedium && fSemi && fBold ? { fMedium, fSemi, fBold } : null,
    }));
  }
  return _assetCachePromise;
}

export function registerPayslipFonts(doc, fonts) {
  if (!fonts) return false;
  try {
    doc.addFileToVFS('PlusJakartaSans-Medium.ttf', fonts.fMedium);
    doc.addFont('PlusJakartaSans-Medium.ttf', 'Jakarta', 'normal');

    doc.addFileToVFS('PlusJakartaSans-Bold.ttf', fonts.fBold);
    doc.addFont('PlusJakartaSans-Bold.ttf', 'Jakarta', 'bold');

    doc.addFileToVFS('PlusJakartaSans-SemiBold.ttf', fonts.fSemi);
    doc.addFont('PlusJakartaSans-SemiBold.ttf', 'JakartaSemi', 'normal');
    return true;
  } catch {
    return false;
  }
}

export function drawPayslipPage(doc, assets, w, monthLabel, year, mp = 1, isFirst = true) {
  if (!isFirst) doc.addPage();
  const hasJakarta = registerPayslipFonts(doc, assets.fonts);

  const setFont = (weight = 'normal') => {
    if (!hasJakarta) {
      doc.setFont('helvetica', weight === 'bold' || weight === 'semibold' ? 'bold' : 'normal');
      return;
    }
    if (weight === 'semibold') doc.setFont('JakartaSemi', 'normal');
    else if (weight === 'bold') doc.setFont('Jakarta', 'bold');
    else doc.setFont('Jakarta', 'normal');
  };

  doc.addImage(assets.tplImg, 'PNG', 0, 0, 210, IMG_H);

  const dutyHrs = Number(w.totalDutyHours || 0);
  const otHrs = Number(w.totalOvertimeHours || 0);
  const dutyPay = Number(w.totalDailyWage || 0);
  const otPay = Number(w.totalOvertimeWage || 0);
  const isContract = w.worker_type === 'contract' || w.department === 'Ext. Manpower';
  const dutyRate = dutyHrs > 0 ? dutyPay / dutyHrs : Number(w.duty_rate_hr || 0);
  const otRate = otHrs > 0 ? otPay / otHrs : Number(w.ot_rate || 0);
  const absent = Number(w.absentDays || 0);
  const doj = w.doj ? String(w.doj).slice(0, 10) : '–';
  const desig = w.designation || w.department || '–';

  const payroll = computeWorkerPayroll(w, { year, month: mp === 1 ? monthLabel : null, mp });
  const basic = payroll.basic;
  const allowance = payroll.allowance;
  const lunchAllow = payroll.lunchAllow || 0;
  const addlAllow = payroll.addlAllow;
  const specialAllow = Math.round((lunchAllow + addlAllow) * 100) / 100;
  const totalEarnings = payroll.totalEarnings;
  const totalDeductions = payroll.deduction;
  const netSalary = payroll.netPay;

  const mName = mp === 1 ? (MONTHS[Number(monthLabel)] || String(monthLabel || '')) : String(monthLabel || '');
  const periodText = mName ? `${mName} ${year}` : String(year);

  const x = (px) => px * P;
  const y = (px) => px * P;

  const NAVY = [10, 34, 89];
  const ROYAL = [12, 68, 168];
  const SLATE_NAVY = [42, 66, 112];
  const WHITE = [255, 255, 255];

  // ── 1. Month Pill (empty right box: x = 588..696, y = 152..192) ──
  doc.setTextColor(...NAVY);
  setFont('bold');
  doc.setFontSize(9.2);
  doc.text(periodText, x(639), y(171.5), { align: 'center', baseline: 'middle', maxWidth: x(102) });
  if (w.pay_slip_no) {
    doc.setTextColor(...SLATE_NAVY);
    setFont('bold');
    doc.setFontSize(7.5);
    doc.text(`PAY SLIP NO: ${w.pay_slip_no}`, x(639), y(141), { align: 'center', baseline: 'middle' });
  }

  // ── 2. Employee Info Strip (y = 207..274; empty slot midpoint y = 252) ──
  // Employee Name (under "Employee Name" label left edge x = 111, divider at x = 280)
  setFont('bold');
  const rawName = String(w.name || '—');
  doc.setFontSize(10);
  const nameFontSize = doc.getTextWidth(rawName) > x(160) ? 8.4 : 10;
  doc.setFontSize(nameFontSize);
  doc.text(rawName, x(111), y(251.5), { baseline: 'middle', maxWidth: x(162) });

  // Designation (box x = 281..429 -> center = 355)
  doc.setTextColor(...NAVY);
  setFont('semibold');
  doc.setFontSize(9.2);
  doc.text(String(desig), x(355), y(251.5), { align: 'center', baseline: 'middle', maxWidth: x(138) });

  // DOJ (icon ends at x = 473, divider at x = 571 -> clean placement at x = 483, y = 250)
  doc.setTextColor(...NAVY);
  setFont('semibold');
  doc.setFontSize(9.2);
  doc.text(doj, x(483), y(250), { baseline: 'middle', maxWidth: x(84) });

  // Absent Days (icon ends at x = 612, right edge x = 700 -> centered at x = 656, y = 250)
  doc.setTextColor(...NAVY);
  setFont('bold');
  doc.setFontSize(11);
  doc.text(String(absent), x(656), y(250), { align: 'center', baseline: 'middle' });

  // ── 3. Table Columns (Details = 330.5, Rate = 488.5, Amount = 641.0) ──
  const cDet = x(330.5);
  const cRate = x(488.5);
  const cAmt = x(641.0);

  const drawRow = (rowY, det, rate, amt, boldAmt = true) => {
    doc.setTextColor(...SLATE_NAVY);
    setFont('semibold');
    doc.setFontSize(8.8);
    doc.text(det, cDet, rowY, { align: 'center', baseline: 'middle' });
    doc.text(rate, cRate, rowY, { align: 'center', baseline: 'middle' });

    doc.setTextColor(...(boldAmt ? NAVY : SLATE_NAVY));
    setFont(boldAmt ? 'bold' : 'semibold');
    doc.setFontSize(boldAmt ? 9.2 : 8.8);
    doc.text(amt, cAmt, rowY, { align: 'center', baseline: 'middle' });
  };

  // Row 1: Working Hours (y = 334..362 -> 348.5)
  drawRow(y(348.5), `${dutyHrs.toFixed(1)} hrs`, `${dutyRate.toFixed(2)} /hr`, dutyPay.toFixed(2));
  // Row 2: Overtime Hours (y = 362..391 -> 376.5)
  drawRow(y(376.5), `${otHrs.toFixed(1)} hrs`, `${otRate.toFixed(2)} /hr`, otPay.toFixed(2));
  // Row 3: Leave (y = 391..420 -> 405.5)
  drawRow(y(405.5), `${absent} days`, '–', '–', false);

  // Row 5: EARNINGS Basic (y = 448..476 -> 462.5)
  drawRow(y(462.5), isContract ? '–' : 'Monthly', isContract ? '–' : basic.toFixed(2), isContract ? '0.00' : basic.toFixed(2));
  // Row 6: EARNINGS Allowance (y = 476..503 -> 490.0)
  drawRow(y(490.0), isContract ? '–' : 'Monthly', isContract ? '–' : allowance.toFixed(2), isContract ? '0.00' : allowance.toFixed(2));
  // Row 7: EARNINGS Additional / Special (Lunch) Allowance (y = 503..531 -> 517.5)
  const spclLabel = lunchAllow > 0 && addlAllow > 0
    ? 'Lunch + Addl'
    : lunchAllow > 0
    ? 'Special / Lunch'
    : addlAllow > 0
    ? 'Monthly'
    : '–';
  drawRow(y(517.5), spclLabel, specialAllow > 0 ? specialAllow.toFixed(2) : '0.00', specialAllow.toFixed(2));

  // Row 8: EARNINGS Overtime ( ___ Hrs ) (y = 531..562 -> 546.5, paren gap center = 188)
  doc.setTextColor(...ROYAL);
  setFont('bold');
  doc.setFontSize(8.8);
  doc.text(`${otHrs.toFixed(1)}`, x(188), y(544.0), { align: 'center', baseline: 'middle' });
  drawRow(y(546.5), `${otHrs.toFixed(1)} hrs`, `${otRate.toFixed(2)} /hr`, otPay.toFixed(2));

  // Row 10: DEDUCTIONS Deduction (y = 591..623 -> 607.0)
  const dedLabel = totalDeductions > 0 && payroll.unpaidAbsentDays > 0
    ? `${payroll.unpaidAbsentDays} unpaid ${payroll.unpaidAbsentDays === 1 ? 'day' : 'days'}`
    : '–';
  drawRow(y(607.0), dedLabel, '–', totalDeductions.toFixed(2), totalDeductions > 0);

  // ── 4. Summary Bar (y = 648..717; value row midpoint y = 696.5) ──
  const rSum = y(696.5);
  doc.setTextColor(...NAVY);
  setFont('bold');
  doc.setFontSize(10.5);
  doc.text(`AED ${totalEarnings.toFixed(2)}`, x(150), rSum, { align: 'center', baseline: 'middle' });
  doc.text(`AED ${totalDeductions.toFixed(2)}`, x(372), rSum, { align: 'center', baseline: 'middle' });

  // Net Salary sits inside deep royal-blue corner panel -> crisp PURE WHITE BOLD
  doc.setTextColor(...WHITE);
  setFont('bold');
  doc.setFontSize(12);
  doc.text(`AED ${netSalary.toFixed(2)}`, x(604), rSum, { align: 'center', baseline: 'middle' });

  // ── 5. Amount in Words (pill y = 736..772 -> center 754.0, label ends at x = 203) ──
  const wordsText = numToWords(netSalary);
  doc.setTextColor(...NAVY);
  setFont('bold');
  let wordsFontSize = 10.5;
  doc.setFontSize(wordsFontSize);
  while (doc.getTextWidth(wordsText) > x(470) && wordsFontSize > 8.5) {
    wordsFontSize -= 0.4;
    doc.setFontSize(wordsFontSize);
  }
  doc.text(wordsText, x(218), y(754.5), { maxWidth: x(474), baseline: 'middle' });

  // ── 6. Payment Information Bar (y = 785..843; value row midpoint y = 824.5) ──
  const rPay = y(824.5);
  doc.setTextColor(...NAVY);
  setFont('bold');
  doc.setFontSize(9.5);
  doc.text(w.paid_in ? String(w.paid_in) : 'Cash / WPS', x(103), rPay, { baseline: 'middle', maxWidth: x(150) });
  setFont('semibold');
  doc.text(w.wps_provider ? String(w.wps_provider) : '–', x(322), rPay, { baseline: 'middle', maxWidth: x(150) });
  doc.text(w.reference_no ? String(w.reference_no) : (w.pay_slip_no ? `PS-${w.pay_slip_no}` : '–'), x(551), rPay, { baseline: 'middle', maxWidth: x(135) });
}
