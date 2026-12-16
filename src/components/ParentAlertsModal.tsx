import { useEffect, useMemo, useState } from 'react';
import {
  formatTimeShort,
  isValidPhoneInput,
  updateStudentContacts,
} from '../lib/attendanceService';
import {
  buildBulkBroadcastSummary,
  buildBulkSmsHref,
  buildSingleSmsHref,
  buildStudentAttendanceMessage,
  buildWhatsAppHref,
  formatDisplayDate,
} from '../lib/messaging';
import type { AttendanceRecord, StudentRecord } from '../types';

export interface ParentAlertRow {
  student: StudentRecord;
  record: AttendanceRecord | null;
}

interface ParentAlertsModalProps {
  isOpen: boolean;
  onClose: () => void;
  dateKey: string;
  batchLabel: string;
  rows: ParentAlertRow[];
}

type AudienceFilter = 'all' | 'absent' | 'present';

const COUNTRY_CODE_KEY = 's60_default_country_code';

export function ParentAlertsModal({
  isOpen,
  onClose,
  dateKey,
  batchLabel,
  rows,
}: ParentAlertsModalProps) {
  const [audience, setAudience] = useState<AudienceFilter>('all');
  const [countryCode, setCountryCode] = useState<string>(() => {
    try {
      return localStorage.getItem(COUNTRY_CODE_KEY) || '+91';
    } catch {
      return '+91';
    }
  });
  const [sentIds, setSentIds] = useState<Record<string, boolean>>({});
  const [copiedState, setCopiedState] = useState<'idle' | 'copied' | 'error'>('idle');
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [editingStudentId, setEditingStudentId] = useState<string | null>(null);
  const [draftParentPhone, setDraftParentPhone] = useState<string>('');
  const [savingPhone, setSavingPhone] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [customBroadcastNote, setCustomBroadcastNote] = useState<string>('');

  useEffect(() => {
    try {
      localStorage.setItem(COUNTRY_CODE_KEY, countryCode);
    } catch {
      // Ignore storage errors
    }
  }, [countryCode]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    setSentIds({});
    setCopiedState('idle');
    setShareNote(null);
    setEditingStudentId(null);
    setPhoneError(null);
  }, [dateKey, isOpen]);

  const counts = useMemo(() => {
    const absent = rows.filter((r) => !r.record).length;
    const present = rows.length - absent;
    return { all: rows.length, absent, present };
  }, [rows]);

  const filteredRows = useMemo(() => {
    if (audience === 'absent') return rows.filter((r) => !r.record);
    if (audience === 'present') return rows.filter((r) => Boolean(r.record));
    return rows;
  }, [rows, audience]);

  const queueItems = useMemo(() => {
    return filteredRows.map(({ student, record }) => {
      const message = buildStudentAttendanceMessage(student, record, dateKey);
      const waHref = buildWhatsAppHref(student.parentPhone, message, countryCode);
      const smsHref = buildSingleSmsHref(student.parentPhone, message, countryCode);
      return {
        student,
        record,
        message,
        waHref,
        smsHref,
      };
    });
  }, [filteredRows, dateKey, countryCode]);

  const reachableItems = useMemo(
    () => queueItems.filter((item) => Boolean(item.waHref && item.smsHref)),
    [queueItems]
  );

  const missingPhoneCount = queueItems.length - reachableItems.length;

  const nextPendingWaItem = useMemo(
    () => reachableItems.find((item) => !sentIds[item.student.id]) ?? null,
    [reachableItems, sentIds]
  );

  const sentReachableCount = useMemo(
    () => reachableItems.filter((item) => sentIds[item.student.id]).length,
    [reachableItems, sentIds]
  );

  const dateLabel = formatDisplayDate(dateKey);
  const audienceLabel =
    audience === 'absent'
      ? 'Absent Students'
      : audience === 'present'
      ? 'Present & Late Students'
      : 'All Students';

  const defaultBulkSmsText = useMemo(() => {
    if (reachableItems.length === 1) {
      return reachableItems[0].message;
    }
    if (audience === 'absent') {
      return `Sure 60 Gurukul Attendance Alert (${dateLabel}): Dear Parent, your ward is marked ABSENT today. Please inform the Gurukul office if on leave.`;
    }
    if (audience === 'present') {
      return `Sure 60 Gurukul Attendance Update (${dateLabel}): Dear Parent, your ward has checked in at the Gurukul today.`;
    }
    const presentCount = filteredRows.filter((r) => r.record?.status === 'present').length;
    const lateCount = filteredRows.filter((r) => r.record?.status === 'late').length;
    const absentCount = filteredRows.filter((r) => !r.record).length;
    return `Sure 60 Gurukul Attendance Update (${dateLabel}): Attendance for ${batchLabel} is recorded (${presentCount} Present, ${lateCount} Late, ${absentCount} Absent). Contact the Gurukul office for individual details.`;
  }, [reachableItems, audience, dateLabel, filteredRows, batchLabel]);

  const effectiveBulkSmsText = customBroadcastNote.trim() || defaultBulkSmsText;

  const bulkSmsHref = useMemo(() => {
    return buildBulkSmsHref(
      reachableItems.map((i) => i.student.parentPhone),
      effectiveBulkSmsText,
      countryCode
    );
  }, [reachableItems, effectiveBulkSmsText, countryCode]);

  const fullGroupSummary = useMemo(
    () => buildBulkBroadcastSummary(filteredRows, dateKey, `${batchLabel} · ${audienceLabel}`),
    [filteredRows, dateKey, batchLabel, audienceLabel]
  );

  const markSent = (studentId: string) => {
    setSentIds((prev) => ({ ...prev, [studentId]: true }));
  };

  const handleCopyAll = async () => {
    const detailedMessages = queueItems.map((item) => {
      const phoneLabel = item.student.parentPhone || 'No parent number';
      return `${item.student.fullName} (${phoneLabel}):\n${item.message}`;
    });
    const combined = `${fullGroupSummary}\n\n--- Individual Parent Messages ---\n${detailedMessages.join('\n\n')}`;
    try {
      await navigator.clipboard.writeText(combined);
      setCopiedState('copied');
      window.setTimeout(() => setCopiedState('idle'), 2500);
    } catch {
      setCopiedState('error');
    }
  };

  const handleNativeShare = async () => {
    if (!('share' in navigator) || typeof navigator.share !== 'function') {
      await handleCopyAll();
      return;
    }
    setShareNote(null);
    try {
      await navigator.share({
        title: `Sure 60 Gurukul Attendance (${dateLabel})`,
        text: fullGroupSummary,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setShareNote('Unable to open share sheet. Copied summary instead.');
      await handleCopyAll();
    }
  };

  const handleStartEditPhone = (student: StudentRecord) => {
    setEditingStudentId(student.id);
    setDraftParentPhone(student.parentPhone);
    setPhoneError(null);
  };

  const handleSaveParentPhone = async (student: StudentRecord) => {
    const trimmed = draftParentPhone.trim();
    if (!isValidPhoneInput(trimmed, true)) {
      setPhoneError('Enter a valid phone number (7 to 15 digits).');
      return;
    }
    setSavingPhone(true);
    setPhoneError(null);
    try {
      await updateStudentContacts(student.id, student.studentPhone, trimmed);
      setEditingStudentId(null);
    } catch (err) {
      setPhoneError(err instanceof Error ? err.message : 'Unable to save parent phone.');
    } finally {
      setSavingPhone(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="parent-alerts-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-3xl max-h-[92dvh] pb-[env(safe-area-inset-bottom)] bg-light-surface-container-lowest border border-light-outline-variant rounded-t-2xl sm:rounded-xl shadow-xl flex flex-col overflow-hidden">
        {/* Header */}
        <header className="px-4 sm:px-5 py-3.5 sm:py-4 bg-light-primary text-light-on-primary flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 id="parent-alerts-title" className="font-headline text-base sm:text-lg font-semibold leading-tight truncate">
              Send Attendance to Parents
            </h2>
            <p className="text-[11px] sm:text-xs text-light-primary-container tabular-nums truncate">
              {dateLabel} · {batchLabel} · {reachableItems.length} of {queueItems.length} parent numbers ready
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close parent alerts"
            className="min-h-[40px] min-w-[40px] rounded-full bg-white/10 hover:bg-white/20 inline-flex items-center justify-center text-light-on-primary cursor-pointer shrink-0"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        {/* Unified Scrollable Modal Body */}
        <div className="flex-1 overflow-y-auto flex flex-col">
        {/* Controls & One-Click Dispatch */}
        <div className="p-4 sm:p-5 border-b border-light-outline-variant bg-light-surface flex flex-col gap-4 shrink-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {/* Audience Filter */}
            <div
              role="tablist"
              aria-label="Filter recipients by status"
              className="w-full sm:w-auto grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 rounded-lg bg-light-surface-container border border-light-outline-variant"
            >
              <button
                type="button"
                role="tab"
                aria-selected={audience === 'all'}
                onClick={() => setAudience('all')}
                className={`min-h-[36px] px-3 py-1 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  audience === 'all'
                    ? 'bg-light-primary text-light-on-primary'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                All ({counts.all})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={audience === 'absent'}
                onClick={() => setAudience('absent')}
                className={`min-h-[36px] px-3 py-1 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  audience === 'absent'
                    ? 'bg-light-primary text-light-on-primary'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                Absent ({counts.absent})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={audience === 'present'}
                onClick={() => setAudience('present')}
                className={`min-h-[36px] px-3 py-1 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  audience === 'present'
                    ? 'bg-light-primary text-light-on-primary'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                Present ({counts.present})
              </button>
            </div>

            {/* Country Code Input */}
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-light-on-surface-variant">
              <span className="whitespace-nowrap">Country Code</span>
              <input
                type="text"
                value={countryCode}
                maxLength={6}
                onChange={(e) => setCountryCode(e.target.value)}
                aria-label="Default country dialing code"
                className="w-20 min-h-[38px] px-2.5 py-1 rounded-lg bg-light-surface-container-lowest border border-light-outline-variant text-sm font-mono text-light-on-surface text-center focus:outline-none focus:ring-2 focus:ring-light-primary"
              />
            </label>
          </div>

          {/* One-Click Bulk Action Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {nextPendingWaItem && nextPendingWaItem.waHref ? (
              <a
                href={nextPendingWaItem.waHref}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => markSent(nextPendingWaItem.student.id)}
                className="min-h-[46px] px-4 py-2 rounded-full bg-success text-on-success text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-sm hover:opacity-95 whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  chat
                </span>
                <span className="truncate">
                  WhatsApp Next ({sentReachableCount + 1}/{reachableItems.length})
                </span>
              </a>
            ) : (
              <button
                type="button"
                disabled={reachableItems.length === 0}
                onClick={() => setSentIds({})}
                className="min-h-[46px] px-4 py-2 rounded-full bg-light-surface-container border border-light-outline-variant text-light-on-surface text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  {reachableItems.length > 0 ? 'restart_alt' : 'chat'}
                </span>
                <span>
                  {reachableItems.length > 0
                    ? `All ${reachableItems.length} Sent · Reset`
                    : 'No Parent Numbers'}
                </span>
              </button>
            )}

            {bulkSmsHref ? (
              <a
                href={bulkSmsHref}
                onClick={() => {
                  const nextMap: Record<string, boolean> = {};
                  reachableItems.forEach((item) => {
                    nextMap[item.student.id] = true;
                  });
                  setSentIds((prev) => ({ ...prev, ...nextMap }));
                }}
                className="min-h-[46px] px-4 py-2 rounded-full bg-accent-orange text-on-accent-orange text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-sm hover:opacity-95 whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  sms
                </span>
                <span>Send All SMS ({reachableItems.length})</span>
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="min-h-[46px] px-4 py-2 rounded-full bg-light-surface-container border border-light-outline-variant text-light-on-surface-variant text-xs font-semibold inline-flex items-center justify-center gap-2 opacity-50 whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  sms
                </span>
                <span>Send All SMS (0)</span>
              </button>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={queueItems.length === 0}
                onClick={() => void handleCopyAll()}
                className="min-h-[46px] px-3 py-2 rounded-full bg-light-primary text-light-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-95 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                  {copiedState === 'copied' ? 'check' : 'content_copy'}
                </span>
                <span>{copiedState === 'copied' ? 'Copied' : 'Copy All'}</span>
              </button>
              <button
                type="button"
                disabled={queueItems.length === 0}
                onClick={() => void handleNativeShare()}
                className="min-h-[46px] px-3 py-2 rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-light-surface-container disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                  share
                </span>
                <span>Share</span>
              </button>
            </div>
          </div>

          {/* Optional Custom Bulk SMS Note */}
          <label className="flex flex-col gap-1 text-xs font-semibold text-light-on-surface-variant">
            <span>Custom Bulk SMS Text (optional — overrides default summary for Send All SMS)</span>
            <input
              type="text"
              maxLength={300}
              value={customBroadcastNote}
              onChange={(e) => setCustomBroadcastNote(e.target.value)}
              placeholder={`Default: ${defaultBulkSmsText.slice(0, 95)}...`}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-light-surface-container-lowest border border-light-outline-variant text-xs font-normal text-light-on-surface focus:outline-none focus:ring-2 focus:ring-light-primary"
            />
          </label>

          {missingPhoneCount > 0 && (
            <p className="text-xs text-warning font-semibold">
              {missingPhoneCount} {missingPhoneCount === 1 ? 'student is' : 'students are'} missing a parent phone number. Click Add Parent No. on any row below to save it.
            </p>
          )}

          {shareNote && (
            <p className="text-xs text-light-on-surface-variant">{shareNote}</p>
          )}
        </div>

        {/* Student Queue */}
        <div className="p-4 sm:p-5">
          {queueItems.length === 0 ? (
            <div className="py-10 text-center text-light-on-surface-variant flex flex-col items-center gap-2">
              <span className="material-symbols-outlined text-[36px] opacity-60" aria-hidden="true">
                notifications_off
              </span>
              <p className="text-sm font-semibold text-light-on-surface">
                No students in this filter
              </p>
              <p className="text-xs">Switch audience filter above or adjust your report filters.</p>
            </div>
          ) : (
            <ul className="divide-y divide-light-outline-variant/60">
              {queueItems.map(({ student, record, waHref, smsHref }) => {
                const isSent = Boolean(sentIds[student.id]);
                const isEditing = editingStudentId === student.id;
                const statusLabel = record
                  ? record.status === 'late'
                    ? `Late · ${formatTimeShort(record.markedAt)}`
                    : `Present · ${formatTimeShort(record.markedAt)}`
                  : 'Absent';
                const statusClass = record
                  ? record.status === 'late'
                    ? 'text-warning'
                    : 'text-success'
                  : 'text-light-error';

                return (
                  <li key={student.id} className="py-3 flex flex-col gap-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <img
                          src={student.photoDataUrl}
                          alt={student.fullName}
                          className="w-10 h-10 rounded-full object-cover border border-light-outline-variant shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-semibold text-light-on-surface truncate">
                              {student.fullName}
                            </p>
                            {isSent && (
                              <span className="text-[11px] font-semibold text-success inline-flex items-center gap-0.5">
                                <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                                  done_all
                                </span>
                                Sent
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-light-on-surface-variant tabular-nums truncate">
                            <span className="font-mono">{student.rollNumber}</span>
                            <span aria-hidden="true"> · </span>
                            <span>{student.batch}</span>
                            <span aria-hidden="true"> · </span>
                            <span className={`font-semibold ${statusClass}`}>{statusLabel}</span>
                          </p>
                          <p className="text-xs font-mono text-light-on-surface-variant tabular-nums mt-0.5">
                            Parent: {student.parentPhone || 'Not added'}
                            {student.studentPhone ? ` · Student: ${student.studentPhone}` : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        {waHref && smsHref ? (
                          <>
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => markSent(student.id)}
                              className="min-h-[38px] px-3 py-1.5 rounded-full bg-success-container border border-success text-on-success-container text-xs font-semibold inline-flex items-center gap-1 hover:opacity-90 whitespace-nowrap"
                            >
                              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                                chat
                              </span>
                              <span>WhatsApp</span>
                            </a>
                            <a
                              href={smsHref}
                              onClick={() => markSent(student.id)}
                              className="min-h-[38px] px-3 py-1.5 rounded-full bg-light-primary-container text-light-on-primary-container text-xs font-semibold inline-flex items-center gap-1 hover:opacity-90 whitespace-nowrap"
                            >
                              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                                sms
                              </span>
                              <span>SMS</span>
                            </a>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleStartEditPhone(student)}
                            className="min-h-[38px] px-3 py-1.5 rounded-full bg-warning-container border border-warning text-on-warning-container text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                              add_call
                            </span>
                            <span>Add Parent No.</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {isEditing && (
                      <div className="sm:pl-13 flex flex-col gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <input
                            type="tel"
                            value={draftParentPhone}
                            onChange={(e) => setDraftParentPhone(e.target.value)}
                            placeholder="e.g. 9876543210 or +919876543210"
                            maxLength={24}
                            className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[200px] min-h-[38px] px-3 py-1.5 rounded-lg bg-light-surface border border-light-outline-variant text-sm font-mono text-light-on-surface focus:outline-none focus:ring-2 focus:ring-light-primary"
                          />
                          <button
                            type="button"
                            disabled={savingPhone}
                            onClick={() => void handleSaveParentPhone(student)}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-full bg-light-primary text-light-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {savingPhone ? 'Saving...' : 'Save'}
                          </button>
                          <button
                            type="button"
                            disabled={savingPhone}
                            onClick={() => setEditingStudentId(null)}
                            className="min-h-[38px] px-3 py-1.5 rounded-full bg-light-surface-container text-light-on-surface text-xs font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                        {phoneError && <p className="text-xs text-light-error">{phoneError}</p>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        </div>
      </div>
    </div>
  );
}
