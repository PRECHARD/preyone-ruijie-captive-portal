export interface RuijieHolderFields {
  firstName?: string;
  lastName?: string;
  phone?: string;
}

function normalizeSpaces(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

export function normalizeHolderName(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const normalized = normalizeSpaces(value);
  return normalized ? normalized : null;
}

export function normalizeHolderPhone(value?: string | null, maxDigits = 25): string | null {
  if (typeof value !== 'string') return null;
  const digits = value.replace(/\D+/g, '').slice(0, maxDigits);
  return digits ? digits : null;
}

export function splitHolderName(value?: string | null): { firstName?: string; lastName?: string } {
  const normalized = normalizeHolderName(value);
  if (!normalized) return {};
  const parts = normalized.split(' ');
  if (parts.length === 1) {
    return { firstName: parts[0] };
  }
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' '),
  };
}

export function toRuijieHolderFields(input: {
  holderName?: string | null;
  holderPhone?: string | null;
}): RuijieHolderFields {
  const name = splitHolderName(input.holderName);
  const phone = normalizeHolderPhone(input.holderPhone);
  return {
    ...(name.firstName ? { firstName: name.firstName } : {}),
    ...(name.lastName ? { lastName: name.lastName } : {}),
    ...(phone ? { phone } : {}),
  };
}
