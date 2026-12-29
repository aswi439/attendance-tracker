import { api, todayStr } from '../api.js';
import {
  computeWorkerGratuity,
  computeWorkerOverhead,
  getDaysInYearMonth,
  getMonthEndDateIso,
  resolvePayslipValues,
} from './payrollCalc.js';

const MONTHS = [
  '', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const C = {
  deepNavy: [6, 20, 54],
  navy: [11, 37, 105],
  blue: [0, 98, 214],
  cyan: [14, 165, 233],
  skyLight: [239, 246, 255],
  skyBorder: [191, 219, 254],
  slate900: [15, 23, 42],
  slate700: [51, 65, 85],
  slate500: [100, 116, 139],
  slate400: [148, 163, 184],
  slate200: [226, 232, 240],
  slate100: [241, 245, 249],
  bgPage: [246, 249, 254],
  white: [255, 255, 255],
  emerald: [16, 185, 129],
  emeraldDark: [4, 120, 87],
  emeraldBg: [236, 253, 245],
  amber: [245, 158, 11],
  amberDark: [180, 83, 9],
  amberBg: [255, 251, 235],
  red: [239, 68, 68],
  redDark: [185, 28, 28],
  redBg: [254, 242, 242],
  violet: [124, 58, 237],
  violetLight: [139, 92, 246],
};

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function fmtMoney(n, dec = 2) {
  return (Number(n) || 0).toLocaleString('en-US', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });
}

function fmtShortMoney(n) {
  const v = Number(n) || 0;
  const abs = Math.abs(v);
  const sgn = v < 0 ? '-' : '';
  if (abs >= 1e6) return `${sgn}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sgn}${(abs / 1e3).toFixed(1)}k`;
  return `${sgn}${Math.round(abs)}`;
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

async function loadLogoDataUrl() {
  try {
    const res = await fetch('/client-logo.png');
    if (!res.ok) return null;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = reject;
        i.src = url;
      });
      const size = 200;
      const { canvas, ctx } = makeCanvas(size, size);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, 0, 0, size, size);
      return canvas.toDataURL('image/jpeg', 0.9);
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

function makeCanvas(wPx, hPx) {
  const canvas = document.createElement('canvas');
  canvas.width = wPx;
  canvas.height = hPx;
  return { canvas, ctx: canvas.getContext('2d') };
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

/** Smooth wave-ribbon deep navy hero artwork matching the website's live background */
function shortPersonName(full) {
  const parts = String(full || '').trim().split(/\s+/);
  if (parts.length <= 1) return parts[0] || '';
  return `${parts[0]} ${parts[1][0]}.`;
}

function renderHeroBannerBg(wPx = 1400, hPx = 180) {
  const { canvas, ctx } = makeCanvas(wPx, hPx);
  const bg = ctx.createLinearGradient(0, 0, wPx, hPx);
  bg.addColorStop(0, '#040F2D');
  bg.addColorStop(0.55, '#092466');
  bg.addColorStop(1, '#0B3A8C');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, wPx, hPx);

  // Soft ambient radial glows
  const g1 = ctx.createRadialGradient(wPx * 0.78, hPx * 0.15, 20, wPx * 0.78, hPx * 0.15, 420);
  g1.addColorStop(0, 'rgba(56, 189, 248, 0.36)');
  g1.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, wPx, hPx);

  const g2 = ctx.createRadialGradient(wPx * 0.18, hPx * 0.9, 10, wPx * 0.18, hPx * 0.9, 360);
  g2.addColorStop(0, 'rgba(37, 99, 235, 0.32)');
  g2.addColorStop(1, 'rgba(37, 99, 235, 0)');
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, wPx, hPx);

  // Translucent luminous ribbons sweeping diagonally
  const drawRibbon = (y0, amp, thick, c1, c2, phase = 0) => {
    const grad = ctx.createLinearGradient(wPx * 0.25, 0, wPx, hPx);
    grad.addColorStop(0, c1);
    grad.addColorStop(1, c2);
    ctx.beginPath();
    for (let x = 0; x <= wPx; x += 24) {
      const y = y0 + Math.sin((x / wPx) * Math.PI * 1.9 + phase) * amp;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let x = wPx; x >= 0; x -= 24) {
      const y = y0 + thick + Math.sin((x / wPx) * Math.PI * 1.9 + phase + 0.35) * (amp * 0.85);
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
  };

  drawRibbon(hPx * 0.56, 46, 52, 'rgba(14, 165, 233, 0.0)', 'rgba(56, 189, 248, 0.22)', 0.4);
  drawRibbon(hPx * 0.32, 38, 34, 'rgba(59, 130, 246, 0.0)', 'rgba(125, 211, 252, 0.16)', 1.5);
  drawRibbon(hPx * 0.72, 26, 22, 'rgba(255, 255, 255, 0.0)', 'rgba(224, 242, 254, 0.12)', 2.4);

  // Subtle cyan bottom edge highlight
  const bar = ctx.createLinearGradient(0, 0, wPx, 0);
  bar.addColorStop(0, '#0284C7');
  bar.addColorStop(0.5, '#38BDF8');
  bar.addColorStop(1, '#10B981');
  ctx.fillStyle = bar;
  ctx.fillRect(0, hPx - 8, wPx, 8);

  return canvas.toDataURL('image/jpeg', 0.88);
}

/** High-DPI Donut chart with crisp center metric and clean right/bottom legend */
function renderDonutCanvas({ segments, centerTop, centerMain, centerSub, width = 760, height = 456 }) {
  const { canvas, ctx } = makeCanvas(width, height);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  const cx = width * 0.27;
  const cy = height * 0.52;
  const radius = Math.min(width * 0.21, height * 0.36);
  const stroke = radius * 0.32;
  const total = segments.reduce((s, x) => s + Math.max(0, Number(x.value) || 0), 0);

  // Track ring
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = stroke;
  ctx.stroke();

  if (total > 0) {
    let angle = -Math.PI / 2;
    const activeCount = segments.filter((s) => (Number(s.value) || 0) > 0).length;
    segments.forEach((seg) => {
      const val = Math.max(0, Number(seg.value) || 0);
      if (val <= 0) return;
      const sweep = (val / total) * (Math.PI * 2);
      // Guard tiny slices (< 1%) so start never passes end and wraps the circle backward
      const pad = activeCount > 1 && sweep > 0.08 ? 0.025 : 0;
      const a0 = angle + pad / 2;
      const a1 = angle + sweep - pad / 2;
      if (a1 > a0) {
        ctx.beginPath();
        ctx.arc(cx, cy, radius, a0, a1);
        ctx.strokeStyle = seg.color;
        ctx.lineWidth = stroke;
        ctx.lineCap = 'butt';
        ctx.stroke();
      }
      angle += sweep;
    });
  }

  // Center text
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#64748B';
  ctx.font = '700 15px Inter, Helvetica, Arial, sans-serif';
  ctx.fillText(centerTop, cx, cy - 25);
  ctx.fillStyle = '#0F172A';
  ctx.font = '800 28px Inter, Helvetica, Arial, sans-serif';
  ctx.fillText(centerMain, cx, cy + 4);
  if (centerSub) {
    ctx.fillStyle = '#64748B';
    ctx.font = '600 14px Inter, Helvetica, Arial, sans-serif';
    ctx.fillText(centerSub, cx, cy + 30);
  }

  // Legend on right
  const lx = width * 0.53;
  const maxW = width - lx - 18;
  const rowH = Math.min(50, (height - 54) / Math.max(1, segments.length));
  const startY = cy - ((segments.length - 1) * rowH) / 2;

  ctx.textAlign = 'left';
  segments.forEach((seg, i) => {
    const y = startY + i * rowH;
    const pct = total > 0 ? ((Math.max(0, seg.value) / total) * 100).toFixed(1) : '0.0';
    roundRectPath(ctx, lx, y - 9, 17, 17, 5);
    ctx.fillStyle = seg.color;
    ctx.fill();

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 17px Inter, Helvetica, Arial, sans-serif';
    ctx.fillText(seg.label, lx + 26, y - 8, maxW - 26);

    ctx.fillStyle = '#475569';
    ctx.font = '600 15px Inter, Helvetica, Arial, sans-serif';
    const vText = seg.display || String(seg.value);
    ctx.fillText(`${vText}  (${pct}%)`, lx + 26, y + 12, maxW - 26);
  });

  return canvas.toDataURL('image/jpeg', 0.9);
}

