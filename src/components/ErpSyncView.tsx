import React, { useMemo, useRef, useState } from 'react';
import {
  bulkImportAttendanceFromRecords,
  bulkUpsertStudentsFromImport,
  fetchStudentsOnce,
  getLocalDateKey,
  isValidPhoneInput,
  normalizePhoneInput,
  type ImportedAttendanceRowInput,
  type ImportedStudentRowInput,
} from '../lib/attendanceService';
import {
  autoMapAttendanceColumns,
  autoMapStudentColumns,
  buildErpExportPayload,
  downloadSampleExcelTemplate,
  exportFullWorkbookXlsx,
  fetchSpreadsheetFromUrl,
  normalizeImportedDate,
  normalizeImportedStatus,
  parseSpreadsheetFile,
  type AttendanceColumnMap,
  type ParsedSpreadsheet,
  type StudentColumnMap,
} from '../lib/erpSync';
import type { AttendanceRecord, StudentRecord } from '../types';

interface ErpSyncViewProps {
  uid: string;
  students: StudentRecord[];
  attendance: AttendanceRecord[];
  todayKey: string;
  onGoToAddStudent: () => void;
}

type ImportMode = 'students' | 'attendance';

const ROLL_REGEX = /^[a-zA-Z0-9\-_/]+$/;
const WEBHOOK_URL_KEY = 's60_erp_webhook_url';

