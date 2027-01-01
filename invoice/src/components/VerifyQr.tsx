import { useEffect, useState } from 'react';
// @ts-ignore - qrcode types may not be installed in all environments
import QRCode from 'qrcode';

export default function VerifyQr({ url, size = 72 }: { url: string; size?: number }) {
  const [svg, setSvg] = useState<string>('');
  useEffect(() => {
    let alive = true;
    QRCode.toString(url, { type: 'svg', margin: 0, width: size, errorCorrectionLevel: 'M', color: { dark: '#1a1240', light: '#0000' } })
      .then((out: string) => { if (alive) setSvg(out); })
      .catch(() => { if (alive) setSvg(''); });
    return () => { alive = false; };
  }, [url, size]);
  if (!svg) return <div style={{ width: size, height: size }} aria-hidden="true" />;
  return <div className="a4-verify-qr" style={{ width: size, height: size, lineHeight: 0 }} aria-label="Verification QR code" role="img" dangerouslySetInnerHTML={{ __html: svg }} />;
}
