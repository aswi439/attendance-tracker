// Shared lightweight passive scroll detector so ambient WebGL/canvas shaders
// pause cleanly during active scrolling (preventing GPU blur/compositor stalls)
// and resume smoothly once scrolling settles.
let scrolling = false;
let timer = 0;
let initialized = false;
const listeners = new Set();

function notify() {
  for (const fn of listeners) {
    try { fn(scrolling); } catch {}
  }
}

function init() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  const onScroll = () => {
    if (!scrolling) {
      scrolling = true;
      notify();
    }
    if (timer) clearTimeout(timer);
    timer = window.setTimeout(() => {
      scrolling = false;
      timer = 0;
      notify();
    }, 160);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
}

export function isScrollingNow() {
  init();
  return scrolling;
}

export function subscribeScroll(fn) {
  init();
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
