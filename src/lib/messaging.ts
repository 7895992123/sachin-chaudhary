import type { AttendanceRecord, StudentRecord } from '../types';
import { formatTimeShort } from './attendanceService';

export function formatDisplayDate(dateKey: string): string {
  const parts = dateKey.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateKey;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function normalizeDialDigits(
  rawPhone: string,
  defaultCountryCode: string = '+91'
): { e164: string; waDigits: string } | null {
  const trimmed = rawPhone.trim();
  if (!trimmed) return null;

  const ccDigits = defaultCountryCode.replace(/\D/g, '') || '91';
  let digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7) return null;

  if (trimmed.startsWith('+')) {
    return {
      e164: `+${digits}`,
      waDigits: digits,
    };
  }

  if (trimmed.startsWith('00') && digits.length > 8) {
    digits = digits.slice(2);
    return {
      e164: `+${digits}`,
      waDigits: digits,
    };
  }

  // Handle common local 11-digit format with leading 0 (e.g. 09876543210)
  if (digits.startsWith('0') && digits.length === 11) {
    digits = digits.slice(1);
  }

  // Prepend default country code for 10-digit national numbers
  if (digits.length === 10) {
    const full = `${ccDigits}${digits}`;
    return {
      e164: `+${full}`,
      waDigits: full,
    };
  }

  return {
    e164: `+${digits}`,
    waDigits: digits,
  };
}

export function buildStudentAttendanceMessage(
  student: StudentRecord,
  record: AttendanceRecord | null,
  dateKey: string
): string {
  const dateLabel = formatDisplayDate(dateKey);
  if (!record) {
    return `Sure 60 Gurukul Attendance Update (${dateLabel}): Dear Parent, your ward ${student.fullName} (Roll No: ${student.rollNumber}, Batch: ${student.batch}) is marked ABSENT today. Please contact the Gurukul office if on leave.`;
  }
  const timeLabel = formatTimeShort(record.markedAt);
  if (record.status === 'late') {
    return `Sure 60 Gurukul Attendance Update (${dateLabel}): Dear Parent, your ward ${student.fullName} (Roll No: ${student.rollNumber}, Batch: ${student.batch}) arrived LATE at ${timeLabel}.`;
  }
  return `Sure 60 Gurukul Attendance Update (${dateLabel}): Dear Parent, your ward ${student.fullName} (Roll No: ${student.rollNumber}, Batch: ${student.batch}) is marked PRESENT at ${timeLabel}.`;
}

export function buildWhatsAppHref(
  rawPhone: string,
  message: string,
  defaultCountryCode: string = '+91'
): string | null {
  const normalized = normalizeDialDigits(rawPhone, defaultCountryCode);
  if (!normalized) return null;
  return `https://wa.me/${normalized.waDigits}?text=${encodeURIComponent(message)}`;
}

export function buildSingleSmsHref(
  rawPhone: string,
  message: string,
  defaultCountryCode: string = '+91'
): string | null {
  const normalized = normalizeDialDigits(rawPhone, defaultCountryCode);
  if (!normalized) return null;
  return `sms:${normalized.e164}?body=${encodeURIComponent(message)}`;
}

export function buildBulkSmsHref(
  rawPhones: string[],
  message: string,
  defaultCountryCode: string = '+91'
): string | null {
  const seen = new Set<string>();
  const numbers: string[] = [];
  for (const raw of rawPhones) {
    const normalized = normalizeDialDigits(raw, defaultCountryCode);
    if (normalized && !seen.has(normalized.e164)) {
      seen.add(normalized.e164);
      numbers.push(normalized.e164);
    }
  }
  if (numbers.length === 0) return null;
  return `sms:${numbers.join(',')}?body=${encodeURIComponent(message)}`;
}

export function buildBulkBroadcastSummary(
  rows: Array<{ student: StudentRecord; record: AttendanceRecord | null }>,
  dateKey: string,
  audienceLabel: string
): string {
  const dateLabel = formatDisplayDate(dateKey);
  const presentCount = rows.filter((r) => r.record?.status === 'present').length;
  const lateCount = rows.filter((r) => r.record?.status === 'late').length;
  const absentCount = rows.filter((r) => !r.record).length;

  const lines = rows.map(({ student, record }, index) => {
    const statusText = record
      ? `${record.status === 'late' ? 'Late' : 'Present'} (${formatTimeShort(record.markedAt)})`
      : 'Absent';
    return `${index + 1}. ${student.fullName} (${student.rollNumber} · ${student.batch}) — ${statusText}`;
  });

  return [
    `Sure 60 Gurukul Attendance Report — ${dateLabel}`,
    `Scope: ${audienceLabel} (${rows.length} students)`,
    `Present: ${presentCount} | Late: ${lateCount} | Absent: ${absentCount}`,
    '',
    ...lines,
  ].join('\n');
}
