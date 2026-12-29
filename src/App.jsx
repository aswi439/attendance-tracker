import React, { useEffect, useState, createContext, useContext, lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { api } from './api.js';
import BrandIntro from './components/BrandIntro.jsx';

const Landing = lazy(() => import('./pages/Landing.jsx'));
const Login = lazy(() => import('./pages/Login.jsx'));
const Supervisor = lazy(() => import('./pages/Supervisor.jsx'));
const Admin = lazy(() => import('./pages/Admin.jsx'));
const WorkerDetail = lazy(() => import('./pages/WorkerDetail.jsx'));
const WorkerPublicVerify = lazy(() => import('./pages/WorkerPublicVerify.jsx'));

const ThemeContext = createContext();
export function useTheme() { return useContext(ThemeContext); }

export const IntroContext = createContext();
export function useIntro() { return useContext(IntroContext); }

export function useAuth() {
  const [me, setMe] = useState(undefined);
  useEffect(() => {
    api.me()
      .then((d) => setMe(d.role))
      .catch(() => setMe(null));
  }, []);
  const signOut = () => api.logout().finally(() => setMe(null));
  return { me, setMe, signOut };
}

function Guard({ role, me, children }) {
  if (me === undefined) return <div className="spin" />;
  if (!me) return <Navigate to={`/login/${role}`} replace />;
  if (me !== role) return <Navigate to="/" replace />;
  return children;
}

export default function App() {
  const { me, setMe, signOut } = useAuth();
  const [introKey, setIntroKey] = useState(0);
  // Skip auto-playing the 2MB intro video on page load so Chrome & mobile open instantly;
  // clicking the company logo still replays the full animated intro anytime.
  const [showIntro, setShowIntro] = useState(false);
  const [introActive, setIntroActive] = useState(false);

  const replayIntro = () => {
    try { sessionStorage.removeItem('al_taba_intro_seen'); } catch {}
    setIntroKey((k) => k + 1);
    setShowIntro(true);
    setIntroActive(true);
  };

  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem('wt-theme');
    return saved !== null ? saved === 'dark' : true;
  });
  const toggleTheme = () => setDark((d) => {
    const v = !d;
    localStorage.setItem('wt-theme', v ? 'dark' : 'light');
    return v;
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  }, [dark]);

  return (
    <ThemeContext.Provider value={{ dark, toggleTheme }}>
      <IntroContext.Provider value={{ replayIntro, introActive }}>
        {showIntro && (
          <BrandIntro
            key={introKey}
            forcePlay={introKey > 0}
            onRevealStart={() => {
              try { sessionStorage.setItem('al_taba_intro_seen', '1'); } catch {}
              setIntroActive(false);
            }}
            onComplete={() => {
              try { sessionStorage.setItem('al_taba_intro_seen', '1'); } catch {}
              setIntroActive(false);
              setShowIntro(false);
            }}
          />
        )}
        <Suspense fallback={<div className="spin" />}>
          <Routes>
            <Route path="/" element={<Landing me={me} setMe={setMe} />} />
            <Route path="/login/:portal" element={<Login me={me} setMe={setMe} />} />
            <Route path="/supervisor" element={<Guard role="supervisor" me={me}><Supervisor me={me} onSignOut={signOut} /></Guard>} />
            <Route path="/admin" element={<Guard role="admin" me={me}><Admin me={me} onSignOut={signOut} initialTab="dashboard" /></Guard>} />
            <Route path="/admin/attendance" element={<Guard role="admin" me={me}><Admin me={me} onSignOut={signOut} initialTab="presence" /></Guard>} />
            <Route path="/admin/track-record" element={<Guard role="admin" me={me}><Admin me={me} onSignOut={signOut} initialTab="trackrecord" /></Guard>} />
            <Route path="/admin/worker/:id" element={<Guard role="admin" me={me}><WorkerDetail me={me} onSignOut={signOut} /></Guard>} />
            <Route path="/verify/worker/:id" element={<WorkerPublicVerify />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </IntroContext.Provider>
    </ThemeContext.Provider>
  );
}
