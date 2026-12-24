import QRCode from 'qrcode';

/**
 * Rail metadata shared by the portal-adjacent "pesepay_intents" checkouts
 * (POS till, document payments, subscription upgrade). It is persisted in
 * pesepay_intents.metadata.paymentRail so a status poll or a duplicate-request
 * hand-back can repaint the same InnBucks code/QR or remember that an O'mari
 * SMS code was already accepted.
 */
export interface PaymentRailMeta {
  authorizationCode: string | null;
  qrImage: string | null;
  requiresPin: boolean;
  instructions: string | null;
  otpSubmitted?: boolean;
}

export interface PaymentRailGatewaySource {
  authorizationCode?: string | null;
  qrCode?: string | null;
  requiresPin?: boolean;
  instructions?: string | null;
}

export async function renderPaymentQrImage(qrCode?: string | null): Promise<string | null> {
  const rawQr = String(qrCode || '').trim();
  if (!rawQr) return null;
  if (/^data:image\//i.test(rawQr) || /^https?:\/\//i.test(rawQr)) return rawQr;
  if (/^(iVBORw0KGgo|\/9j\/|R0lGOD)/.test(rawQr)) {
    const mime = rawQr.startsWith('iVBOR')
      ? 'image/png'
      : rawQr.startsWith('/9j/')
        ? 'image/jpeg'
        : 'image/gif';
    return `data:${mime};base64,${rawQr}`;
  }
  try {
    return await QRCode.toDataURL(rawQr, { errorCorrectionLevel: 'M', margin: 1, width: 240 });
  } catch (err) {
    console.warn('Payment QR render failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

export async function buildPaymentRailMeta(
  rail: string,
  gateway: PaymentRailGatewaySource
): Promise<PaymentRailMeta> {
  const railKey = String(rail || '').toLowerCase().replace(/[^a-z]/g, '');
  const authorizationCode =
    typeof gateway.authorizationCode === 'string' && gateway.authorizationCode.trim()
      ? gateway.authorizationCode.trim()
      : null;
  let qrImage: string | null = null;
  if (railKey.includes('innbucks') && gateway.qrCode) {
    qrImage = await renderPaymentQrImage(gateway.qrCode);
  }
  return {
    authorizationCode,
    qrImage,
    requiresPin: railKey.includes('omari') || gateway.requiresPin === true,
    instructions:
      typeof gateway.instructions === 'string' && gateway.instructions.trim()
        ? gateway.instructions.trim()
        : null,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function trimmedOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function readPaymentRailMeta(metadata: unknown): PaymentRailMeta {
  const meta = asRecord(metadata);
  const raw = asRecord(meta.paymentRail);
  return {
    authorizationCode: trimmedOrNull(raw.authorizationCode),
    qrImage: trimmedOrNull(raw.qrImage),
    requiresPin: raw.requiresPin === true,
    instructions: trimmedOrNull(raw.instructions),
    otpSubmitted: raw.otpSubmitted === true,
  };
}

export function paymentRailResponse(meta: PaymentRailMeta): {
  authorizationCode: string | null;
  qrImage: string | null;
  requiresPin: boolean;
  otpSubmitted: boolean;
} {
  return {
    authorizationCode: meta.authorizationCode,
    qrImage: meta.qrImage,
    requiresPin: meta.requiresPin,
    otpSubmitted: meta.otpSubmitted === true,
  };
}

export function withOmariPinFlag(meta: PaymentRailMeta, rail: string): PaymentRailMeta {
  const railKey = String(rail || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!railKey.includes('omari')) return meta;
  return { ...meta, requiresPin: true };
}
