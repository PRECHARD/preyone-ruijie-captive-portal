/**
 * Preyone Home belongs to the Preyone 360 suite, so the IoT workspace always
 * wears the house palette instead of the merchant's POS theme. The portal still
 * probes `/api/pos/theme` because a 401/403 there gates access, but the returned
 * palette is intentionally ignored — a merchant repaint would turn the
 * dashboard green and break the Preyone brand.
 */

export const PREYONE_BRAND_VARS: Record<string, string> = {
  '--pos-primary': '#22d3ee', '--pos-primary-strong': '#0284c7', '--pos-primary-soft': 'rgba(34, 211, 238, 0.2)', '--pos-secondary': '#0ea5e9', '--pos-accent': '#00f0ff', '--pos-accent-soft': 'rgba(0, 240, 255, 0.16)', '--pos-bg': '#060a10', '--pos-bg-elevated': '#0a111c', '--pos-surface': 'rgba(13, 20, 32, 0.68)', '--pos-surface-2': 'rgba(21, 32, 48, 0.55)', '--pos-border': 'rgba(34, 211, 238, 0.24)', '--pos-text': '#f2f8ff', '--pos-text-muted': '#9db4c8', '--pos-on-primary': '#ffffff', '--pos-on-accent': '#ffffff', '--pos-glow': 'rgba(34, 211, 238, 0.45)', '--pos-glow-accent': 'rgba(0, 240, 255, 0.32)', '--pos-navy': '#0ea5e9', '--pos-cyan': '#00f0ff', '--pos-shadow': '0 24px 60px rgba(0, 0, 0, 0.55), 0 0 44px rgba(2, 132, 199, 0.1)', '--pos-radius': '20px', };

/**
 * Applies a set of `--custom-property` tokens to the document root.
 */
export function applyCssVars(vars: Record<string, string> | null | undefined): void {
  if (!vars) return;
  const root = document.documentElement;
  for (const [key, value] of Object.entries(vars)) {
    if (key.startsWith('--') && typeof value === 'string') {
      root.style.setProperty(key, value);
    }
  }
}

/** Pins the document root to the Preyone brand tokens. */
export function applyPreyoneBrand(): void {
  applyCssVars(PREYONE_BRAND_VARS);
}