export function ErpSyncView({
  uid,
  students,
  attendance,
  todayKey,
  onGoToAddStudent,
}: ErpSyncViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<ImportMode>('students');
  const [feedUrl, setFeedUrl] = useState('');
  const [loadingSource, setLoadingSource] = useState(false);
  const [importing, setImporting] = useState(false);
  const [parsed, setParsed] = useState<ParsedSpreadsheet | null>(null);
  const [studentMap, setStudentMap] = useState<StudentColumnMap>({
    rollNumber: '',
    fullName: '',
    batch: '',
    studentPhone: '',
    parentPhone: '',
  });
  const [attendanceMap, setAttendanceMap] = useState<AttendanceColumnMap>({
    dateKey: '',
    rollNumber: '',
    status: '',
    fullName: '',
    batch: '',
  });
  const [createMissingStudents, setCreateMissingStudents] = useState(true);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null
  );

  const [webhookUrl, setWebhookUrl] = useState<string>(() => {
    try {
      return localStorage.getItem(WEBHOOK_URL_KEY) || '';
    } catch {
      return '';
    }
  });
  const [pushingWebhook, setPushingWebhook] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);

  const pendingFaceCount = useMemo(
    () => students.filter((s) => s.faceDescriptor.length !== 128).length,
    [students]
  );

  const existingRollSet = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => set.add(s.rollNumber.trim().toLowerCase()));
    return set;
  }, [students]);

  const applyParsedSheet = (sheet: ParsedSpreadsheet) => {
    setParsed(sheet);
    setStudentMap(autoMapStudentColumns(sheet.headers));
    setAttendanceMap(autoMapAttendanceColumns(sheet.headers));
    setFeedback(null);
  };

  const handleFileChange = async (file: File) => {
    setLoadingSource(true);
    setFeedback(null);
    try {
      const sheet = await parseSpreadsheetFile(file);
      if (sheet.rows.length === 0) {
        setFeedback({ kind: 'error', message: 'The selected file has no data rows.' });
        setParsed(null);
        return;
      }
      applyParsedSheet(sheet);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Unable to parse Excel or ERP file.',
      });
    } finally {
      setLoadingSource(false);
    }
  };

  const handleFetchFeed = async () => {
    setLoadingSource(true);
    setFeedback(null);
    try {
      const sheet = await fetchSpreadsheetFromUrl(feedUrl);
      if (sheet.rows.length === 0) {
        setFeedback({ kind: 'error', message: 'Remote ERP feed returned 0 rows.' });
        setParsed(null);
        return;
      }
      applyParsedSheet(sheet);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to fetch remote ERP feed. Download the CSV/XLSX from your ERP and upload it above.',
      });
    } finally {
      setLoadingSource(false);
    }
  };

  const previewStudentRows = useMemo(() => {
    if (!parsed || mode !== 'students') return [];
    return parsed.rows.map((raw, idx) => {
      const rollNumber = String(raw[studentMap.rollNumber] ?? '')
        .trim()
        .replace(/\s+/g, '-')
        .slice(0, 32);
      const fullName = String(raw[studentMap.fullName] ?? '').trim().slice(0, 80);
      const batch = String(raw[studentMap.batch] ?? '').trim().slice(0, 48);
      const studentPhone = normalizePhoneInput(String(raw[studentMap.studentPhone] ?? ''));
      const parentPhone = normalizePhoneInput(String(raw[studentMap.parentPhone] ?? ''));

      let issue: string | null = null;
      if (!rollNumber || !ROLL_REGEX.test(rollNumber)) {
        issue = 'Invalid Roll No';
      } else if (fullName.length < 2) {
        issue = 'Name too short';
      } else if (!batch) {
        issue = 'Batch missing';
      } else if (!isValidPhoneInput(studentPhone, false)) {
        issue = 'Bad student phone';
      } else if (!isValidPhoneInput(parentPhone, false)) {
        issue = 'Bad parent phone';
      }

      const exists = rollNumber ? existingRollSet.has(rollNumber.toLowerCase()) : false;
      return {
        rowNum: idx + 1,
        rollNumber,
        fullName,
        batch,
        studentPhone,
        parentPhone,
        exists,
        issue,
      };
    });
  }, [parsed, mode, studentMap, existingRollSet]);

  const previewAttendanceRows = useMemo(() => {
    if (!parsed || mode !== 'attendance') return [];
    const currentToday = getLocalDateKey();
    return parsed.rows.map((raw, idx) => {
      const dateKey = normalizeImportedDate(raw[attendanceMap.dateKey]);
      const rollNumber = String(raw[attendanceMap.rollNumber] ?? '')
        .trim()
        .replace(/\s+/g, '-')
        .slice(0, 32);
      const status = normalizeImportedStatus(raw[attendanceMap.status]);
      const fullName = attendanceMap.fullName
        ? String(raw[attendanceMap.fullName] ?? '').trim().slice(0, 80)
        : '';
      const batch = attendanceMap.batch
        ? String(raw[attendanceMap.batch] ?? '').trim().slice(0, 48)
        : '';

      const exists = rollNumber ? existingRollSet.has(rollNumber.toLowerCase()) : false;

      let issue: string | null = null;
      if (!dateKey) {
        issue = 'Invalid Date';
      } else if (dateKey > currentToday) {
        issue = `Future date (${dateKey})`;
      } else if (!rollNumber || !ROLL_REGEX.test(rollNumber)) {
        issue = 'Invalid Roll No';
      } else if (!status) {
        issue = 'Invalid Status';
      } else if (!exists && !(createMissingStudents && fullName.length >= 2 && batch.length >= 1)) {
        issue = 'Unknown Roll No';
      }

      return {
        rowNum: idx + 1,
        dateKey: dateKey ?? '',
        rollNumber,
        status,
        fullName,
        batch,
        exists,
        issue,
      };
    });
  }, [parsed, mode, attendanceMap, existingRollSet, createMissingStudents]);

  const validStudentRows = useMemo(
    () => previewStudentRows.filter((r) => !r.issue),
    [previewStudentRows]
  );

  const validAttendanceRows = useMemo(
    () => previewAttendanceRows.filter((r) => !r.issue && r.status !== null),
    [previewAttendanceRows]
  );

  const handleCommitImport = async () => {
    setImporting(true);
    setFeedback(null);
    try {
      if (mode === 'students') {
        if (validStudentRows.length === 0) {
          setFeedback({ kind: 'error', message: 'No valid student rows to import.' });
          return;
        }
        const payload: ImportedStudentRowInput[] = validStudentRows.map((r) => ({
          rollNumber: r.rollNumber,
          fullName: r.fullName,
          batch: r.batch,
          studentPhone: r.studentPhone,
          parentPhone: r.parentPhone,
        }));
        const res = await bulkUpsertStudentsFromImport(uid, payload, students);
        setFeedback({
          kind: 'success',
          message: `Synced from ${parsed?.sourceLabel ?? 'file'}: ${res.createdCount} new students added (face capture pending) and ${res.updatedCount} existing students updated.`,
        });
        setParsed(null);
        return;
      }

      if (validAttendanceRows.length === 0) {
        setFeedback({ kind: 'error', message: 'No valid attendance rows to import.' });
        return;
      }

      let currentStudents = students;
      let autoCreatedStudents = 0;

      if (createMissingStudents) {
        const missingStudentsMap = new Map<string, ImportedStudentRowInput>();
        validAttendanceRows.forEach((r) => {
          const key = r.rollNumber.toLowerCase();
          if (!existingRollSet.has(key) && !missingStudentsMap.has(key) && r.fullName && r.batch) {
            missingStudentsMap.set(key, {
              rollNumber: r.rollNumber,
              fullName: r.fullName,
              batch: r.batch,
              studentPhone: '',
              parentPhone: '',
            });
          }
        });
        if (missingStudentsMap.size > 0) {
          const missingList = Array.from(missingStudentsMap.values());
          const stuRes = await bulkUpsertStudentsFromImport(uid, missingList, students);
          autoCreatedStudents = stuRes.createdCount;
          if (autoCreatedStudents > 0) {
            currentStudents = await fetchStudentsOnce(uid);
          }
        }
      }

      const attPayload: ImportedAttendanceRowInput[] = validAttendanceRows.map((r) => ({
        rollNumber: r.rollNumber,
        dateKey: r.dateKey,
        status: r.status!,
      }));
      const res = await bulkImportAttendanceFromRecords(
        uid,
        attPayload,
        currentStudents,
        attendance
      );
      setFeedback({
        kind: 'success',
        message: `Imported attendance from ${parsed?.sourceLabel ?? 'file'}: ${res.createdCount} added, ${res.updatedCount} updated, ${res.removedCount} marked absent${
          autoCreatedStudents > 0 ? `, ${autoCreatedStudents} new students created` : ''
        }.`,
      });
      setParsed(null);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to import data into database.',
      });
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadErpJson = () => {
    const payload = buildErpExportPayload(students, attendance);
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `sure60-erp-sync-${todayKey}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleCopyErpJson = async () => {
    const payload = buildErpExportPayload(students, attendance);
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 2500);
    } catch {
      setFeedback({ kind: 'error', message: 'Unable to copy JSON to clipboard.' });
    }
  };

  const handlePushWebhook = async () => {
    const trimmed = webhookUrl.trim();
    if (!/^https?:\/\//i.test(trimmed)) {
      setFeedback({
        kind: 'error',
        message: 'Enter a valid http:// or https:// ERP webhook URL.',
      });
      return;
    }
    try {
      localStorage.setItem(WEBHOOK_URL_KEY, trimmed);
    } catch {
      // Ignore storage error
    }

    setPushingWebhook(true);
    setFeedback(null);
    try {
      const payload = buildErpExportPayload(students, attendance);
      const res = await fetch(trimmed, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        throw new Error(`ERP endpoint responded with HTTP ${res.status}.`);
      }
      setFeedback({
        kind: 'success',
        message: `Sent ${students.length} students and ${attendance.length} attendance records to ERP webhook.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof Error
            ? `Webhook push failed: ${err.message}`
            : 'Unable to reach ERP webhook URL.',
      });
    } finally {
      setPushingWebhook(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
      {/* Left Column: Excel / CSV / ERP Import */}
      <section className="lg:col-span-7 min-w-0 bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 md:p-6 shadow-sm flex flex-col gap-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-light-outline-variant/60">
          <div className="min-w-0">
            <h2 className="font-headline text-xl font-semibold text-light-primary">
              Import from Excel &amp; ERP
            </h2>
            <p className="text-sm text-light-on-surface-variant">
              Upload `.xlsx`, `.xls`, `.csv`, or `.json` files exported from Excel or any school ERP system.
            </p>
          </div>
          <button
            type="button"
            onClick={() => downloadSampleExcelTemplate(mode)}
            className="min-h-[40px] px-3.5 py-2 rounded-full bg-light-surface-container border border-light-outline-variant text-xs font-semibold text-light-primary inline-flex items-center justify-center gap-1.5 hover:bg-light-surface-container-high cursor-pointer shrink-0 self-start sm:self-auto whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
              download
            </span>
            <span>Sample {mode === 'students' ? 'Students' : 'Attendance'} .xlsx</span>
          </button>
        </div>

        {/* Mode Selector */}
        <div
          role="tablist"
          aria-label="Import data type"
          className="w-full sm:w-auto grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 rounded-lg bg-light-surface-container border border-light-outline-variant sm:self-start"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'students'}
            onClick={() => setMode('students')}
            className={`min-h-[38px] px-2.5 sm:px-4 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer text-center leading-tight sm:whitespace-nowrap ${
              mode === 'students'
                ? 'bg-light-primary text-light-on-primary'
                : 'text-light-on-surface-variant hover:text-light-on-surface'
            }`}
          >
            Import Student Roster
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'attendance'}
            onClick={() => setMode('attendance')}
            className={`min-h-[38px] px-2.5 sm:px-4 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer text-center leading-tight sm:whitespace-nowrap ${
              mode === 'attendance'
                ? 'bg-light-primary text-light-on-primary'
                : 'text-light-on-surface-variant hover:text-light-on-surface'
            }`}
          >
            Import Attendance by Date
          </button>
        </div>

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

        {/* File Picker */}
        <div className="p-4 rounded-xl bg-light-surface border border-dashed border-light-outline flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-lg bg-light-primary-container text-light-on-primary-container flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                table_view
              </span>
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-light-on-surface truncate">
                {parsed ? parsed.sourceLabel : 'Choose Excel, CSV, or ERP JSON file'}
              </p>
              <p className="text-xs text-light-on-surface-variant">
                Supports .xlsx, .xls, .csv, .ods, and .json formats
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loadingSource}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] px-4 py-2 rounded-full bg-light-primary text-light-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-95 disabled:opacity-60 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              upload_file
            </span>
            <span>{loadingSource ? 'Reading...' : 'Select File'}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.ods,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                void handleFileChange(file);
                e.target.value = '';
              }
            }}
          />
        </div>

        {/* Remote ERP / Google Sheet URL Pull */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-light-on-surface-variant">
            Or Load Directly from Published ERP JSON / Google Sheets CSV URL
          </label>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <input
              type="url"
              value={feedUrl}
              onChange={(e) => setFeedUrl(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/.../export?format=csv"
              className="w-full min-w-0 flex-1 min-h-[42px] px-3 py-2 rounded-lg bg-light-surface border border-light-outline-variant text-sm text-light-on-surface focus:outline-none focus:ring-2 focus:ring-light-primary"
            />
            <button
              type="button"
              disabled={loadingSource || !feedUrl.trim()}
              onClick={() => void handleFetchFeed()}
              className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-full bg-light-surface-container border border-light-outline-variant text-xs font-semibold text-light-primary hover:bg-light-surface-container-high disabled:opacity-50 cursor-pointer shrink-0 whitespace-nowrap"
            >
              Fetch Data
            </button>
          </div>
        </div>

        {/* Column Mapper & Preview */}
        {parsed && (
          <div className="flex flex-col gap-4 pt-2 border-t border-light-outline-variant/60">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="font-headline text-base font-semibold text-light-primary">
                Column Mapping ({parsed.rows.length} rows found)
              </h3>
              <button
                type="button"
                onClick={() => setParsed(null)}
                className="text-xs font-semibold text-light-on-surface-variant underline cursor-pointer"
              >
                Clear File
              </button>
            </div>

            {mode === 'students' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {(
                  [
                    ['rollNumber', 'Roll Number *'],
                    ['fullName', 'Student Name *'],
                    ['batch', 'Batch Name *'],
                    ['studentPhone', 'Student Number'],
                    ['parentPhone', 'Parent Number'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex flex-col gap-1 text-xs font-semibold text-light-on-surface-variant">
                    <span>{label}</span>
                    <select
                      value={studentMap[key]}
                      onChange={(e) => setStudentMap((prev) => ({ ...prev, [key]: e.target.value }))}
                      className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-light-surface border border-light-outline-variant text-xs text-light-on-surface"
                    >
                      <option value="">— Not Mapped —</option>
                      {parsed.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {(
                    [
                      ['dateKey', 'Date *'],
                      ['rollNumber', 'Roll Number *'],
                      ['status', 'Status (P / L / A) *'],
                      ['fullName', 'Student Name (optional)'],
                      ['batch', 'Batch (optional)'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="flex flex-col gap-1 text-xs font-semibold text-light-on-surface-variant">
                      <span>{label}</span>
                      <select
                        value={attendanceMap[key]}
                        onChange={(e) =>
                          setAttendanceMap((prev) => ({ ...prev, [key]: e.target.value }))
                        }
                        className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-light-surface border border-light-outline-variant text-xs text-light-on-surface"
                      >
                        <option value="">— Not Mapped —</option>
                        {parsed.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-light-on-surface cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createMissingStudents}
                    onChange={(e) => setCreateMissingStudents(e.target.checked)}
                    className="w-4 h-4 accent-light-primary"
                  />
                  <span>Auto-create new students if Name &amp; Batch columns are mapped</span>
                </label>
              </div>
            )}

            {/* Preview Table */}
            <div className="overflow-x-auto max-h-[280px] border border-light-outline-variant rounded-lg">
              {mode === 'students' ? (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-light-surface-container border-b border-light-outline-variant text-light-on-surface-variant">
                    <tr>
                      <th className="py-2 px-3">#</th>
                      <th className="py-2 px-3">Roll No</th>
                      <th className="py-2 px-3">Name</th>
                      <th className="py-2 px-3">Batch</th>
                      <th className="py-2 px-3">Parent No</th>
                      <th className="py-2 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant/50">
                    {previewStudentRows.slice(0, 50).map((row) => (
                      <tr key={row.rowNum}>
                        <td className="py-2 px-3 font-mono tabular-nums">{row.rowNum}</td>
                        <td className="py-2 px-3 font-mono">{row.rollNumber || '—'}</td>
                        <td className="py-2 px-3 font-semibold">{row.fullName || '—'}</td>
                        <td className="py-2 px-3">{row.batch || '—'}</td>
                        <td className="py-2 px-3 font-mono">{row.parentPhone || '—'}</td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          {row.issue ? (
                            <span className="font-semibold text-light-error">{row.issue}</span>
                          ) : row.exists ? (
                            <span className="font-semibold text-light-primary">Update</span>
                          ) : (
                            <span className="font-semibold text-success">New</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-light-surface-container border-b border-light-outline-variant text-light-on-surface-variant">
                    <tr>
                      <th className="py-2 px-3">#</th>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Roll No</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3">Validation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant/50">
                    {previewAttendanceRows.slice(0, 50).map((row) => (
                      <tr key={row.rowNum}>
                        <td className="py-2 px-3 font-mono tabular-nums">{row.rowNum}</td>
                        <td className="py-2 px-3 font-mono tabular-nums">{row.dateKey || '—'}</td>
                        <td className="py-2 px-3 font-mono">{row.rollNumber || '—'}</td>
                        <td className="py-2 px-3 capitalize font-semibold">{row.status ?? '—'}</td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          {row.issue ? (
                            <span className="font-semibold text-light-error">{row.issue}</span>
                          ) : (
                            <span className="font-semibold text-success">Ready</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 flex-wrap">
              <p className="text-xs text-light-on-surface-variant tabular-nums">
                {mode === 'students'
                  ? `${validStudentRows.length} of ${previewStudentRows.length} student rows ready`
                  : `${validAttendanceRows.length} of ${previewAttendanceRows.length} attendance rows ready`}
              </p>
              <button
                type="button"
                disabled={
                  importing ||
                  (mode === 'students' ? validStudentRows.length === 0 : validAttendanceRows.length === 0)
                }
                onClick={() => void handleCommitImport()}
                className="min-h-[46px] px-6 py-2.5 rounded-full bg-accent-orange text-on-accent-orange text-sm font-semibold shadow-sm inline-flex items-center gap-2 hover:opacity-95 disabled:opacity-50 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  cloud_upload
                </span>
                <span>
                  {importing
                    ? 'Importing...'
                    : `Import ${mode === 'students' ? validStudentRows.length : validAttendanceRows.length} Records`}
                </span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Right Column: Export to Excel & External ERP Webhook */}
      <aside className="lg:col-span-5 min-w-0 flex flex-col gap-5">
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 md:p-5 shadow-sm flex flex-col gap-4">
          <div>
            <h2 className="font-headline text-base font-semibold text-light-primary">
              Export to Excel &amp; ERP Format
            </h2>
            <p className="text-xs text-light-on-surface-variant tabular-nums">
              {students.length} students · {attendance.length} attendance records ready to export
            </p>
          </div>

          <button
            type="button"
            onClick={() => exportFullWorkbookXlsx(students, attendance)}
            className="w-full min-h-[46px] px-4 py-2.5 rounded-full bg-light-primary text-light-on-primary text-sm font-semibold inline-flex items-center justify-center gap-2 hover:opacity-95 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              download
            </span>
            <span>Download Excel Workbook (.xlsx)</span>
          </button>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleDownloadErpJson}
              className="min-h-[42px] px-3 py-2 rounded-full bg-light-surface-container border border-light-outline-variant text-xs font-semibold text-light-on-surface inline-flex items-center justify-center gap-1.5 hover:bg-light-surface-container-high cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                data_object
              </span>
              <span>ERP JSON</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopyErpJson()}
              className="min-h-[42px] px-3 py-2 rounded-full bg-light-surface-container border border-light-outline-variant text-xs font-semibold text-light-on-surface inline-flex items-center justify-center gap-1.5 hover:bg-light-surface-container-high cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                {copiedJson ? 'check' : 'content_copy'}
              </span>
              <span>{copiedJson ? 'Copied JSON' : 'Copy JSON'}</span>
            </button>
          </div>

          <div className="pt-3 border-t border-light-outline-variant/60 flex flex-col gap-2">
            <label className="text-xs font-semibold text-light-on-surface-variant">
              Sync to External ERP Webhook (Google Apps Script / Custom ERP)
            </label>
            <input
              type="url"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://your-erp.example.com/attendance-sync"
              className="min-h-[42px] px-3 py-2 rounded-lg bg-light-surface border border-light-outline-variant text-sm text-light-on-surface focus:outline-none focus:ring-2 focus:ring-light-primary"
            />
            <button
              type="button"
              disabled={pushingWebhook || !webhookUrl.trim()}
              onClick={() => void handlePushWebhook()}
              className="min-h-[42px] px-4 py-2 rounded-full bg-light-primary-container text-light-on-primary-container text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                sync
              </span>
              <span>{pushingWebhook ? 'Syncing to ERP...' : 'Push Attendance to ERP'}</span>
            </button>
          </div>
        </div>

        {pendingFaceCount > 0 && (
          <div className="bg-warning-container border border-warning text-on-warning-container rounded-xl p-4 flex flex-col gap-3">
            <div>
              <h3 className="font-headline text-sm font-semibold">
                {pendingFaceCount} Imported {pendingFaceCount === 1 ? 'Student Needs' : 'Students Need'} Face Capture
              </h3>
              <p className="text-xs mt-1">
                Students imported from Excel or ERP start paused until you capture their face photo in Add Student.
              </p>
            </div>
            <button
              type="button"
              onClick={onGoToAddStudent}
              className="min-h-[40px] px-4 py-2 rounded-full bg-light-surface-container-lowest border border-warning text-light-primary text-xs font-semibold self-start cursor-pointer hover:opacity-95"
            >
              Enroll Pending Faces
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
