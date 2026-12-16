import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentReference,
} from 'firebase/firestore';
import type { AttendanceRecord, AttendanceStatus, StudentRecord } from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';

const ROLL_REGEX = /^[a-zA-Z0-9\-_/]+$/;
const ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const PHONE_REGEX = /^[+]?[0-9 ()-]{7,24}$/;

export function normalizePhoneInput(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, 24);
}

export function isValidPhoneInput(raw: string, required = false): boolean {
  const cleaned = normalizePhoneInput(raw);
  if (!cleaned) return !required;
  const digits = cleaned.replace(/\D/g, '');
  return PHONE_REGEX.test(cleaned) && digits.length >= 7 && digits.length <= 15;
}

export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatHeaderDate(date: Date = new Date()): string {
  return date.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatTimeShort(date: Date | null): string {
  if (!date) return '—';
  return date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function toDateOrNull(val: unknown): Date | null {
  if (val instanceof Timestamp) return val.toDate();
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate();
  }
  return null;
}

export function subscribeStudents(
  uid: string,
  onData: (students: StudentRecord[]) => void,
  onError: (error: Error) => void
): () => void {
  const path = 'students';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(500));

  return onSnapshot(
    q,
    (snapshot) => {
      const rows: StudentRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId ?? ''),
          fullName: String(data.fullName ?? ''),
          rollNumber: String(data.rollNumber ?? ''),
          batch: String(data.batch ?? ''),
          studentPhone: String(data.studentPhone ?? ''),
          parentPhone: String(data.parentPhone ?? ''),
          photoDataUrl: String(data.photoDataUrl ?? ''),
          faceDescriptor: Array.isArray(data.faceDescriptor)
            ? data.faceDescriptor.map(Number)
            : [],
          active: Boolean(data.active),
          createdAt: toDateOrNull(data.createdAt),
          updatedAt: toDateOrNull(data.updatedAt),
        };
      });
      rows.sort((a, b) => a.fullName.localeCompare(b.fullName));
      onData(rows);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function fetchStudentsOnce(uid: string): Promise<StudentRecord[]> {
  const path = 'students';
  try {
    const snap = await getDocs(
      query(collection(db, path), where('ownerId', '==', uid), limit(500))
    );
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? ''),
        fullName: String(data.fullName ?? ''),
        rollNumber: String(data.rollNumber ?? ''),
        batch: String(data.batch ?? ''),
        studentPhone: String(data.studentPhone ?? ''),
        parentPhone: String(data.parentPhone ?? ''),
        photoDataUrl: String(data.photoDataUrl ?? ''),
        faceDescriptor: Array.isArray(data.faceDescriptor)
          ? data.faceDescriptor.map(Number)
          : [],
        active: Boolean(data.active),
        createdAt: toDateOrNull(data.createdAt),
        updatedAt: toDateOrNull(data.updatedAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export function subscribeAttendance(
  uid: string,
  onData: (records: AttendanceRecord[]) => void,
  onError: (error: Error) => void
): () => void {
  const path = 'attendance';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(5000));

  return onSnapshot(
    q,
    (snapshot) => {
      const rows: AttendanceRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId ?? ''),
          studentId: String(data.studentId ?? ''),
          studentName: String(data.studentName ?? ''),
          rollNumber: String(data.rollNumber ?? ''),
          batch: String(data.batch ?? ''),
          dateKey: String(data.dateKey ?? ''),
          status: data.status === 'late' ? 'late' : 'present',
          confidence: Number(data.confidence ?? 0),
          distance: Number(data.distance ?? 1),
          markedAt: toDateOrNull(data.markedAt),
          updatedAt: toDateOrNull(data.updatedAt),
        };
      });
      rows.sort((a, b) => {
        const ta = a.markedAt?.getTime() ?? 0;
        const tb = b.markedAt?.getTime() ?? 0;
        return tb - ta;
      });
      onData(rows);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export interface CreateStudentInput {
  fullName: string;
  rollNumber: string;
  batch: string;
  studentPhone?: string;
  parentPhone?: string;
  photoDataUrl: string;
  faceDescriptor: number[];
}