/** High-DPI Stacked Daily Duty vs Overtime Bar Chart */
function renderDailyHoursCanvas({ days, width = 2400, height = 560 }) {
  const { canvas, ctx } = makeCanvas(width, height);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  const pad = { l: 96, r: 40, t: 62, b: 68 };
  const plotW = width - pad.l - pad.r;
  const plotH = height - pad.t - pad.b;

  // Legend top right
  const legItems = [
    { label: 'Regular Duty Hours', color: '#0284C7' },
    { label: 'Overtime Hours', color: '#F59E0B' },
  ];
  let lx = width - pad.r - 510;
  legItems.forEach((it) => {
    roundRectPath(ctx, lx, 20, 22, 16, 5);
    ctx.fillStyle = it.color;
    ctx.fill();
    ctx.fillStyle = '#334155';
    ctx.font = '700 21px Inter, Helvetica, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(it.label, lx + 32, 28);
    lx += 265;
  });

  const maxTot = Math.max(10, ...days.map((d) => (d.duty || 0) + (d.ot || 0)));
  const niceStep = Math.ceil(maxTot / 4 / 10) * 10 || 10;
  const yMax = niceStep * 4;

  // Gridlines + Y labels
  ctx.font = '600 19px Inter, Helvetica, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const val = i * niceStep;
    const y = pad.t + plotH - (val / yMax) * plotH;
    ctx.strokeStyle = i === 0 ? '#94A3B8' : '#E2E8F0';
    ctx.lineWidth = i === 0 ? 2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(width - pad.r, y);
    ctx.stroke();
    ctx.fillStyle = '#64748B';
    ctx.fillText(`${val}h`, pad.l - 14, y);
  }

  const slotW = plotW / Math.max(1, days.length);
  const barW = Math.min(46, Math.max(16, slotW * 0.62));

  days.forEach((d, idx) => {
    const bx = pad.l + idx * slotW + (slotW - barW) / 2;
    const duty = Math.max(0, d.duty || 0);
    const ot = Math.max(0, d.ot || 0);
    const dutyH = (duty / yMax) * plotH;
    const otH = (ot / yMax) * plotH;
    const baseY = pad.t + plotH;

    if (dutyH > 0) {
      const grad = ctx.createLinearGradient(0, baseY - dutyH, 0, baseY);
      grad.addColorStop(0, '#0EA5E9');
      grad.addColorStop(1, '#0369A1');
      ctx.fillStyle = grad;
      if (otH <= 0) {
        roundRectPath(ctx, bx, baseY - dutyH, barW, dutyH, 6);
        ctx.fill();
      } else {
        ctx.fillRect(bx, baseY - dutyH, barW, dutyH);
      }
    }
    if (otH > 0) {
      const og = ctx.createLinearGradient(0, baseY - dutyH - otH, 0, baseY - dutyH);
      og.addColorStop(0, '#FBBF24');
      og.addColorStop(1, '#D97706');
      ctx.fillStyle = og;
      roundRectPath(ctx, bx, baseY - dutyH - otH, barW, otH + 1, 6);
      ctx.fill();
    }

    // Total peak label for highest days or sparse bars
    const tot = duty + ot;
    if (tot > 0 && (tot === maxTot || (days.length <= 16 && idx % 1 === 0) || idx % 3 === 0)) {
      ctx.fillStyle = tot === maxTot ? '#0B2569' : '#64748B';
      ctx.font = `${tot === maxTot ? 800 : 600} 16px Inter, Helvetica, Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${Math.round(tot)}`, bx + barW / 2, baseY - dutyH - otH - 5);
    }

    // X label
    ctx.fillStyle = d.isWeekend ? '#D97706' : '#475569';
    ctx.font = `${d.isWeekend ? 700 : 600} 18px Inter, Helvetica, Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(String(d.dayNum), bx + barW / 2, baseY + 12);
    if (d.dow) {
      ctx.fillStyle = d.isWeekend ? '#F59E0B' : '#94A3B8';
      ctx.font = '600 13px Inter, Helvetica, Arial, sans-serif';
      ctx.fillText(d.dow, bx + barW / 2, baseY + 34);
    }
  });

  return canvas.toDataURL('image/jpeg', 0.88);
}

/** High-DPI Horizontal Bar Chart for Top OT Workers or Departments */
function renderHorizontalBarsCanvas({ items, valueFormatter, barColorA, barColorB, width = 1140, height = 640, emptyMsg = 'No data recorded for this period' }) {
  const { canvas, ctx } = makeCanvas(width, height);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  if (!items.length) {
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 24px Inter, Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emptyMsg, width / 2, height / 2);
    return canvas.toDataURL('image/jpeg', 0.88);
  }

  const labelW = 360;
  const valW = 210;
  const padL = 24;
  const padR = 24;
  const padT = 26;
  const padB = 22;
  const trackW = width - padL - labelW - valW - padR;
  const rowH = Math.min(72, (height - padT - padB) / items.length);
  const barH = Math.min(34, rowH * 0.56);
  const maxVal = Math.max(1, ...items.map((x) => Math.max(0, x.value || 0)));

  items.forEach((it, idx) => {
    const cy = padT + idx * rowH + rowH / 2;

    // Name (truncated cleanly)
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 21px Inter, Helvetica, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const mainLbl = it.label.length > 26 ? `${it.label.slice(0, 25)}…` : it.label;
    ctx.fillText(mainLbl, padL, it.sub ? cy - 11 : cy);
    if (it.sub) {
      ctx.fillStyle = '#64748B';
      ctx.font = '600 16px Inter, Helvetica, Arial, sans-serif';
      ctx.fillText(it.sub, padL, cy + 13);
    }

    // Track
    const bx = padL + labelW;
    const by = cy - barH / 2;
    roundRectPath(ctx, bx, by, trackW, barH, barH / 2);
    ctx.fillStyle = '#F1F5F9';
    ctx.fill();

    // Fill
    const wFill = Math.max(10, (Math.max(0, it.value) / maxVal) * trackW);
    const grad = ctx.createLinearGradient(bx, 0, bx + wFill, 0);
    grad.addColorStop(0, barColorA);
    grad.addColorStop(1, barColorB);
    roundRectPath(ctx, bx, by, wFill, barH, barH / 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // Right value
    ctx.fillStyle = '#0F172A';
    ctx.font = '800 20px Inter, Helvetica, Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(valueFormatter(it), width - padR, cy);
  });

  return canvas.toDataURL('image/jpeg', 0.88);
}

/** High-DPI Grouped Monthly Turnover Bar Chart (handles negative Balance below AED 0) */
function renderTurnoverCanvas({ groups, width = 2360, height = 650 }) {
  const { canvas, ctx } = makeCanvas(width, height);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  const pad = { l: 130, r: 46, t: 82, b: 84 };
  const plotW = width - pad.l - pad.r;
  const plotH = height - pad.t - pad.b;

  // Legend top center
  const legend = [
    ['Invoice Amount', '#0EA5E9'],
    ['Total Expense', '#7C3AED'],
    ['Balance (Profit)', '#10B981'],
    ['Balance (Loss)', '#EF4444'],
  ];
  let lx = width / 2 - 470;
  legend.forEach(([lbl, col]) => {
    roundRectPath(ctx, lx, 22, 24, 18, 5);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.fillStyle = '#334155';
    ctx.font = '700 21px Inter, Helvetica, Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(lbl, lx + 34, 31);
    lx += lbl.length * 11 + 88;
  });

  const allVals = [0];
  groups.forEach((g) => allVals.push(g.invoiceAmount, g.totalExpense, g.balance));
  const rawMax = Math.max(1000, ...allVals);
  const rawMin = Math.min(0, ...allVals);
  const span = rawMax - rawMin || 1000;
  const yMax = rawMax + span * 0.14;
  const yMin = rawMin < 0 ? rawMin - span * 0.14 : 0;
  const yToPx = (v) => pad.t + ((yMax - v) / (yMax - yMin)) * plotH;
  const y0 = yToPx(0);

  // Horizontal gridlines
  const steps = 5;
  ctx.font = '600 19px Inter, Helvetica, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= steps; i++) {
    const val = yMin + ((yMax - yMin) * i) / steps;
    const py = yToPx(val);
    ctx.strokeStyle = Math.abs(val) < (yMax - yMin) * 0.01 ? '#475569' : '#E2E8F0';
    ctx.lineWidth = Math.abs(val) < (yMax - yMin) * 0.01 ? 2.4 : 1.2;
    ctx.beginPath();
    ctx.moveTo(pad.l, py);
    ctx.lineTo(width - pad.r, py);
    ctx.stroke();
    ctx.fillStyle = '#64748B';
    ctx.fillText(`AED ${fmtShortMoney(val)}`, pad.l - 14, py);
  }
  // Zero line explicit
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(pad.l, y0);
  ctx.lineTo(width - pad.r, y0);
  ctx.stroke();

  const groupW = plotW / Math.max(1, groups.length);
  const barW = Math.min(115, Math.max(24, groupW * 0.21));
  const gap = barW * 0.22;

  groups.forEach((g, idx) => {
    const cx = pad.l + idx * groupW + groupW / 2;
    const totalW = barW * 3 + gap * 2;
    const xStart = cx - totalW / 2;

    const bars = [
      { v: g.invoiceAmount, c1: '#38BDF8', c2: '#0284C7' },
      { v: g.totalExpense, c1: '#A78BFA', c2: '#6D28D9' },
      {
        v: g.balance,
        c1: g.balance >= 0 ? '#34D399' : '#F87171',
        c2: g.balance >= 0 ? '#059669' : '#DC2626',
      },
    ];
    bars.forEach((b, bi) => {
      const bx = xStart + bi * (barW + gap);
      const yv = yToPx(b.v);
      const top = Math.min(y0, yv);
      const h = Math.max(4, Math.abs(yv - y0));
      const grad = ctx.createLinearGradient(0, top, 0, top + h);
      grad.addColorStop(0, b.c1);
      grad.addColorStop(1, b.c2);
      ctx.fillStyle = grad;
      roundRectPath(ctx, bx, top, barW, h, 8);
      ctx.fill();

      // Value label
      ctx.fillStyle = bi === 2 ? (b.v >= 0 ? '#047857' : '#B91C1C') : '#0F172A';
      ctx.font = '800 18px Inter, Helvetica, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = b.v >= 0 ? 'bottom' : 'top';
      ctx.fillText(fmtShortMoney(b.v), bx + barW / 2, b.v >= 0 ? top - 8 : top + h + 8);
    });

    // Site label
    ctx.fillStyle = g.site === 'Grand Total' ? '#0B2569' : '#1E293B';
    ctx.font = `${g.site === 'Grand Total' ? 800 : 700} 21px Inter, Helvetica, Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const lbl = g.site.length > 26 ? `${g.site.slice(0, 25)}…` : g.site;
    ctx.fillText(lbl, cx, pad.t + plotH + 18);
    if (g.invoiceAmount > 0) {
      ctx.fillStyle = g.profitPct >= 0 ? '#047857' : '#B91C1C';
      ctx.font = '700 17px Inter, Helvetica, Arial, sans-serif';
      ctx.fillText(`Profit ${g.profitPct.toFixed(1)}%`, cx, pad.t + plotH + 46);
    }
  });

  return canvas.toDataURL('image/jpeg', 0.88);
}

