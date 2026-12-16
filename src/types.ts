export type AppTab = 'mark' | 'add' | 'reports' | 'erp';

export interface StudentRecord {
  id: string;
  ownerId: string;
  fullName: string;
  rollNumber: string;
  batch: string;
  studentPhone: string;
  parentPhone: string;
  photoDataUrl: string;
  faceDescriptor: number[];
  active: boolean;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export type AttendanceStatus = 'present' | 'late';

export interface AttendanceRecord {
  id: string;
  ownerId: string;
  studentId: string;
  studentName: string;
  rollNumber: string;
  batch: string;
  dateKey: string;
  status: AttendanceStatus;
  confidence: number;
  distance: number;
  markedAt: Date | null;
  updatedAt: Date | null;
}

export type ScanOutcome =
  | { kind: 'idle' }
  | { kind: 'scanning' }
  | {
      kind: 'matched';
      student: StudentRecord;
      record: AttendanceRecord;
      confidence: number;
      distance: number;
      alreadyMarked: boolean;
      capturedPreviewUrl?: string;
    }
  | {
      kind: 'no-match';
      reason: string;
      bestDistance?: number;
      capturedPreviewUrl?: string;
    }
  | {
      kind: 'no-face';
      reason: string;
      capturedPreviewUrl?: string;
    };

export interface ExtractedFaceData {
  descriptor: number[];
  thumbnailDataUrl: string;
  detectionScore: number;
  box: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}
