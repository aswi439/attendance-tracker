import React, { useState, useEffect } from 'react';
import './BrandIntro.css';

export default function BrandIntro({ onComplete, forcePlay = false }) {
  // stages: 'enter' (0-800ms) -> 'present' (800-2100ms) -> 'glide' (2100-3000ms) -> 'done'
  const [stage, setStage] = useState('enter');
  const [glideCoords, setGlideCoords] = useState({ x: 0, y: 0, scale: 1 });
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    // Check if user already saw intro this session (unless forced via replay)
    if (!forcePlay) {
      const alreadySeen = sessionStorage.getItem('al_taba_intro_seen');
      if (alreadySeen) {
        setVisible(false);
        if (onComplete) onComplete();
        return;
      }
    }

    sessionStorage.setItem('al_taba_intro_seen', '1');

    // 1. Enter phase (logo springs into center, rings expand, sheen sweeps)
    const tPresent = setTimeout(() => {
      setStage('present');
    }, 750);

    // 2. Glide phase (logo drags/glides from center to the top navbar)
    const tGlide = setTimeout(() => {
      // Calculate delta to top-left header position
      const isMobile = window.innerWidth < 768;
      const targetY = -(window.innerHeight / 2 - 38);
      const targetX = isMobile ? 0 : -(window.innerWidth / 2 - 140);
      const targetScale = isMobile ? 0.18 : 0.22;

      setGlideCoords({ x: targetX, y: targetY, scale: targetScale });
      setStage('glide');
    }, 2100);

    // 3. Completion phase (overlay dissolves, site fully active)
    const tDone = setTimeout(() => {
      setStage('done');
      setVisible(false);
      if (onComplete) onComplete();
    }, 3050);

    return () => {
      clearTimeout(tPresent);
      clearTimeout(tGlide);
      clearTimeout(tDone);
    };
  }, [forcePlay, onComplete]);

  function handleSkip() {
    setStage('done');
    setVisible(false);
    sessionStorage.setItem('al_taba_intro_seen', '1');
    if (onComplete) onComplete();
  }

  if (!visible) return null;

  const isGlide = stage === 'glide';
  const isDone = stage === 'done';

  return (
    <div
      className={`brand-intro-overlay ${isGlide ? 'glide-mode' : ''}`}
      style={{
        opacity: isDone ? 0 : isGlide ? 0 : 1,
        backdropFilter: isGlide ? 'blur(0px)' : 'blur(16px)',
      }}
    >
      {/* Background Atmosphere & Futuristic Tech Grid */}
      <div className="bi-atmosphere" style={{ opacity: isGlide ? 0 : 1 }}>
        <div className="bi-grid" />
        <div className="bi-glow-aura" />
      </div>

      {/* Skip Button */}
      {stage !== 'glide' && (
        <button
          type="button"
          className="bi-skip-btn"
          onClick={handleSkip}
          title="Skip to portal"
        >
          <span>Skip</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      )}

      {/* Central Moving Stage */}
      <div
        className="bi-stage"
        style={{
          transform: isGlide
            ? `translate3d(${glideCoords.x}px, ${glideCoords.y}px, 0)`
            : 'translate3d(0, 0, 0)',
        }}
      >
        {/* Kinetic Logo Box */}
        <div
          className="bi-logo-frame"
          style={{
            transform: isGlide
              ? `scale(${glideCoords.scale})`
              : stage === 'enter'
              ? 'scale(0.85)'
              : 'scale(1)',
          }}
        >
          {/* Orbital Shockwave Rings (active during center stage) */}
          {!isGlide && (
            <>
              <div className="bi-ring bi-ring-1" />
              <div className="bi-ring bi-ring-2" />
              <div className="bi-ring bi-ring-3" />
            </>
          )}

          {/* Client Logo Image */}
          <img
            src="/client-logo.png"
            alt="AL TABA Logo"
            className="bi-logo-img"
          />

          {/* Kinetic Laser Shine Sweep across arrows */}
          {!isGlide && <div className="bi-shine-sweep" />}

          {/* Upward Comet Glide Trail */}
          {isGlide && <div className="bi-glide-trail" />}
        </div>

        {/* Company Title & Workforce System Badge */}
        <div
          className="bi-brand-info"
          style={{
            opacity: isGlide ? 0 : stage === 'present' ? 1 : 0,
            transform: isGlide
              ? 'translateY(30px) scale(0.9)'
              : stage === 'present'
              ? 'translateY(0) scale(1)'
              : 'translateY(16px) scale(0.95)',
          }}
        >
          <h1 className="bi-title">AL TABA</h1>
          <div className="bi-subtitle">General Contracting & Manpower Supply</div>

          <div className="bi-tag-badge">
            <span className="bi-status-dot" />
            <span>WorkTrack Attendance System</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * BrandLogoHeader - Reusable top header pill for Landing, Supervisor, and Admin
 * Displays the client logo and allows clicking to replay the cinematic intro.
 */
export function BrandLogoHeader({ onReplay, subtitle = 'Attendance System' }) {
  return (
    <button
      type="button"
      className="bi-replay-trigger"
      onClick={onReplay}
      title="Click to replay logo intro"
    >
      <div className="bi-docked-pill">
        <img src="/client-logo.png" alt="AL TABA" />
        <div className="bi-docked-text">
          <span className="bi-docked-name">AL TABA</span>
          <span className="bi-docked-sub">{subtitle}</span>
        </div>
      </div>
    </button>
  );
}