export async function createStudentRecord(
  uid: string,
  input: CreateStudentInput
): Promise<string> {
  const fullName = input.fullName.trim().slice(0, 80);
  const rollNumber = input.rollNumber.trim().slice(0, 32);
  const batch = input.batch.trim().slice(0, 48);
  const studentPhone = normalizePhoneInput(input.studentPhone ?? '');
  const parentPhone = normalizePhoneInput(input.parentPhone ?? '');

  if (fullName.length < 2) {
    throw new Error('Student full name must be at least 2 characters.');
  }
  if (!ROLL_REGEX.test(rollNumber)) {
    throw new Error('Roll number may only contain letters, numbers, hyphens, underscores, or slashes.');
  }
  if (batch.length < 1) {
    throw new Error('Batch name is required.');
  }
  if (!isValidPhoneInput(studentPhone, false)) {
    throw new Error('Student phone number must have 7 to 15 digits.');
  }
  if (!isValidPhoneInput(parentPhone, false)) {
    throw new Error('Parent phone number must have 7 to 15 digits.');
  }
  if (input.faceDescriptor.length !== 128) {
    throw new Error('Valid 128-dimension face descriptor is required.');
  }
  if (input.photoDataUrl.length < 20 || input.photoDataUrl.length > 85000) {
    throw new Error('Student face thumbnail is invalid or exceeds size limit.');
  }

  const slugRoll = rollNumber.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  const studentId = `stu_${slugRoll}_${Date.now().toString(36)}`.slice(0, 64);
  const path = `students/${studentId}`;

  try {
    await setDoc(doc(db, 'students', studentId), {
      ownerId: uid,
      fullName,
      rollNumber,
      batch,
      studentPhone,
      parentPhone,
      photoDataUrl: input.photoDataUrl,
      faceDescriptor: input.faceDescriptor,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return studentId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateStudentContacts(
  studentId: string,
  studentPhoneRaw: string,
  parentPhoneRaw: string
): Promise<void> {
  const studentPhone = normalizePhoneInput(studentPhoneRaw);
  const parentPhone = normalizePhoneInput(parentPhoneRaw);

  if (!isValidPhoneInput(studentPhone, false)) {
    throw new Error('Student phone number must have 7 to 15 digits.');
  }
  if (!isValidPhoneInput(parentPhone, false)) {
    throw new Error('Parent phone number must have 7 to 15 digits.');
  }

  const path = `students/${studentId}`;
  try {
    await updateDoc(doc(db, 'students', studentId), {
      studentPhone,
      parentPhone,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function generateInitialsAvatarDataUrl(fullName: string): string {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase()
      : (words[0]?.slice(0, 2) || 'ST').toUpperCase();

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    // Minimal 1x1 JPEG fallback if canvas 2D unavailable
    return 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  }
  ctx.fillStyle = '#0F294A';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '600 46px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initials, 64, 66);
  return canvas.toDataURL('image/jpeg', 0.85);
}

export async function enrollStudentFace(
  studentId: string,
  photoDataUrl: string,
  faceDescriptor: number[]
): Promise<void> {
  if (faceDescriptor.length !== 128) {
    throw new Error('Valid 128-dimension face descriptor is required.');
  }
  if (photoDataUrl.length < 20 || photoDataUrl.length > 85000) {
    throw new Error('Student face thumbnail is invalid or exceeds size limit.');
  }
  const path = `students/${studentId}`;
  try {
    await updateDoc(doc(db, 'students', studentId), {
      photoDataUrl,
      faceDescriptor,
      active: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export interface ImportedStudentRowInput {
  fullName: string;
  rollNumber: string;
  batch: string;
  studentPhone: string;
  parentPhone: string;
}

export async function bulkUpsertStudentsFromImport(
  uid: string,
  rows: ImportedStudentRowInput[],
  existingStudents: StudentRecord[]
): Promise<{ createdCount: number; updatedCount: number }> {
  const existingByRoll = new Map<string, StudentRecord>();
  existingStudents.forEach((s) => {
    existingByRoll.set(s.rollNumber.trim().toLowerCase(), s);
  });

  type BatchOp =
    | { kind: 'create'; id: string; data: Record<string, unknown> }
    | { kind: 'update'; id: string; data: Record<string, unknown> };

  const ops: BatchOp[] = [];
  let createdCount = 0;
  let updatedCount = 0;

  rows.forEach((row, index) => {
    const fullName = row.fullName.trim().slice(0, 80);
    const rollNumber = row.rollNumber.trim().slice(0, 32);
    const batch = row.batch.trim().slice(0, 48);
    const studentPhone = normalizePhoneInput(row.studentPhone);
    const parentPhone = normalizePhoneInput(row.parentPhone);

    if (
      fullName.length < 2 ||
      !ROLL_REGEX.test(rollNumber) ||
      batch.length < 1 ||
      !isValidPhoneInput(studentPhone, false) ||
      !isValidPhoneInput(parentPhone, false)
    ) {
      return;
    }

    const match = existingByRoll.get(rollNumber.toLowerCase());
    if (match) {
      ops.push({
        kind: 'update',
        id: match.id,
        data: {
          fullName,
          batch,
          studentPhone: studentPhone || match.studentPhone,
          parentPhone: parentPhone || match.parentPhone,
          updatedAt: serverTimestamp(),
        },
      });
      updatedCount += 1;
    } else {
      const slugRoll = rollNumber.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
      const uniqueSuffix = `${Date.now().toString(36)}_${index.toString(36)}`;
      const studentId = `stu_${slugRoll}_${uniqueSuffix}`.slice(0, 64);
      ops.push({
        kind: 'create',
        id: studentId,
        data: {
          ownerId: uid,
          fullName,
          rollNumber,
          batch,
          studentPhone,
          parentPhone,
          photoDataUrl: generateInitialsAvatarDataUrl(fullName),
          faceDescriptor: [],
          active: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
      createdCount += 1;
    }
  });

  if (ops.length === 0) {
    return { createdCount: 0, updatedCount: 0 };
  }

  try {
    const CHUNK_SIZE = 400;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      const chunk = ops.slice(i, i + CHUNK_SIZE);
      chunk.forEach((op) => {
        const ref = doc(db, 'students', op.id);
        if (op.kind === 'create') {
          batch.set(ref, op.data);
        } else {
          batch.update(ref, op.data);
        }
      });
      await batch.commit();
    }
    return { createdCount, updatedCount };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'students');
  }
}

export interface ImportedAttendanceRowInput {
  rollNumber: string;
  dateKey: string;
  status: 'present' | 'late' | 'absent';
}

export async function bulkImportAttendanceFromRecords(
  uid: string,
  rows: ImportedAttendanceRowInput[],
  existingStudents: StudentRecord[],
  existingAttendance: AttendanceRecord[]
): Promise<{
  createdCount: number;
  updatedCount: number;
  removedCount: number;
  skippedMissingStudent: number;
}> {
  const studentByRoll = new Map<string, StudentRecord>();
  existingStudents.forEach((s) => {
    studentByRoll.set(s.rollNumber.trim().toLowerCase(), s);
  });

  const existingAttByKey = new Map<string, AttendanceRecord>();
  existingAttendance.forEach((rec) => {
    existingAttByKey.set(`${rec.studentId}_${rec.dateKey}`, rec);
  });

  type AttOp =
    | { kind: 'set'; id: string; data: Record<string, unknown> }
    | { kind: 'update'; id: string; data: Record<string, unknown> }
    | { kind: 'delete'; id: string };

  const opsMap = new Map<string, AttOp>();
  let createdCount = 0;
  let updatedCount = 0;
  let removedCount = 0;
  let skippedMissingStudent = 0;
  const todayKey = getLocalDateKey();

  rows.forEach((row) => {
    const roll = row.rollNumber.trim().toLowerCase();
    const student = studentByRoll.get(roll);
    if (!student) {
      skippedMissingStudent += 1;
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.dateKey) || row.dateKey > todayKey) {
      return;
    }

    const recordId = `${student.id}_${row.dateKey}`.slice(0, 128);
    const existingRec = existingAttByKey.get(`${student.id}_${row.dateKey}`);

    if (row.status === 'absent') {
      if (existingRec) {
        opsMap.set(existingRec.id, { kind: 'delete', id: existingRec.id });
        removedCount += 1;
      }
      return;
    }

    if (existingRec) {
      if (existingRec.status !== row.status) {
        opsMap.set(existingRec.id, {
          kind: 'update',
          id: existingRec.id,
          data: {
            status: row.status,
            updatedAt: serverTimestamp(),
          },
        });
        updatedCount += 1;
      }
    } else {
      opsMap.set(recordId, {
        kind: 'set',
        id: recordId,
        data: {
          ownerId: uid,
          studentId: student.id,
          studentName: student.fullName.slice(0, 80),
          rollNumber: student.rollNumber.slice(0, 32),
          batch: student.batch.slice(0, 48),
          dateKey: row.dateKey,
          status: row.status,
          confidence: 100,
          distance: 0,
          markedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
      createdCount += 1;
    }
  });

  const ops = Array.from(opsMap.values());
  if (ops.length === 0) {
    return { createdCount: 0, updatedCount: 0, removedCount: 0, skippedMissingStudent };
  }

  try {
    const CHUNK_SIZE = 400;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      const chunk = ops.slice(i, i + CHUNK_SIZE);
      chunk.forEach((op) => {
        const ref = doc(db, 'attendance', op.id);
        if (op.kind === 'set') {
          batch.set(ref, op.data);
        } else if (op.kind === 'update') {
          batch.update(ref, op.data);
        } else {
          batch.delete(ref);
        }
      });
      await batch.commit();
    }
    return { createdCount, updatedCount, removedCount, skippedMissingStudent };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'attendance');
  }
}

export async function toggleStudentActive(
  studentId: string,
  active: boolean
): Promise<void> {
  const path = `students/${studentId}`;
  try {
    await updateDoc(doc(db, 'students', studentId), {
      active,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteStudentRecord(
  uid: string,
  studentId: string
): Promise<number> {
  const attendancePath = 'attendance';
  const studentPath = `students/${studentId}`;
  let refsToDelete: DocumentReference[] = [];

  try {
    const q = query(
      collection(db, attendancePath),
      where('ownerId', '==', uid),
      limit(5000)
    );
    const snap = await getDocs(q);
    refsToDelete = snap.docs
      .filter((d) => String(d.data().studentId ?? '') === studentId)
      .map((d) => d.ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, attendancePath);
  }

  const deletedAttendanceCount = refsToDelete.length;
  const allRefs: DocumentReference[] = [
    ...refsToDelete,
    doc(db, 'students', studentId),
  ];

  try {
    const CHUNK_SIZE = 450;
    for (let i = 0; i < allRefs.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      const chunk = allRefs.slice(i, i + CHUNK_SIZE);
      chunk.forEach((ref) => batch.delete(ref));
      await batch.commit();
    }
    return deletedAttendanceCount;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, studentPath);
  }
}

export async function markStudentAttendance(
  uid: string,
  student: StudentRecord,
  confidence: number,
  distance: number,
  dateKey: string = getLocalDateKey(),
  existingTodayRecord?: AttendanceRecord
): Promise<{ record: AttendanceRecord; alreadyMarked: boolean }> {
  if (!ID_REGEX.test(student.id)) {
    throw new Error('Invalid student identifier.');
  }

  if (existingTodayRecord) {
    return { record: existingTodayRecord, alreadyMarked: true };
  }

  const recordId = `${student.id}_${dateKey}`.slice(0, 128);
  const path = `attendance/${recordId}`;
  const docRef = doc(db, 'attendance', recordId);

  try {
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      const data = existingSnap.data();
      return {
        record: {
          id: existingSnap.id,
          ownerId: String(data.ownerId ?? uid),
          studentId: String(data.studentId ?? student.id),
          studentName: String(data.studentName ?? student.fullName),
          rollNumber: String(data.rollNumber ?? student.rollNumber),
          batch: String(data.batch ?? student.batch),
          dateKey: String(data.dateKey ?? dateKey),
          status: data.status === 'late' ? 'late' : 'present',
          confidence: Number(data.confidence ?? confidence),
          distance: Number(data.distance ?? distance),
          markedAt: toDateOrNull(data.markedAt),
          updatedAt: toDateOrNull(data.updatedAt),
        },
        alreadyMarked: true,
      };
    }

    const now = new Date();
    const safeConfidence = Math.max(0, Math.min(100, Math.round(confidence)));
    const safeDistance = Math.max(0, Math.min(2, Number(distance.toFixed(4))));

    await setDoc(docRef, {
      ownerId: uid,
      studentId: student.id,
      studentName: student.fullName.slice(0, 80),
      rollNumber: student.rollNumber.slice(0, 32),
      batch: student.batch.slice(0, 48),
      dateKey,
      status: 'present',
      confidence: safeConfidence,
      distance: safeDistance,
      markedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return {
      record: {
        id: recordId,
        ownerId: uid,
        studentId: student.id,
        studentName: student.fullName,
        rollNumber: student.rollNumber,
        batch: student.batch,
        dateKey,
        status: 'present',
        confidence: safeConfidence,
        distance: safeDistance,
        markedAt: now,
        updatedAt: now,
      },
      alreadyMarked: false,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateAttendanceStatus(
  recordId: string,
  status: AttendanceStatus
): Promise<void> {
  const path = `attendance/${recordId}`;
  try {
    await updateDoc(doc(db, 'attendance', recordId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteAttendanceRecord(recordId: string): Promise<void> {
  if (!ID_REGEX.test(recordId)) {
    throw new Error('Invalid attendance record identifier.');
  }
  const path = `attendance/${recordId}`;
  try {
    await deleteDoc(doc(db, 'attendance', recordId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
