import React, { useState, useEffect, useRef } from 'react';
import './BrandIntro.css';

export default function BrandIntro({ onComplete }) {
  // stages: 'playing' (0..5.75s) -> 'flash' (sudden white flash) -> 'reveal' (flash dissipates) -> 'done'
  const [stage, setStage] = useState('playing');
  const [showBrandText, setShowBrandText] = useState(false);
  const [visible, setVisible] = useState(true);
  const [isMuted, setIsMuted] = useState(true);
  const [videoStarted, setVideoStarted] = useState(false);
  const videoRef = useRef(null);
  const transitionStartedRef = useRef(false);

  useEffect(() => {
    // Attempt playback immediately on mount
    if (videoRef.current) {
      videoRef.current.muted = true;
      videoRef.current.play().catch(() => {
        // Fallback if browser policy blocks autoplay
        setTimeout(() => {
          if (!transitionStartedRef.current) triggerWhiteFlash();
        }, 5500);
      });
    }

    // Safety timeout: ensure site reveals even if video lags
    const safetyTimer = setTimeout(() => {
      if (!transitionStartedRef.current) triggerWhiteFlash();
    }, 6500);

    return () => {
      clearTimeout(safetyTimer);
    };
  }, []);

  function triggerWhiteFlash() {
    if (transitionStartedRef.current) return;
    transitionStartedRef.current = true;

    // 1. Sudden bright white flash as logo zooms into the screen
    setStage('flash');

    // 2. Once white covers the screen (120ms), switch to reveal stage so flash clears
    setTimeout(() => {
      setStage('reveal');
      // 3. Smoothly dissipate flash over 450ms, revealing the website underneath
      setTimeout(() => {
        setStage('done');
        setVisible(false);
        if (onComplete) onComplete();
      }, 450);
    }, 120);
  }

  function handleTimeUpdate() {
    if (!videoRef.current) return;
    const cur = videoRef.current.currentTime;

    if (cur > 0.05 && !videoStarted) {
      setVideoStarted(true);
    }

    // Reveal company text beneath logo at ~1.8s
    if (cur >= 1.8 && cur < 5.0 && !showBrandText) {
      setShowBrandText(true);
    }

    // Hide company text as the logo begins zooming into screen (~5.0s)
    if (cur >= 5.0 && showBrandText) {
      setShowBrandText(false);
    }

    // Trigger sudden white flash as white arrow fills the screen (~5.75s)
    if (cur >= 5.75 && !transitionStartedRef.current) {
      triggerWhiteFlash();
    }
  }

  function handleVideoEnded() {
    if (!transitionStartedRef.current) {
      triggerWhiteFlash();
    }
  }

  function handleSkip() {
    transitionStartedRef.current = true;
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

  const isPlaying = stage === 'playing';
  const isFlash = stage === 'flash';
  const isReveal = stage === 'reveal';
  const isDone = stage === 'done';

  return (
    <div className={`brand-intro-root ${isDone ? 'done-mode' : ''}`}>
      {/* 1. Main Stage: Video + Typography on Pitch-Black Screen */}
      <div className={`bi-main-stage ${isReveal || isDone ? 'hidden-stage' : ''}`}>
        <div className="bi-video-container">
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
        </div>

        {/* Company Title & Workforce System Badge */}
        <div
          className="bi-brand-info"
          style={{
            opacity: showBrandText ? 1 : 0,
            transform: showBrandText ? 'translateY(0) scale(1)' : 'translateY(16px) scale(0.95)',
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

      {/* 2. Sudden White Flash Overlay */}
      <div
        className={`bi-white-flash ${isFlash ? 'flash-in' : isReveal ? 'flash-out' : ''}`}
      />

      {/* 3. Top Controls: Sound Toggle & Skip Button */}
      {isPlaying && (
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
      title="Click to replay logo animation"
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
