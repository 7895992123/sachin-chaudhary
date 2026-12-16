import { useMemo, useState } from 'react';
import {
  deleteAttendanceRecord,
  formatTimeShort,
  getLocalDateKey,
  markStudentAttendance,
  updateAttendanceStatus,
} from '../lib/attendanceService';
import {
  buildSingleSmsHref,
  buildStudentAttendanceMessage,
  buildWhatsAppHref,
} from '../lib/messaging';
import type { AttendanceRecord, AttendanceStatus, StudentRecord } from '../types';
import { ParentAlertsModal } from './ParentAlertsModal';

interface StudentReportsViewProps {
  uid: string;
  students: StudentRecord[];
  attendance: AttendanceRecord[];
  todayKey?: string;
}

function formatDateWithWeekday(dateKey: string): string {
  const parts = dateKey.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateKey;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function StudentReportsView({
  uid,
  students,
  attendance,
  todayKey: todayKeyProp,
}: StudentReportsViewProps) {
  const todayKey = todayKeyProp ?? getLocalDateKey();
  const [selectedDate, setSelectedDate] = useState<string>(todayKey);
  const [dateNotice, setDateNotice] = useState<string | null>(null);
  const [selectedBatch, setSelectedBatch] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [busyStudentId, setBusyStudentId] = useState<string | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [alertsModalOpen, setAlertsModalOpen] = useState(false);

  const handleDateChange = (nextValue: string) => {
    const currentToday = getLocalDateKey();
    if (!nextValue || !/^\d{4}-\d{2}-\d{2}$/.test(nextValue)) {
      setSelectedDate(currentToday);
      setDateNotice(`Date is not valid. Reset to today's date (${currentToday}).`);
      return;
    }
    if (nextValue > currentToday) {
      setSelectedDate(currentToday);
      setDateNotice(
        `Upcoming date (${nextValue}) is not valid for attendance reports. Date changed to today (${currentToday}).`
      );
      return;
    }
    setDateNotice(null);
    setSelectedDate(nextValue);
  };

  const storedDatesCount = useMemo(() => {
    const dates = new Set<string>();
    attendance.forEach((rec) => {
      if (rec.dateKey) dates.add(rec.dateKey);
    });
    return dates.size;
  }, [attendance]);

  const batches = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => {
      if (s.batch) set.add(s.batch);
    });
    return Array.from(set).sort();
  }, [students]);

  const dateAttendanceMap = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    attendance.forEach((rec) => {
      if (rec.dateKey === selectedDate) {
        map.set(rec.studentId, rec);
      }
    });
    return map;
  }, [attendance, selectedDate]);

  const rosterRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return students
      .filter((s) => (selectedBatch === 'ALL' ? true : s.batch === selectedBatch))
      .filter((s) => {
        if (!q) return true;
        return (
          s.fullName.toLowerCase().includes(q) ||
          s.rollNumber.toLowerCase().includes(q) ||
          s.batch.toLowerCase().includes(q)
        );
      })
      .map((student) => ({
        student,
        record: dateAttendanceMap.get(student.id) ?? null,
      }));
  }, [students, selectedBatch, searchQuery, dateAttendanceMap]);

  const metrics = useMemo(() => {
    const scopedStudents = students.filter((s) =>
      selectedBatch === 'ALL' ? true : s.batch === selectedBatch
    );
    const activeCount = scopedStudents.filter((s) => s.active).length;
    let presentCount = 0;
    let lateCount = 0;
    scopedStudents.forEach((s) => {
      const rec = dateAttendanceMap.get(s.id);
      if (rec) {
        if (rec.status === 'late') lateCount += 1;
        else presentCount += 1;
      }
    });
    const checkedInTotal = presentCount + lateCount;
    const rate = activeCount > 0 ? Math.round((checkedInTotal / activeCount) * 100) : 0;
    return {
      totalEnrolled: scopedStudents.length,
      presentCount,
      lateCount,
      checkedInTotal,
      rate,
    };
  }, [students, selectedBatch, dateAttendanceMap]);

  const selectedStudent = useMemo(
    () => students.find((s) => s.id === selectedStudentId) ?? null,
    [students, selectedStudentId]
  );

  const selectedStudentRecords = useMemo(() => {
    if (!selectedStudent) return [];
    return attendance
      .filter((rec) => rec.studentId === selectedStudent.id)
      .sort((a, b) => {
        if (a.dateKey !== b.dateKey) return b.dateKey.localeCompare(a.dateKey);
        return (b.markedAt?.getTime() ?? 0) - (a.markedAt?.getTime() ?? 0);
      });
  }, [attendance, selectedStudent]);

  const selectedStudentSummary = useMemo(() => {
    const total = selectedStudentRecords.length;
    const present = selectedStudentRecords.filter((r) => r.status === 'present').length;
    const late = selectedStudentRecords.filter((r) => r.status === 'late').length;
    const onTimeRate = total > 0 ? Math.round((present / total) * 100) : 0;
    const markedToday = selectedStudentRecords.some((r) => r.dateKey === todayKey);
    return { total, present, late, onTimeRate, markedToday };
  }, [selectedStudentRecords, todayKey]);

  const handleToggleStatus = async (record: AttendanceRecord) => {
    const nextStatus: AttendanceStatus = record.status === 'present' ? 'late' : 'present';
    setBusyStudentId(record.studentId);
    setActionError(null);
    try {
      await updateAttendanceStatus(record.id, nextStatus);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to update attendance status.'
      );
    } finally {
      setBusyStudentId(null);
    }
  };

  const handleManualCheckIn = async (student: StudentRecord, dateKey: string = selectedDate) => {
    setBusyStudentId(student.id);
    setActionError(null);
    try {
      const existingForDate = attendance.find(
        (r) => r.studentId === student.id && r.dateKey === dateKey
      );
      await markStudentAttendance(
        uid,
        student,
        100,
        0,
        dateKey,
        existingForDate
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to record manual check-in.'
      );
    } finally {
      setBusyStudentId(null);
    }
  };

  const handleRemoveAttendance = async (record: AttendanceRecord) => {
    setBusyStudentId(record.studentId);
    setActionError(null);
    try {
      await deleteAttendanceRecord(record.id);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to remove attendance record.'
      );
    } finally {
      setBusyStudentId(null);
    }
  };

  const csvCell = (val: string) => {
    const safe = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  const handleExportCsv = () => {
    const headers = [
      'Date',
      'Roll Number',
      'Student Name',
      'Batch',
      'Student Phone',
      'Parent Phone',
      'Status',
      'Check-in Time',
      'Confidence',
    ];
    const lines = rosterRows.map(({ student, record }) => {
      const status = record ? (record.status === 'late' ? 'Late' : 'Present') : 'Absent';
      const time = record ? formatTimeShort(record.markedAt) : '—';
      const conf = record
        ? record.confidence === 100 && record.distance === 0
          ? 'Manual'
          : `${record.confidence}%`
        : '—';
      return [
        selectedDate,
        csvCell(student.rollNumber),
        csvCell(student.fullName),
        csvCell(student.batch),
        csvCell(student.studentPhone || ''),
        csvCell(student.parentPhone || ''),
        status,
        csvCell(time),
        conf,
      ].join(',');
    });
    const csv = [headers.join(','), ...lines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `sure60-attendance-${selectedDate}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportStudentCsv = () => {
    if (!selectedStudent) return;
    const headers = [
      'Date',
      'Day',
      'Roll Number',
      'Student Name',
      'Batch',
      'Student Phone',
      'Parent Phone',
      'Status',
      'Check-in Time',
      'Confidence',
    ];
    const lines = selectedStudentRecords.map((rec) => {
      const status = rec.status === 'late' ? 'Late' : 'Present';
      const time = formatTimeShort(rec.markedAt);
      const conf = rec.confidence === 100 && rec.distance === 0 ? 'Manual' : `${rec.confidence}%`;
      return [
        rec.dateKey,
        csvCell(formatDateWithWeekday(rec.dateKey)),
        csvCell(selectedStudent.rollNumber),
        csvCell(selectedStudent.fullName),
        csvCell(selectedStudent.batch),
        csvCell(selectedStudent.studentPhone || ''),
        csvCell(selectedStudent.parentPhone || ''),
        status,
        csvCell(time),
        conf,
      ].join(',');
    });
    const csv = [headers.join(','), ...lines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${selectedStudent.rollNumber}-attendance-history.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Next Page: Individual Student Full Attendance History
  if (selectedStudent) {
    return (
      <div className="flex flex-col gap-6">
        {actionError && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-light-error-container border border-light-error text-light-on-error-container text-sm flex items-center justify-between gap-3"
          >
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-xs font-semibold underline shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <button
            type="button"
            onClick={() => setSelectedStudentId(null)}
            className="min-h-[44px] px-4 py-2 rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-primary text-sm font-semibold inline-flex items-center gap-1.5 hover:bg-light-surface-container transition-colors cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              arrow_back
            </span>
            <span>Back to Student Reports</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {!selectedStudentSummary.markedToday && (
              <button
                type="button"
                disabled={busyStudentId === selectedStudent.id}
                onClick={() => void handleManualCheckIn(selectedStudent, todayKey)}
                className="min-h-[42px] px-4 py-2 rounded-full bg-accent-orange text-on-accent-orange text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-95 disabled:opacity-50 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  check_circle
                </span>
                <span>Mark Present Today</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExportStudentCsv}
              disabled={selectedStudentRecords.length === 0}
              className="min-h-[42px] px-4 py-2 rounded-full bg-light-primary text-light-on-primary text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                download
              </span>
              <span>Export Student CSV</span>
            </button>
          </div>
        </div>

        {/* Selected Student Profile Card */}
        <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <img
              src={selectedStudent.photoDataUrl}
              alt={selectedStudent.fullName}
              className="w-16 h-16 rounded-full object-cover border-2 border-light-primary shrink-0"
            />
            <div className="min-w-0">
              <h2 className="font-headline text-xl font-semibold text-light-primary truncate">
                {selectedStudent.fullName}
              </h2>
              <p className="text-sm text-light-on-surface-variant tabular-nums">
                <span className="font-mono font-semibold text-light-on-surface">
                  {selectedStudent.rollNumber}
                </span>
                <span aria-hidden="true"> · </span>
                <span>{selectedStudent.batch}</span>
                <span aria-hidden="true"> · </span>
                <span>{selectedStudent.active ? 'Active' : 'Paused'}</span>
              </p>
              <p className="text-xs font-mono text-light-on-surface-variant mt-0.5 tabular-nums">
                Parent: {selectedStudent.parentPhone || 'Not added'}
                {selectedStudent.studentPhone ? ` · Student: ${selectedStudent.studentPhone}` : ''}
              </p>
              {selectedStudent.createdAt && (
                <p className="text-xs text-light-on-surface-variant mt-0.5 tabular-nums">
                  Enrolled {selectedStudent.createdAt.toLocaleDateString('en-GB', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })}
                </p>
              )}
            </div>
          </div>

          {selectedStudent.parentPhone && (() => {
            const recordForSelectedDate = dateAttendanceMap.get(selectedStudent.id) ?? null;
            const msg = buildStudentAttendanceMessage(
              selectedStudent,
              recordForSelectedDate,
              selectedDate
            );
            const waHref = buildWhatsAppHref(selectedStudent.parentPhone, msg);
            const smsHref = buildSingleSmsHref(selectedStudent.parentPhone, msg);
            return waHref && smsHref ? (
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <a
                  href={waHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] px-3.5 py-2 rounded-full bg-success-container border border-success text-on-success-container text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                    chat
                  </span>
                  <span>WhatsApp Parent</span>
                </a>
                <a
                  href={smsHref}
                  className="min-h-[40px] px-3.5 py-2 rounded-full bg-light-primary-container text-light-on-primary-container text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                    sms
                  </span>
                  <span>SMS Parent</span>
                </a>
              </div>
            ) : null;
          })()}
        </section>

        {/* Student Lifetime Summary */}
        <section aria-label="Student attendance summary" className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 shadow-sm">
            <p className="text-xs font-semibold text-light-on-surface-variant">Total Check-Ins</p>
            <p className="font-headline text-2xl font-semibold text-light-primary mt-1 tabular-nums">
              {selectedStudentSummary.total}
            </p>
          </div>
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 shadow-sm">
            <p className="text-xs font-semibold text-light-on-surface-variant">Present Days</p>
            <p className="font-headline text-2xl font-semibold text-success mt-1 tabular-nums">
              {selectedStudentSummary.present}
            </p>
          </div>
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 shadow-sm">
            <p className="text-xs font-semibold text-light-on-surface-variant">Late Days</p>
            <p className="font-headline text-2xl font-semibold text-warning mt-1 tabular-nums">
              {selectedStudentSummary.late}
            </p>
          </div>
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 shadow-sm">
            <p className="text-xs font-semibold text-light-on-surface-variant">On-Time Rate</p>
            <p className="font-headline text-2xl font-semibold text-light-primary mt-1 tabular-nums">
              {selectedStudentSummary.onTimeRate}%
            </p>
          </div>
        </section>

        {/* Complete Attendance Log for Selected Student */}
        <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 md:p-6 shadow-sm flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-light-outline-variant/60">
            <div>
              <h3 className="font-headline text-lg font-semibold text-light-primary">
                Complete Attendance History
              </h3>
              <p className="text-xs text-light-on-surface-variant tabular-nums">
                Showing all {selectedStudentRecords.length} recorded{' '}
                {selectedStudentRecords.length === 1 ? 'session' : 'sessions'} for{' '}
                {selectedStudent.fullName}
              </p>
            </div>
          </div>

          {selectedStudentRecords.length === 0 ? (
            <div className="py-10 text-center text-light-on-surface-variant flex flex-col items-center gap-2">
              <span className="material-symbols-outlined text-[36px] opacity-60" aria-hidden="true">
                event_note
              </span>
              <p className="text-sm font-semibold text-light-on-surface">
                No attendance recorded yet for this student
              </p>
              <p className="text-xs max-w-xs">
                Scan the student&apos;s face on Mark Attendance or use Mark Present Today above.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Stacked Cards (< md) */}
              <ul className="md:hidden divide-y divide-light-outline-variant/60">
                {selectedStudentRecords.map((rec) => {
                  const isBusy = busyStudentId === selectedStudent.id;
                  return (
                    <li key={rec.id} className="py-3.5 flex flex-col gap-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-light-on-surface tabular-nums">
                            {formatDateWithWeekday(rec.dateKey)}
                          </p>
                          <p className="text-xs font-mono text-light-on-surface-variant tabular-nums">
                            {rec.dateKey} · {formatTimeShort(rec.markedAt)}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <span
                            className={`text-xs font-semibold ${
                              rec.status === 'late' ? 'text-warning' : 'text-success'
                            }`}
                          >
                            {rec.status === 'late' ? 'Late' : 'Present'}
                          </span>
                          <p className="text-[11px] font-mono text-light-on-surface-variant tabular-nums">
                            {rec.confidence === 100 && rec.distance === 0
                              ? 'Manual Entry'
                              : `${rec.confidence}% match`}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleStatus(rec)}
                          className="min-h-[38px] px-3 py-1 rounded-full bg-light-surface-container border border-light-outline-variant text-xs font-semibold text-light-on-surface hover:bg-light-surface-container-high disabled:opacity-50 cursor-pointer"
                        >
                          {rec.status === 'present' ? 'Mark Late' : 'Mark Present'}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRemoveAttendance(rec)}
                          className="min-h-[38px] px-3 py-1 rounded-full bg-light-error-container border border-light-error/40 text-xs font-semibold text-light-on-error-container hover:opacity-90 disabled:opacity-50 cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>

              {/* Tablet & Desktop Table (md+) */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-light-outline-variant text-xs font-semibold text-light-on-surface-variant">
                      <th className="py-2.5 pr-4">Date</th>
                      <th className="py-2.5 px-3">Check-In Time</th>
                      <th className="py-2.5 px-3">Verification</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 pl-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant/50 text-sm">
                    {selectedStudentRecords.map((rec) => {
                      const isBusy = busyStudentId === selectedStudent.id;
                      return (
                        <tr key={rec.id} className="hover:bg-light-surface-container-low/60">
                          <td className="py-3 pr-4">
                            <p className="font-semibold text-light-on-surface tabular-nums">
                              {formatDateWithWeekday(rec.dateKey)}
                            </p>
                            <p className="text-xs font-mono text-light-on-surface-variant tabular-nums">
                              {rec.dateKey}
                            </p>
                          </td>
                          <td className="py-3 px-3 text-sm font-semibold text-light-on-surface tabular-nums whitespace-nowrap">
                            {formatTimeShort(rec.markedAt)}
                          </td>
                          <td className="py-3 px-3 text-xs font-mono text-light-on-surface-variant tabular-nums whitespace-nowrap">
                            {rec.confidence === 100 && rec.distance === 0
                              ? 'Manual Entry'
                              : `Face Match · ${rec.confidence}%`}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`text-xs font-semibold ${
                                rec.status === 'late' ? 'text-warning' : 'text-success'
                              }`}
                            >
                              {rec.status === 'late' ? 'Late' : 'Present'}
                            </span>
                          </td>
                          <td className="py-3 pl-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleStatus(rec)}
                                className="min-h-[36px] px-3 py-1 rounded-full bg-light-surface-container border border-light-outline-variant text-xs font-semibold text-light-on-surface hover:bg-light-surface-container-high disabled:opacity-50 cursor-pointer"
                              >
                                {rec.status === 'present' ? 'Mark Late' : 'Mark Present'}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleRemoveAttendance(rec)}
                                className="min-h-[36px] px-3 py-1 rounded-full bg-light-error-container border border-light-error/40 text-xs font-semibold text-light-on-error-container hover:opacity-90 disabled:opacity-50 cursor-pointer"
                              >
                                Remove
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {actionError && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-light-error-container border border-light-error text-light-on-error-container text-sm flex items-center justify-between gap-3"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-xs font-semibold underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
      {/* 4-Card KPI Strip */}
      <section aria-label="Attendance summary" className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 shadow-sm">
          <p className="text-xs font-semibold text-light-on-surface-variant">Total Enrolled</p>
          <p className="font-headline text-2xl font-semibold text-light-primary mt-1 tabular-nums">
            {metrics.totalEnrolled}
          </p>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 shadow-sm">
          <p className="text-xs font-semibold text-light-on-surface-variant">Present</p>
          <p className="font-headline text-2xl font-semibold text-success mt-1 tabular-nums">
            {metrics.presentCount}
          </p>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 shadow-sm">
          <p className="text-xs font-semibold text-light-on-surface-variant">Late Arrivals</p>
          <p className="font-headline text-2xl font-semibold text-warning mt-1 tabular-nums">
            {metrics.lateCount}
          </p>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 shadow-sm">
          <p className="text-xs font-semibold text-light-on-surface-variant">Attendance Rate</p>
          <p className="font-headline text-2xl font-semibold text-light-primary mt-1 tabular-nums">
            {metrics.rate}%
          </p>
        </div>
      </section>

      {/* Filters & Roster Container */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 md:p-6 shadow-sm flex flex-col gap-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-light-outline-variant/60">
          <div>
            <h2 className="font-headline text-lg font-semibold text-light-primary">
              Student Attendance Report
            </h2>
            <p className="text-xs text-light-on-surface-variant tabular-nums">
              Showing {rosterRows.length} {rosterRows.length === 1 ? 'student' : 'students'} for {selectedDate} · {storedDatesCount} stored {storedDatesCount === 1 ? 'date' : 'dates'} · {attendance.length} check-ins
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setAlertsModalOpen(true)}
              disabled={rosterRows.length === 0}
              className="min-h-[42px] px-4 py-2 rounded-full bg-accent-orange text-on-accent-orange text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-95 disabled:opacity-50 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                send
              </span>
              <span>Send Parent Alerts</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={rosterRows.length === 0}
              className="min-h-[42px] px-4 py-2 rounded-full bg-light-primary text-light-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-95 disabled:opacity-50 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                download
              </span>
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="flex flex-col gap-1 text-xs font-semibold text-light-on-surface-variant">
            <span>Date</span>
            <input
              type="date"
              max={todayKey}
              value={selectedDate}
              onChange={(e) => handleDateChange(e.target.value)}
              className="min-h-[42px] px-3 py-2 rounded-lg bg-light-surface border border-light-outline-variant text-sm text-light-on-surface font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-light-primary"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs font-semibold text-light-on-surface-variant">
            <span>Batch</span>
            <select
              value={selectedBatch}
              onChange={(e) => setSelectedBatch(e.target.value)}
              className="min-h-[42px] px-3 py-2 rounded-lg bg-light-surface border border-light-outline-variant text-sm text-light-on-surface focus:outline-none focus:ring-2 focus:ring-light-primary"
            >
              <option value="ALL">All Batches</option>
              {batches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs font-semibold text-light-on-surface-variant">
            <span>Search</span>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Name or Roll No..."
              className="min-h-[42px] px-3 py-2 rounded-lg bg-light-surface border border-light-outline-variant text-sm text-light-on-surface focus:outline-none focus:ring-2 focus:ring-light-primary"
            />
          </label>
        </div>

        {dateNotice && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-warning-container border border-warning text-on-warning-container text-sm flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">
                event_busy
              </span>
              <span>{dateNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setDateNotice(null)}
              className="text-xs font-semibold underline shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Roster List / Table */}
        {rosterRows.length === 0 ? (
          <div className="py-10 text-center text-light-on-surface-variant flex flex-col items-center gap-2">
            <span className="material-symbols-outlined text-[36px] opacity-60" aria-hidden="true">
              analytics
            </span>
            <p className="text-sm font-semibold text-light-on-surface">No student records match your filters</p>
            <p className="text-xs">Add students or adjust your date and batch filters.</p>
          </div>
        ) : (
          <>
            {/* Mobile Stacked Roster Cards (< md) */}
            <ul className="md:hidden divide-y divide-light-outline-variant/60">
              {rosterRows.map(({ student, record }) => {
                const isBusy = busyStudentId === student.id;
                return (
                  <li key={student.id} className="py-3.5 flex flex-col gap-2.5">
                    <div className="flex items-start justify-between gap-2.5">
                      <button
                        type="button"
                        onClick={() => setSelectedStudentId(student.id)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left group cursor-pointer"
                      >
                        <img
                          src={student.photoDataUrl}
                          alt={student.fullName}
                          className="w-10 h-10 rounded-full object-cover border border-light-outline-variant shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-light-primary group-hover:underline truncate">
                            {student.fullName}
                          </p>
                          <p className="text-xs text-light-on-surface-variant truncate tabular-nums">
                            <span className="font-mono">{student.rollNumber}</span> · {student.batch}
                          </p>
                        </div>
                      </button>

                      <div className="text-right shrink-0">
                        {record ? (
                          <>
                            <span
                              className={`text-xs font-semibold ${
                                record.status === 'late' ? 'text-warning' : 'text-success'
                              }`}
                            >
                              {record.status === 'late' ? 'Late' : 'Present'}
                            </span>
                            <p className="text-[11px] font-mono text-light-on-surface-variant tabular-nums">
                              {formatTimeShort(record.markedAt)}
                            </p>
                          </>
                        ) : (
                          <span className="text-xs font-semibold text-light-error">Absent</span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {record ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleStatus(record)}
                              className="min-h-[38px] px-3 py-1 rounded-full bg-light-surface-container border border-light-outline-variant text-xs font-semibold text-light-on-surface hover:bg-light-surface-container-high disabled:opacity-50 cursor-pointer"
                            >
                              {record.status === 'present' ? 'Mark Late' : 'Mark Present'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleRemoveAttendance(record)}
                              title="Remove attendance (mark absent)"
                              className="min-h-[38px] px-3 py-1 rounded-full bg-light-error-container border border-light-error/40 text-xs font-semibold text-light-on-error-container hover:opacity-90 disabled:opacity-50 cursor-pointer"
                            >
                              Remove
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleManualCheckIn(student)}
                            className="min-h-[38px] px-3 py-1 rounded-full bg-light-primary-container text-light-on-primary-container text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                          >
                            Mark Present
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setSelectedStudentId(student.id)}
                        aria-label={`View all attendance for ${student.fullName}`}
                        className="min-h-[38px] px-3 py-1 rounded-full bg-light-surface border border-light-outline-variant text-xs font-semibold text-light-primary hover:bg-light-surface-container inline-flex items-center gap-1 cursor-pointer ml-auto"
                      >
                        <span>History</span>
                        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                          chevron_right
                        </span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Tablet & Desktop Table (md+) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-light-outline-variant text-xs font-semibold text-light-on-surface-variant">
                    <th className="py-2.5 pr-4">Student</th>
                    <th className="py-2.5 px-3">Roll No</th>
                    <th className="py-2.5 px-3">Batch</th>
                    <th className="py-2.5 px-3">Check-In</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 pl-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant/50 text-sm">
                  {rosterRows.map(({ student, record }) => {
                    const isBusy = busyStudentId === student.id;
                    return (
                      <tr key={student.id} className="hover:bg-light-surface-container-low/60">
                        <td className="py-3 pr-4">
                          <button
                            type="button"
                            onClick={() => setSelectedStudentId(student.id)}
                            className="flex items-center gap-2.5 min-w-0 text-left group cursor-pointer"
                          >
                            <img
                              src={student.photoDataUrl}
                              alt={student.fullName}
                              className="w-9 h-9 rounded-full object-cover border border-light-outline-variant shrink-0"
                            />
                            <div className="min-w-0">
                              <p className="font-semibold text-light-primary group-hover:underline truncate">
                                {student.fullName}
                              </p>
                            </div>
                          </button>
                        </td>
                        <td className="py-3 px-3 font-mono text-xs text-light-on-surface tabular-nums whitespace-nowrap">
                          {student.rollNumber}
                        </td>
                        <td className="py-3 px-3 text-xs text-light-on-surface-variant">
                          {student.batch}
                        </td>
                        <td className="py-3 px-3 text-xs text-light-on-surface tabular-nums whitespace-nowrap">
                          {record ? (
                            <div>
                              <span className="font-semibold">{formatTimeShort(record.markedAt)}</span>
                              <span className="block text-[11px] font-mono text-light-on-surface-variant">
                                {record.confidence === 100 && record.distance === 0
                                  ? 'Manual'
                                  : `${record.confidence}% match`}
                              </span>
                            </div>
                          ) : (
                            <span className="text-light-on-surface-variant">—</span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {record ? (
                            <span
                              className={`text-xs font-semibold ${
                                record.status === 'late' ? 'text-warning' : 'text-success'
                              }`}
                            >
                              {record.status === 'late' ? 'Late' : 'Present'}
                            </span>
                          ) : (
                            <span className="text-xs font-semibold text-light-error">Absent</span>
                          )}
                        </td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {record ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleToggleStatus(record)}
                                  className="min-h-[36px] px-3 py-1 rounded-full bg-light-surface-container border border-light-outline-variant text-xs font-semibold text-light-on-surface hover:bg-light-surface-container-high disabled:opacity-50 cursor-pointer"
                                >
                                  {record.status === 'present' ? 'Mark Late' : 'Mark Present'}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleRemoveAttendance(record)}
                                  title="Remove attendance (mark absent)"
                                  className="min-h-[36px] px-3 py-1 rounded-full bg-light-error-container border border-light-error/40 text-xs font-semibold text-light-on-error-container hover:opacity-90 disabled:opacity-50 cursor-pointer"
                                >
                                  Remove
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleManualCheckIn(student)}
                                className="min-h-[36px] px-3 py-1 rounded-full bg-light-primary-container text-light-on-primary-container text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                              >
                                Mark Present
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setSelectedStudentId(student.id)}
                              aria-label={`View all attendance for ${student.fullName}`}
                              className="min-h-[36px] px-3 py-1 rounded-full bg-light-surface border border-light-outline-variant text-xs font-semibold text-light-primary hover:bg-light-surface-container inline-flex items-center gap-1 cursor-pointer"
                            >
                              <span>History</span>
                              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                                chevron_right
                              </span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <ParentAlertsModal
        isOpen={alertsModalOpen}
        onClose={() => setAlertsModalOpen(false)}
        dateKey={selectedDate}
        batchLabel={selectedBatch === 'ALL' ? 'All Batches' : selectedBatch}
        rows={rosterRows}
      />
    </div>
  );
}
