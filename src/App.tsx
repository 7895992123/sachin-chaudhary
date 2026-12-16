import { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { AddStudentView } from './components/AddStudentView';
import { AuthGate } from './components/AuthGate';
import { ErpSyncView } from './components/ErpSyncView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GurukulLogo } from './components/GurukulLogo';
import { MarkAttendanceView, type PrefillStudentFace } from './components/MarkAttendanceView';
import { StudentReportsView } from './components/StudentReportsView';
import {
  formatHeaderDate,
  getLocalDateKey,
  subscribeAttendance,
  subscribeStudents,
} from './lib/attendanceService';
import { ensureFaceModelsLoaded } from './lib/faceEngine';
import { auth } from './lib/firebase';
import type { AppTab, AttendanceRecord, StudentRecord } from './types';

function AttendanceShell() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('mark');

  const [modelsReady, setModelsReady] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);

  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [dataError, setDataError] = useState<string | null>(null);
  const [prefillFace, setPrefillFace] = useState<PrefillStudentFace | null>(null);
  const [todayKey, setTodayKey] = useState<string>(() => getLocalDateKey());

  useEffect(() => {
    const syncDate = () => {
      const next = getLocalDateKey();
      setTodayKey((prev) => (prev === next ? prev : next));
    };
    const interval = window.setInterval(syncDate, 60_000);
    document.addEventListener('visibilitychange', syncDate);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', syncDate);
    };
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      if (!nextUser) {
        setPrefillFace(null);
        setActiveTab('mark');
      }
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    let cancelled = false;
    ensureFaceModelsLoaded()
      .then(() => {
        if (!cancelled) setModelsReady(true);
      })
      .catch((err) => {
        if (!cancelled) {
          setModelError(
            err instanceof Error
              ? err.message
              : 'Failed to load facial recognition neural models.'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!authReady || !user) {
      setStudents([]);
      setAttendance([]);
      return;
    }

    setDataError(null);
    const unsubStudents = subscribeStudents(
      user.uid,
      (rows) => setStudents(rows),
      (err) => setDataError(err.message)
    );
    const unsubAttendance = subscribeAttendance(
      user.uid,
      (rows) => setAttendance(rows),
      (err) => setDataError(err.message)
    );

    return () => {
      unsubStudents();
      unsubAttendance();
    };
  }, [authReady, user]);

  const todayAttendance = useMemo(
    () => attendance.filter((r) => r.dateKey === todayKey),
    [attendance, todayKey]
  );

  if (!authReady) {
    return (
      <div className="min-h-[100dvh] bg-light-surface flex items-center justify-center p-4 sm:p-6">
        <div className="flex items-center gap-3 text-light-primary">
          <span className="material-symbols-outlined text-[24px] animate-spin" aria-hidden="true">
            progress_activity
          </span>
          <span className="font-headline text-base font-semibold">
            Connecting to Sure 60 Gurukul...
          </span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  const headerDate = formatHeaderDate();

  return (
    <div className="min-h-[100dvh] flex flex-col bg-light-surface text-light-on-surface relative">
      {/* Top Header (Responsive across 320px phones, tablets, and wide desktops) */}
      <header className="sticky top-0 z-30 bg-light-primary text-light-on-primary px-3 sm:px-6 lg:px-8 py-2.5 sm:py-3 shadow-sm">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-2 sm:gap-4 lg:gap-8">
          {/* Zone 1: Brand */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 md:flex-initial">
            <div className="h-9 sm:h-10 px-1.5 rounded-md bg-light-surface-container-lowest shrink-0 flex items-center justify-center">
              <GurukulLogo editable className="h-7 sm:h-8 w-auto" />
            </div>
            <div className="min-w-0">
              <h1 className="font-headline text-base sm:text-lg font-semibold text-light-on-primary leading-tight truncate">
                Sure 60 Gurukul
              </h1>
              <p className="text-[11px] sm:text-xs font-semibold text-light-primary-container truncate">
                Face Recognition Attendance
              </p>
            </div>
          </div>

          {/* Zone 2: Desktop Navigation Tabs */}
          <nav aria-label="Desktop navigation" className="hidden md:flex items-center gap-4 lg:gap-6 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('mark')}
              className={`text-xs lg:text-sm font-semibold whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors cursor-pointer ${
                activeTab === 'mark'
                  ? 'border-accent-orange text-light-on-primary'
                  : 'border-transparent text-light-primary-container hover:text-light-on-primary'
              }`}
            >
              Mark Attendance
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('add')}
              className={`text-xs lg:text-sm font-semibold whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors cursor-pointer ${
                activeTab === 'add'
                  ? 'border-accent-orange text-light-on-primary'
                  : 'border-transparent text-light-primary-container hover:text-light-on-primary'
              }`}
            >
              Add Student
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('reports')}
              className={`text-xs lg:text-sm font-semibold whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors cursor-pointer ${
                activeTab === 'reports'
                  ? 'border-accent-orange text-light-on-primary'
                  : 'border-transparent text-light-primary-container hover:text-light-on-primary'
              }`}
            >
              Student Reports
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('erp')}
              className={`text-xs lg:text-sm font-semibold whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors cursor-pointer ${
                activeTab === 'erp'
                  ? 'border-accent-orange text-light-on-primary'
                  : 'border-transparent text-light-primary-container hover:text-light-on-primary'
              }`}
            >
              Excel &amp; ERP
            </button>
          </nav>

          {/* Zone 3: Date, Model Readiness & Sign Out */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div className="flex flex-col items-end">
              <span className="hidden lg:block text-xs font-semibold text-light-on-primary tabular-nums whitespace-nowrap">
                {headerDate}
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-light-primary-container whitespace-nowrap">
                <span
                  className={`w-2 h-2 rounded-full inline-block shrink-0 ${
                    modelError ? 'bg-light-error' : modelsReady ? 'bg-success' : 'bg-accent-orange'
                  }`}
                  aria-hidden="true"
                />
                <span className="sm:hidden">
                  {modelError ? 'Error' : modelsReady ? 'Ready' : 'Loading'}
                </span>
                <span className="hidden sm:inline">
                  {modelError
                    ? 'Model Error'
                    : modelsReady
                    ? 'System Ready'
                    : 'Loading Models'}
                </span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              aria-label="Sign out"
              title={`Signed in as ${user.email ?? 'Faculty'}`}
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-light-on-primary transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                logout
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-4 sm:pt-5 pb-[calc(5.75rem+env(safe-area-inset-bottom))] md:pb-12 flex flex-col gap-5">
        {(modelError || dataError) && (
          <div
            role="alert"
            className="p-4 rounded-xl bg-light-error-container border border-light-error text-light-on-error-container text-sm"
          >
            {modelError || dataError}
          </div>
        )}

        {activeTab === 'mark' && (
          <MarkAttendanceView
            uid={user.uid}
            modelsReady={modelsReady}
            students={students}
            todayAttendance={todayAttendance}
            todayKey={todayKey}
            onGoToAddStudent={(prefill) => {
              if (prefill) setPrefillFace(prefill);
              setActiveTab('add');
            }}
          />
        )}

        {activeTab === 'add' && (
          <AddStudentView
            uid={user.uid}
            modelsReady={modelsReady}
            students={students}
            prefillFace={prefillFace}
            onClearPrefill={() => setPrefillFace(null)}
          />
        )}

        {activeTab === 'reports' && (
          <StudentReportsView
            uid={user.uid}
            students={students}
            attendance={attendance}
            todayKey={todayKey}
          />
        )}

        {activeTab === 'erp' && (
          <ErpSyncView
            uid={user.uid}
            students={students}
            attendance={attendance}
            todayKey={todayKey}
            onGoToAddStudent={() => setActiveTab('add')}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Primary navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-light-surface-container-lowest border-t border-light-outline-variant px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]"
      >
        <div className="grid grid-cols-4 gap-1 max-w-md mx-auto">
          <button
            type="button"
            onClick={() => setActiveTab('mark')}
            aria-current={activeTab === 'mark' ? 'page' : undefined}
            className={`flex flex-col items-center justify-center gap-0.5 py-2 px-1 rounded-md transition-colors cursor-pointer ${
              activeTab === 'mark'
                ? 'bg-light-primary-container text-light-on-primary-container'
                : 'text-light-on-surface-variant hover:bg-light-surface-container-low'
            }`}
          >
            <span
              className={`material-symbols-outlined text-[22px] ${
                activeTab === 'mark' ? 'material-symbols-filled' : ''
              }`}
              aria-hidden="true"
            >
              face_retouching_natural
            </span>
            <span className="text-[10px] font-semibold whitespace-nowrap">Mark</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('add')}
            aria-current={activeTab === 'add' ? 'page' : undefined}
            className={`flex flex-col items-center justify-center gap-0.5 py-2 px-1 rounded-md transition-colors cursor-pointer ${
              activeTab === 'add'
                ? 'bg-light-primary-container text-light-on-primary-container'
                : 'text-light-on-surface-variant hover:bg-light-surface-container-low'
            }`}
          >
            <span
              className={`material-symbols-outlined text-[22px] ${
                activeTab === 'add' ? 'material-symbols-filled' : ''
              }`}
              aria-hidden="true"
            >
              person_add
            </span>
            <span className="text-[10px] font-semibold whitespace-nowrap">Students</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('reports')}
            aria-current={activeTab === 'reports' ? 'page' : undefined}
            className={`flex flex-col items-center justify-center gap-0.5 py-2 px-1 rounded-md transition-colors cursor-pointer ${
              activeTab === 'reports'
                ? 'bg-light-primary-container text-light-on-primary-container'
                : 'text-light-on-surface-variant hover:bg-light-surface-container-low'
            }`}
          >
            <span
              className={`material-symbols-outlined text-[22px] ${
                activeTab === 'reports' ? 'material-symbols-filled' : ''
              }`}
              aria-hidden="true"
            >
              analytics
            </span>
            <span className="text-[10px] font-semibold whitespace-nowrap">Reports</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('erp')}
            aria-current={activeTab === 'erp' ? 'page' : undefined}
            className={`flex flex-col items-center justify-center gap-0.5 py-2 px-1 rounded-md transition-colors cursor-pointer ${
              activeTab === 'erp'
                ? 'bg-light-primary-container text-light-on-primary-container'
                : 'text-light-on-surface-variant hover:bg-light-surface-container-low'
            }`}
          >
            <span
              className={`material-symbols-outlined text-[22px] ${
                activeTab === 'erp' ? 'material-symbols-filled' : ''
              }`}
              aria-hidden="true"
            >
              table_view
            </span>
            <span className="text-[10px] font-semibold whitespace-nowrap">Excel/ERP</span>
          </button>
        </div>
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AttendanceShell />
    </ErrorBoundary>
  );
}
