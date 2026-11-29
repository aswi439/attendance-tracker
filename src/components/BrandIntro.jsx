import React, { useState, useEffect, useRef } from 'react';
import './BrandIntro.css';

export default function BrandIntro({ onComplete }) {
  // stages: 'assembly' (0..3.15s) -> 'glow' (holds for 1s) -> 'glide' (1.2s) -> 'done'
  const [stage, setStage] = useState('assembly');
  const [showBrandText, setShowBrandText] = useState(false);
  const [glideCoords, setGlideCoords] = useState({ x: 0, y: 0, scale: 1 });
  const [visible, setVisible] = useState(true);
  const [isMuted, setIsMuted] = useState(true);
  const [videoStarted, setVideoStarted] = useState(false);
  const videoRef = useRef(null);
  const stageRef = useRef(null);
  const logoRef = useRef(null);
  const assemblyDoneRef = useRef(false);
  const glideStartedRef = useRef(false);

  useEffect(() => {
    // Attempt playback immediately on mount
    if (videoRef.current) {
      videoRef.current.muted = true;
      videoRef.current.play().catch(() => {
        // Fallback if browser policy blocks autoplay
        setTimeout(() => {
          if (!assemblyDoneRef.current) handleAssemblyDone();
        }, 3400);
      });
    }

    // Safety timeout: ensure intro proceeds even if video lags
    const safetyTimer = setTimeout(() => {
      if (!assemblyDoneRef.current) handleAssemblyDone();
    }, 4500);

    return () => {
      clearTimeout(safetyTimer);
    };
  }, []);

  function handleAssemblyDone() {
    if (assemblyDoneRef.current) return;
    assemblyDoneRef.current = true;

    if (videoRef.current) {
      videoRef.current.pause();
    }

    // Step 1: Trigger Glow effect strictly inside the logo (pure black background preserved)
    setStage('glow');

    // Step 2: "the logo should be in that place for one more sec"
    // Hold centered for 1000ms, then smoothly glide to the corner
    setTimeout(() => {
      triggerGlide();
    }, 1000);
  }

  function triggerGlide() {
    if (glideStartedRef.current) return;
    glideStartedRef.current = true;

    // Calculate exact target coordinates of the header logo image
    const targetImg =
      document.querySelector('.bi-docked-logo-img') ||
      document.querySelector('.bi-docked-pill img');
    const logoEl = logoRef.current || document.querySelector('.bi-gliding-logo');

    let targetX = -(window.innerWidth / 2 - 60);
    let targetY = -(window.innerHeight / 2 - 36);
    let targetScale = 0.14;

    if (targetImg && logoEl) {
      const targetRect = targetImg.getBoundingClientRect();
      const currentRect = logoEl.getBoundingClientRect();

      const targetCenterX = targetRect.left + targetRect.width / 2;
      const targetCenterY = targetRect.top + targetRect.height / 2;
      const currentCenterX = currentRect.left + currentRect.width / 2;
      const currentCenterY = currentRect.top + currentRect.height / 2;

      targetX = targetCenterX - currentCenterX;
      targetY = targetCenterY - currentCenterY;
      targetScale = currentRect.width > 0 ? targetRect.width / currentRect.width : 0.14;
    }

    setGlideCoords({ x: targetX, y: targetY, scale: targetScale });
    setStage('glide');

    // Complete transition after 1200ms smooth glide & smudge dissolve
    setTimeout(() => {
      setStage('done');
      setVisible(false);
      if (onComplete) onComplete();
    }, 1200);
  }

  function handleTimeUpdate() {
    if (!videoRef.current) return;
    const cur = videoRef.current.currentTime;

    if (cur > 0.05 && !videoStarted) {
      setVideoStarted(true);
    }

    // Reveal company text as logo forms (~1.8s)
    if (cur >= 1.8 && !showBrandText) {
      setShowBrandText(true);
    }

    // When logo assembly finishes (~3.15s), trigger glow + 1s hold
    if (cur >= 3.15 && !assemblyDoneRef.current) {
      handleAssemblyDone();
    }
  }

  function handleVideoEnded() {
    if (!assemblyDoneRef.current) {
      handleAssemblyDone();
    }
  }

  function handleSkip() {
    assemblyDoneRef.current = true;
    glideStartedRef.current = true;
    setStage('done');
    setVisible(false);
    if (onComplete) onComplete();
  }

  function toggleSound(e) {
    e.stopPropagation();
    if (!videoRef.current) return;
    const nextMute = !isMuted;
    videoRef.current.muted = nextMute;
    setIsMuted(nextMute);
  }

  if (!visible) return null;

  const isGlowOrAfter = stage === 'glow' || stage === 'glide';
  const isGlide = stage === 'glide';
  const isDone = stage === 'done';

  return (
    <div className={`brand-intro-root ${isDone ? 'done-mode' : ''}`}>
      {/* 1. Black Smudge Curtain: Dissolves away independently so the logo NEVER fades out */}
      <div className={`bi-smudge-curtain ${isGlide ? 'dissolve' : ''}`} />

      {/* 2. Top Controls: Sound Toggle & Skip Button */}
      {!isGlide && (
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

      {/* 3. Central Stage: Glides smoothly into the corner with 100% constant opacity */}
      <div
        ref={stageRef}
        className="bi-stage"
        style={{
          transform: isGlide
            ? `translate3d(${glideCoords.x}px, ${glideCoords.y}px, 0) scale(${glideCoords.scale})`
            : 'translate3d(0, 0, 0) scale(1)',
        }}
      >
        <div className="bi-video-container">
          {/* Exact Video Assembly Player (Watermark-free, pure black background) */}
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
            className={`bi-video-player ${isGlowOrAfter ? 'hidden-glow' : ''}`}
          />

          {/* Gliding Transparent Logo with In-Logo Shimmer Flare */}
          <div className={`bi-gliding-logo-wrap ${isGlowOrAfter ? 'active' : (!videoStarted ? 'buffering' : 'hidden')}`}>
            <img
              ref={logoRef}
              src="/client-logo.png"
              alt="AL TABA Logo"
              className={`bi-gliding-logo ${isGlowOrAfter ? 'blooming' : ''}`}
            />
            {/* Shimmer Light Flare Sweep strictly across the logo */}
            <div className={`bi-shimmer-flare ${isGlowOrAfter ? 'active' : ''}`} />
          </div>
        </div>

        {/* Company Title & Workforce System Badge */}
        <div
          className="bi-brand-info"
          style={{
            opacity: isGlide ? 0 : showBrandText ? 1 : 0,
            transform: isGlide
              ? 'translateY(24px) scale(0.92)'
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
        <img src="/client-logo.png" alt="AL TABA" className="bi-docked-logo-img" />
        <div className="bi-docked-text">
          <span className="bi-docked-name">AL TABA</span>
          <span className="bi-docked-sub">{subtitle}</span>
        </div>
      </div>
    </button>
  );
}
