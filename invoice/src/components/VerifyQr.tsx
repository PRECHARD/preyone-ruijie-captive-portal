import { useMemo } from 'react';
// @ts-ignore - qrcode types may not be installed in all environments
import QRCode from 'qrcode';

type QrLevel = 'L' | 'M' | 'Q' | 'H';

/**
 * Document verification QR rendered synchronously into a crisp inline SVG.
 * Synchronous rendering guarantees the QR is already in the DOM when the
 * preview, print sheet or PDF snapshot is taken — there is no async gap.
 */
function buildQrSvg(url: string, dark: string, light: string, level: QrLevel): string {
  try {
    const qr = QRCode.create(url, { errorCorrectionLevel: level });
    const size = qr.modules.size as number;
    const data = qr.modules.data as Uint8Array | number[];
    let path = '';
    for (let y = 0; y < size; y += 1) {
      let runStart = -1;
      for (let x = 0; x <= size; x += 1) {
        const isDark = x < size && !!data[y * size + x];
        if (isDark && runStart < 0) runStart = x;
        if (!isDark && runStart >= 0) {
          const runLength = x - runStart;
          path += `M${runStart} ${y}h${runLength}v1h-${runLength}z`;
          runStart = -1;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="${light}"/><path d="${path}" fill="${dark}"/></svg>`;
  } catch {
    return '';
  }
}

export default function VerifyQr({
  url,
  size = 72,
  dark = '#1a1240',
  light = '#ffffff',
  level = 'M',
}: {
  url: string;
  size?: number;
  dark?: string;
  light?: string;
  level?: QrLevel;
}) {
  const svg = useMemo(() => buildQrSvg(url, dark, light, level), [url, dark, light, level]);
  if (!svg) return <div style={{ width: size, height: size }} aria-hidden="true" />;
  return (
    <div
      className="a4-verify-qr"
      style={{ width: size, height: size, lineHeight: 0 }}
      aria-label="Verification QR code"
      role="img"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
