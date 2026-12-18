import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Camera, QrCode, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useDemo } from '../../context/DemoContext';

interface BarcodeDetectorLike {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
}

export function parseQrTarget(rawValue: string): string | null {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  try {
    const parsed = trimmed.startsWith('http')
      ? new URL(trimmed)
      : new URL(trimmed, window.location.origin);
    const facilityId = parsed.searchParams.get('facilityId');
    const serviceId = parsed.searchParams.get('serviceId');
    if (facilityId) {
      const next = new URLSearchParams({ facilityId });
      if (serviceId) next.set('serviceId', serviceId);
      return `/facilities?${next.toString()}`;
    }
  } catch {
    // Fallback if plain facility UUID was encoded
  }

  if (/^[0-9a-f-]{8,}$/i.test(trimmed) || trimmed.startsWith('demo-fac-')) {
    return `/facilities?facilityId=${encodeURIComponent(trimmed)}`;
  }

  return null;
}

export function QrScannerModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const { isDemoMode } = useAuth();
  const { state: demoState } = useDemo();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !cameraActive) return;

    let stream: MediaStream | null = null;
    let rafId: number | null = null;
    let stopped = false;

    async function startCamera() {
      setError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraStatus('Camera API unavailable in this browser. Paste the QR link below.');
        setCameraActive(false);
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const DetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
          }
        ).BarcodeDetector;

        if (!DetectorCtor) {
          setCameraStatus(
            'Camera active, but automatic QR decoding is not supported in this browser. Paste the QR URL below.'
          );
          return;
        }

        const detector = new DetectorCtor({ formats: ['qr_code'] });
        setCameraStatus('Point camera at a QueueMitra facility QR code...');

        const scanFrame = async () => {
          if (stopped || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            const match = codes.find((c) => Boolean(c.rawValue));
            if (match?.rawValue) {
              const target = parseQrTarget(match.rawValue);
              if (target) {
                setCameraActive(false);
                onClose();
                navigate(target);
                return;
              }
            }
          } catch {
            // Continue scanning frames
          }
          rafId = requestAnimationFrame(() => void scanFrame());
        };
        rafId = requestAnimationFrame(() => void scanFrame());
      } catch {
        setCameraStatus('Camera permission denied or no camera found. Paste a QR link below.');
        setCameraActive(false);
      }
    }

    void startCamera();

    return () => {
      stopped = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [open, cameraActive, navigate, onClose]);

  if (!open) return null;

  function handleManualSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const target = parseQrTarget(manualInput);
    if (!target) {
      setError('Invalid QueueMitra QR link or facility ID.');
      return;
    }
    setCameraActive(false);
    onClose();
    navigate(target);
  }

  function handleQuickOpen(facilityId: string, serviceId?: string) {
    const params = new URLSearchParams({ facilityId });
    if (serviceId) params.set('serviceId', serviceId);
    setCameraActive(false);
    onClose();
    navigate(`/facilities?${params.toString()}`);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-scanner-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode className="h-5 w-5 text-teal-700" />
            <h2 id="qr-scanner-title" className="text-lg font-bold text-slate-900">
              Scan Facility QR Code
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close QR scanner"
            onClick={() => {
              setCameraActive(false);
              onClose();
            }}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="text-xs text-slate-600">
          Scan the QR code displayed at any participating Ration Shop, Hospital, RTO, or Municipal
          counter to jump directly to its service and book a token.
        </p>

        <div className="rounded-xl border border-slate-200 bg-[#f8faf9] p-4 text-center space-y-3">
          {cameraActive ? (
            <video
              ref={videoRef}
              muted
              playsInline
              className="mx-auto h-48 w-full rounded-lg bg-slate-900 object-cover"
            />
          ) : (
            <button
              type="button"
              onClick={() => setCameraActive(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <Camera className="h-4 w-4" />
              Start Camera Scanner
            </button>
          )}
          {cameraStatus && <p className="text-xs text-slate-600">{cameraStatus}</p>}
        </div>

        {error && (
          <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
            {error}
          </div>
        )}

        <form onSubmit={handleManualSubmit} className="space-y-2">
          <label htmlFor="qr-manual-input" className="block text-xs font-semibold text-slate-700">
            Or Paste Scanned QR Link / Facility ID
          </label>
          <div className="flex gap-2">
            <input
              id="qr-manual-input"
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="http://localhost:5173/facilities?facilityId=..."
              className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            />
            <button
              type="submit"
              className="min-h-[44px] rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Open
            </button>
          </div>
        </form>

        {isDemoMode && (
          <div className="border-t border-slate-200 pt-3 space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
              Demo Quick QR Scan
            </p>
            <div className="flex flex-wrap gap-2">
              {demoState.services.map((svc) => (
                <button
                  key={svc.id}
                  type="button"
                  onClick={() => handleQuickOpen(svc.facilityId, svc.id)}
                  className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                >
                  Scan: {svc.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
