import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createStudentRecord,
  deleteStudentRecord,
  enrollStudentFace,
  isValidPhoneInput,
  toggleStudentActive,
  updateStudentContacts,
} from '../lib/attendanceService';
import {
  extractFaceDescriptor,
  extractMultiFrameFaceDescriptor,
  loadImageFromFile,
} from '../lib/faceEngine';
import type { StudentRecord } from '../types';
import { CameraViewfinder, type CameraViewfinderHandle } from './CameraViewfinder';
import type { PrefillStudentFace } from './MarkAttendanceView';

interface AddStudentViewProps {
  uid: string;
  modelsReady: boolean;
  students: StudentRecord[];
  prefillFace: PrefillStudentFace | null;
  onClearPrefill: () => void;
}

export function AddStudentView({
  uid,
  modelsReady,
  students,
  prefillFace,
  onClearPrefill,
}: AddStudentViewProps) {
  const cameraRef = useRef<CameraViewfinderHandle | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const [fullName, setFullName] = useState('');
  const [rollNumber, setRollNumber] = useState('');
  const [batch, setBatch] = useState('');
  const [studentPhone, setStudentPhone] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [capturedFace, setCapturedFace] = useState<PrefillStudentFace | null>(prefillFace);

  const existingBatches = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => {
      const trimmed = s.batch.trim();
      if (trimmed) set.add(trimmed);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [students]);

  const [extracting, setExtracting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editingPhoneId, setEditingPhoneId] = useState<string | null>(null);
  const [editStudentPhone, setEditStudentPhone] = useState('');
  const [editParentPhone, setEditParentPhone] = useState('');
  const [savingContactsId, setSavingContactsId] = useState<string | null>(null);
  const [enrollingStudent, setEnrollingStudent] = useState<StudentRecord | null>(null);

  const handleToggleActive = async (student: StudentRecord) => {
    setFeedback(null);
    if (!student.active && student.faceDescriptor.length !== 128) {
      setEnrollingStudent(student);
      setCapturedFace(null);
      setFeedback({
        kind: 'error',
        message: `${student.fullName} was imported from Excel/ERP without a face photo. Capture or upload their face first to activate scanning.`,
      });
      return;
    }
    try {
      await toggleStudentActive(student.id, !student.active);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to update student status.',
      });
    }
  };

  const handleDeleteStudent = async (student: StudentRecord) => {
    setDeletingId(student.id);
    setFeedback(null);
    try {
      const removedDates = await deleteStudentRecord(uid, student.id);
      setConfirmDeleteId(null);
      setFeedback({
        kind: 'success',
        message: `Removed ${student.fullName} and ${removedDates} attendance ${
          removedDates === 1 ? 'record' : 'records'
        }.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to delete student.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleStartEditPhones = (student: StudentRecord) => {
    setEditingPhoneId(student.id);
    setEditStudentPhone(student.studentPhone);
    setEditParentPhone(student.parentPhone);
    setConfirmDeleteId(null);
    setFeedback(null);
  };

  const handleSaveContacts = async (student: StudentRecord) => {
    if (!isValidPhoneInput(editStudentPhone, false)) {
      setFeedback({
        kind: 'error',
        message: 'Student phone number must contain 7 to 15 digits.',
      });
      return;
    }
    if (!isValidPhoneInput(editParentPhone, false)) {
      setFeedback({
        kind: 'error',
        message: 'Parent phone number must contain 7 to 15 digits.',
      });
      return;
    }
    setSavingContactsId(student.id);
    setFeedback(null);
    try {
      await updateStudentContacts(student.id, editStudentPhone, editParentPhone);
      setEditingPhoneId(null);
      setFeedback({
        kind: 'success',
        message: `Updated phone numbers for ${student.fullName}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to update phone numbers.',
      });
    } finally {
      setSavingContactsId(null);
    }
  };

  useEffect(() => {
    if (prefillFace) {
      setCapturedFace(prefillFace);
      setFeedback({
        kind: 'success',
        message: 'Face capture carried over from scanner. Enter student details to finish registration.',
      });
    }
  }, [prefillFace]);

  const handleExtractFromSource = async (source: HTMLCanvasElement | HTMLImageElement) => {
    if (!modelsReady) {
      setFeedback({ kind: 'error', message: 'Face recognition models are still loading.' });
      return;
    }
    setExtracting(true);
    setFeedback(null);
    try {
      const extracted = await extractFaceDescriptor(source);
      if (!extracted) {
        setFeedback({
          kind: 'error',
          message: 'No clear face found. Look directly at the camera with even lighting and capture again.',
        });
        return;
      }
      setCapturedFace({
        descriptor: extracted.descriptor,
        thumbnailDataUrl: extracted.thumbnailDataUrl,
      });
      setFeedback({
        kind: 'success',
        message: 'Face vector extracted (128-D). Ready to register student.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to extract facial features.',
      });
    } finally {
      setExtracting(false);
    }
  };

  const handleCapturePhoto = async () => {
    if (!modelsReady) {
      setFeedback({ kind: 'error', message: 'Face recognition models are still loading.' });
      return;
    }
    const probe = cameraRef.current?.captureCanvas();
    if (!probe) {
      setFeedback({
        kind: 'error',
        message: 'Live camera feed unavailable. Upload a portrait photo instead.',
      });
      return;
    }
    setExtracting(true);
    setFeedback(null);
    try {
      const extracted = await extractMultiFrameFaceDescriptor(
        () => cameraRef.current?.captureCanvas() ?? null,
        3,
        90
      );
      if (!extracted) {
        setFeedback({
          kind: 'error',
          message: 'No clear face found. Look directly at the camera with even lighting and capture again.',
        });
        return;
      }
      setCapturedFace({
        descriptor: extracted.descriptor,
        thumbnailDataUrl: extracted.thumbnailDataUrl,
      });
      setFeedback({
        kind: 'success',
        message: 'Multi-frame 128-D face vector captured. Ready to register student.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to extract facial features.',
      });
    } finally {
      setExtracting(false);
    }
  };

  const handleUploadFile = async (file: File) => {
    try {
      const img = await loadImageFromFile(file);
      await handleExtractFromSource(img);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Could not read image file.',
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!capturedFace) {
      setFeedback({
        kind: 'error',
        message: 'Please capture or upload a student face photo first.',
      });
      return;
    }

    const trimmedName = fullName.trim();
    const trimmedRoll = rollNumber.trim();
    const trimmedBatch = batch.trim();
    const trimmedStudentPhone = studentPhone.trim();
    const trimmedParentPhone = parentPhone.trim();

    if (trimmedName.length < 2) {
      setFeedback({
        kind: 'error',
        message: 'Student full name must be at least 2 characters.',
      });
      return;
    }
    if (trimmedBatch.length < 1) {
      setFeedback({
        kind: 'error',
        message: 'Please enter a batch name.',
      });
      return;
    }
    if (!isValidPhoneInput(trimmedStudentPhone, false)) {
      setFeedback({
        kind: 'error',
        message: 'Student phone number must have 7 to 15 digits.',
      });
      return;
    }
    if (!isValidPhoneInput(trimmedParentPhone, true)) {
      setFeedback({
        kind: 'error',
        message: 'Please enter a valid parent phone number (7 to 15 digits) for attendance alerts.',
      });
      return;
    }

    const duplicate = students.find(
      (s) => s.rollNumber.toLowerCase() === trimmedRoll.toLowerCase()
    );
    if (duplicate) {
      setFeedback({
        kind: 'error',
        message: `Roll number "${trimmedRoll}" is already assigned to ${duplicate.fullName}.`,
      });
      return;
    }

    setSaving(true);
    try {
      await createStudentRecord(uid, {
        fullName: trimmedName,
        rollNumber: trimmedRoll,
        batch: trimmedBatch,
        studentPhone: trimmedStudentPhone,
        parentPhone: trimmedParentPhone,
        photoDataUrl: capturedFace.thumbnailDataUrl,
        faceDescriptor: capturedFace.descriptor,
      });
      setFullName('');
      setRollNumber('');
      setStudentPhone('');
      setParentPhone('');
      setCapturedFace(null);
      onClearPrefill();
      setFeedback({
        kind: 'success',
        message: 'Student registered and synced to Sure 60 Gurukul database.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to save student.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEnrolledFace = async () => {
    if (!enrollingStudent || !capturedFace) return;
    setSaving(true);
    setFeedback(null);
    try {
      await enrollStudentFace(
        enrollingStudent.id,
        capturedFace.thumbnailDataUrl,
        capturedFace.descriptor
      );
      setFeedback({
        kind: 'success',
        message: `Face enrolled and scanning activated for ${enrollingStudent.fullName}.`,
      });
      setEnrollingStudent(null);
      setCapturedFace(null);
      onClearPrefill();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to save face profile.',
      });
    } finally {
      setSaving(false);
    }
  };

  const filteredStudents = students.filter((s) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      s.fullName.toLowerCase().includes(q) ||
      s.rollNumber.toLowerCase().includes(q) ||
      s.batch.toLowerCase().includes(q) ||
      s.studentPhone.toLowerCase().includes(q) ||
      s.parentPhone.toLowerCase().includes(q)
    );
  });

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
      {/* Left Column: Face Capture & Enrollment Form */}
      <section className="lg:col-span-7 min-w-0 flex flex-col gap-4">
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 md:p-6 shadow-sm flex flex-col gap-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-headline text-xl font-semibold text-light-primary">
                {enrollingStudent ? `Enroll Face: ${enrollingStudent.fullName}` : 'Register New Student'}
              </h2>
              <p className="text-sm text-light-on-surface-variant">
                {enrollingStudent
                  ? `Roll ${enrollingStudent.rollNumber} · ${enrollingStudent.batch} — capture or upload a front-facing photo to enable face attendance.`
                  : "Capture a clear front-facing photo to generate the student's facial recognition profile."}
              </p>
            </div>
            {enrollingStudent && (
              <button
                type="button"
                onClick={() => {
                  setEnrollingStudent(null);
                  setCapturedFace(null);
                  setFeedback(null);
                }}
                className="min-h-[36px] px-3 py-1 rounded-full bg-light-surface-container border border-light-outline-variant text-xs font-semibold text-light-on-surface shrink-0 cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>

          {!capturedFace ? (
            <div className="flex flex-col gap-3">
              <CameraViewfinder
                ref={cameraRef}
                modelsReady={modelsReady}
                isScanning={extracting}
                guidanceText="Center student face clearly for enrollment"
                onUploadFile={handleUploadFile}
                heightClass="h-[min(48svh,340px)] lg:h-[380px]"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={handleCapturePhoto}
                  disabled={!modelsReady || extracting}
                  className="min-h-[48px] px-4 py-2.5 rounded-full bg-light-primary text-light-on-primary text-sm font-semibold inline-flex items-center justify-center gap-2 hover:opacity-95 disabled:opacity-60 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    photo_camera
                  </span>
                  <span>{extracting ? 'Extracting Face...' : 'Capture Face Photo'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => uploadInputRef.current?.click()}
                  disabled={!modelsReady || extracting}
                  className="min-h-[48px] px-4 py-2.5 rounded-full bg-light-surface-container border border-light-outline-variant text-light-on-surface text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-light-surface-container-high disabled:opacity-60 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    upload_file
                  </span>
                  <span>Upload Portrait Photo</span>
                </button>
              </div>
              <input
                ref={uploadInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void handleUploadFile(file);
                    e.target.value = '';
                  }
                }}
              />
            </div>
          ) : (
            <div className="p-4 rounded-lg bg-success-container border border-success text-on-success-container flex items-center justify-between gap-4 flex-wrap">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={capturedFace.thumbnailDataUrl}
                  alt="Captured student face"
                  className="w-16 h-16 rounded-full border-2 border-success object-cover shrink-0"
                />
                <div className="min-w-0">
                  <p className="font-headline text-base font-semibold">
                    Face Vector Captured
                  </p>
                  <p className="text-xs font-mono tabular-nums">
                    128-D Facial Embedding Ready
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCapturedFace(null);
                  onClearPrefill();
                }}
                className="min-h-[40px] px-4 py-1.5 rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface text-xs font-semibold cursor-pointer hover:bg-light-surface-container-low"
              >
                Retake Photo
              </button>
            </div>
          )}

          {feedback && (
            <div
              role={feedback.kind === 'error' ? 'alert' : 'status'}
              className={`p-3 rounded-lg border text-sm ${
                feedback.kind === 'error'
                  ? 'bg-light-error-container border-light-error text-light-on-error-container'
                  : 'bg-success-container border-success text-on-success-container'
              }`}
            >
              {feedback.message}
            </div>
          )}

          {enrollingStudent ? (
            <button
              type="button"
              disabled={saving || !capturedFace}
              onClick={() => void handleSaveEnrolledFace()}
              className="w-full min-h-[50px] px-6 py-3 rounded-full bg-accent-orange text-on-accent-orange font-semibold text-base shadow-sm inline-flex items-center justify-center gap-2 hover:opacity-95 active:scale-[0.98] transition-all disabled:opacity-50 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
                face_retouching_natural
              </span>
              <span>
                {saving
                  ? 'Activating Profile...'
                  : capturedFace
                  ? `Save Face & Activate ${enrollingStudent.fullName}`
                  : 'Capture Face Photo Above First'}
              </span>
            </button>
          ) : (
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="flex flex-col gap-1.5 text-sm font-semibold text-light-on-surface">
                  <span>Student Full Name</span>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Aarav Verma"
                    className="min-h-[44px] px-3.5 py-2 rounded-lg bg-light-surface border border-light-outline-variant text-light-on-surface font-normal focus:outline-none focus:ring-2 focus:ring-light-primary"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-sm font-semibold text-light-on-surface">
                  <span>Roll Number</span>
                  <input
                    type="text"
                    required
                    minLength={1}
                    maxLength={32}
                    pattern="^[a-zA-Z0-9\-_/]+$"
                    title="Letters, numbers, hyphens, underscores, or slashes only"
                    value={rollNumber}
                    onChange={(e) => setRollNumber(e.target.value)}
                    placeholder="e.g. S60-2026-01"
                    className="min-h-[44px] px-3.5 py-2 rounded-lg bg-light-surface border border-light-outline-variant text-light-on-surface font-mono font-normal focus:outline-none focus:ring-2 focus:ring-light-primary"
                  />
                  <span className="text-[11px] font-normal text-light-on-surface-variant">
                    Letters, numbers, -, _, / only (no spaces)
                  </span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="flex flex-col gap-1.5 text-sm font-semibold text-light-on-surface">
                  <span>Student Number (Optional)</span>
                  <input
                    type="tel"
                    inputMode="tel"
                    maxLength={24}
                    value={studentPhone}
                    onChange={(e) => setStudentPhone(e.target.value)}
                    placeholder="e.g. 9876543210"
                    className="min-h-[44px] px-3.5 py-2 rounded-lg bg-light-surface border border-light-outline-variant text-light-on-surface font-mono font-normal focus:outline-none focus:ring-2 focus:ring-light-primary"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-sm font-semibold text-light-on-surface">
                  <span>Parent Number</span>
                  <input
                    type="tel"
                    inputMode="tel"
                    required
                    maxLength={24}
                    value={parentPhone}
                    onChange={(e) => setParentPhone(e.target.value)}
                    placeholder="e.g. 9876543210 or +919876543210"
                    className="min-h-[44px] px-3.5 py-2 rounded-lg bg-light-surface border border-light-outline-variant text-light-on-surface font-mono font-normal focus:outline-none focus:ring-2 focus:ring-light-primary"
                  />
                  <span className="text-[11px] font-normal text-light-on-surface-variant">
                    Used for WhatsApp &amp; SMS attendance alerts
                  </span>
                </label>
              </div>

              <div className="flex flex-col gap-2">
                <label className="flex flex-col gap-1.5 text-sm font-semibold text-light-on-surface">
                  <span>Batch Name</span>
                  <input
                    type="text"
                    required
                    minLength={1}
                    maxLength={48}
                    value={batch}
                    onChange={(e) => setBatch(e.target.value)}
                    placeholder="Enter your batch name"
                    className="min-h-[44px] px-3.5 py-2 rounded-lg bg-light-surface border border-light-outline-variant text-light-on-surface font-normal focus:outline-none focus:ring-2 focus:ring-light-primary"
                  />
                </label>
                {existingBatches.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-light-on-surface-variant mr-1">Your batches:</span>
                    {existingBatches.map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setBatch(b)}
                        className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                          batch === b
                            ? 'bg-light-primary text-light-on-primary'
                            : 'bg-light-surface-container text-light-on-surface-variant hover:bg-light-surface-container-high'
                        }`}
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={saving || !capturedFace}
                className="w-full min-h-[50px] px-6 py-3 rounded-full bg-accent-orange text-on-accent-orange font-semibold text-base shadow-sm inline-flex items-center justify-center gap-2 hover:opacity-95 active:scale-[0.98] transition-all disabled:opacity-50 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
                  person_add
                </span>
                <span>{saving ? 'Saving to Database...' : 'Register Student'}</span>
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Right Column: Enrolled Students Directory */}
      <aside className="lg:col-span-5 min-w-0 bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 md:p-5 shadow-sm flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-headline text-base font-semibold text-light-primary">
              Enrolled Students
            </h2>
            <p className="text-xs text-light-on-surface-variant tabular-nums">
              {students.length} total · {students.filter((s) => s.active).length} active for scanning
            </p>
          </div>
        </div>

        <label className="relative block">
          <span className="sr-only">Search students</span>
          <span
            className="material-symbols-outlined text-[18px] text-light-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          >
            search
          </span>
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name, roll no, or batch..."
            className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-lg bg-light-surface border border-light-outline-variant text-sm text-light-on-surface focus:outline-none focus:ring-2 focus:ring-light-primary"
          />
        </label>

        {filteredStudents.length === 0 ? (
          <div className="py-8 text-center text-light-on-surface-variant flex flex-col items-center gap-2">
            <span className="material-symbols-outlined text-[34px] opacity-60" aria-hidden="true">
              group
            </span>
            <p className="text-sm font-semibold text-light-on-surface">
              {students.length === 0 ? 'No students enrolled yet' : 'No matching students'}
            </p>
            <p className="text-xs max-w-xs">
              {students.length === 0
                ? 'Capture a student photo and submit the form to build your recognition database.'
                : 'Try clearing your search query.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-light-outline-variant/50 max-h-[520px] overflow-y-auto">
            {filteredStudents.map((student) => (
              <li key={student.id} className="py-3 flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-3 min-w-[180px] flex-1">
                    <img
                      src={student.photoDataUrl}
                      alt={student.fullName}
                      className={`w-11 h-11 rounded-full object-cover border shrink-0 ${
                        student.active ? 'border-light-outline-variant' : 'border-light-outline opacity-50'
                      }`}
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-light-on-surface truncate">
                        {student.fullName}
                      </p>
                      <p className="text-xs text-light-on-surface-variant truncate tabular-nums">
                        <span className="font-mono">{student.rollNumber}</span> · {student.batch}
                      </p>
                      <p className="text-[11px] font-mono text-light-on-surface-variant truncate tabular-nums">
                        Parent: {student.parentPhone || '—'}
                        {student.studentPhone ? ` · Student: ${student.studentPhone}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                    {student.faceDescriptor.length !== 128 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setEnrollingStudent(student);
                          setCapturedFace(null);
                          setFeedback(null);
                        }}
                        className="min-h-[34px] px-2.5 py-1 rounded-md text-xs font-semibold bg-warning-container text-on-warning-container hover:opacity-90 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Enroll Face
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleToggleActive(student)}
                        className={`min-h-[34px] px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                          student.active
                            ? 'bg-success-container text-on-success-container'
                            : 'bg-light-surface-container text-light-on-surface-variant'
                        }`}
                      >
                        {student.active ? 'Active' : 'Paused'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        editingPhoneId === student.id
                          ? setEditingPhoneId(null)
                          : handleStartEditPhones(student)
                      }
                      aria-label={`Edit phone numbers for ${student.fullName}`}
                      title="Edit student & parent numbers"
                      className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-md text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-primary transition-colors cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        call
                      </span>
                    </button>

                    {confirmDeleteId === student.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={deletingId === student.id}
                          onClick={() => void handleDeleteStudent(student)}
                          className="min-h-[34px] px-2.5 py-1 rounded-md bg-light-error text-light-on-error text-xs font-semibold cursor-pointer disabled:opacity-60"
                        >
                          {deletingId === student.id ? 'Deleting...' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === student.id}
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[34px] px-2 py-1 rounded-md bg-light-surface-container text-light-on-surface text-xs font-semibold cursor-pointer disabled:opacity-60"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(student.id)}
                        aria-label={`Remove ${student.fullName}`}
                        title="Remove student"
                        className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-md text-light-on-surface-variant hover:bg-light-error-container hover:text-light-on-error-container transition-colors cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                          delete
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {editingPhoneId === student.id && (
                  <div className="sm:pl-14 flex flex-col gap-2 bg-light-surface p-2.5 rounded-lg border border-light-outline-variant/60">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="tel"
                        inputMode="tel"
                        maxLength={24}
                        value={editStudentPhone}
                        onChange={(e) => setEditStudentPhone(e.target.value)}
                        placeholder="Student number (optional)"
                        className="min-h-[36px] px-2.5 py-1 rounded-md bg-light-surface-container-lowest border border-light-outline-variant text-xs font-mono text-light-on-surface focus:outline-none focus:ring-2 focus:ring-light-primary"
                      />
                      <input
                        type="tel"
                        inputMode="tel"
                        maxLength={24}
                        value={editParentPhone}
                        onChange={(e) => setEditParentPhone(e.target.value)}
                        placeholder="Parent number"
                        className="min-h-[36px] px-2.5 py-1 rounded-md bg-light-surface-container-lowest border border-light-outline-variant text-xs font-mono text-light-on-surface focus:outline-none focus:ring-2 focus:ring-light-primary"
                      />
                    </div>
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={savingContactsId === student.id}
                        onClick={() => setEditingPhoneId(null)}
                        className="min-h-[32px] px-3 py-1 rounded-full bg-light-surface-container text-light-on-surface text-xs font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={savingContactsId === student.id}
                        onClick={() => void handleSaveContacts(student)}
                        className="min-h-[32px] px-3 py-1 rounded-full bg-light-primary text-light-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {savingContactsId === student.id ? 'Saving...' : 'Save Numbers'}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}
