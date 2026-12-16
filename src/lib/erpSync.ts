import * as XLSX from 'xlsx';
import type { AttendanceRecord, StudentRecord } from '../types';
import { formatTimeShort, getLocalDateKey } from './attendanceService';

export interface ParsedSpreadsheet {
  headers: string[];
  rows: Record<string, unknown>[];
  sourceLabel: string;
}

export interface StudentColumnMap {
  rollNumber: string;
  fullName: string;
  batch: string;
  studentPhone: string;
  parentPhone: string;
}

export interface AttendanceColumnMap {
  dateKey: string;
  rollNumber: string;
  status: string;
  fullName: string;
  batch: string;
}

function normalizeHeaderKey(h: string): string {
  return h.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function findBestHeader(headers: string[], candidates: string[]): string {
  const normalized = headers.map((h) => ({ raw: h, key: normalizeHeaderKey(h) }));
  for (const candidate of candidates) {
    const hit = normalized.find((item) => item.key === candidate);
    if (hit) return hit.raw;
  }
  for (const candidate of candidates) {
    const hit = normalized.find((item) => item.key.includes(candidate));
    if (hit) return hit.raw;
  }
  return '';
}

export function autoMapStudentColumns(headers: string[]): StudentColumnMap {
  return {
    rollNumber: findBestHeader(headers, [
      'rollnumber',
      'rollno',
      'roll',
      'admissionno',
      'admissionnumber',
      'regno',
      'studentid',
      'id',
    ]),
    fullName: findBestHeader(headers, [
      'fullname',
      'studentname',
      'name',
      'candidate',
    ]),
    batch: findBestHeader(headers, [
      'batch',
      'batchname',
      'class',
      'section',
      'course',
      'cohort',
      'grade',
    ]),
    studentPhone: findBestHeader(headers, [
      'studentphone',
      'studentnumber',
      'studentmobile',
      'mobile',
      'phone',
    ]),
    parentPhone: findBestHeader(headers, [
      'parentphone',
      'parentnumber',
      'parentmobile',
      'guardianphone',
      'guardianmobile',
      'fatherphone',
      'fathermobile',
      'motherphone',
      'guardian',
    ]),
  };
}

export function autoMapAttendanceColumns(headers: string[]): AttendanceColumnMap {
  return {
    dateKey: findBestHeader(headers, [
      'date',
      'datekey',
      'attendancedate',
      'sessiondate',
      'day',
    ]),
    rollNumber: findBestHeader(headers, [
      'rollnumber',
      'rollno',
      'roll',
      'admissionno',
      'admissionnumber',
      'regno',
      'studentid',
    ]),
    status: findBestHeader(headers, [
      'status',
      'attendance',
      'attendancestatus',
      'mark',
      'state',
    ]),
    fullName: findBestHeader(headers, ['fullname', 'studentname', 'name']),
    batch: findBestHeader(headers, ['batch', 'batchname', 'class', 'section']),
  };
}

function parseJsonRows(text: string, sourceLabel: string): ParsedSpreadsheet {
  const parsed: unknown = JSON.parse(text);
  let rawArray: unknown[] = [];

  if (Array.isArray(parsed)) {
    rawArray = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const candidate = obj.students ?? obj.attendance ?? obj.records ?? obj.data ?? obj.rows;
    if (Array.isArray(candidate)) {
      rawArray = candidate;
    }
  }

  const rows = rawArray.filter(
    (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item)
  );
  const headerSet = new Set<string>();
  rows.forEach((r) => Object.keys(r).forEach((k) => headerSet.add(k)));
  return {
    headers: Array.from(headerSet),
    rows,
    sourceLabel,
  };
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedSpreadsheet> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.json')) {
    const text = await file.text();
    return parseJsonRows(text, file.name);
  }

  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('The uploaded workbook contains no sheets.');
  }
  const sheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: true,
  });

  const headerSet = new Set<string>();
  rows.forEach((r) => Object.keys(r).forEach((k) => headerSet.add(k)));

  return {
    headers: Array.from(headerSet),
    rows,
    sourceLabel: file.name,
  };
}

export async function fetchSpreadsheetFromUrl(url: string): Promise<ParsedSpreadsheet> {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error('Enter a valid http:// or https:// ERP or published sheet URL.');
  }

  const response = await fetch(trimmed);
  if (!response.ok) {
    throw new Error(`ERP feed returned HTTP ${response.status}.`);
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const text = await response.text();

  if (contentType.includes('application/json') || text.trim().startsWith('[') || text.trim().startsWith('{')) {
    return parseJsonRows(text, trimmed);
  }

  const workbook = XLSX.read(text, { type: 'string', cellDates: true });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('Remote sheet returned no rows.');
  }
  const sheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: true,
  });
  const headerSet = new Set<string>();
  rows.forEach((r) => Object.keys(r).forEach((k) => headerSet.add(k)));
  return {
    headers: Array.from(headerSet),
    rows,
    sourceLabel: trimmed,
  };
}

export function normalizeImportedDate(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return getLocalDateKey(value);
  }

  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 80000) {
    // Excel serial date number
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(
        parsed.d
      ).padStart(2, '0')}`;
    }
  }

  const raw = String(value ?? '').trim();
  if (!raw) return null;

  // YYYY-MM-DD (or ISO timestamp starting with YYYY-MM-DD)
  const isoMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(
        2,
        '0'
      )}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY (standard Indian/ERP export format)
  const dmyMatch = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(
        2,
        '0'
      )}`;
    }
  }

  const fallback = new Date(raw);
  if (!Number.isNaN(fallback.getTime())) {
    return getLocalDateKey(fallback);
  }

  return null;
}