/**
 * Generates a flagship 5-page Landscape A4 Executive Monthly PDF Report matching
 * AL TABA's visual brand: cover KPI dashboard + donut charts, daily/OT/department
 * visual analytics, attendance summary table, payroll + UAE gratuity table, and
 * P&L (AUTO report) statement + turnover chart + overhead audit.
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
  const dim = getDaysInYearMonth(Number(yStr), mNum);
  const periodTitle = `${MONTHS[mNum]} ${yStr}`;
  const today = todayStr();

  const [ovRes, attRes, anRes, poRes, logoUrl, [{ default: jsPDF }, { default: autoTable }]] = await Promise.all([
    api.overview(yStr, mStr, today),
    api.attendanceDetails(start, end, today),
    api.analytics(start, end, today),
    api.getPayslipOverrides(yStr, mStr).catch(() => ({ overrides: {} })),
    loadLogoDataUrl(),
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

  // ── Aggregate Attendance Metrics ──
  let totPresent = 0, totOnTime = 0, totLate = 0, totAbsent = 0, totNoWork = 0, totUnmarked = 0;
  let totMl = 0, totAnnual = 0, totOtherLeaves = 0, totAttDutyH = 0, totAttOtH = 0;
  let worstAttWorker = null;

  const attRows = attWorkers.map((w, idx) => {
    const s = w.summary || {};
    const lv = w.leaves || {};
    const oth = (lv.emergency || 0) + (lv.work_related || 0) + (lv.casual || 0) + (lv.unpaid || 0) + (lv.unspecified || 0);
    totPresent += s.present || 0;
    totOnTime += s.onTime || 0;
    totLate += s.late || 0;
    totAbsent += s.absent || 0;
    totNoWork += s.noWork || 0;
    totUnmarked += s.unmarked || 0;
    totMl += lv.ml || 0;
    totAnnual += lv.annual || 0;
    totOtherLeaves += oth;
    totAttDutyH += Number(s.totalDutyHours) || 0;
    totAttOtH += Number(s.totalOvertimeHours) || 0;
    if ((s.absent || 0) > (worstAttWorker?.absent || 0)) {
      worstAttWorker = { name: w.name, absent: s.absent || 0, annual: lv.annual || 0 };
    }
    return {
      raw: [
        idx + 1,
        `${w.name}\n${w.id} · ${w.department || 'General'}`,
        w.worker_type === 'contract' ? 'CONTRACT' : 'COMPANY',
        w.primarySite || '–',
        s.present || 0,
        s.onTime || 0,
        s.late || 0,
        s.absent || 0,
        s.noWork || 0,
        s.unmarked || 0,
        lv.ml || 0,
        lv.annual || 0,
        oth,
        `${(s.totalDutyHours || 0).toFixed(1)}h`,
        `${(s.totalOvertimeHours || 0).toFixed(1)}h`,
        s.attendancePct != null ? `${Number(s.attendancePct).toFixed(1)}%` : '–',
      ],
      pctNum: s.attendancePct != null ? Number(s.attendancePct) : null,
      isContract: w.worker_type === 'contract',
    };
  });
  totAttDutyH = round2(totAttDutyH);
  totAttOtH = round2(totAttOtH);
  const overallAttPct = totPresent + totAbsent > 0 ? round2((totPresent / (totPresent + totAbsent)) * 100) : 0;
  const companyCount = ovWorkers.filter((w) => w.worker_type !== 'contract').length;
  const contractCount = ovWorkers.filter((w) => w.worker_type === 'contract').length;

  // ── Aggregate Payroll + UAE Gratuity Metrics ──
  let sumBase = 0, sumAllow = 0, sumLunchMonthly = 0, sumDailyLunch = 0, sumOtPay = 0;
  let sumDed = 0, sumHousing = 0, sumAae = 0, sumNet = 0, sumGratMo = 0, sumGratTotal = 0;
  let sumPayDutyH = 0, sumPayOtH = 0, sumOverheadBase = 0, eligibleGratCount = 0;
  const otRanking = [];
  const deptMap = {};

  const salRows = ovWorkers.map((w, idx) => {
    const pv = resolvePayslipValues(w, {
      year: yStr,
      month: mStr,
      mp: 1,
      override: overrides[w.id] || w.payslipOverride || null,
    });
    const grat = computeWorkerGratuity(w, end);
    if (grat.monthlyAccrual > 0) eligibleGratCount++;
    const totalHrs = (w.totalDutyHours || 0) + (w.totalOvertimeHours || 0);
    const { overheadTotal } = computeWorkerOverhead(w, { mp: 1, totalHrs });
    const housingExp = getEffectiveHousing(w, 1);

    sumBase += pv.basePay;
    sumAllow += pv.allowancesTotal;
    sumLunchMonthly += pv.lunchAllow;
    sumDailyLunch += Number(w.totalLunchAllow || 0);
    sumOtPay += pv.otPay;
    sumDed += pv.deduction;
    sumHousing += housingExp;
    sumAae += pv.luluCharge;
    sumNet += pv.netPay;
    sumGratMo += grat.monthlyAccrual;
    sumGratTotal += grat.totalGratuity;
    sumPayDutyH += pv.dutyHrs || 0;
    sumPayOtH += pv.otHrs || 0;
    sumOverheadBase += overheadTotal;

    if ((pv.otHrs || 0) > 0) {
      otRanking.push({
        label: pv.name,
        sub: `${w.department || 'General'} · AED ${fmtMoney(pv.otPay, 0)}`,
        value: round2(pv.otHrs),
        otPay: round2(pv.otPay),
      });
    }

    const dep = w.department || 'General';
    if (!deptMap[dep]) deptMap[dep] = { label: dep, count: 0, value: 0 };
    deptMap[dep].count += 1;
    deptMap[dep].value += pv.netPay;

    return {
      raw: [
        idx + 1,
        `${pv.name}\n${w.id} · ${w.designation || 'Worker'}`,
        pv.isContract ? 'CONTRACT' : 'COMPANY',
        (pv.dutyHrs || 0).toFixed(1),
        (pv.otHrs || 0).toFixed(1),
        fmtMoney(pv.basePay),
        fmtMoney(pv.allowancesTotal),
        fmtMoney(pv.otPay),
        pv.deduction > 0 ? `-${fmtMoney(pv.deduction)}` : '–',
        housingExp > 0 ? `+${fmtMoney(housingExp)}` : '–',
        pv.luluCharge > 0 ? fmtMoney(pv.luluCharge) : '–',
        fmtMoney(pv.netPay),
        grat.yearsOfService > 0 ? `${grat.yearsOfService.toFixed(1)}y` : '–',
        grat.monthlyAccrual > 0 ? fmtMoney(grat.monthlyAccrual) : '–',
        grat.totalGratuity > 0 ? fmtMoney(grat.totalGratuity) : '–',
      ],
      hasDed: pv.deduction > 0,
      hasHsg: housingExp > 0,
      hasGrat: grat.monthlyAccrual > 0,
    };
  });

  otRanking.sort((a, b) => b.value - a.value);
  const topOtList = otRanking.slice(0, 8);
  const deptList = Object.values(deptMap)
    .sort((a, b) => b.value - a.value)
    .slice(0, 8)
    .map((d) => ({ label: d.label, sub: `${d.count} employee${d.count > 1 ? 's' : ''}`, value: round2(d.value), count: d.count }));

  // ── Aggregate Daily Duty vs OT Hours Series ──
  const dailyMap = {};
  const DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  for (let d = 1; d <= dim; d++) {
    const iso = `${ym}-${String(d).padStart(2, '0')}`;
    const dw = new Date(`${iso}T00:00:00Z`).getUTCDay();
    dailyMap[iso] = { dayNum: d, dow: DOW[dw], isWeekend: dw === 0 || dw === 6, duty: 0, ot: 0 };
  }
  for (const r of anRecords) {
    if (!dailyMap[r.d]) continue;
    dailyMap[r.d].duty += Number(r.dy || 0);
    dailyMap[r.d].ot += Number(r.ot || 0);
  }
  const dailySeries = Object.values(dailyMap).sort((a, b) => a.dayNum - b.dayNum);

  // ── Aggregate Profit & Loss (AUTO report) per site + Grand Total ──
  const wMap = Object.fromEntries(anWorkers.map((w) => [w.id, w]));
  const siteMap = {};
  const ensureSite = (sName) => {
    if (!siteMap[sName]) {
      siteMap[sName] = { site: sName, extSalary: 0, companySalary: 0, otherExpense: 0, gratuityMo: 0, housingMo: 0, sponsorExpense: 0, invoiceAmount: 0 };
    }
    return siteMap[sName];
  };
  const workerSiteVisits = {};
  for (const r of anRecords) {
    const w = wMap[r.w];
    if (!w) continue;
    const sName = r.site || 'Unassigned Site';
    const row = ensureSite(sName);
    if (w.worker_type === 'contract') row.extSalary += (r.dw || 0) + (r.ow || 0);
    else row.companySalary += (r.dw || 0) + (r.ow || 0) + (r.la || 0);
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
    return { site: sName, extSalary, companySalary, otherExpense, gratuityMo: round2(r.gratuityMo), housingMo: round2(r.housingMo), sponsorExpense, totalExpense, invoiceAmount, balance, profitPct };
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

  // ── Render High-DPI Assets in Parallel ──
  const heroBg = renderHeroBannerBg();
  const expenseDonut = renderDonutCanvas({
    centerTop: 'TOTAL SPEND',
    centerMain: fmtShortMoney(gt.totalExpense),
    centerSub: 'AED',
    segments: [
      { label: 'Company Salary', value: gt.companySalary, display: `AED ${fmtMoney(gt.companySalary, 0)}`, color: '#0062D6' },
      { label: 'Ext. Manpower', value: gt.extSalary, display: `AED ${fmtMoney(gt.extSalary, 0)}`, color: '#0EA5E9' },
      { label: 'OH, Housing & Gratuity', value: gt.otherExpense, display: `AED ${fmtMoney(gt.otherExpense, 0)}`, color: '#7C3AED' },
      { label: 'Sponsor Exp.', value: gt.sponsorExpense, display: `AED ${fmtMoney(gt.sponsorExpense, 0)}`, color: '#EC4899' },
    ],
  });
  const attDonut = renderDonutCanvas({
    centerTop: 'ATTENDANCE',
    centerMain: `${overallAttPct.toFixed(1)}%`,
    centerSub: `${totPresent + totAbsent + totNoWork} marks`,
    segments: [
      { label: 'On-Time Present', value: totOnTime, display: `${totOnTime} days`, color: '#10B981' },
      { label: 'Late Present', value: totLate, display: `${totLate} days`, color: '#F59E0B' },
      { label: 'Annual Leave', value: totAnnual, display: `${totAnnual} days`, color: '#3B82F6' },
      { label: 'Medical / Other', value: totMl + totOtherLeaves, display: `${totMl + totOtherLeaves} days`, color: '#EF4444' },
      { label: 'No Work', value: totNoWork, display: `${totNoWork} days`, color: '#94A3B8' },
    ],
  });
  const dailyChart = renderDailyHoursCanvas({ days: dailySeries });
  const otBarChart = renderHorizontalBarsCanvas({
    items: topOtList,
    valueFormatter: (it) => `${it.value.toFixed(1)}h`,
    barColorA: '#FBBF24',
    barColorB: '#EA580C',
    emptyMsg: 'No overtime logged during this month',
  });
  const deptBarChart = renderHorizontalBarsCanvas({
    items: deptList,
    valueFormatter: (it) => `AED ${fmtShortMoney(it.value)}`,
    barColorA: '#38BDF8',
    barColorB: '#0050C8',
    emptyMsg: 'No department payroll data',
  });
  const turnoverChart = renderTurnoverCanvas({ groups: [...pnlList, { ...gt, site: 'Grand Total' }] });

  // ── Assemble Multi-Page Landscape A4 PDF ──
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth(); // 297
  const H = doc.internal.pageSize.getHeight(); // 210
  const M = 12;

  const paintPageBg = () => {
    doc.setFillColor(...C.bgPage);
    doc.rect(0, 0, W, H, 'F');
  };

  const drawRunningHeader = (sectionTag, title) => {
    paintPageBg();
    doc.setFillColor(...C.deepNavy);
    doc.rect(0, 0, W, 18, 'F');
    doc.setFillColor(...C.cyan);
    doc.rect(0, 18, W, 1.1, 'F');

    let tx = M;
    if (logoUrl) {
      try {
        doc.addImage(logoUrl, 'JPEG', M, 3.2, 11.5, 11.5, undefined, 'FAST');
        tx = M + 15;
      } catch {}
    }
    doc.setTextColor(125, 211, 252);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.text(`AL TABA TECHNICAL SERVICES L.L.C  ·  ${sectionTag.toUpperCase()}`, tx, 7.5);
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(12);
    doc.text(title, tx, 13.6);

    // Period pill on right
    doc.setFillColor(14, 165, 233);
    doc.roundedRect(W - M - 44, 5, 44, 8, 4, 4, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.text(periodTitle.toUpperCase(), W - M - 22, 10.1, { align: 'center' });
  };

  const drawCard = (x, y, w, h, { accent = null } = {}) => {
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...C.slate200);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, y, w, h, 3, 3, 'FD');
    if (accent) {
      doc.setFillColor(...accent);
      doc.roundedRect(x, y, w, 1.6, 0.8, 0.8, 'F');
    }
  };

  // ═══════════════════════════════════════════════════════════════
  // PAGE 1: EXECUTIVE COVER & FINANCIAL SNAPSHOT
  // ═══════════════════════════════════════════════════════════════
  paintPageBg();
  doc.addImage(heroBg, 'JPEG', 0, 0, W, 38, undefined, 'FAST');

  let heroTx = M;
  if (logoUrl) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(M, 7.5, 21, 21, 3.5, 3.5, 'F');
      doc.addImage(logoUrl, 'JPEG', M + 1.5, 9, 18, 18, undefined, 'FAST');
      heroTx = M + 26;
    } catch {}
  }
  doc.setTextColor(125, 211, 252);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('EXECUTIVE MONTHLY INTELLIGENCE REPORT', heroTx, 13.5);
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(20);
  doc.text('AL TABA TECHNICAL SERVICES L.L.C', heroTx, 22);
  doc.setTextColor(203, 213, 225);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.text('P.O. Box: 410634, Deira Murar Building No. 14, Dubai, UAE  ·  Complete Attendance, Payroll, Gratuity & P&L', heroTx, 28.5);

  // Right glowing period pill
  doc.setFillColor(14, 165, 233);
  doc.roundedRect(W - M - 58, 10, 58, 17, 3.5, 3.5, 'F');
  doc.setTextColor(224, 242, 254);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.text('REPORTING PERIOD', W - M - 29, 15.5, { align: 'center' });
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(12);
  doc.text(periodTitle, W - M - 29, 22.8, { align: 'center' });

  // 6 KPI Cards (3x2 grid)
  const kGap = 5;
  const kW = (W - M * 2 - kGap * 2) / 3;
  const kH = 26;
  const totalLoggedH = round2(sumPayDutyH + sumPayOtH);
  const otShare = totalLoggedH > 0 ? ((sumPayOtH / totalLoggedH) * 100).toFixed(1) : '0.0';
  const kpiCards = [
    {
      label: 'ACTIVE WORKFORCE',
      val: `${ovWorkers.length} Employees`,
      sub: `${companyCount} Company Staff  ·  ${contractCount} Ext. Manpower  ·  ${pnlList.length} Site${pnlList.length === 1 ? '' : 's'}`,
      accent: C.blue,
      pill: 'ROSTER',
      pillBg: C.skyLight,
      pillTxt: C.navy,
    },
    {
      label: 'ATTENDANCE RATE',
      val: `${overallAttPct.toFixed(2)}%`,
      sub: `${totPresent} Present (${totOnTime} On-Time, ${totLate} Late)  ·  ${totAbsent} Absent  ·  ${totNoWork} NW`,
      accent: overallAttPct >= 90 ? C.emerald : C.amber,
      pill: overallAttPct >= 90 ? 'STRONG' : 'WATCH',
      pillBg: overallAttPct >= 90 ? C.emeraldBg : C.amberBg,
      pillTxt: overallAttPct >= 90 ? C.emeraldDark : C.amberDark,
    },
    {
      label: 'TOTAL LOGGED HOURS',
      val: `${fmtMoney(totalLoggedH, 1)} hrs`,
      sub: `${fmtMoney(sumPayDutyH, 1)}h Duty  ·  ${fmtMoney(sumPayOtH, 1)}h Overtime (${otShare}% OT share)`,
      accent: C.amber,
      pill: 'SHIFT LOG',
      pillBg: C.amberBg,
      pillTxt: C.amberDark,
    },
    {
      label: 'NET PAYROLL DISBURSED',
      val: `AED ${fmtMoney(sumNet)}`,
      sub: `Base + Allow: AED ${fmtMoney(sumBase + sumAllow, 0)}  ·  OT: ${fmtMoney(sumOtPay, 0)}  ·  Ded: -${fmtMoney(sumDed, 0)}`,
      accent: C.cyan,
      pill: sumHousing > 0 ? `+AED ${fmtMoney(sumHousing, 0)} HSG` : 'PAYROLL',
      pillBg: C.skyLight,
      pillTxt: C.blue,
    },
    {
      label: 'TOTAL COMPANY EXPENSE',
      val: `AED ${fmtMoney(gt.totalExpense)}`,
      sub: `OH: AED ${fmtMoney(sumOverheadBase, 0)}  ·  Housing: ${fmtMoney(gt.housingMo, 0)}  ·  Gratuity: ${fmtMoney(gt.gratuityMo, 2)}`,
      accent: C.violet,
      pill: 'ALL-IN COST',
      pillBg: [245, 243, 255],
      pillTxt: C.violet,
    },
    {
      label: 'INVOICE & NET PROFIT',
      val: `AED ${fmtMoney(gt.invoiceAmount)}`,
      sub: `Net Balance: ${gt.balance >= 0 ? '+' : '-'}AED ${fmtMoney(Math.abs(gt.balance))}  ·  Margin: ${gt.profitPct.toFixed(2)}%`,
      accent: gt.balance >= 0 ? C.emerald : C.red,
      pill: `${gt.profitPct >= 0 ? '+' : ''}${gt.profitPct.toFixed(1)}%`,
      pillBg: gt.balance >= 0 ? C.emeraldBg : C.redBg,
      pillTxt: gt.balance >= 0 ? C.emeraldDark : C.redDark,
    },
  ];
  kpiCards.forEach((k, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const x = M + col * (kW + kGap);
    const y = 44 + row * (kH + kGap);
    drawCard(x, y, kW, kH, { accent: k.accent });

    doc.setTextColor(...C.slate500);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.text(k.label, x + 5.5, y + 7.5);

    // Status pill top right
    const pw = Math.max(16, doc.getTextWidth(k.pill) + 6);
    doc.setFillColor(...k.pillBg);
    doc.roundedRect(x + kW - pw - 4.5, y + 3.8, pw, 5.4, 2.7, 2.7, 'F');
    doc.setTextColor(...k.pillTxt);
    doc.setFontSize(6.6);
    doc.text(k.pill, x + kW - 4.5 - pw / 2, y + 7.3, { align: 'center' });

    doc.setTextColor(...C.slate900);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15.5);
    doc.text(k.val, x + 5.5, y + 16.5);

    doc.setTextColor(...C.slate500);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.text(k.sub, x + 5.5, y + 22.3);
  });

  // Bottom 3 visual cards on Page 1
  const bY = 107;
  const bH = 84;
  const bGap = 5;
  const c1W = 97;
  const c2W = 97;
  const c3W = W - M * 2 - c1W - c2W - bGap * 2;

  // Card 1: Expense Cost Share Donut
  drawCard(M, bY, c1W, bH);
  doc.setTextColor(...C.slate900);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Expense Cost Share', M + 5, bY + 8);
  doc.setTextColor(...C.slate500);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.text('Company wages, ext. manpower, overhead & gratuity', M + 5, bY + 13);
  doc.addImage(expenseDonut, 'JPEG', M + 2, bY + 18, c1W - 4, (c1W - 4) * (456 / 760), undefined, 'FAST');

  // Card 2: Attendance & Leave Mix Donut
  const c2X = M + c1W + bGap;
  drawCard(c2X, bY, c2W, bH);
  doc.setTextColor(...C.slate900);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Attendance & Leave Mix', c2X + 5, bY + 8);
  doc.setTextColor(...C.slate500);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.text('Distribution across all recorded daily marks', c2X + 5, bY + 13);
  doc.addImage(attDonut, 'JPEG', c2X + 2, bY + 18, c2W - 4, (c2W - 4) * (456 / 760), undefined, 'FAST');

  // Card 3: Executive Highlights
  const c3X = c2X + c2W + bGap;
  drawCard(c3X, bY, c3W, bH, { accent: C.navy });
  doc.setTextColor(...C.slate900);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Key Highlights', c3X + 5, bY + 8.5);
  doc.setTextColor(...C.slate500);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.text('Quick management snapshot', c3X + 5, bY + 13.5);

  const highlights = [
    ['Top OT Staff', topOtList[0] ? `${shortPersonName(topOtList[0].label)} (${topOtList[0].value.toFixed(1)}h)` : 'None'],
    ['Most Absences', worstAttWorker && worstAttWorker.absent > 0 ? `${shortPersonName(worstAttWorker.name)} (${worstAttWorker.absent}d)` : 'None'],
    ['Avg Daily Spend', `AED ${fmtMoney(gt.totalExpense / Math.max(1, dim), 2)} / day`],
    ['Avg Hrs / Shift', `${totPresent > 0 ? ((totAttDutyH + totAttOtH) / totPresent).toFixed(2) : '0.00'} hrs`],
    ['Monthly Gratuity', `AED ${fmtMoney(gt.gratuityMo)} (${eligibleGratCount} staff)`],
    ['Accrued Gratuity', `AED ${fmtMoney(sumGratTotal)}`],
    ['AAE Exchange Fee', `AED ${fmtMoney(sumAae)}`],
  ];
  let hy = bY + 23;
  highlights.forEach(([k, v], i) => {
    if (i > 0) {
      doc.setDrawColor(...C.slate100);
      doc.setLineWidth(0.25);
      doc.line(c3X + 5, hy - 4.2, c3X + c3W - 5, hy - 4.2);
    }
    doc.setTextColor(...C.slate500);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.text(k, c3X + 5, hy);
    doc.setTextColor(...C.slate900);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.text(v, c3X + c3W - 5, hy, { align: 'right' });
    hy += 8.9;
  });

  // ═══════════════════════════════════════════════════════════════
  // PAGE 2: VISUAL ANALYTICS (DAILY HOURS, TOP OT, DEPARTMENTS)
  // ═══════════════════════════════════════════════════════════════
  doc.addPage();
  drawRunningHeader('Visual Analytics', 'Workforce Hours, Overtime Leaders & Department Spend');

  // Top Full-Width Daily Hours Card
  drawCard(M, 25, W - M * 2, 74, { accent: C.blue });
  doc.setTextColor(...C.slate900);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`Daily Work Hours Breakdown — ${periodTitle}`, M + 6, 33);
  doc.setTextColor(...C.slate500);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.text(`Regular Duty (${fmtMoney(totAttDutyH, 1)}h) vs Overtime (${fmtMoney(totAttOtH, 1)}h) across all ${dim} days · Weekends highlighted in amber`, M + 6, 38);
  doc.addImage(dailyChart, 'JPEG', M + 3, 41, W - M * 2 - 6, (W - M * 2 - 6) * (560 / 2400), undefined, 'FAST');

  // Bottom 2-column charts
  const r2Y = 105;
  const r2H = 88;
  const halfW = (W - M * 2 - 6) / 2;

  drawCard(M, r2Y, halfW, r2H, { accent: C.amber });
  doc.setTextColor(...C.slate900);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Top Overtime Contributors', M + 6, r2Y + 8.5);
  doc.setTextColor(...C.slate500);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(`Highest logged OT hours & pay in ${periodTitle}`, M + 6, r2Y + 13.5);
  doc.addImage(otBarChart, 'JPEG', M + 3, r2Y + 17, halfW - 6, (halfW - 6) * (640 / 1140) * 0.92, undefined, 'FAST');

  const dX = M + halfW + 6;
  drawCard(dX, r2Y, halfW, r2H, { accent: C.cyan });
  doc.setTextColor(...C.slate900);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Payroll Cost by Department / Trade', dX + 6, r2Y + 8.5);
  doc.setTextColor(...C.slate500);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text('Net monthly payroll spend grouped by trade', dX + 6, r2Y + 13.5);
  doc.addImage(deptBarChart, 'JPEG', dX + 3, r2Y + 17, halfW - 6, (halfW - 6) * (640 / 1140) * 0.92, undefined, 'FAST');

  // ═══════════════════════════════════════════════════════════════
  // PAGE 3: ATTENDANCE REGISTER SUMMARY (ALL EMPLOYEES)
  // ═══════════════════════════════════════════════════════════════
  doc.addPage();
  drawRunningHeader('Section 1 · Attendance Summary', `Complete Present / Absent Register (${attWorkers.length} Employees)`);

  // Quick summary pills
  const attPills = [
    ['Present Days', String(totPresent), C.emeraldBg, C.emeraldDark],
    ['On-Time / Late', `${totOnTime} / ${totLate}`, C.skyLight, C.navy],
    ['Absent & Leaves', `${totAbsent} (${totAnnual} An · ${totMl} ML · ${totOtherLeaves} Oth)`, C.redBg, C.redDark],
    ['No Work / Unmarked', `${totNoWork} / ${totUnmarked}`, C.slate100, C.slate700],
    ['Overall Rate', `${overallAttPct.toFixed(2)}%`, C.emeraldBg, C.emeraldDark],
  ];
  let apx = M;
  attPills.forEach(([lbl, val, bg, fg]) => {
    const txt = `${lbl}: ${val}`;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    const pw = doc.getTextWidth(txt) + 10;
    doc.setFillColor(...bg);
    doc.setDrawColor(...C.slate200);
    doc.setLineWidth(0.2);
    doc.roundedRect(apx, 23.5, pw, 7.2, 3.6, 3.6, 'FD');
    doc.setTextColor(...fg);
    doc.text(txt, apx + pw / 2, 28.1, { align: 'center' });
    apx += pw + 3.5;
  });

  autoTable(doc, {
    startY: 34,
    margin: { left: M, right: M, bottom: 15 },
    head: [
      [
        { content: 'IDENTITY', colSpan: 4, styles: { halign: 'left', fillColor: C.deepNavy } },
        { content: 'ATTENDANCE COUNTS', colSpan: 6, styles: { halign: 'center', fillColor: [14, 74, 155] } },
        { content: 'LEAVES', colSpan: 3, styles: { halign: 'center', fillColor: [124, 58, 237] } },
        { content: 'HOURS', colSpan: 2, styles: { halign: 'center', fillColor: [2, 132, 199] } },
        { content: 'RATE', colSpan: 1, styles: { halign: 'center', fillColor: C.emeraldDark } },
      ],
      ['#', 'Employee (Name · ID · Dept)', 'Type', 'Primary Site', 'Pres.', 'On-T', 'Late', 'Abs.', 'NW', 'Unm.', 'ML', 'Ann.', 'Oth.', 'Duty h', 'OT h', 'Rate %'],
    ],
    body: attRows.map((x) => x.raw),
    foot: [[
      '', `GRAND TOTAL (${attWorkers.length} employees)`, '', '',
      totPresent, totOnTime, totLate, totAbsent, totNoWork, totUnmarked,
      totMl, totAnnual, totOtherLeaves,
      `${totAttDutyH.toFixed(1)}h`, `${totAttOtH.toFixed(1)}h`, `${overallAttPct.toFixed(2)}%`,
    ]],
    theme: 'grid',
    rowPageBreak: 'avoid',
    styles: {
      fontSize: 6.3,
      cellPadding: { top: 0.95, right: 1.5, bottom: 0.95, left: 1.5 },
      valign: 'middle',
      lineColor: C.slate200,
      lineWidth: 0.16,
      textColor: C.slate700,
    },
    headStyles: { fillColor: C.navy, textColor: C.white, fontStyle: 'bold', fontSize: 6.3, halign: 'center', cellPadding: { top: 1.2, right: 1.2, bottom: 1.2, left: 1.2 } },
    alternateRowStyles: { fillColor: [249, 251, 255] },
    footStyles: { fillColor: C.deepNavy, textColor: C.white, fontStyle: 'bold', fontSize: 6.7, halign: 'center', cellPadding: { top: 1.5, right: 1.4, bottom: 1.5, left: 1.4 } },
    columnStyles: {
      0: { cellWidth: 7, halign: 'center' },
      1: { cellWidth: 54, halign: 'left' },
      2: { cellWidth: 18, halign: 'center' },
      3: { cellWidth: 38, halign: 'left' },
      4: { halign: 'center', fontStyle: 'bold' },
      5: { halign: 'center' },
      6: { halign: 'center' },
      7: { halign: 'center', fontStyle: 'bold' },
      8: { halign: 'center' },
      9: { halign: 'center' },
      10: { halign: 'center' },
      11: { halign: 'center' },
      12: { halign: 'center' },
      13: { halign: 'right' },
      14: { halign: 'right' },
      15: { cellWidth: 17, halign: 'center', fontStyle: 'bold' },
    },
    didParseCell(data) {
      if (data.section === 'body') {
        const meta = attRows[data.row.index];
        if (data.column.index === 1) {
          data.cell.styles.textColor = C.slate900;
          data.cell.styles.fontStyle = 'bold';
        }
        if (data.column.index === 2 && meta) {
          data.cell.styles.fillColor = meta.isContract ? C.amberBg : C.skyLight;
          data.cell.styles.textColor = meta.isContract ? C.amberDark : C.blue;
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fontSize = 6.0;
        }
        if (data.column.index === 4 && Number(data.cell.raw) > 0) data.cell.styles.textColor = C.emeraldDark;
        if (data.column.index === 7 && Number(data.cell.raw) > 0) data.cell.styles.textColor = C.redDark;
        if (data.column.index === 15 && meta?.pctNum != null) {
          if (meta.pctNum >= 95) { data.cell.styles.fillColor = C.emeraldBg; data.cell.styles.textColor = C.emeraldDark; }
          else if (meta.pctNum >= 80) { data.cell.styles.fillColor = C.amberBg; data.cell.styles.textColor = C.amberDark; }
          else { data.cell.styles.fillColor = C.redBg; data.cell.styles.textColor = C.redDark; }
        }
      }
      if (data.section === 'foot' && data.column.index === 1) data.cell.styles.halign = 'left';
      if (data.section === 'foot' && (data.column.index === 13 || data.column.index === 14)) data.cell.styles.halign = 'right';
    },
  });

  // ═══════════════════════════════════════════════════════════════
  // PAGE 4: PAYROLL, ALLOWANCES, DEDUCTIONS & UAE GRATUITY
  // ═══════════════════════════════════════════════════════════════
  doc.addPage();
  drawRunningHeader('Section 2 · Payroll & Gratuity', `Monthly Salary, Housing & UAE Gratuity Sheet (${ovWorkers.length} Employees)`);

  const payPills = [
    ['Base Pay', `AED ${fmtMoney(sumBase, 0)}`, C.slate100, C.slate900],
    ['Allowances', `AED ${fmtMoney(sumAllow, 0)}`, C.skyLight, C.navy],
    ['OT Pay', `AED ${fmtMoney(sumOtPay)}`, C.amberBg, C.amberDark],
    ['Deductions', `-AED ${fmtMoney(sumDed)}`, C.redBg, C.redDark],
    ['Housing', `+AED ${fmtMoney(sumHousing)}`, C.emeraldBg, C.emeraldDark],
    ['Net Payroll', `AED ${fmtMoney(sumNet)}`, C.skyLight, C.blue],
    ['Gratuity/Mo', `AED ${fmtMoney(sumGratMo)}`, [245, 243, 255], C.violet],
  ];
  let ppx = M;
  payPills.forEach(([lbl, val, bg, fg]) => {
    const txt = `${lbl}: ${val}`;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    const pw = doc.getTextWidth(txt) + 8.5;
    doc.setFillColor(...bg);
    doc.setDrawColor(...C.slate200);
    doc.setLineWidth(0.2);
    doc.roundedRect(ppx, 23.5, pw, 7.2, 3.6, 3.6, 'FD');
    doc.setTextColor(...fg);
    doc.text(txt, ppx + pw / 2, 28.1, { align: 'center' });
    ppx += pw + 2.8;
  });

  autoTable(doc, {
    startY: 34,
    margin: { left: M, right: M, bottom: 20 },
    head: [
      [
        { content: 'EMPLOYEE', colSpan: 3, styles: { halign: 'left', fillColor: C.deepNavy } },
        { content: 'HOURS', colSpan: 2, styles: { halign: 'center', fillColor: [3, 105, 161] } },
        { content: 'EARNINGS (AED)', colSpan: 3, styles: { halign: 'center', fillColor: [4, 120, 87] } },
        { content: 'ADJUSTMENTS (AED)', colSpan: 3, styles: { halign: 'center', fillColor: [71, 85, 105] } },
        { content: 'DISBURSED', colSpan: 1, styles: { halign: 'center', fillColor: C.blue } },
        { content: 'UAE GRATUITY (AED)', colSpan: 3, styles: { halign: 'center', fillColor: C.violet } },
      ],
      ['#', 'Employee (Name · ID · Role)', 'Type', 'Duty h', 'OT h', 'Base', 'Allow.', 'OT Pay', 'Deduct.', 'Housing', 'AAE', 'Net Pay', 'Svc.', 'Grat./Mo', 'Total Grat.'],
    ],
    body: salRows.map((x) => x.raw),
    foot: [[
      '', `GRAND TOTAL (${ovWorkers.length} employees)`, '',
      sumPayDutyH.toFixed(1), sumPayOtH.toFixed(1),
      fmtMoney(sumBase), fmtMoney(sumAllow), fmtMoney(sumOtPay),
      sumDed > 0 ? `-${fmtMoney(sumDed)}` : '–',
      sumHousing > 0 ? `+${fmtMoney(sumHousing)}` : '–',
      fmtMoney(sumAae),
      fmtMoney(sumNet),
      '', fmtMoney(sumGratMo), fmtMoney(sumGratTotal),
    ]],
    theme: 'grid',
    rowPageBreak: 'avoid',
    styles: {
      fontSize: 6.1,
      cellPadding: { top: 0.9, right: 1.3, bottom: 0.9, left: 1.3 },
      valign: 'middle',
      lineColor: C.slate200,
      lineWidth: 0.16,
      textColor: C.slate700,
    },
    headStyles: { fillColor: C.navy, textColor: C.white, fontStyle: 'bold', fontSize: 6.1, halign: 'center', cellPadding: { top: 1.2, right: 1.1, bottom: 1.2, left: 1.1 } },
    alternateRowStyles: { fillColor: [249, 251, 255] },
    footStyles: { fillColor: C.deepNavy, textColor: C.white, fontStyle: 'bold', fontSize: 6.4, halign: 'right', cellPadding: { top: 1.4, right: 1.2, bottom: 1.4, left: 1.2 } },
    columnStyles: {
      0: { cellWidth: 6.5, halign: 'center' },
      1: { cellWidth: 48, halign: 'left' },
      2: { cellWidth: 16, halign: 'center' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      8: { halign: 'right' },
      9: { halign: 'right' },
      10: { halign: 'right' },
      11: { cellWidth: 20, halign: 'right', fontStyle: 'bold', fillColor: C.skyLight, textColor: C.navy },
      12: { cellWidth: 10, halign: 'center' },
      13: { halign: 'right', fontStyle: 'bold' },
      14: { halign: 'right' },
    },
    didParseCell(data) {
      if (data.section === 'body') {
        const meta = salRows[data.row.index];
        if (data.column.index === 1) { data.cell.styles.textColor = C.slate900; data.cell.styles.fontStyle = 'bold'; }
        if (data.column.index === 2) {
          const isC = data.cell.raw === 'CONTRACT';
          data.cell.styles.fillColor = isC ? C.amberBg : C.skyLight;
          data.cell.styles.textColor = isC ? C.amberDark : C.blue;
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fontSize = 5.7;
        }
        if (data.column.index === 8 && meta?.hasDed) data.cell.styles.textColor = C.redDark;
        if (data.column.index === 9 && meta?.hasHsg) data.cell.styles.textColor = C.emeraldDark;
        if (data.column.index === 13 && meta?.hasGrat) data.cell.styles.textColor = C.violet;
        if (data.column.index === 11) {
          data.cell.styles.fillColor = C.skyLight;
          data.cell.styles.textColor = C.deepNavy;
        }
      }
      if (data.section === 'foot' && data.column.index === 1) data.cell.styles.halign = 'left';
      if (data.section === 'foot' && data.column.index === 11) data.cell.styles.fillColor = C.blue;
    },
  });

  const payFootY = (doc.lastAutoTable?.finalY || 180) + 3;
  if (payFootY < H - 18) {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(...C.slate200);
    doc.roundedRect(M, payFootY, W - M * 2, 10, 2, 2, 'FD');
    doc.setTextColor(...C.slate700);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.7);
    const noteText = `UAE Gratuity (as of ${end}): ${eligibleGratCount} eligible (>= 1 yr)  ·  Monthly: AED ${fmtMoney(sumGratMo)}/mo (in Overhead)  ·  Cumulative Liability: AED ${fmtMoney(sumGratTotal)}  ·  Fixed OH: AED ${fmtMoney(sumOverheadBase)}  ·  Lunch (Monthly/Daily): AED ${fmtMoney(sumLunchMonthly)} / ${fmtMoney(sumDailyLunch)}`;
    doc.text(noteText, W / 2, payFootY + 6.2, { align: 'center', maxWidth: W - M * 2 - 8 });
  }

  // ═══════════════════════════════════════════════════════════════
  // PAGE 5: PROFIT & LOSS (AUTO REPORT) & TURNOVER CHART
  // ═══════════════════════════════════════════════════════════════
  doc.addPage();
  drawRunningHeader('Section 3 · Profit & Loss (AUTO Report)', 'Monthly Income & Expense Statement & Turnover Chart');

  autoTable(doc, {
    startY: 25,
    margin: { left: M, right: M },
    head: [['Work Site', 'Ext. Manpower', 'Company Salary', 'Other Exp. (OH+Hsg+Grat)', 'Sponsor Exp.', 'Total Expense', 'Invoice Amt.', 'Balance', 'Profit %']],
    body: pnlList.map((r) => [
      r.site,
      fmtMoney(r.extSalary),
      fmtMoney(r.companySalary),
      fmtMoney(r.otherExpense),
      fmtMoney(r.sponsorExpense),
      fmtMoney(r.totalExpense),
      fmtMoney(r.invoiceAmount),
      `${r.balance < 0 ? '-' : '+'}${fmtMoney(Math.abs(r.balance))}`,
      r.invoiceAmount > 0 ? `${r.profitPct.toFixed(2)}%` : '–',
    ]),
    foot: [[
      'Grand Total',
      fmtMoney(gt.extSalary),
      fmtMoney(gt.companySalary),
      fmtMoney(gt.otherExpense),
      fmtMoney(gt.sponsorExpense),
      fmtMoney(gt.totalExpense),
      fmtMoney(gt.invoiceAmount),
      `${gt.balance < 0 ? '-' : '+'}${fmtMoney(Math.abs(gt.balance))}`,
      gt.invoiceAmount > 0 ? `${gt.profitPct.toFixed(2)}%` : '–',
    ]],
    theme: 'grid',
    styles: { fontSize: 8.2, cellPadding: 3.1, lineColor: C.slate200, lineWidth: 0.2, halign: 'right', textColor: C.slate900 },
    headStyles: { fillColor: C.navy, textColor: C.white, fontStyle: 'bold', fontSize: 7.5 },
    footStyles: { fillColor: C.deepNavy, textColor: C.white, fontStyle: 'bold', fontSize: 8.5 },
    columnStyles: {
      0: { halign: 'left', fontStyle: 'bold', cellWidth: 56 },
      7: { fontStyle: 'bold' },
      8: { halign: 'center', fontStyle: 'bold', cellWidth: 22 },
    },
    didParseCell(data) {
      if (data.section === 'head' && data.column.index === 0) data.cell.styles.halign = 'left';
      if (data.section === 'foot' && data.column.index === 0) data.cell.styles.halign = 'left';
      if (data.section === 'body') {
        const r = pnlList[data.row.index];
        if (r && (data.column.index === 7 || data.column.index === 8)) {
          data.cell.styles.fillColor = r.balance >= 0 ? C.emeraldBg : C.redBg;
          data.cell.styles.textColor = r.balance >= 0 ? C.emeraldDark : C.redDark;
        }
      }
      if (data.section === 'foot' && (data.column.index === 7 || data.column.index === 8)) {
        data.cell.styles.fillColor = gt.balance >= 0 ? C.emeraldDark : C.redDark;
      }
    },
  });

  // Turnover Chart Card
  const tcY = Math.max(58, (doc.lastAutoTable?.finalY || 52) + 6);
  const tcH = 98;
  drawCard(M, tcY, W - M * 2, tcH, { accent: C.cyan });
  doc.setTextColor(...C.slate900);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`Monthly Turnover Chart — ${periodTitle}`, M + 6, tcY + 8.5);
  doc.setTextColor(...C.slate500);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text('Grouped comparison of Invoice Amount, Total Expense, and Net Balance across all active work sites + Grand Total', M + 6, tcY + 13.5);
  doc.addImage(turnoverChart, 'JPEG', M + 3, tcY + 17, W - M * 2 - 6, Math.min(tcH - 21, (W - M * 2 - 6) * (650 / 2360)), undefined, 'FAST');

  // Bottom 5-Card Overhead & Cost Structure Strip
  const ohY = tcY + tcH + 6;
  if (ohY + 23 < H - 10) {
    const ohItems = [
      ['Fixed OH (ROV / Trans)', `AED ${fmtMoney(sumOverheadBase)}`, C.slate700],
      ['Daily Lunch Allow.', `AED ${fmtMoney(sumDailyLunch)}`, C.blue],
      ['Housing Expense', `AED ${fmtMoney(gt.housingMo)}`, C.emeraldDark],
      ['Monthly UAE Gratuity', `AED ${fmtMoney(gt.gratuityMo)}`, C.violet],
      ['Sponsor Work Exp.', `AED ${fmtMoney(gt.sponsorExpense)}`, C.amberDark],
    ];
    const ohGap = 4;
    const ohW = (W - M * 2 - ohGap * (ohItems.length - 1)) / ohItems.length;
    ohItems.forEach(([lbl, val, col], idx) => {
      const ox = M + idx * (ohW + ohGap);
      drawCard(ox, ohY, ohW, 20, { accent: col });
      doc.setTextColor(...C.slate500);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      doc.text(lbl.toUpperCase(), ox + 4.5, ohY + 7.5);
      doc.setTextColor(...C.slate900);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text(val, ox + 4.5, ohY + 15);
    });
  }

  // Stamp clean footers across EVERY generated page
  const totalPages = doc.getNumberOfPages();
  const stamp = new Date().toLocaleString('en-GB', { hour12: false });
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...C.slate200);
    doc.setLineWidth(0.25);
    doc.line(M, H - 9.5, W - M, H - 9.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...C.slate500);
    doc.text(`Generated ${stamp}  ·  AL TABA Technical Services L.L.C  ·  Confidential Executive Report`, M, H - 5.3);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...C.navy);
    doc.text(`Page ${p} of ${totalPages}`, W - M, H - 5.3, { align: 'right' });
  }

  const filename = `AL_TABA_Monthly_Report_${MONTHS[mNum]}_${yStr}.pdf`;
  doc.save(filename);
  return { filename, totalPages, totalExpense: gt.totalExpense, gratuityMo: gt.gratuityMo, balance: gt.balance };
}
