import { useEffect, useState } from 'react';
import { getRedirectResult, signInWithPopup, signInWithRedirect } from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';
import { GurukulLogo } from './GurukulLogo';

function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

export function AuthGate() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getRedirectResult(auth).catch((err: unknown) => {
      if (!active) return;
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code && code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
        const msg = err instanceof Error ? err.message : 'Unable to complete Google sign-in.';
        setError(msg);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  async function handleGoogleSignIn() {
    setLoading(true);
    setError(null);
    try {
      if (isCapacitorNative()) {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr: unknown) {
          const msg =
            redirectErr instanceof Error
              ? redirectErr.message
              : 'Unable to sign in with Google.';
          setError(msg);
        }
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('Sign-in was cancelled. Click the button below when ready to sign in.');
      } else if (code === 'auth/network-request-failed') {
        setError('Network error while signing in. Please check your internet connection.');
      } else {
        const msg = err instanceof Error ? err.message : 'Unable to sign in with Google.';
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-[100dvh] bg-light-surface flex flex-col justify-between">
      <header className="bg-light-primary text-light-on-primary px-4 sm:px-6 py-3.5 sm:py-4 shadow-sm">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 px-2 rounded-md bg-light-surface-container-lowest flex items-center justify-center shrink-0">
              <GurukulLogo className="h-8 w-auto" />
            </div>
            <div className="min-w-0">
              <h1 className="font-headline text-base sm:text-lg font-semibold leading-tight truncate">
                Sure 60 Gurukul
              </h1>
              <p className="text-[11px] sm:text-xs text-light-primary-container font-semibold truncate">
                Face Recognition Attendance
              </p>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <section className="max-w-md w-full bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 sm:p-6 md:p-8 shadow-sm flex flex-col gap-5 sm:gap-6">
          <div className="flex flex-col gap-2">
            <div className="w-12 h-12 rounded-xl bg-light-primary-container text-light-on-primary-container flex items-center justify-center mb-1">
              <span className="material-symbols-outlined text-[26px]" aria-hidden="true">
                face_retouching_natural
              </span>
            </div>
            <h2 className="font-headline text-xl sm:text-2xl font-semibold text-light-primary">
              Faculty Terminal Sign In
            </h2>
            <p className="text-sm text-light-on-surface-variant leading-relaxed">
              Sign in with your Google account to access the Sure 60 Gurukul student face database, mark attendance with the live camera, and view daily reports.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-light-error-container border border-light-error text-light-on-error-container text-sm"
            >
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={loading}
            className="w-full min-h-[48px] px-5 py-3 rounded-full bg-accent-orange text-on-accent-orange font-semibold text-base shadow-sm flex items-center justify-center gap-2.5 hover:opacity-95 active:scale-[0.98] transition-all disabled:opacity-60 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              login
            </span>
            <span>{loading ? 'Signing in...' : 'Sign in with Google'}</span>
          </button>

          <div className="pt-3 border-t border-light-outline-variant/60 flex flex-wrap items-center justify-center sm:justify-between gap-x-2 gap-y-1 text-xs text-light-on-surface-variant text-center">
            <span>On-device FaceAPI vectors</span>
            <span aria-hidden="true">·</span>
            <span>Cloud Firestore sync</span>
          </div>
        </section>
      </main>
    </div>
  );
}