export function normalizeImportedStatus(value: unknown): 'present' | 'late' | 'absent' | null {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return null;
  if (['p', 'present', '1', 'yes', 'checked in', 'checked-in', 'in'].includes(raw)) {
    return 'present';
  }
  if (['l', 'late', 'tardy', 'half', 'half-day'].includes(raw)) {
    return 'late';
  }
  if (['a', 'absent', '0', 'no', 'leave', 'ab'].includes(raw)) {
    return 'absent';
  }
  return null;
}

export function downloadSampleExcelTemplate(kind: 'students' | 'attendance'): void {
  const wb = XLSX.utils.book_new();
  if (kind === 'students') {
    const rows = [
      {
        'Roll Number': 'S60-2026-01',
        'Student Name': 'Aarav Verma',
        Batch: 'Morning Batch A',
        'Student Phone': '9876543210',
        'Parent Phone': '9811122233',
      },
      {
        'Roll Number': 'S60-2026-02',
        'Student Name': 'Diya Sharma',
        Batch: 'Morning Batch A',
        'Student Phone': '',
        'Parent Phone': '9822233344',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'Students');
    XLSX.writeFile(wb, 'sure60-students-template.xlsx');
    return;
  }

  const todayKey = getLocalDateKey();
  const rows = [
    {
      Date: todayKey,
      'Roll Number': 'S60-2026-01',
      Status: 'Present',
    },
    {
      Date: todayKey,
      'Roll Number': 'S60-2026-02',
      Status: 'Late',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Attendance');
  XLSX.writeFile(wb, 'sure60-attendance-template.xlsx');
}

export function exportFullWorkbookXlsx(
  students: StudentRecord[],
  attendance: AttendanceRecord[]
): void {
  const wb = XLSX.utils.book_new();

  const attendanceRows = attendance.map((rec) => ({
    Date: rec.dateKey,
    'Roll Number': rec.rollNumber,
    'Student Name': rec.studentName,
    Batch: rec.batch,
    Status: rec.status === 'late' ? 'Late' : 'Present',
    'Check-In Time': formatTimeShort(rec.markedAt),
    Source: rec.confidence === 100 && rec.distance === 0 ? 'Manual / Import' : `Face (${rec.confidence}%)`,
  }));

  const studentRows = students.map((s) => ({
    'Roll Number': s.rollNumber,
    'Student Name': s.fullName,
    Batch: s.batch,
    'Student Phone': s.studentPhone || '',
    'Parent Phone': s.parentPhone || '',
    'Face Enrolled': s.faceDescriptor.length === 128 ? 'Yes' : 'Pending',
    'Scanner Status': s.active ? 'Active' : 'Paused',
  }));

  const summaryByDate = new Map<string, { present: number; late: number }>();
  attendance.forEach((rec) => {
    const entry = summaryByDate.get(rec.dateKey) ?? { present: 0, late: 0 };
    if (rec.status === 'late') entry.late += 1;
    else entry.present += 1;
    summaryByDate.set(rec.dateKey, entry);
  });

  const summaryRows = Array.from(summaryByDate.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([dateKey, counts]) => ({
      Date: dateKey,
      Present: counts.present,
      Late: counts.late,
      'Total Checked In': counts.present + counts.late,
    }));

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      attendanceRows.length > 0
        ? attendanceRows
        : [{ Date: '', 'Roll Number': '', 'Student Name': '', Batch: '', Status: '', 'Check-In Time': '', Source: '' }]
    ),
    'Attendance Records'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      studentRows.length > 0
        ? studentRows
        : [{ 'Roll Number': '', 'Student Name': '', Batch: '', 'Student Phone': '', 'Parent Phone': '', 'Face Enrolled': '', 'Scanner Status': '' }]
    ),
    'Students'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      summaryRows.length > 0
        ? summaryRows
        : [{ Date: '', Present: 0, Late: 0, 'Total Checked In': 0 }]
    ),
    'Daily Summary'
  );

  XLSX.writeFile(wb, `sure60-gurukul-erp-export-${getLocalDateKey()}.xlsx`);
}

export function buildErpExportPayload(
  students: StudentRecord[],
  attendance: AttendanceRecord[]
) {
  return {
    exportedAt: new Date().toISOString(),
    system: 'Sure 60 Gurukul Attendance',
    totals: {
      students: students.length,
      attendanceRecords: attendance.length,
    },
    students: students.map((s) => ({
      id: s.id,
      rollNumber: s.rollNumber,
      fullName: s.fullName,
      batch: s.batch,
      studentPhone: s.studentPhone,
      parentPhone: s.parentPhone,
      faceEnrolled: s.faceDescriptor.length === 128,
      active: s.active,
    })),
    attendance: attendance.map((rec) => ({
      date: rec.dateKey,
      rollNumber: rec.rollNumber,
      studentName: rec.studentName,
      batch: rec.batch,
      status: rec.status,
      markedAt: rec.markedAt ? rec.markedAt.toISOString() : null,
      verification: rec.confidence === 100 && rec.distance === 0 ? 'manual_or_import' : 'face_api',
      confidence: rec.confidence,
    })),
  };
}
