/**
 * Rail helpers shared by the POS payment modals. The server persists these
 * fields in pesepay_intents.metadata.paymentRail and returns them on create,
 * duplicate-adoption and status responses so a waiting payment can always be
 * repainted (InnBucks code/QR, O'mari SMS-code prompt).
 */
export interface RailMetaSource {
  authorizationCode?: string | null;
  qrImage?: string | null;
  requiresPin?: boolean;
  instructions?: string | null;
  otpSubmitted?: boolean;
}

export interface RailMetaFields {
  authorizationCode: string | null;
  qrImage: string | null;
  requiresPin: boolean;
  instructions: string | null;
  otpSubmitted: boolean;
}

export function railKeyOf(rail: string): string {
  return String(rail || '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
}

export function isOmariRail(rail: string, requiresPin?: boolean): boolean {
  return requiresPin === true || railKeyOf(rail).includes('omari');
}

export function isInnBucksRail(rail: string): boolean {
  return railKeyOf(rail).includes('innbucks');
}

function trimmed(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim();
  return clean || null;
}

export function pickRailMeta(src: RailMetaSource | null | undefined): RailMetaFields {
  return {
    authorizationCode: trimmed(src?.authorizationCode),
    qrImage: trimmed(src?.qrImage),
    requiresPin: src?.requiresPin === true,
    instructions: trimmed(src?.instructions),
    otpSubmitted: src?.otpSubmitted === true,
  };
}

export function mergeRailMeta(prev: RailMetaFields, src: RailMetaSource | null | undefined): RailMetaFields {
  const next = pickRailMeta(src);
  return {
    authorizationCode: next.authorizationCode ?? prev.authorizationCode,
    qrImage: next.qrImage ?? prev.qrImage,
    requiresPin: prev.requiresPin || next.requiresPin,
    instructions: next.instructions ?? prev.instructions,
    otpSubmitted: prev.otpSubmitted || next.otpSubmitted,
  };
}
