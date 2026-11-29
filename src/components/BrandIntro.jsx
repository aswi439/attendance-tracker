import React, { useState, useEffect, useRef } from 'react';
import './BrandIntro.css';

/**
 * BrandIntro - Cinematic 1080p Brand Intro & White Flash Website Reveal
 * 
 * Stages:
 * 1. 'playing'     (0.0s - 4.7s)  : Logo assembly & electric ring rotation on pitch-black stage
 * 2. 'zooming'     (4.7s - 5.65s) : White arrow charges into camera lens, scaling to fill viewport
 * 3. 'whitescreen' (5.65s - 5.75s): Pure solid white screen takes over as arrow reaches maximum zoom
 * 4. 'flash'       (5.75s - 5.85s): Sudden blinding white flash burst with radial lens bloom
 * 5. 'reveal'      (5.85s - 6.40s): White flash smoothly dissipates directly to reveal the website
 * 6. 'done'        (6.40s+)       : Intro complete, unmounted
 */
export default function BrandIntro({ onComplete, forcePlay = false }) {
  const [stage, setStage] = useState('playing');
  const [showBrandText, setShowBrandText] = useState(false);
  const [visible, setVisible] = useState(true);
  const [isMuted, setIsMuted] = useState(true);
  const [videoStarted, setVideoStarted] = useState(false);
  const videoRef = useRef(null);
  const transitionStartedRef = useRef(false);
  const zoomingStartedRef = useRef(false);

  useEffect(() => {
    // Attempt playback immediately on mount
    if (videoRef.current) {
      videoRef.current.muted = true;
      videoRef.current.play().catch(() => {
        // Fallback if browser policy blocks autoplay
        setTimeout(() => {
          if (!transitionStartedRef.current) triggerWhiteSequence();
        }, 6000);
      });
    }

    // Safety timeout: ensure site reveals even if video fails or lags
    const safetyTimer = setTimeout(() => {
      if (!transitionStartedRef.current) triggerWhiteSequence();
    }, 9500);

    return () => {
      clearTimeout(safetyTimer);
    };
  }, []);

  function startZoom() {
    if (zoomingStartedRef.current) return;
    zoomingStartedRef.current = true;
    setShowBrandText(false);
    setStage('zooming');
  }

  function triggerWhiteSequence() {
    if (transitionStartedRef.current) return;
    transitionStartedRef.current = true;
    zoomingStartedRef.current = true;
    setShowBrandText(false);

    // Step 1: Pure white screen covers viewport as the white arrow fills the camera
    setStage('whitescreen');

    // Step 2: Sudden intense white flash burst
    setTimeout(() => {
      setStage('flash');

      // Step 3: Dissipate white flash smoothly to reveal the website directly underneath
      setTimeout(() => {
        setStage('reveal');

        // Step 4: After flash dissipation finishes (550ms), complete and unmount
        setTimeout(() => {
          setStage('done');
          setVisible(false);
          if (onComplete) onComplete();
        }, 550);
      }, 90);
    }, 85);
  }

  function handleTimeUpdate() {
    if (!videoRef.current || transitionStartedRef.current) return;
    const cur = videoRef.current.currentTime;

    if (cur > 0.05 && !videoStarted) {
      setVideoStarted(true);
    }

    // Reveal company text beneath logo at ~1.8s
    if (cur >= 1.8 && cur < 4.5 && !showBrandText && !zoomingStartedRef.current) {
      setShowBrandText(true);
    }

    // Hide company text and initiate camera zoom scale at ~4.7s
    if (cur >= 4.7 && !zoomingStartedRef.current) {
      startZoom();
    }

    // Trigger white screen and flash as white arrow charges into the camera at ~5.65s
    if (cur >= 5.65) {
      triggerWhiteSequence();
    }
  }

  function handleVideoEnded() {
    if (!transitionStartedRef.current) {
      triggerWhiteSequence();
    }
  }

  function handleSkip() {
    transitionStartedRef.current = true;
    zoomingStartedRef.current = true;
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
  const isZooming = stage === 'zooming';
  const isWhiteScreen = stage === 'whitescreen';
  const isFlash = stage === 'flash';
  const isReveal = stage === 'reveal';
  const isDone = stage === 'done';

  // Black stage is rendered only during playing and zooming
  const showBlackStage = isPlaying || isZooming;
  // White overlay is active during whitescreen, flash, and reveal
  const isWhiteActive = isWhiteScreen || isFlash || isReveal;
  // Root becomes transparent during white phases so dissipating flash reveals the website
  const isTransparentRoot = isWhiteActive || isDone;

  return (
    <div
      className={`brand-intro-root ${isTransparentRoot ? 'transparent-root' : ''} ${
        isDone ? 'done-mode' : ''
      }`}
    >
      {/* 1. Black Cinema Stage (Fullscreen Video + Centered Brand Typography) */}
      {showBlackStage && (
        <div className="bi-main-stage">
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
              onLoadedData={() => setVideoStarted(true)}
              className={`bi-video-player ${isZooming ? 'bi-video-zooming' : ''}`}
            />
          </div>

          {/* Company Title & Workforce System Badge */}
          <div
            className="bi-brand-info"
            style={{
              opacity: showBrandText ? 1 : 0,
              transform: showBrandText
                ? 'translateX(-50%) translateY(0)'
                : 'translateX(-50%) translateY(16px)',
            }}
          >
            <h1 className="bi-title">AL TABA</h1>
            <div className="bi-subtitle">General Contracting &amp; Manpower Supply</div>

            <div className="bi-tag-badge">
              <span className="bi-status-dot" />
              <span>WorkTrack Attendance System</span>
            </div>
          </div>

          {/* Top Controls: Sound Toggle & Skip Button */}
          <div
            className="bi-top-controls"
            style={{
              opacity: isZooming ? 0 : 1,
              pointerEvents: isZooming ? 'none' : 'auto',
            }}
          >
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
        </div>
      )}

      {/* 2. White Screen & Flash Burst Overlay */}
      {isWhiteActive && (
        <div
          className={`bi-white-curtain ${
            isWhiteScreen
              ? 'curtain-in'
              : isFlash
              ? 'flash-burst'
              : isReveal
              ? 'flash-reveal'
              : ''
          }`}
        >
          {/* Subtle radial light core for high-end cinematic lens bloom */}
          <div className="bi-flash-core" />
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
