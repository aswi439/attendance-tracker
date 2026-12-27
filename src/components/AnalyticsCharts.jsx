import React, { useMemo, useState, useRef, useEffect } from 'react';

function useContainerWidth(ref, fallback = 640) {
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setW(next);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

export function niceScale(minInput, maxInput, targetTicks = 6) {
  let minV = Math.min(0, Number.isFinite(minInput) ? minInput : 0);
  let maxV = Math.max(0, Number.isFinite(maxInput) ? maxInput : 0);
  if (minV === 0 && maxV === 0) {
    return { min: 0, max: 100, step: 25, ticks: [0, 25, 50, 75, 100] };
  }
  const span = maxV - minV;
  const rawStep = span / Math.max(2, targetTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  let niceNorm = 10;
  if (norm <= 1) niceNorm = 1;
  else if (norm <= 2) niceNorm = 2;
  else if (norm <= 2.5) niceNorm = 2.5;
  else if (norm <= 5) niceNorm = 5;
  const step = niceNorm * mag;
  const min = Math.floor(minV / step) * step;
  const max = Math.ceil(maxV / step) * step;
  const ticks = [];
  for (let v = min; v <= max + step * 0.001; v += step) {
    ticks.push(Math.round(v * 1000) / 1000);
    if (ticks.length > 16) break;
  }
  return { min, max, step, ticks };
}

export function formatMetricValue(val, format = 'number', compact = false) {
  const n = Number(val) || 0;
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (format === 'currency') {
    if (compact) {
      if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1)}M`;
      if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
      return `${sign}${abs.toFixed(0)}`;
    }
    return `${sign}AED ${abs.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (format === 'percent') {
    return `${n.toFixed(compact ? 0 : 1)}%`;
  }
  if (format === 'hours') {
    if (compact && abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}kh`;
    return `${n.toLocaleString(undefined, { maximumFractionDigits: 1 })}h`;
  }
  if (format === 'days') {
    return `${n.toLocaleString(undefined, { maximumFractionDigits: 1 })}${compact ? 'd' : ' d'}`;
  }
  if (compact) {
    if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1)}M`;
    if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(1)}k`;
  }
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function truncateLabel(str, maxLen = 14) {
  const s = String(str || '');
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(4, maxLen - 1))}…`;
}

function buildRoundedBarPath(x, y, w, h, r, positive) {
  const rad = Math.max(0, Math.min(r, w / 2, h));
  if (w <= 0 || h <= 0) return '';
  if (positive) {
    return `M${x},${y + h} L${x},${y + rad} Q${x},${y} ${x + rad},${y} L${x + w - rad},${y} Q${x + w},${y} ${x + w},${y + rad} L${x + w},${y + h} Z`;
  }
  return `M${x},${y} L${x + w},${y} L${x + w},${y + h - rad} Q${x + w},${y + h} ${x + w - rad},${y + h} L${x + rad},${y + h} Q${x},${y + h} ${x},${y + h - rad} Z`;
}

function buildSmoothLinePath(points, yMinBound = null, yMaxBound = null) {
  if (!points.length) return '';
  if (points.length === 1) return `M${points[0].x},${points[0].y}`;
  const clampY = (y, a, b) => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    let out = Math.max(lo, Math.min(hi, y));
    if (yMinBound != null) out = Math.max(yMinBound, out);
    if (yMaxBound != null) out = Math.min(yMaxBound, out);
    return out;
  };
  let d = `M${points[0].x.toFixed(2)},${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || p2;
    const t = 0.18;
    const cp1x = p1.x + (p2.x - p0.x) * t;
    const cp1y = clampY(p1.y + (p2.y - p0.y) * t, p1.y, p2.y);
    const cp2x = p2.x - (p3.x - p1.x) * t;
    const cp2y = clampY(p2.y - (p3.y - p1.y) * t, p1.y, p2.y);
    d += ` C${cp1x.toFixed(2)},${cp1y.toFixed(2)} ${cp2x.toFixed(2)},${cp2y.toFixed(2)} ${p2.x.toFixed(2)},${p2.y.toFixed(2)}`;
  }
  return d;
}

const TURNOVER_SERIES = [
  { key: 'invoiceAmount', label: 'Invoice Amount', color: '#0EA5E9', gradId: 'anGradInv' },
  { key: 'totalExpense', label: 'Total Expense', color: '#8B5CF6', gradId: 'anGradExp' },
  { key: 'balance', label: 'Balance', color: '#10B981', negColor: '#F59E0B', gradId: 'anGradBalPos', negGradId: 'anGradBalNeg' },
];

export function TurnoverBarChart({ rows = [], grandTotal = null, height = 340, showValues = true }) {
  const wrapRef = useRef(null);
  const containerW = useContainerWidth(wrapRef, 680);
  const [hidden, setHidden] = useState({});
  const [hoverIdx, setHoverIdx] = useState(null);
  const [tipPos, setTipPos] = useState({ x: 0, y: 0 });

  const categories = useMemo(() => {
    const base = rows.map((r) => ({ ...r, isTotal: false }));
    if (grandTotal && base.length > 0) {
      base.push({ ...grandTotal, site: 'Grand Total', isTotal: true });
    }
    return base;
  }, [rows, grandTotal]);

  const activeSeries = useMemo(
    () => TURNOVER_SERIES.filter((s) => !hidden[s.key]),
    [hidden]
  );

  const scale = useMemo(() => {
    let minV = 0;
    let maxV = 0;
    for (const c of categories) {
      for (const s of activeSeries) {
        const v = Number(c[s.key] || 0);
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }
    if (minV === 0 && maxV === 0) return niceScale(0, 1000, 5);
    const pad = Math.max(Math.abs(maxV), Math.abs(minV)) * 0.1;
    return niceScale(minV < 0 ? minV - pad * 0.6 : 0, maxV > 0 ? maxV + pad : 0, 6);
  }, [categories, activeSeries]);

  const padL = 78;
  const padR = 24;
  const padT = 28;
  const padB = 62;
  const minGroupW = Math.max(108, activeSeries.length * 36 + 26);
  const svgW = Math.max(containerW, padL + padR + categories.length * minGroupW);
  const plotW = Math.max(120, svgW - padL - padR);
  const plotH = Math.max(160, height - padT - padB);
  const range = Math.max(1, scale.max - scale.min);
  const yOf = (v) => padT + ((scale.max - v) / range) * plotH;
  const yZero = yOf(0);
  const groupW = categories.length ? plotW / categories.length : plotW;
  const barGap = 6;
  const barW = activeSeries.length
    ? Math.max(14, Math.min(44, (groupW * 0.72 - barGap * (activeSeries.length - 1)) / activeSeries.length))
    : 24;
  const showBarText = showValues && categories.length <= 7;

  const toggleSeries = (key) => {
    setHidden((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      if (TURNOVER_SERIES.every((s) => next[s.key])) return prev;
      return next;
    });
  };

  if (!categories.length) {
    return (
      <div className="an-empty-chart">
        <p>No site income or expense records found for this period.</p>
      </div>
    );
  }

  const hovered = hoverIdx != null ? categories[hoverIdx] : null;

  return (
    <div className="an-chart-shell" ref={wrapRef} onMouseLeave={() => setHoverIdx(null)}>
      <div className="an-chart-legend">
        {TURNOVER_SERIES.map((s) => {
          const isOff = Boolean(hidden[s.key]);
          return (
            <button
              key={s.key}
              type="button"
              className={`an-legend-pill${isOff ? ' is-off' : ''}`}
              onClick={() => toggleSeries(s.key)}
            >
              <span
                className="an-legend-swatch"
                style={{
                  background: s.key === 'balance'
                    ? 'linear-gradient(135deg, #10B981 0 50%, #F59E0B 50% 100%)'
                    : s.color,
                }}
              />
              <span>{s.label}</span>
              {s.key === 'balance' && <span className="an-legend-hint">(+ / −)</span>}
            </button>
          );
        })}
      </div>

      <div className="an-chart-scroll">
        <svg
          width={svgW}
          height={height}
          viewBox={`0 0 ${svgW} ${height}`}
          className="an-chart-svg"
          role="img"
          aria-label="Monthly turnover bar chart comparing invoice amount, total expense, and balance per work site"
        >
          <defs>
            <linearGradient id="anGradInv" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38BDF8" />
              <stop offset="100%" stopColor="#0284C7" />
            </linearGradient>
            <linearGradient id="anGradExp" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#A78BFA" />
              <stop offset="100%" stopColor="#6366F1" />
            </linearGradient>
            <linearGradient id="anGradBalPos" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#34D399" />
              <stop offset="100%" stopColor="#059669" />
            </linearGradient>
            <linearGradient id="anGradBalNeg" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#F59E0B" />
              <stop offset="100%" stopColor="#DC2626" />
            </linearGradient>
          </defs>

          {/* Horizontal gridlines */}
          {scale.ticks.map((t) => {
            const y = yOf(t);
            const isZero = Math.abs(t) < 1e-6;
            return (
              <g key={t}>
                <line
                  x1={padL}
                  y1={y}
                  x2={svgW - padR}
                  y2={y}
                  className={isZero ? 'an-axis-zero' : 'an-grid-line'}
                />
                <text
                  x={padL - 10}
                  y={y + 4}
                  textAnchor="end"
                  className={`an-axis-tick${isZero ? ' is-zero' : ''}`}
                >
                  {formatMetricValue(t, 'currency', true)}
                </text>
              </g>
            );
          })}

          {/* Y axis unit label */}
          <text
            x={16}
            y={padT + plotH / 2}
            textAnchor="middle"
            transform={`rotate(-90 16 ${padT + plotH / 2})`}
            className="an-axis-title"
          >
            AED
          </text>

          {/* Bars per site + Grand Total */}
          {categories.map((cat, idx) => {
            const gx = padL + idx * groupW;
            const totalBarsW = activeSeries.length * barW + Math.max(0, activeSeries.length - 1) * barGap;
            const startX = gx + (groupW - totalBarsW) / 2;
            const isHovered = hoverIdx === idx;
            return (
              <g
                key={`${cat.site}-${idx}`}
                className="an-bar-group"
                onMouseMove={(e) => {
                  const rect = wrapRef.current?.getBoundingClientRect();
                  if (rect) {
                    setTipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
                  }
                  setHoverIdx(idx);
                }}
                onClick={() => setHoverIdx(hoverIdx === idx ? null : idx)}
              >
                <rect
                  x={gx + 2}
                  y={padT}
                  width={Math.max(4, groupW - 4)}
                  height={plotH}
                  rx={8}
                  className={`an-hover-band${isHovered ? ' is-active' : ''}`}
                />
                {cat.isTotal && idx > 0 && (
                  <line
                    x1={gx}
                    y1={padT}
                    x2={gx}
                    y2={padT + plotH + 4}
                    className="an-total-divider"
                  />
                )}
                {activeSeries.map((s, si) => {
                  const val = Number(cat[s.key] || 0);
                  const bx = startX + si * (barW + barGap);
                  const pos = val >= 0;
                  const yVal = yOf(val);
                  const by = pos ? yVal : yZero;
                  const bh = Math.max(val === 0 ? 2 : 3, Math.abs(yVal - yZero));
                  const fillId = s.key === 'balance' && val < 0 ? s.negGradId : s.gradId;
                  return (
                    <g key={s.key}>
                      <path
                        d={buildRoundedBarPath(bx, by, barW, bh, 5, pos)}
                        fill={`url(#${fillId})`}
                        opacity={hoverIdx != null && !isHovered ? 0.52 : 1}
                        className="an-bar-rect"
                      />
                      {showBarText && Math.abs(val) > 0.005 && (
                        <text
                          x={bx + barW / 2}
                          y={pos ? by - 6 : by + bh + 12}
                          textAnchor="middle"
                          className={`an-bar-val${val < 0 ? ' is-neg' : ''}`}
                        >
                          {formatMetricValue(val, 'currency', true)}
                        </text>
                      )}
                    </g>
                  );
                })}
                <text
                  x={gx + groupW / 2}
                  y={height - 26}
                  textAnchor="middle"
                  className={`an-x-label${cat.isTotal ? ' is-total' : ''}`}
                >
                  {truncateLabel(cat.site, groupW > 130 ? 20 : 13)}
                </text>
                <text
                  x={gx + groupW / 2}
                  y={height - 10}
                  textAnchor="middle"
                  className={`an-x-sub${Number(cat.profitPct || 0) < 0 ? ' is-neg' : ' is-pos'}`}
                >
                  {cat.invoiceAmount > 0 ? `${Number(cat.profitPct || 0).toFixed(1)}% profit` : 'No invoice'}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {hovered && (
        <div
          className="an-tooltip"
          style={{
            left: Math.min(Math.max(12, tipPos.x + 14), Math.max(12, containerW - 246)),
            top: Math.max(8, tipPos.y - 16),
          }}
        >
          <div className="an-tip-title">{hovered.site}</div>
          <div className="an-tip-row">
            <span><i style={{ background: '#0EA5E9' }} />Invoice Amount</span>
            <strong>{formatMetricValue(hovered.invoiceAmount, 'currency')}</strong>
          </div>
          <div className="an-tip-row">
            <span><i style={{ background: '#8B5CF6' }} />Total Expense</span>
            <strong>{formatMetricValue(hovered.totalExpense, 'currency')}</strong>
          </div>
          <div className="an-tip-divider" />
          <div className="an-tip-row">
            <span><i style={{ background: hovered.balance >= 0 ? '#10B981' : '#EF4444' }} />Balance</span>
            <strong className={hovered.balance >= 0 ? 'an-pos' : 'an-neg'}>
              {formatMetricValue(hovered.balance, 'currency')}
            </strong>
          </div>
          <div className="an-tip-row">
            <span>Profit %</span>
            <strong className={hovered.profitPct >= 0 ? 'an-pos' : 'an-neg'}>
              {Number(hovered.profitPct || 0).toFixed(2)}%
            </strong>
          </div>
          <div className="an-tip-divider" />
          <div className="an-tip-meta">
            <span>Ext: {formatMetricValue(hovered.extSalary, 'currency', true)}</span>
            <span>Comp: {formatMetricValue(hovered.companySalary, 'currency', true)}</span>
            <span>OH: {formatMetricValue(hovered.otherExpense, 'currency', true)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function MultiSeriesChart({
  data = [],
  series = [],
  chartType = 'bar',
  format = 'number',
  height = 320,
  emptyText = 'No data matches the selected filters and period.',
  hiddenKeys = null,
  onToggleKey = null,
  yUnitLabel = '',
}) {
  const wrapRef = useRef(null);
  const containerW = useContainerWidth(wrapRef, 680);
  const [localHidden, setLocalHidden] = useState({});
  const [hoverIdx, setHoverIdx] = useState(null);
  const [tipPos, setTipPos] = useState({ x: 0, y: 0 });
  const uidRef = useRef(`ms-${Math.random().toString(36).slice(2, 8)}`);

  const effectiveHidden = hiddenKeys || localHidden;
  const activeSeries = useMemo(
    () => series.filter((s) => !effectiveHidden[s.key]),
    [series, effectiveHidden]
  );

  const toggleSeries = (key) => {
    if (onToggleKey) {
      onToggleKey(key);
      return;
    }
    setLocalHidden((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      if (series.every((s) => next[s.key])) return prev;
      return next;
    });
  };

  const scale = useMemo(() => {
    let minV = 0;
    let maxV = 0;
    if (chartType === 'stacked') {
      for (const d of data) {
        let posSum = 0;
        let negSum = 0;
        for (const s of activeSeries) {
          const v = Number(d.values?.[s.key] ?? d[s.key] ?? 0);
          if (v >= 0) posSum += v;
          else negSum += v;
        }
        if (posSum > maxV) maxV = posSum;
        if (negSum < minV) minV = negSum;
      }
    } else {
      for (const d of data) {
        for (const s of activeSeries) {
          const v = Number(d.values?.[s.key] ?? d[s.key] ?? 0);
          if (v > maxV) maxV = v;
          if (v < minV) minV = v;
        }
      }
    }
    if (format === 'percent' && minV >= 0 && maxV > 0 && maxV <= 100) {
      return { min: 0, max: 100, step: 25, ticks: [0, 25, 50, 75, 100] };
    }
    if (minV === 0 && maxV === 0) {
      return format === 'percent'
        ? { min: 0, max: 100, step: 25, ticks: [0, 25, 50, 75, 100] }
        : niceScale(0, 10, 5);
    }
    const pad = Math.max(Math.abs(maxV), Math.abs(minV)) * 0.08;
    return niceScale(minV < 0 ? minV - pad * 0.5 : 0, maxV > 0 ? maxV + pad : 0, 5);
  }, [data, activeSeries, chartType, format]);

  if (!data.length || !activeSeries.length) {
    return (
      <div className="an-empty-chart">
        <p>{emptyText}</p>
      </div>
    );
  }

  const padL = format === 'currency' ? 74 : 54;
  const padR = 20;
  const padT = 20;
  const rotateX = data.length > 10;
  const padB = rotateX ? 64 : 44;

  const minCatW = chartType === 'bar'
    ? Math.max(40, activeSeries.length * 14 + 14)
    : chartType === 'stacked'
      ? 38
      : 34;
  const svgW = Math.max(containerW, padL + padR + data.length * minCatW);
  const plotW = Math.max(120, svgW - padL - padR);
  const plotH = Math.max(150, height - padT - padB);
  const range = Math.max(1e-6, scale.max - scale.min);
  const yOf = (v) => padT + ((scale.max - v) / range) * plotH;
  const yZero = yOf(0);
  const slotW = plotW / data.length;
  const xCenterOf = (i) => padL + slotW * i + slotW / 2;

  // Decide how often to show x-axis labels so text never overlaps
  const labelStride = Math.max(1, Math.ceil((rotateX ? 44 : 76) / slotW));

  const getVal = (d, key) => Number(d.values?.[key] ?? d[key] ?? 0);
  const hovered = hoverIdx != null ? data[hoverIdx] : null;
  const uid = uidRef.current;

  return (
    <div className="an-chart-shell" ref={wrapRef} onMouseLeave={() => setHoverIdx(null)}>
      {series.length > 1 && (
        <div className="an-chart-legend">
          {series.map((s) => {
            const isOff = Boolean(effectiveHidden[s.key]);
            return (
              <button
                key={s.key}
                type="button"
                className={`an-legend-pill${isOff ? ' is-off' : ''}`}
                onClick={() => toggleSeries(s.key)}
              >
                <span className="an-legend-swatch" style={{ background: s.color }} />
                <span>{s.label}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="an-chart-scroll">
        <svg
          width={svgW}
          height={height}
          viewBox={`0 0 ${svgW} ${height}`}
          className="an-chart-svg"
          role="img"
          aria-label="Analytics trend chart"
        >
          <defs>
            {activeSeries.map((s) => (
              <linearGradient key={s.key} id={`${uid}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity={chartType === 'area' ? '0.42' : '0.96'} />
                <stop offset="100%" stopColor={s.color} stopOpacity={chartType === 'area' ? '0.02' : '0.72'} />
              </linearGradient>
            ))}
          </defs>

          {scale.ticks.map((t) => {
            const y = yOf(t);
            const isZero = Math.abs(t) < 1e-6;
            return (
              <g key={t}>
                <line
                  x1={padL}
                  y1={y}
                  x2={svgW - padR}
                  y2={y}
                  className={isZero ? 'an-axis-zero' : 'an-grid-line'}
                />
                <text
                  x={padL - 9}
                  y={y + 4}
                  textAnchor="end"
                  className={`an-axis-tick${isZero ? ' is-zero' : ''}`}
                >
                  {formatMetricValue(t, format, true)}
                </text>
              </g>
            );
          })}

          {yUnitLabel && (
            <text
              x={14}
              y={padT + plotH / 2}
              textAnchor="middle"
              transform={`rotate(-90 14 ${padT + plotH / 2})`}
              className="an-axis-title"
            >
              {yUnitLabel}
            </text>
          )}

          {/* Hover bands */}
          {data.map((d, i) => (
            <rect
              key={`hb-${i}`}
              x={padL + i * slotW}
              y={padT}
              width={slotW}
              height={plotH}
              className={`an-hover-band${hoverIdx === i ? ' is-active' : ''}`}
              onMouseMove={(e) => {
                const rect = wrapRef.current?.getBoundingClientRect();
                if (rect) setTipPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
                setHoverIdx(i);
              }}
              onClick={() => setHoverIdx(hoverIdx === i ? null : i)}
            />
          ))}

          {/* Grouped Bars */}
          {chartType === 'bar' && data.map((d, i) => {
            const gx = padL + i * slotW;
            const gap = activeSeries.length > 1 ? 3 : 0;
            const bw = Math.max(4, Math.min(34, (slotW * 0.72 - gap * (activeSeries.length - 1)) / activeSeries.length));
            const totalW = bw * activeSeries.length + gap * (activeSeries.length - 1);
            const sx = gx + (slotW - totalW) / 2;
            const dimmed = hoverIdx != null && hoverIdx !== i;
            return (
              <g key={`bg-${i}`} pointerEvents="none">
                {activeSeries.map((s, si) => {
                  const val = getVal(d, s.key);
                  if (Math.abs(val) < 1e-6) return null;
                  const pos = val >= 0;
                  const yVal = yOf(val);
                  const by = pos ? yVal : yZero;
                  const bh = Math.max(2, Math.abs(yVal - yZero));
                  return (
                    <path
                      key={s.key}
                      d={buildRoundedBarPath(sx + si * (bw + gap), by, bw, bh, Math.min(4, bw / 2), pos)}
                      fill={val < 0 && s.negColor ? s.negColor : `url(#${uid}-${s.key})`}
                      opacity={dimmed ? 0.5 : 1}
                    />
                  );
                })}
              </g>
            );
          })}

          {/* Stacked Bars */}
          {chartType === 'stacked' && data.map((d, i) => {
            const bw = Math.max(8, Math.min(38, slotW * 0.62));
            const bx = xCenterOf(i) - bw / 2;
            let posCursor = 0;
            let negCursor = 0;
            const dimmed = hoverIdx != null && hoverIdx !== i;
            return (
              <g key={`sb-${i}`} pointerEvents="none">
                {activeSeries.map((s) => {
                  const val = getVal(d, s.key);
                  if (Math.abs(val) < 1e-6) return null;
                  if (val > 0) {
                    const yTop = yOf(posCursor + val);
                    const yBot = yOf(posCursor);
                    posCursor += val;
                    return (
                      <rect
                        key={s.key}
                        x={bx}
                        y={yTop}
                        width={bw}
                        height={Math.max(1, yBot - yTop)}
                        rx={2}
                        fill={s.color}
                        opacity={dimmed ? 0.5 : 0.94}
                      />
                    );
                  }
                  const yTop = yOf(negCursor);
                  const yBot = yOf(negCursor + val);
                  negCursor += val;
                  return (
                    <rect
                      key={s.key}
                      x={bx}
                      y={yTop}
                      width={bw}
                      height={Math.max(1, yBot - yTop)}
                      rx={2}
                      fill={s.negColor || s.color}
                      opacity={dimmed ? 0.5 : 0.94}
                    />
                  );
                })}
              </g>
            );
          })}

          {/* Line & Area */}
          {(chartType === 'line' || chartType === 'area') && activeSeries.map((s) => {
            const pts = data.map((d, i) => ({ x: xCenterOf(i), y: yOf(getVal(d, s.key)), v: getVal(d, s.key) }));
            const linePath = buildSmoothLinePath(pts, padT, padT + plotH);
            const areaPath = pts.length > 1
              ? `${linePath} L${pts[pts.length - 1].x.toFixed(2)},${yZero.toFixed(2)} L${pts[0].x.toFixed(2)},${yZero.toFixed(2)} Z`
              : '';
            return (
              <g key={s.key} pointerEvents="none">
                {chartType === 'area' && areaPath && (
                  <path d={areaPath} fill={`url(#${uid}-${s.key})`} />
                )}
                <path
                  d={linePath}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {pts.map((p, i) => {
                  const showDot = hoverIdx === i || data.length <= 24;
                  if (!showDot) return null;
                  return (
                    <circle
                      key={i}
                      cx={p.x}
                      cy={p.y}
                      r={hoverIdx === i ? 5 : 3}
                      fill={s.color}
                      stroke="var(--an-dot-ring, #0B1221)"
                      strokeWidth={hoverIdx === i ? 2.2 : 1.5}
                    />
                  );
                })}
              </g>
            );
          })}

          {/* Crosshair guide */}
          {hoverIdx != null && (chartType === 'line' || chartType === 'area') && (
            <line
              x1={xCenterOf(hoverIdx)}
              y1={padT}
              x2={xCenterOf(hoverIdx)}
              y2={padT + plotH}
              className="an-crosshair"
              pointerEvents="none"
            />
          )}

          {/* X-axis labels */}
          {data.map((d, i) => {
            const lastIdx = data.length - 1;
            const prevPrinted = Math.floor(lastIdx / labelStride) * labelStride;
            const isForcedLast = i === lastIdx && lastIdx - prevPrinted >= Math.max(1, Math.round(labelStride * 0.8));
            if (i % labelStride !== 0 && !isForcedLast) return null;
            const cx = xCenterOf(i);
            const lbl = truncateLabel(d.label, rotateX ? 14 : 16);
            if (rotateX) {
              return (
                <text
                  key={`xl-${i}`}
                  x={cx}
                  y={padT + plotH + 16}
                  textAnchor="end"
                  transform={`rotate(-32 ${cx} ${padT + plotH + 16})`}
                  className="an-x-label-sm"
                >
                  {lbl}
                </text>
              );
            }
            return (
              <text
                key={`xl-${i}`}
                x={cx}
                y={height - 16}
                textAnchor="middle"
                className="an-x-label-sm"
              >
                {lbl}
              </text>
            );
          })}
        </svg>
      </div>

      {hovered && (
        <div
          className="an-tooltip"
          style={{
            left: Math.min(Math.max(12, tipPos.x + 14), Math.max(12, containerW - 236)),
            top: Math.max(8, tipPos.y - 14),
          }}
        >
          <div className="an-tip-title">{hovered.fullLabel || hovered.label}</div>
          {activeSeries.map((s) => {
            const val = getVal(hovered, s.key);
            return (
              <div key={s.key} className="an-tip-row">
                <span><i style={{ background: val < 0 && s.negColor ? s.negColor : s.color }} />{s.label}</span>
                <strong className={s.key === 'balance' || s.key === 'profitPct' ? (val >= 0 ? 'an-pos' : 'an-neg') : ''}>
                  {formatMetricValue(val, s.format || format)}
                </strong>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function DonutShareChart({ segments = [], format = 'currency', centerLabel = 'Total', size = 160 }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const filtered = segments.filter((s) => Number(s.value) > 0);
  const total = filtered.reduce((s, x) => s + Number(x.value || 0), 0);
  const radius = size * 0.375;
  const stroke = size * 0.14;
  const circ = 2 * Math.PI * radius;

  if (total <= 0) {
    return (
      <div className="an-donut-empty">
        <div className="an-donut-ring-empty" style={{ width: size * 0.78, height: size * 0.78 }} />
        <p>No values in this period</p>
      </div>
    );
  }

  let offset = 0;
  const hovered = hoverIdx != null ? filtered[hoverIdx] : null;
  const formatRowAmt = (v) => (format === 'currency'
    ? `AED ${Math.round(Number(v) || 0).toLocaleString()}`
    : formatMetricValue(v, format, false));

  return (
    <div className="an-donut-layout">
      <div className="an-donut-svg-wrap" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="an-donut-svg">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            className="an-donut-track"
            strokeWidth={stroke}
          />
          {filtered.map((seg, i) => {
            const pct = Number(seg.value) / total;
            const dash = Math.max(2, pct * circ);
            const segOffset = offset;
            offset += pct * circ;
            const isActive = hoverIdx === i;
            return (
              <circle
                key={seg.label}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={isActive ? stroke + 4 : stroke}
                strokeDasharray={`${dash} ${circ - dash}`}
                strokeDashoffset={-segOffset}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
                opacity={hoverIdx != null && !isActive ? 0.42 : 1}
                style={{ transition: 'stroke-width 0.18s ease, opacity 0.18s ease', cursor: 'pointer' }}
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
              />
            );
          })}
        </svg>
        <div className="an-donut-center">
          <span className="an-donut-center-lbl">{hovered ? hovered.label : centerLabel}</span>
          <strong className="an-donut-center-val">
            {hovered ? formatMetricValue(hovered.value, format, true) : formatMetricValue(total, format, true)}
          </strong>
          <span className="an-donut-center-pct">
            {hovered ? `${((hovered.value / total) * 100).toFixed(1)}%` : `${filtered.length} items`}
          </span>
        </div>
      </div>

      <div className="an-donut-legend">
        {filtered.map((seg, i) => {
          const pct = (Number(seg.value) / total) * 100;
          return (
            <div
              key={seg.label}
              className={`an-donut-item${hoverIdx === i ? ' is-active' : ''}`}
              style={{ '--seg-color': seg.color }}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
            >
              <div className="an-donut-item-top">
                <span className="an-donut-label-wrap">
                  <span className="an-donut-dot" style={{ background: seg.color }} />
                  <span className="an-donut-name">{seg.label}</span>
                </span>
                <span className="an-donut-nums">
                  <strong className="an-donut-amt">{formatRowAmt(seg.value)}</strong>
                  <span className="an-donut-pct">{pct.toFixed(1)}%</span>
                </span>
              </div>
              <div className="an-donut-bar-track" aria-hidden="true">
                <div
                  className="an-donut-bar-fill"
                  style={{ width: `${Math.max(pct > 0 ? 1.5 : 0, Math.min(100, pct))}%`, background: seg.color }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
