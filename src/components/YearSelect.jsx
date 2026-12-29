import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Scrollable year dropdown displaying ~5-6 years at a time with a smooth scrollbar,
 * avoiding Chrome's tall native <select> popup that dumps every year at once.
 */
export default function YearSelect({
  value,
  options = [],
  onChange,
  variant = 'select', // 'pill' | 'capsule' | 'select'
  className = '',
  ariaLabel = 'Select year',
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0, width: 108 });
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const selectedStr = String(value ?? '');

  const updatePos = () => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const menuW = Math.max(r.width, 96);
    const spaceBelow = window.innerHeight - r.bottom;
    const estH = 204;
    const openUp = spaceBelow < estH + 16 && r.top > estH + 16;
    const top = openUp ? Math.max(8, r.top - estH - 6) : Math.min(window.innerHeight - estH - 8, r.bottom + 6);
    const left = Math.max(8, Math.min(window.innerWidth - menuW - 8, r.left));
    setPos({ top, left, width: menuW });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
    const activeEl = menuRef.current?.querySelector('.yr-sel-opt.is-selected');
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [open, selectedStr]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (triggerRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const idx = options.findIndex((o) => String(o) === selectedStr);
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        const nextIdx = Math.max(0, Math.min(options.length - 1, (idx < 0 ? 0 : idx) + delta));
        if (options[nextIdx] !== undefined) onChange(String(options[nextIdx]));
      }
    };
    const onScrollOrResize = (e) => {
      if (e.type === 'scroll' && menuRef.current?.contains(e.target)) return;
      updatePos();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open, options, selectedStr, onChange]);

  const variantCls =
    variant === 'pill'
      ? 'ad-pill-select yr-sel-pill'
      : variant === 'capsule'
        ? 'pa-capsule-select yr-sel-capsule'
        : 'ad-select yr-sel-std';

  return (
    <div className={`yr-sel-wrap${variant === 'pill' ? ' is-pill' : ''}`}>
      <button
        ref={triggerRef}
        type="button"
        className={`${variantCls} yr-sel-trigger${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        data-value={selectedStr}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{selectedStr}</span>
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="yr-sel-menu"
            role="listbox"
            aria-label={ariaLabel}
            style={{ top: pos.top, left: pos.left, width: pos.width }}
          >
            {options.map((y) => {
              const s = String(y);
              const isSel = s === selectedStr;
              return (
                <button
                  key={s}
                  type="button"
                  role="option"
                  aria-selected={isSel}
                  className={`yr-sel-opt${isSel ? ' is-selected' : ''}`}
                  onClick={() => {
                    onChange(s);
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                >
                  <span>{s}</span>
                  {isSel && <span className="yr-sel-check" aria-hidden="true">✓</span>}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}
