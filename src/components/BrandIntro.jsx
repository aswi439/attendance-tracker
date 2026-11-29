import React, { useState, useEffect, useRef } from 'react';
import './BrandIntro.css';

export default function BrandIntro({ onComplete }) {
  // stages: 'assembly' -> 'glide' -> 'done'
  const [stage, setStage] = useState('assembly');
  const [showBrandText, setShowBrandText] = useState(false);
  const [glideCoords, setGlideCoords] = useState({ x: 0, y: 0, scale: 1 });
  const [visible, setVisible] = useState(true);
  const [isMuted, setIsMuted] = useState(true);
  const [videoStarted, setVideoStarted] = useState(false);
  const videoRef = useRef(null);
  const glideStartedRef = useRef(false);

  useEffect(() => {
    // Attempt playback immediately on mount
    if (videoRef.current) {
      videoRef.current.muted = true;
      videoRef.current.play().catch(() => {
        // Fallback if browser prevents autoplay
        setTimeout(() => {
          if (!glideStartedRef.current) {
            triggerGlide();
          }
        }, 3200);
      });
    }

    // Safety timeout: if video is blocked or CDN lags, proceed after 4.5s
    const safetyTimer = setTimeout(() => {
      if (!glideStartedRef.current) {
        triggerGlide();
      }
    }, 4500);

    return () => {
      clearTimeout(safetyTimer);
    };
  }, []);

  function triggerGlide() {
    if (glideStartedRef.current) return;
    glideStartedRef.current = true;

    const isMobile = window.innerWidth < 768;
    const targetY = -(window.innerHeight / 2 - 38);
    const targetX = isMobile ? 0 : -(window.innerWidth / 2 - 140);
    const targetScale = isMobile ? 0.16 : 0.20;

    setGlideCoords({ x: targetX, y: targetY, scale: targetScale });
    setStage('glide');

    // Complete transition after 950ms glide
    setTimeout(() => {
      setStage('done');
      setVisible(false);
      if (onComplete) onComplete();
    }, 950);
  }

  function handleTimeUpdate() {
    if (!videoRef.current) return;
    const cur = videoRef.current.currentTime;

    if (cur > 0.1 && !videoStarted) {
      setVideoStarted(true);
    }

    // Reveal company text as logo forms
    if (cur >= 2.0 && !showBrandText) {
      setShowBrandText(true);
    }

    // Trigger glide when assembly is complete (~3.2s)
    if (cur >= 3.2 && !glideStartedRef.current) {
      triggerGlide();
    }
  }

  function handleVideoEnded() {
    if (!glideStartedRef.current) {
      triggerGlide();
    }
  }

  function handleSkip() {
    if (!glideStartedRef.current) {
      triggerGlide();
    } else {
      setStage('done');
      setVisible(false);
      if (onComplete) onComplete();
    }
  }

  function toggleSound(e) {
    e.stopPropagation();
    if (!videoRef.current) return;
    const nextMute = !isMuted;
    videoRef.current.muted = nextMute;
    setIsMuted(nextMute);
  }

  if (!visible) return null;

  const isGlide = stage === 'glide';
  const isDone = stage === 'done';

  return (
    <div
      className={`brand-intro-overlay ${isGlide ? 'glide-mode' : ''}`}
      style={{
        opacity: isDone ? 0 : isGlide ? 0 : 1,
        backdropFilter: isGlide ? 'blur(0px)' : 'blur(20px)',
      }}
    >
      {/* Background Atmosphere & Radial Glow */}
      <div className="bi-atmosphere" style={{ opacity: isGlide ? 0 : 1 }}>
        <div className="bi-grid" />
        <div className="bi-glow-aura" />
      </div>

      {/* Top Controls: Sound Toggle & Skip Button */}
      {stage !== 'glide' && (
        <div className="bi-top-controls">
          <button
            type="button"
            className="bi-ctrl-btn"
            onClick={toggleSound}
            title={isMuted ? 'Unmute Sound' : 'Mute Sound'}
          >
            {isMuted ? (
              <>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <line x1="23" y1="9" x2="17" y2="15" />
                  <line x1="17" y1="9" x2="23" y2="15" />
                </svg>
                <span>Sound Off</span>
              </>
            ) : (
              <>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />
                </svg>
                <span style={{ color: '#60a5fa' }}>Sound On</span>
              </>
            )}
          </button>

          <button
            type="button"
            className="bi-ctrl-btn bi-skip-btn"
            onClick={handleSkip}
            title="Skip to portal"
          >
            <span>Skip</span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </div>
      )}

      {/* Central Moving Stage that glides up to the header */}
      <div
        className="bi-stage"
        style={{
          transform: isGlide
            ? `translate3d(${glideCoords.x}px, ${glideCoords.y}px, 0)`
            : 'translate3d(0, 0, 0)',
        }}
      >
        {/* Exact Video Assembly Player */}
        <div
          className="bi-video-container"
          style={{
            transform: isGlide
              ? `scale(${glideCoords.scale})`
              : 'scale(1)',
          }}
        >
          {/* Static placeholder logo if video is buffering for a split second */}
          {!videoStarted && (
            <img
              src="/client-logo.png"
              alt="AL TABA Logo"
              className="bi-placeholder-logo"
            />
          )}

          <video
            ref={videoRef}
            src="/logo-assembly.mp4"
            autoPlay
            muted={isMuted}
            playsInline
            preload="auto"
            onTimeUpdate={handleTimeUpdate}
            onEnded={handleVideoEnded}
            onPlay={() => setVideoStarted(true)}
            className="bi-video-player"
          />

          {/* Upward Comet Glide Trail */}
          {isGlide && <div className="bi-glide-trail" />}
        </div>

        {/* Company Title & Workforce System Badge */}
        <div
          className="bi-brand-info"
          style={{
            opacity: isGlide ? 0 : showBrandText ? 1 : 0,
            transform: isGlide
              ? 'translateY(30px) scale(0.9)'
              : showBrandText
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
 * Displays the client logo and allows clicking to replay the exact cinematic intro.
 */
export function BrandLogoHeader({ onReplay, subtitle = 'Attendance System' }) {
  return (
    <button
      type="button"
      className="bi-replay-trigger"
      onClick={onReplay}
      title="Click to replay logo assembly animation"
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
