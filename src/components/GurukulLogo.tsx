import { useEffect, useRef, useState } from 'react';

const CUSTOM_LOGO_STORAGE_KEY = 's60_custom_logo_data_url';
const LOGO_EVENT_NAME = 's60-logo-updated';

function readStoredLogo(): string | null {
  try {
    return localStorage.getItem(CUSTOM_LOGO_STORAGE_KEY);
  } catch {
    return null;
  }
}

function resizeLogoFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Unable to read selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Selected file is not a valid image.'));
      img.onload = () => {
        const maxDim = 256;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/png'));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function GurukulLogo({
  className = 'h-8 w-auto',
  editable = false,
}: {
  className?: string;
  editable?: boolean;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(() => readStoredLogo());
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const syncLogo = () => setLogoDataUrl(readStoredLogo());
    window.addEventListener(LOGO_EVENT_NAME, syncLogo);
    window.addEventListener('storage', syncLogo);
    return () => {
      window.removeEventListener(LOGO_EVENT_NAME, syncLogo);
      window.removeEventListener('storage', syncLogo);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  const handleFileSelected = async (file: File) => {
    try {
      const dataUrl = await resizeLogoFile(file);
      localStorage.setItem(CUSTOM_LOGO_STORAGE_KEY, dataUrl);
      setLogoDataUrl(dataUrl);
      setMenuOpen(false);
      window.dispatchEvent(new Event(LOGO_EVENT_NAME));
    } catch {
      // Ignore invalid image files silently
    }
  };

  const handleRemoveLogo = () => {
    try {
      localStorage.removeItem(CUSTOM_LOGO_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    setLogoDataUrl(null);
    setMenuOpen(false);
    window.dispatchEvent(new Event(LOGO_EVENT_NAME));
  };

  if (!editable) {
    if (!logoDataUrl) {
      return (
        <span
          className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-light-primary-container text-light-primary font-headline font-bold text-sm shrink-0"
          aria-label="Sure 60 Gurukul"
        >
          S60
        </span>
      );
    }
    return (
      <img
        src={logoDataUrl}
        alt="Institute Logo"
        className={`${className} object-contain`}
      />
    );
  }

  return (
    <div ref={containerRef} className="relative flex items-center justify-center">
      {logoDataUrl ? (
        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          title="Change or remove uploaded logo"
          aria-label="Change or remove uploaded logo"
          className="flex items-center justify-center rounded-md overflow-hidden cursor-pointer focus:outline-none focus:ring-2 focus:ring-accent-orange"
        >
          <img
            src={logoDataUrl}
            alt="Institute Logo"
            className={`${className} max-w-[96px] object-contain`}
          />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          title="Upload your logo image"
          aria-label="Upload your logo image"
          className="h-8 px-2 rounded-md inline-flex items-center justify-center gap-1 text-light-primary hover:bg-light-primary-container/60 transition-colors cursor-pointer"
        >
          <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
            add_photo_alternate
          </span>
          <span className="text-[11px] font-semibold whitespace-nowrap">Logo</span>
        </button>
      )}

      {menuOpen && logoDataUrl && (
        <div className="absolute left-0 top-full mt-2 z-50 w-44 rounded-lg bg-light-surface-container-lowest border border-light-outline-variant shadow-lg p-1.5 flex flex-col gap-1">
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              fileInputRef.current?.click();
            }}
            className="w-full min-h-[36px] px-2.5 py-1.5 rounded-md text-left text-xs font-semibold text-light-on-surface hover:bg-light-surface-container inline-flex items-center gap-2 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              upload
            </span>
            <span>Change Logo</span>
          </button>
          <button
            type="button"
            onClick={handleRemoveLogo}
            className="w-full min-h-[36px] px-2.5 py-1.5 rounded-md text-left text-xs font-semibold text-light-error hover:bg-light-error-container inline-flex items-center gap-2 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
              delete
            </span>
            <span>Remove Logo</span>
          </button>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleFileSelected(file);
            e.target.value = '';
          }
        }}
      />
    </div>
  );
}
