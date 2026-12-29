// Shared calibrated A4 Payslip PDF generator using the AL TABA royal-blue template
// Template native pixel dimensions: 724 x 1024 (exact A4 proportion 210mm x 297.01mm)
import { resolvePayslipValues } from './payrollCalc.js';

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
      fetchAsDataUrl('/payslip-template-v5.jpg?v=5'),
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

  doc.addImage(assets.tplImg, 'JPEG', 0, 0, 210, IMG_H);

  const pv = resolvePayslipValues(w, { year, month: mp === 1 ? monthLabel : null, mp });
  const isContract = pv.isContract;
  const dutyHrs = pv.dutyHrs;
  const otHrs = pv.otHrs;
  const dutyPay = pv.dutyPay;
  const otPay = pv.otPay;
  const dutyRate = pv.dutyRate;
  const otRate = pv.otRate;
  const absent = pv.absentDays;
  const leaveDays = pv.leaveDays;
  const doj = pv.doj;
  const desig = pv.designation;

  const basic = pv.basic;
  const allowance = pv.allowance;
  const specialAllow = pv.specialAllow;
  const totalEarnings = pv.totalEarnings;
  const deduction = pv.deduction;
  const housingExpense = pv.housingExpense;
  const totalDeductions = pv.totalDeductions;
  const netSalary = pv.netPay;

  const mName = mp === 1 ? (MONTHS[Number(monthLabel)] || String(monthLabel || '')) : String(monthLabel || '');
  const periodText = mName ? `${mName} ${year}` : String(year);

  const x = (px) => px * P;
  const y = (px) => px * P;

  const NAVY = [6, 22, 64];
  const ROYAL = [10, 62, 162];
  const SLATE_NAVY = [18, 42, 92];
  const WHITE = [255, 255, 255];

  // ── 1. Month Pill (empty right box: x = 592..696, y = 152..193) ──
  doc.setTextColor(...NAVY);
  setFont('bold');
  doc.setFontSize(10.8);
  const mText = String(periodText);
  if (doc.getTextWidth(mText) > x(98)) doc.setFontSize(9.5);
  doc.text(mText, x(644), y(172.5), { align: 'center', baseline: 'middle', maxWidth: x(102) });
  if (pv.paySlipNo) {
    doc.setTextColor(...NAVY);
    setFont('bold');
    doc.setFontSize(9.0);
    doc.text(`PAY SLIP NO: ${pv.paySlipNo}`, x(644), y(141), { align: 'center', baseline: 'middle' });
  }

  // ── 2. Employee Info Strip (y = 207..274; label ends y = 234 -> empty slot midpoint y = 254) ──
  doc.setTextColor(...NAVY);
  setFont('bold');
  const rawName = String(pv.name || '—');
  let nameFontSize = 12.2;
  doc.setFontSize(nameFontSize);
  while (doc.getTextWidth(rawName) > x(166) && nameFontSize > 9.8) {
    nameFontSize -= 0.4;
    doc.setFontSize(nameFontSize);
  }
  const nameLines = doc.splitTextToSize(rawName, x(168));
  const nameY = nameLines.length > 1 ? y(248) : y(255);
  doc.text(nameLines.slice(0, 2), x(109), nameY, { baseline: 'middle', lineHeightFactor: 1.08 });

  doc.setTextColor(...NAVY);
  setFont('bold');
  const rawDesig = String(desig || '–');
  let desigFontSize = 10.8;
  doc.setFontSize(desigFontSize);
  while (doc.getTextWidth(rawDesig) > x(138) && desigFontSize > 9.0) {
    desigFontSize -= 0.4;
    doc.setFontSize(desigFontSize);
  }
  const desigLines = doc.splitTextToSize(rawDesig, x(140));
  const desigY = desigLines.length > 1 ? y(248) : y(255);
  doc.text(desigLines.slice(0, 2), x(355), desigY, { align: 'center', baseline: 'middle', lineHeightFactor: 1.08 });

  doc.setTextColor(...NAVY);
  setFont('bold');
  doc.setFontSize(10.0);
  doc.text(String(doj || '–'), x(482), y(254.5), { baseline: 'middle', maxWidth: x(88) });

  doc.setTextColor(...NAVY);
  setFont('bold');
  doc.setFontSize(13.0);
  doc.text(String(absent), x(656), y(254), { align: 'center', baseline: 'middle' });

  // ── 3. Table Columns (Details = 330.5, Rate = 488.5, Amount = 641.0) ──
  const cDet = x(330.5);
  const cRate = x(488.5);
  const cAmt = x(641.0);

  const drawRow = (rowY, det, rate, amt, boldAmt = true) => {
    doc.setTextColor(...SLATE_NAVY);
    setFont('bold');
    doc.setFontSize(9.5);
    if (det) doc.text(det, cDet, rowY, { align: 'center', baseline: 'middle' });
    if (rate) doc.text(rate, cRate, rowY, { align: 'center', baseline: 'middle' });

    doc.setTextColor(...(boldAmt ? NAVY : SLATE_NAVY));
    setFont('bold');
    doc.setFontSize(boldAmt ? 10.2 : 9.6);
    if (amt) doc.text(amt, cAmt, rowY, { align: 'center', baseline: 'middle' });
  };

  // Row 1: Working Hours (y = 335..362 -> 348.5)
  drawRow(y(348.5), `${dutyHrs.toFixed(1)} hrs`, `${dutyRate.toFixed(2)} /hr`, dutyPay.toFixed(2));
  // Row 2: Overtime Hours (y = 362..391 -> 376.5)
  drawRow(y(376.5), `${otHrs.toFixed(1)} hrs`, `${otRate.toFixed(2)} /hr`, otPay.toFixed(2));
  // Row 3: Leave (y = 391..419 -> 405.5)
  drawRow(y(405.5), `${leaveDays} ${leaveDays === 1 ? 'day' : 'days'}`, '–', '–', false);

  // Row 5: EARNINGS Basic (y = 447..475 -> 461.5)
  drawRow(y(461.5), isContract && basic === 0 ? '–' : 'Monthly', isContract && basic === 0 ? '–' : basic.toFixed(2), basic.toFixed(2));
  // Row 6: EARNINGS Allowance (y = 475..503 -> 489.5)
  drawRow(y(489.5), isContract && allowance === 0 ? '–' : 'Monthly', isContract && allowance === 0 ? '–' : allowance.toFixed(2), allowance.toFixed(2));
  // Row 7: EARNINGS Additional / Special (Lunch) Allowance (y = 503..531 -> 517.5)
  drawRow(y(517.5), pv.specialAllowLabel, specialAllow > 0 ? specialAllow.toFixed(2) : '0.00', specialAllow.toFixed(2));

  // Row 8: EARNINGS Overtime ( ___ Hrs ) (y = 531..562 -> 546.5, paren gap center = 188)
  doc.setTextColor(...ROYAL);
  setFont('bold');
  doc.setFontSize(8.8);
  doc.text(`${otHrs.toFixed(1)}`, x(188), y(544.0), { align: 'center', baseline: 'middle' });
  drawRow(y(546.5), `${otHrs.toFixed(1)} hrs`, `${otRate.toFixed(2)} /hr`, otPay.toFixed(2));

  // Row 9-10: HOUSING section header (y = 562..591) + Housing Expense (y = 591..619 -> 605.0) — blank when 0/empty
  if (housingExpense > 0) {
    drawRow(y(605.0), 'Monthly', '–', housingExpense.toFixed(2), true);
  }

  // Row 11-12: DEDUCTIONS section header (y = 619..648) + Deduction (y = 648..677 -> 662.5)
  const dedLabel = deduction > 0 && pv.unpaidAbsentDays > 0
    ? `${pv.unpaidAbsentDays} unpaid ${pv.unpaidAbsentDays === 1 ? 'day' : 'days'}`
    : '–';
  drawRow(y(662.5), dedLabel, '–', deduction.toFixed(2), deduction > 0);

  // ── 4. Summary Bar (v5 template: box y = 700..765; labels end y = 728 -> value midpoint y = 745.0) ──
  const rSum = y(745.5);
  doc.setTextColor(...NAVY);
  setFont('bold');
  doc.setFontSize(11.4);
  doc.text(`AED ${totalEarnings.toFixed(2)}`, x(150), rSum, { align: 'center', baseline: 'middle' });
  doc.text(`AED ${totalDeductions.toFixed(2)}`, x(372), rSum, { align: 'center', baseline: 'middle' });

  // Net Salary sits inside deep royal-blue corner panel -> crisp PURE WHITE BOLD
  doc.setTextColor(...WHITE);
  setFont('bold');
  doc.setFontSize(13.2);
  doc.text(`AED ${netSalary.toFixed(2)}`, x(604), rSum, { align: 'center', baseline: 'middle' });

  // ── 5. Amount in Words (v5 template: pill y = 781..817 -> center 799.0, label ends at x = 210) ──
  const wordsText = numToWords(netSalary);
  doc.setTextColor(...NAVY);
  setFont('bold');
  let wordsFontSize = 11.0;
  doc.setFontSize(wordsFontSize);
  while (doc.getTextWidth(wordsText) > x(468) && wordsFontSize > 8.8) {
    wordsFontSize -= 0.4;
    doc.setFontSize(wordsFontSize);
  }
  doc.text(wordsText, x(220), y(799.0), { maxWidth: x(472), baseline: 'middle' });

  // ── 6. Payment Information Bar (v5 template: labels end y = 851, bottom border y = 889 -> value midpoint y = 869.5) ──
  const rPay = y(869.5);
  doc.setTextColor(...NAVY);
  setFont('bold');
  doc.setFontSize(10.4);
  doc.text(pv.paidIn, x(103), rPay, { baseline: 'middle', maxWidth: x(142) });
  doc.setFontSize(9.4);
  const wpsLabel = pv.wpsProvider === '–' ? 'AL ANSARI EXCHANGE' : pv.wpsProvider;
  doc.text(wpsLabel, x(319), rPay, { baseline: 'middle', maxWidth: x(136) });
  doc.setFontSize(10.4);
  doc.text(pv.referenceNo, x(551), rPay, { baseline: 'middle', maxWidth: x(135) });
}
