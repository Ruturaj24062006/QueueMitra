import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Copy, Download, QrCode } from 'lucide-react';

export function buildFacilityQrUrl(facilityId: string, serviceId?: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';
  const params = new URLSearchParams({ facilityId });
  if (serviceId) {
    params.set('serviceId', serviceId);
  }
  return `${origin}/facilities?${params.toString()}`;
}

export function FacilityQrCard({
  facilityId,
  facilityName,
  serviceId,
  serviceName,
}: {
  facilityId: string;
  facilityName: string;
  serviceId?: string;
  serviceName?: string;
}) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const targetUrl = buildFacilityQrUrl(facilityId, serviceId);

  useEffect(() => {
    let active = true;
    void QRCode.toDataURL(targetUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    }).then((url) => {
      if (active) setDataUrl(url);
    });
    return () => {
      active = false;
    };
  }, [targetUrl]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
      <div className="flex items-center gap-2">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
          <QrCode className="h-5 w-5" />
        </div>
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Counter QR Code {serviceName ? `— ${serviceName}` : ''}
          </h3>
          <p className="text-xs text-slate-500">{facilityName}</p>
        </div>
      </div>

      <div className="flex flex-col items-center rounded-xl border border-slate-100 bg-[#f8faf9] p-4">
        {dataUrl ? (
          <img
            src={dataUrl}
            alt={`QR code for ${facilityName}${serviceName ? ` ${serviceName}` : ''}`}
            className="h-44 w-44 rounded-lg bg-white p-2 shadow-sm"
          />
        ) : (
          <div className="h-44 w-44 animate-pulse rounded-lg bg-slate-200" />
        )}
        <p className="mt-2 max-w-full truncate text-[11px] text-slate-500">{targetUrl}</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {dataUrl && (
          <a
            href={dataUrl}
            download={`queuemitra-qr-${facilityId.slice(0, 8)}.png`}
            className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <Download className="h-3.5 w-3.5" />
            Download QR
          </a>
        )}
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <Copy className="h-3.5 w-3.5" />
          {copied ? 'Copied!' : 'Copy Link'}
        </button>
      </div>
    </div>
  );
}
