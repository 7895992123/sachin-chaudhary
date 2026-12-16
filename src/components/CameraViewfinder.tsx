import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  areFaceModelsLoaded,
  detectLiveFaceBox,
  type LiveFaceDetectionBox,
} from '../lib/faceEngine';

export interface CameraViewfinderHandle {
  captureCanvas: () => HTMLCanvasElement | null;
  getVideoElement: () => HTMLVideoElement | null;
}

interface CameraViewfinderProps {
  modelsReady: boolean;
  isScanning?: boolean;
  guidanceText?: string;
  onUploadFile?: (file: File) => void;
  heightClass?: string;
}

export const CameraViewfinder = React.forwardRef<CameraViewfinderHandle, CameraViewfinderProps>(
  function CameraViewfinder(
    {
      modelsReady,
      isScanning = false,
      guidanceText = 'Align student face inside the frame',
      onUploadFile,
      heightClass = 'h-[min(54svh,380px)] sm:h-[420px] lg:h-[460px]',
    },
    ref
  ) {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const cameraRequestIdRef = useRef(0);

    const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
    const [actualMirrored, setActualMirrored] = useState(true);
    const [cameraState, setCameraState] = useState<'starting' | 'live' | 'unavailable'>('starting');
    const [cameraError, setCameraError] = useState<string | null>(null);
    const [liveBox, setLiveBox] = useState<LiveFaceDetectionBox | null>(null);

    const stopStream = useCallback(() => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    }, []);

    const startCamera = useCallback(
      async (mode: 'user' | 'environment') => {
        const requestId = ++cameraRequestIdRef.current;
        stopStream();
        setCameraState('starting');
        setCameraError(null);
        setLiveBox(null);

        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setCameraState('unavailable');
          setCameraError('Camera API is unavailable in this browser. Upload a photo instead.');
          return;
        }

        try {
          let stream: MediaStream;
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: {
                facingMode: { exact: mode },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
              audio: false,
            });
          } catch (exactErr) {
            if (
              exactErr instanceof Error &&
              (exactErr.name === 'OverconstrainedError' || exactErr.name === 'NotFoundError')
            ) {
              stream = await navigator.mediaDevices.getUserMedia({
                video: {
                  facingMode: { ideal: mode },
                  width: { ideal: 1280 },
                  height: { ideal: 720 },
                },
                audio: false,
              });
            } else {
              throw exactErr;
            }
          }

          if (requestId !== cameraRequestIdRef.current) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }

          const trackFacing = stream.getVideoTracks()[0]?.getSettings().facingMode;
          const isMirrored = trackFacing ? trackFacing === 'user' : mode === 'user';
          setActualMirrored(isMirrored);

          streamRef.current = stream;
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            await videoRef.current.play();
          }

          if (requestId !== cameraRequestIdRef.current) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          setCameraState('live');
        } catch (err) {
          if (requestId !== cameraRequestIdRef.current) return;
          setCameraState('unavailable');
          const msg =
            err instanceof Error && err.name === 'NotAllowedError'
              ? 'Camera permission was denied. Allow camera access or upload a photo.'
              : 'No live camera detected. You can upload a photo to scan.';
          setCameraError(msg);
        }
      },
      [stopStream]
    );

    useEffect(() => {
      void startCamera(facingMode);
      return () => {
        cameraRequestIdRef.current += 1;
        stopStream();
      };
    }, [facingMode, startCamera, stopStream]);

    // Real-time face + 68-point landmark tracking loop
    useEffect(() => {
      if (cameraState !== 'live' || !modelsReady) {
        setLiveBox(null);
        return;
      }

      let cancelled = false;
      let timer: number | undefined;

      const tick = async () => {
        if (cancelled) return;
        const video = videoRef.current;
        if (video && areFaceModelsLoaded()) {
          try {
            const box = await detectLiveFaceBox(video, actualMirrored);
            if (!cancelled) {
              setLiveBox(box);
            }
          } catch {
            // Ignore transient frame read issues
          }
        }
        if (!cancelled) {
          timer = window.setTimeout(tick, 220);
        }
      };

      timer = window.setTimeout(tick, 180);
      return () => {
        cancelled = true;
        if (timer) window.clearTimeout(timer);
      };
    }, [cameraState, modelsReady, actualMirrored]);

    useImperativeHandle(
      ref,
      () => ({
        captureCanvas: () => {
          const video = videoRef.current;
          if (!video || cameraState !== 'live' || video.videoWidth === 0) {
            return null;
          }
          const canvas = document.createElement('canvas');
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) return null;
          if (actualMirrored) {
            ctx.translate(canvas.width, 0);
            ctx.scale(-1, 1);
          }
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          return canvas;
        },
        getVideoElement: () => videoRef.current,
      }),
      [cameraState, actualMirrored]
    );

    const handleSelectCamera = (mode: 'user' | 'environment') => {
      if (mode !== facingMode) {
        setFacingMode(mode);
      }
    };

    const quality = liveBox?.quality ?? 'no-face';
    const isLocked = quality === 'ready';
    const hasFace = Boolean(liveBox);
    const bracketColor = isLocked
      ? 'border-success'
      : hasFace
      ? 'border-warning'
      : 'border-accent-orange';
    const ovalBorder = isLocked ? 'border-success' : 'border-white/75';

    const statusBadgeText = (() => {
      if (cameraState === 'starting') return 'Connecting...';
      if (cameraState !== 'live') return 'Photo Mode';
      if (isLocked && liveBox) {
        return `Face Locked · ${Math.round(liveBox.score * 100)}%`;
      }
      if (hasFace) return 'Adjust Position';
      return 'Live Camera';
    })();

    const guidanceMessage = (() => {
      if (!modelsReady) return 'Loading face recognition models...';
      if (quality === 'ready') return 'Face aligned — hold steady and capture';
      if (quality === 'too-far') return 'Move closer so the face fills the frame';
      if (quality === 'off-center') return 'Center the face inside the oval guide';
      return guidanceText;
    })();

    return (
      <section
        aria-label="Live camera viewfinder"
        className="relative w-full rounded-xl overflow-hidden bg-light-inverse-surface border border-light-outline-variant shadow-sm"
      >
        <div className={`relative ${heightClass} w-full bg-light-inverse-surface flex items-center justify-center`}>
          {/* Live Video Element */}
          <video
            ref={videoRef}
            playsInline
            muted
            className={`absolute inset-0 w-full h-full object-cover ${
              actualMirrored ? '-scale-x-100' : ''
            } ${cameraState === 'live' ? 'opacity-100' : 'opacity-0'}`}
          />

          {/* Real-Time Face Bounding Box & Landmark Overlay */}
          {cameraState === 'live' && liveBox && (
            <div className="absolute inset-0 pointer-events-none z-10">
              <div
                style={{
                  left: `${Math.max(0, liveBox.x * 100)}%`,
                  top: `${Math.max(0, liveBox.y * 100)}%`,
                  width: `${Math.min(100, liveBox.width * 100)}%`,
                  height: `${Math.min(100, liveBox.height * 100)}%`,
                }}
                className={`absolute rounded-lg border-2 transition-all duration-150 ${
                  isLocked ? 'border-success bg-success/10' : 'border-accent-orange bg-accent-orange/10'
                }`}
              />
              {liveBox.landmarks.map((pt, idx) => (
                <span
                  key={idx}
                  style={{
                    left: `${pt.x * 100}%`,
                    top: `${pt.y * 100}%`,
                  }}
                  className={`absolute w-1.5 h-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ${
                    isLocked ? 'bg-success' : 'bg-accent-orange'
                  }`}
                />
              ))}
            </div>
          )}

          {/* Camera Standby / Unavailable Overlay */}
          {cameraState !== 'live' && (
            <div className="absolute inset-0 bg-light-inverse-surface flex flex-col items-center justify-center gap-3 px-6 text-center z-10">
              <span className="material-symbols-outlined text-[52px] text-light-inverse-on-surface/50" aria-hidden="true">
                {cameraState === 'starting' ? 'videocam' : 'no_photography'}
              </span>
              <p className="text-sm text-light-inverse-on-surface/90 max-w-xs">
                {cameraState === 'starting'
                  ? 'Starting camera feed...'
                  : cameraError || 'Camera unavailable.'}
              </p>
              {cameraState === 'unavailable' && (
                <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                  <button
                    type="button"
                    onClick={() => void startCamera(facingMode)}
                    className="min-h-[40px] px-4 py-1.5 rounded-full bg-light-surface-container-lowest text-light-primary text-xs font-semibold hover:opacity-95 transition-opacity cursor-pointer"
                  >
                    Retry Camera
                  </button>
                  {onUploadFile && (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[40px] px-4 py-1.5 rounded-full bg-accent-orange text-on-accent-orange text-xs font-semibold hover:opacity-95 transition-opacity cursor-pointer"
                    >
                      Upload Photo
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Top Viewfinder Status & Controls */}
          <div className="absolute top-2.5 inset-x-2.5 sm:top-3 sm:inset-x-3 flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 z-20">
            <span className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-full bg-light-surface-container-lowest/95 text-light-primary border border-light-outline-variant text-[11px] sm:text-xs font-semibold tabular-nums whitespace-nowrap">
              <span
                className={`inline-block w-2 h-2 rounded-full shrink-0 ${
                  cameraState === 'live'
                    ? isLocked
                      ? 'bg-success'
                      : 'bg-accent-orange'
                    : 'bg-light-outline'
                }`}
                aria-hidden="true"
              />
              <span>{statusBadgeText}</span>
            </span>

            <div className="flex items-center gap-1 sm:gap-1.5 ml-auto">
              {onUploadFile && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Upload photo from device"
                  title="Upload photo"
                  className="inline-flex items-center justify-center min-w-[36px] min-h-[36px] sm:min-w-[40px] sm:min-h-[40px] rounded-full bg-light-surface-container-lowest/90 text-light-primary hover:bg-light-surface-container-lowest transition-colors cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[19px] sm:text-[20px]" aria-hidden="true">
                    upload
                  </span>
                </button>
              )}
              <div
                role="group"
                aria-label="Select camera lens"
                className="inline-flex items-center p-0.5 rounded-full bg-light-surface-container-lowest/95 border border-light-outline-variant shadow-sm"
              >
                <button
                  type="button"
                  onClick={() => handleSelectCamera('user')}
                  aria-pressed={facingMode === 'user'}
                  className={`min-h-[34px] sm:min-h-[36px] px-2 sm:px-2.5 py-1 rounded-full text-[11px] sm:text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    facingMode === 'user'
                      ? 'bg-light-primary text-light-on-primary'
                      : 'text-light-on-surface hover:bg-light-surface-container'
                  }`}
                >
                  Front
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectCamera('environment')}
                  aria-pressed={facingMode === 'environment'}
                  className={`min-h-[34px] sm:min-h-[36px] px-2 sm:px-2.5 py-1 rounded-full text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
                    facingMode === 'environment'
                      ? 'bg-accent-orange text-on-accent-orange'
                      : 'text-light-on-surface hover:bg-light-surface-container'
                  }`}
                >
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    photo_camera_back
                  </span>
                  <span>
                    Back<span className="hidden sm:inline"> Camera</span>
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Centered Facial Scanning Frame Overlay */}
          {cameraState === 'live' && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
              <div className="relative w-[76%] max-w-[300px] h-[72%] max-h-[340px] flex items-center justify-center">
                <div
                  className={`w-[86%] h-[88%] rounded-full border-2 border-dashed transition-colors duration-150 ${ovalBorder}`}
                />
                <span
                  className={`absolute top-0 left-0 w-9 h-9 border-t-4 border-l-4 ${bracketColor} rounded-tl-xl transition-colors duration-150`}
                />
                <span
                  className={`absolute top-0 right-0 w-9 h-9 border-t-4 border-r-4 ${bracketColor} rounded-tr-xl transition-colors duration-150`}
                />
                <span
                  className={`absolute bottom-0 left-0 w-9 h-9 border-b-4 border-l-4 ${bracketColor} rounded-bl-xl transition-colors duration-150`}
                />
                <span
                  className={`absolute bottom-0 right-0 w-9 h-9 border-b-4 border-r-4 ${bracketColor} rounded-br-xl transition-colors duration-150`}
                />
              </div>
            </div>
          )}

          {/* Scanning Progress Scrim */}
          {isScanning && (
            <div className="absolute inset-0 bg-light-primary/45 backdrop-blur-[1px] flex items-center justify-center p-4 z-20">
              <div className="px-4 py-2 rounded-full bg-light-surface-container-lowest text-light-primary text-xs sm:text-sm font-semibold shadow-sm flex items-center gap-2 text-center">
                <span className="material-symbols-outlined text-[18px] animate-spin shrink-0" aria-hidden="true">
                  progress_activity
                </span>
                <span>Analyzing multi-frame face vector...</span>
              </div>
            </div>
          )}

          {/* Bottom Viewfinder Guidance */}
          {cameraState === 'live' && (
            <div className="absolute bottom-2.5 inset-x-2.5 sm:bottom-3 sm:inset-x-3 flex justify-center z-20 pointer-events-none">
              <span className="px-3 py-1 rounded-full bg-light-surface-container-lowest/90 text-light-on-surface text-[11px] sm:text-xs font-semibold shadow-sm text-center max-w-full">
                {guidanceMessage}
              </span>
            </div>
          )}
        </div>

        {onUploadFile && (
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                onUploadFile(file);
                e.target.value = '';
              }
            }}
          />
        )}
      </section>
    );
  }
);
