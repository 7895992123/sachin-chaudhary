import { useRef, useState } from 'react';
import {
  formatTimeShort,
  getLocalDateKey,
  markStudentAttendance,
} from '../lib/attendanceService';
import {
  DEFAULT_MATCH_DISTANCE_THRESHOLD,
  extractFaceDescriptor,
  extractMultiFrameFaceDescriptor,
  findBestStudentMatch,
  loadImageFromFile,
} from '../lib/faceEngine';
import type { AttendanceRecord, ScanOutcome, StudentRecord } from '../types';
import { CameraViewfinder, type CameraViewfinderHandle } from './CameraViewfinder';
import { ParentAlertsModal } from './ParentAlertsModal';

export interface PrefillStudentFace {
  descriptor: number[];
  thumbnailDataUrl: string;
}

interface MarkAttendanceViewProps {
  uid: string;
  modelsReady: boolean;
  students: StudentRecord[];
  todayAttendance: AttendanceRecord[];
  todayKey?: string;
  onGoToAddStudent: (prefill?: PrefillStudentFace) => void;
}

export function MarkAttendanceView({
  uid,
  modelsReady,
  students,
  todayAttendance,
  todayKey: todayKeyProp,
  onGoToAddStudent,
}: MarkAttendanceViewProps) {
  const cameraRef = useRef<CameraViewfinderHandle | null>(null);
  const [scanOutcome, setScanOutcome] = useState<ScanOutcome>({ kind: 'idle' });
  const [pendingFace, setPendingFace] = useState<PrefillStudentFace | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [alertsModalOpen, setAlertsModalOpen] = useState(false);

  const activeStudents = students.filter((s) => s.active);
  const todayKey = todayKeyProp ?? getLocalDateKey();
  const todayParentRows = activeStudents.map((student) => ({
    student,
    record: todayAttendance.find((r) => r.studentId === student.id) ?? null,
  }));

  const matchExtractedFace = async (extracted: Awaited<ReturnType<typeof extractFaceDescriptor>>) => {
    if (!extracted) {
      setScanOutcome({
        kind: 'no-face',
        reason:
          'No clear face detected in the captured frame. Center the student face inside the guide and ensure even lighting.',
      });
      return;
    }

    if (activeStudents.length === 0) {
      setPendingFace({
        descriptor: extracted.descriptor,
        thumbnailDataUrl: extracted.thumbnailDataUrl,
      });
      setScanOutcome({
        kind: 'no-match',
        reason: 'No active students are registered in the Sure 60 Gurukul database yet.',
        capturedPreviewUrl: extracted.thumbnailDataUrl,
      });
      return;
    }

    const match = findBestStudentMatch(extracted.descriptor, activeStudents);
    if (!match.matchedStudent) {
      setPendingFace({
        descriptor: extracted.descriptor,
        thumbnailDataUrl: extracted.thumbnailDataUrl,
      });
      setScanOutcome({
        kind: 'no-match',
        reason:
          'Captured face does not match any registered student in the Sure 60 Gurukul database.',
        bestDistance: match.distance,
        capturedPreviewUrl: extracted.thumbnailDataUrl,
      });
      return;
    }

    const existingRecord = todayAttendance.find(
      (r) => r.studentId === match.matchedStudent!.id && r.dateKey === todayKey
    );

    const { record, alreadyMarked } = await markStudentAttendance(
      uid,
      match.matchedStudent,
      match.confidence,
      match.distance,
      todayKey,
      existingRecord
    );

    setScanOutcome({
      kind: 'matched',
      student: match.matchedStudent,
      record,
      confidence: match.confidence,
      distance: match.distance,
      alreadyMarked,
      capturedPreviewUrl: extracted.thumbnailDataUrl,
    });
  };

  const handleCaptureScan = async () => {
    if (!modelsReady) {
      setScanError('Face recognition models are still loading. Please wait a moment.');
      return;
    }
    const probe = cameraRef.current?.captureCanvas();
    if (!probe) {
      setScanError('Live camera feed is not active. Allow camera access or upload a photo.');
      return;
    }

    setScanError(null);
    setPendingFace(null);
    setScanOutcome({ kind: 'scanning' });

    try {
      const extracted = await extractMultiFrameFaceDescriptor(
        () => cameraRef.current?.captureCanvas() ?? null,
        3,
        90
      );
      await matchExtractedFace(extracted);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete face scan.';
      setScanError(msg);
      setScanOutcome({ kind: 'idle' });
    }
  };

  const handleUploadPhoto = async (file: File) => {
    if (!modelsReady) {
      setScanError('Face recognition models are still loading. Please wait a moment.');
      return;
    }
    setScanError(null);
    setPendingFace(null);
    setScanOutcome({ kind: 'scanning' });
    try {
      const img = await loadImageFromFile(file);
      const extracted = await extractFaceDescriptor(img);
      await matchExtractedFace(extracted);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Could not read uploaded image.');
      setScanOutcome({ kind: 'idle' });
    }
  };

  const handleReset = () => {
    setScanOutcome({ kind: 'idle' });
    setPendingFace(null);
    setScanError(null);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
      {/* Left Column: Camera Viewfinder, Primary Capture CTA & Scan Result */}
      <div className="lg:col-span-7 min-w-0 flex flex-col gap-4">
        <CameraViewfinder
          ref={cameraRef}
          modelsReady={modelsReady}
          isScanning={scanOutcome.kind === 'scanning'}
          guidanceText="Align student face inside the frame"
          onUploadFile={handleUploadPhoto}
        />

        {scanError && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-light-error-container border border-light-error text-light-on-error-container text-sm flex items-center justify-between gap-3"
          >
            <span>{scanError}</span>
            <button
              type="button"
              onClick={() => setScanError(null)}
              className="text-xs font-semibold underline shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Primary Capture Action */}
        <button
          id="capture-scan-btn"
          type="button"
          onClick={handleCaptureScan}
          disabled={!modelsReady || scanOutcome.kind === 'scanning'}
          className="w-full inline-flex items-center justify-center gap-2 min-h-[52px] px-6 py-3 rounded-full bg-accent-orange text-on-accent-orange font-body font-semibold text-base shadow-sm transition-all hover:opacity-95 active:scale-[0.98] disabled:opacity-60 cursor-pointer"
        >
          <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
            face_retouching_natural
          </span>
          <span>
            {scanOutcome.kind === 'scanning'
              ? 'Scanning Face...'
              : !modelsReady
              ? 'Loading Recognition Models...'
              : 'Capture & Scan Face'}
          </span>
        </button>

        {/* Scan Result */}
        <section aria-label="Verification result" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-headline text-base font-semibold text-light-primary">
              Scan Result
            </h2>
            <span className="text-xs text-light-on-surface-variant tabular-nums">
              {activeStudents.length} active {activeStudents.length === 1 ? 'student' : 'students'} enrolled
            </span>
          </div>

          {scanOutcome.kind === 'idle' && (
            <div className="w-full p-4 rounded-lg bg-light-surface-container-lowest border border-light-outline-variant flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 sm:gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-full bg-light-surface-container flex items-center justify-center text-light-primary shrink-0">
                  <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                    center_focus_strong
                  </span>
                </div>
                <div className="min-w-0">
                  <p className="font-headline text-base font-semibold text-light-on-surface">
                    Ready for Attendance Scan
                  </p>
                  <p className="text-sm text-light-on-surface-variant">
                    {activeStudents.length > 0
                      ? 'Tap Capture & Scan Face or upload a portrait to mark attendance.'
                      : 'Enroll your first student in Add Student before scanning.'}
                  </p>
                </div>
              </div>
              {activeStudents.length === 0 && (
                <button
                  type="button"
                  onClick={() => onGoToAddStudent()}
                  className="min-h-[40px] px-4 py-2 rounded-full bg-light-primary text-light-on-primary text-xs font-semibold shrink-0 cursor-pointer hover:opacity-95"
                >
                  Add Student
                </button>
              )}
            </div>
          )}

          {scanOutcome.kind === 'scanning' && (
            <div className="w-full p-4 rounded-lg bg-light-surface-container-lowest border border-light-outline-variant flex items-center gap-3">
              <span
                className="material-symbols-outlined text-[24px] text-accent-orange animate-spin"
                aria-hidden="true"
              >
                progress_activity
              </span>
              <div>
                <p className="font-headline text-base font-semibold text-light-primary">
                  Extracting 128-D Facial Vector...
                </p>
                <p className="text-sm text-light-on-surface-variant">
                  Comparing against Sure 60 Gurukul database.
                </p>
              </div>
            </div>
          )}

          {scanOutcome.kind === 'matched' && (
            <article
              id="card-match-success"
              className="w-full p-4 rounded-lg bg-success-container border border-success text-on-success-container shadow-sm flex flex-col gap-3"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span
                  role="status"
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-success text-on-success text-xs font-semibold tabular-nums"
                >
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    check_circle
                  </span>
                  <span>
                    {scanOutcome.alreadyMarked ? 'Already Present' : 'Marked Present'} (
                    {formatTimeShort(scanOutcome.record.markedAt)})
                  </span>
                </span>
                <span className="text-xs font-mono font-semibold text-on-success-container tabular-nums">
                  Match {scanOutcome.confidence}% · dist {scanOutcome.distance.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center gap-3">
                <img
                  src={scanOutcome.student.photoDataUrl}
                  alt={scanOutcome.student.fullName}
                  className="w-16 h-16 rounded-full bg-light-surface-container-lowest border-2 border-success object-cover shrink-0"
                />
                <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                  <h3 className="font-headline text-lg font-semibold text-on-success-container truncate">
                    {scanOutcome.student.fullName}
                  </h3>
                  <p className="font-mono text-sm text-on-success-container tabular-nums">
                    Roll No: {scanOutcome.student.rollNumber}
                  </p>
                  <p className="text-sm text-on-success-container">
                    Batch: {scanOutcome.student.batch}
                  </p>
                </div>
              </div>
            </article>
          )}

          {scanOutcome.kind === 'no-match' && (
            <article
              id="card-no-match"
              className="w-full p-4 rounded-lg bg-light-error-container border border-light-error text-light-on-error-container shadow-sm flex flex-col gap-3"
            >
              <header className="flex items-start gap-3">
                {scanOutcome.capturedPreviewUrl ? (
                  <img
                    src={scanOutcome.capturedPreviewUrl}
                    alt="Unrecognized face capture"
                    className="w-12 h-12 rounded-full border-2 border-light-error object-cover shrink-0"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-full bg-warning-container text-on-warning-container flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                      person_alert
                    </span>
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <h3 className="font-headline text-lg font-semibold text-light-on-error-container">
                    No Data Match Found
                  </h3>
                  <p className="text-sm text-light-on-error-container">
                    {scanOutcome.reason}
                  </p>
                  {typeof scanOutcome.bestDistance === 'number' && (
                    <p className="text-xs font-mono mt-1 text-light-on-error-container/80 tabular-nums">
                      Closest Euclidean distance: {scanOutcome.bestDistance.toFixed(3)} (threshold {DEFAULT_MATCH_DISTANCE_THRESHOLD.toFixed(3)})
                    </p>
                  )}
                </div>
              </header>
              <footer className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface text-sm font-semibold cursor-pointer hover:bg-light-surface-container-low"
                >
                  Scan Again
                </button>
                <button
                  type="button"
                  onClick={() => onGoToAddStudent(pendingFace ?? undefined)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-full bg-accent-orange text-on-accent-orange text-sm font-semibold shadow-sm cursor-pointer hover:opacity-95"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    person_add
                  </span>
                  <span>Register New Student</span>
                </button>
              </footer>
            </article>
          )}

          {scanOutcome.kind === 'no-face' && (
            <article className="w-full p-4 rounded-lg bg-warning-container border border-warning text-on-warning-container shadow-sm flex flex-col gap-3">
              <div className="flex items-start gap-3">
                <span className="material-symbols-outlined text-[24px] shrink-0" aria-hidden="true">
                  face
                </span>
                <div>
                  <h3 className="font-headline text-base font-semibold">No Face Detected</h3>
                  <p className="text-sm">{scanOutcome.reason}</p>
                </div>
              </div>
              <div>
                <button
                  type="button"
                  onClick={handleReset}
                  className="min-h-[40px] px-4 py-1.5 rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface text-sm font-semibold cursor-pointer"
                >
                  Try Again
                </button>
              </div>
            </article>
          )}
        </section>
      </div>

      {/* Right Column: Today's Live Check-Ins */}
      <aside className="lg:col-span-5 min-w-0 bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 md:p-5 shadow-sm flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-light-outline-variant/60">
          <div className="min-w-0">
            <h2 className="font-headline text-base font-semibold text-light-primary">
              Today&apos;s Check-Ins
            </h2>
            <p className="text-xs text-light-on-surface-variant tabular-nums">
              {todayAttendance.length} checked in · {activeStudents.length} active enrolled
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setAlertsModalOpen(true)}
              disabled={activeStudents.length === 0}
              className="min-h-[36px] px-3 py-1.5 rounded-full bg-light-primary text-light-on-primary text-xs font-semibold inline-flex items-center gap-1 hover:opacity-95 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                send
              </span>
              <span>Notify Parents</span>
            </button>
          </div>
        </div>

        {todayAttendance.length === 0 ? (
          <div className="py-8 text-center flex flex-col items-center gap-2 text-light-on-surface-variant">
            <span className="material-symbols-outlined text-[36px] opacity-60" aria-hidden="true">
              how_to_reg
            </span>
            <p className="text-sm font-semibold text-light-on-surface">No check-ins recorded today</p>
            <p className="text-xs max-w-xs">
              Verified facial scans will appear here immediately with check-in timestamps.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-light-outline-variant/50 max-h-[420px] overflow-y-auto">
            {todayAttendance.map((rec) => {
              const student = students.find((s) => s.id === rec.studentId);
              return (
                <li key={rec.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {student?.photoDataUrl ? (
                      <img
                        src={student.photoDataUrl}
                        alt={rec.studentName}
                        className="w-10 h-10 rounded-full object-cover border border-light-outline-variant shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-light-primary-container text-light-on-primary-container flex items-center justify-center text-xs font-bold shrink-0">
                        {rec.studentName.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-light-on-surface truncate">
                        {rec.studentName}
                      </p>
                      <p className="text-xs text-light-on-surface-variant truncate tabular-nums">
                        <span className="font-mono">{rec.rollNumber}</span> · {rec.batch}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p
                      className={`text-xs font-semibold tabular-nums ${
                        rec.status === 'late' ? 'text-warning' : 'text-success'
                      }`}
                    >
                      {rec.status === 'late' ? 'Late' : 'Present'} · {formatTimeShort(rec.markedAt)}
                    </p>
                    <p className="text-[11px] font-mono text-light-on-surface-variant tabular-nums">
                      {rec.confidence === 100 && rec.distance === 0
                        ? 'Manual'
                        : `${rec.confidence}% match`}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </aside>

      <ParentAlertsModal
        isOpen={alertsModalOpen}
        onClose={() => setAlertsModalOpen(false)}
        dateKey={todayKey}
        batchLabel="All Active Batches"
        rows={todayParentRows}
      />
    </div>
  );
}
