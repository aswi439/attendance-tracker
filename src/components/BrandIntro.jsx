import React, { useState, useEffect, useRef } from 'react';
import './BrandIntro.css';

/**
 * BrandIntro - Sleek, Refined Brand Intro & Cinematic White Flash Website Reveal
 * 
 * Stages:
 * 1. 'playing'     (0.0s - 4.7s)  : Logo assembly & glowing ring at sleek, elegant size (~240px)
 * 2. 'zooming'     (4.7s - 5.65s) : White arrow charges into camera lens, scaling to engulf viewport
 * 3. 'whitescreen' (5.65s - 5.75s): Pure solid white screen takes over as arrow reaches maximum zoom
 * 4. 'flash'       (5.75s - 5.85s): Sudden blinding white flash burst with radial bloom
 * 5. 'reveal'      (5.85s - 6.40s): White flash smoothly dissipates directly to reveal the website
 * 6. 'done'        (6.40s+)       : Intro complete, unmounted
 */
export default function BrandIntro({ onComplete, onRevealStart, forcePlay = false }) {
  const [stage, setStage] = useState('playing');
  const [showBrandText, setShowBrandText] = useState(false);
  const [visible, setVisible] = useState(true);
  const [videoStarted, setVideoStarted] = useState(false);
  const videoRef = useRef(null);
  const transitionStartedRef = useRef(false);
  const zoomingStartedRef = useRef(false);
  const brandTextShownRef = useRef(false);
  const timersRef = useRef([]);

  useEffect(() => {
    const video = videoRef.current;
    let rafId = 0;

    const checkProgress = () => {
      if (!video || transitionStartedRef.current) return;
      const cur = video.currentTime;

      if (cur >= 1.8 && cur < 4.5 && !brandTextShownRef.current && !zoomingStartedRef.current) {
        brandTextShownRef.current = true;
        setShowBrandText(true);
      }
      if (cur >= 4.7 && !zoomingStartedRef.current) {
        startZoom();
      }
      if (cur >= 5.65) {
        triggerWhiteSequence();
        return;
      }
      rafId = requestAnimationFrame(checkProgress);
    };

    if (video) {
      video.muted = true;
      video.play()
        .then(() => {
          setVideoStarted(true);
          rafId = requestAnimationFrame(checkProgress);
        })
        .catch(() => {
          const t = setTimeout(() => {
            if (!transitionStartedRef.current) triggerWhiteSequence();
          }, 6000);
          timersRef.current.push(t);
        });
    }

    // Safety timeout: ensure site reveals even if video fails or lags
    const safetyTimer = setTimeout(() => {
      if (!transitionStartedRef.current) triggerWhiteSequence();
    }, 9500);
    timersRef.current.push(safetyTimer);

    return () => {
      cancelAnimationFrame(rafId);
      timersRef.current.forEach(clearTimeout);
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

    // Immediately pause the 1080p intro video so GPU decoder is freed for the white reveal
    try { videoRef.current?.pause(); } catch {}
    if (onRevealStart) onRevealStart();

    // Step 1: Pure white screen covers viewport as the white arrow fills the camera
    setStage('whitescreen');

    // Step 2: Sudden intense white flash burst
    const t1 = setTimeout(() => {
      setStage('flash');

      // Step 3: Dissipate white flash smoothly to reveal the website directly underneath
      const t2 = setTimeout(() => {
        setStage('reveal');

        // Step 4: After flash dissipation finishes (550ms), complete and unmount
        const t3 = setTimeout(() => {
          setStage('done');
          setVisible(false);
          if (onComplete) onComplete();
        }, 550);
        timersRef.current.push(t3);
      }, 90);
      timersRef.current.push(t2);
    }, 85);
    timersRef.current.push(t1);
  }

  function handleTimeUpdate() {
    if (!videoRef.current || transitionStartedRef.current) return;
    const cur = videoRef.current.currentTime;

    if (cur > 0.05 && !videoStarted) {
      setVideoStarted(true);
    }

    // Reveal company text beneath logo at ~1.8s
    if (cur >= 1.8 && cur < 4.5 && !brandTextShownRef.current && !zoomingStartedRef.current) {
      brandTextShownRef.current = true;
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
      {/* 1. Black Cinema Stage (Centered Logo & Refined Typography) */}
      {showBlackStage && (
        <div className="bi-main-stage">
          <div className={`bi-video-container ${isZooming ? 'bi-container-zooming' : ''}`}>
            <video
              ref={videoRef}
              src="/logo-assembly.mp4"
              autoPlay
              muted
              playsInline
              preload="auto"
              onTimeUpdate={handleTimeUpdate}
              onEnded={handleVideoEnded}
              onPlay={() => setVideoStarted(true)}
              onLoadedData={() => setVideoStarted(true)}
              className={`bi-video-player ${isZooming ? 'bi-video-zooming' : ''}`}
            />
            <div className={`bi-zoom-glow ${isZooming ? 'active' : ''}`} aria-hidden="true" />
          </div>

          {/* Company Title & Workforce System Badge */}
          <div
            className="bi-brand-info"
            style={{
              opacity: showBrandText && !isZooming ? 1 : 0,
              transform: showBrandText && !isZooming
                ? 'translateY(0)'
                : 'translateY(12px)',
            }}
          >
            <h1 className="bi-title">AL TABA</h1>
            <div className="bi-subtitle">General Contracting &amp; Manpower Supply</div>

            <div className="bi-tag-badge">
              <span className="bi-status-dot" />
              <span>WorkTrack Attendance System</span>
            </div>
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
 * BrandLogoHeader - Reusable top header brand signature for Landing, Supervisor, and Admin
 * Seamlessly matches the live website background and classic design with zero box/capsule borders.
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
