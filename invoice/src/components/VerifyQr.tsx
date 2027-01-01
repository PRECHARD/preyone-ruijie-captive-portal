import { useEffect, useState } from 'react';
// @ts-ignore - qrcode types may not be installed in all environments
import QRCode from 'qrcode';

export default function VerifyQr({ url, size = 72, dark = '#1a1240', light = '#ffffff' }: { url: string; size?: number; dark?: string; light?: string }) {
  const [svg, setSvg] = useState<string>('');
  useEffect(() => {
    let alive = true;
    QRCode.toString(url, { type: 'svg', margin: 0, width: size, errorCorrectionLevel: 'M', color: { dark, light } })
      .then((out: string) => { if (alive) setSvg(out); })
      .catch(() => { if (alive) setSvg(''); });
    return () => { alive = false; };
  }, [url, size, dark, light]);
  if (!svg) return <div style={{ width: size, height: size }} aria-hidden="true" />;
  return <div className="a4-verify-qr" style={{ width: size, height: size, lineHeight: 0 }} aria-label="Verification QR code" role="img" dangerouslySetInnerHTML={{ __html: svg }} />;
}
