import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useTheme, useIntro } from '../App.jsx';
import { BrandLogoHeader } from '../components/BrandIntro.jsx';

function BackgroundVideo({ paused }) {
  const ref = React.useRef(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (paused) {
      v.pause();
    } else {
      v.play().catch(() => {});
    }
  }, [paused]);

  return (
    <div className="bg" aria-hidden="true">
      <video ref={ref} className="bg-video" autoPlay={!paused} muted loop playsInline preload="metadata">
        <source
          src="https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20260809_012548_ef22562c-c0ae-4816-ad9d-f8922af4e6a7.mp4"
          type="video/mp4"
        />
      </video>
      <div className="bg-overlay" />
    </div>
  );
}

function LiveCounter() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let i = 0;
    const interval = setInterval(() => {
      i += Math.ceil(Math.random() * 3);
      if (i > 47) {
        setCount(47);
        clearInterval(interval);
        return;
      }
      setCount(i);
    }, 40);
    return () => clearInterval(interval);
  }, []);
  return <span className="live-count dot-matrix-stat">{count}</span>;
}

const PORTALS = {
  admin: {
    title: 'Admin Portal Login',
    sub: 'Sign in to view reports and attendance analytics.',
    demoUser: 'admin',
    demoPass: 'admin123',
    icon: '▦',
  },
  supervisor: {
    title: 'Supervisor Portal Login',
    sub: "Sign in to mark and manage today's attendance.",
    demoUser: 'supervisor',
    demoPass: 'supervisor123',
    icon: '✓',
  },
};

export default function Landing({ me, setMe }) {
  const { dark, toggleTheme } = useTheme();
  const { replayIntro, introActive } = useIntro() || {};
  const navigate = useNavigate();

  // If already logged in, redirect directly to portal
  useEffect(() => {
    if (me === 'admin') navigate('/admin', { replace: true });
    if (me === 'supervisor') navigate('/supervisor', { replace: true });
  }, [me, navigate]);

  const [activePortal, setActivePortal] = useState(null); // 'admin' | 'supervisor' | null
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function openPortalLogin(portalKey) {
    setActivePortal(portalKey);
    setError('');
    setUsername(PORTALS[portalKey].demoUser);
    setPassword(PORTALS[portalKey].demoPass);
  }

  function closePortalLogin() {
    setActivePortal(null);
    setError('');
  }

  async function handleLoginSubmit(e) {
    e.preventDefault();
    if (!activePortal) return;
    setBusy(true);
    setError('');
    try {
      await api.login(activePortal, username, password);
      if (setMe) setMe(activePortal);
      navigate(activePortal === 'admin' ? '/admin' : '/supervisor', { replace: true });
    } catch (err) {
      setError(err.message || 'Login failed. Please check credentials.');
      setBusy(false);
    }
  }

  const p = activePortal ? PORTALS[activePortal] : null;

  return (
    <div className="landing-premium has-video-bg">
      <BackgroundVideo paused={Boolean(introActive)} />

      {/* Top Brand Header Bar */}
      <div className="landing-top-bar" style={{
        position: 'fixed',
        top: '18px',
        left: '24px',
        right: '24px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        zIndex: 999,
        pointerEvents: 'auto',
      }}>
        <BrandLogoHeader onReplay={replayIntro} subtitle="Workforce Attendance" />

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '10px' }}>
          <button
            type="button"
            className="top-theme-btn"
            onClick={toggleTheme}
            title={dark ? 'Switch to Light mode' : 'Switch to Dark mode'}
            aria-label={dark ? 'Switch to Light mode' : 'Switch to Dark mode'}
          >
            {dark ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="5" />
                <line x1="12" y1="1" x2="12" y2="3" />
                <line x1="12" y1="21" x2="12" y2="23" />
                <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                <line x1="1" y1="12" x2="3" y2="12" />
                <line x1="21" y1="12" x2="23" y2="12" />
                <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {/* In-page Glassmorphism Login Card or Main Hero */}
      {activePortal && p ? (
        <div className="landing-login-wrap">
          <div className="landing-glass-card">
            <div className="landing-glass-header">
              <button
                type="button"
                className="landing-glass-back"
                onClick={closePortalLogin}
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                  <path
                    d="M13 8H3M7 4L3 8l4 4"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>Back</span>
              </button>

              <div className="portal-badge-pill">
                <span>{p.icon}</span> {activePortal.toUpperCase()}
              </div>
            </div>

            {/* Quick switcher between Admin and Supervisor */}
            <div className="portal-switch-tabs">
              <button
                type="button"
                className={`portal-tab ${activePortal === 'admin' ? 'active' : ''}`}
                onClick={() => openPortalLogin('admin')}
              >
                Admin Login
              </button>
              <button
                type="button"
                className={`portal-tab ${activePortal === 'supervisor' ? 'active' : ''}`}
                onClick={() => openPortalLogin('supervisor')}
              >
                Supervisor Login
              </button>
            </div>

            <h2>{p.title}</h2>
            <div className="landing-glass-sub">{p.sub}</div>

            {error && <div className="glass-error-msg">{error}</div>}

            <form onSubmit={handleLoginSubmit}>
              <div className="glass-field">
                <label>Username</label>
                <input
                  className="glass-input"
                  type="text"
                  autoFocus
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter username"
                />
              </div>

              <div className="glass-field">
                <label>Password</label>
                <input
                  className="glass-input"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                />
              </div>

              <button
                type="submit"
                className="glass-submit-btn"
                disabled={busy}
              >
                <span>{busy ? 'Signing in…' : 'Sign in'}</span>
                {!busy && (
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M3 8h10M9 4l4 4-4 4"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </button>
            </form>

            <div className="glass-hint">
              Demo credentials: <code>{p.demoUser}</code> / <code>{p.demoPass}</code>
            </div>
          </div>
        </div>
      ) : (
        <section className="hero-section">
          {/* Smart India Hackathon badge removed per blue marking */}

          <h1 className="hero-title editorial-title reveal" style={{ animationDelay: '200ms' }}>
            <span className="headline-line headline-line-1">Employee attendance,</span>
            <span className="headline-line headline-line-2"><em>tracked</em> properly.</span>
          </h1>

          <div className="hero-cta reveal" style={{ animationDelay: '350ms' }}>
            <button
              type="button"
              className="cta-btn primary"
              onClick={() => openPortalLogin('supervisor')}
            >
              <span>Supervisor Portal</span>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path
                  d="M3 8h10M9 4l4 4-4 4"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <button
              type="button"
              className="cta-btn secondary"
              onClick={() => openPortalLogin('admin')}
            >
              <span>Admin Portal</span>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path
                  d="M3 8h10M9 4l4 4-4 4"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </div>
        </section>
      )}

      {/* Bottom spacer for vertical balance */}
      <div className="landing-bottom-spacer" />
    </div>
  );
}
