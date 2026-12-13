/**
 * Public marketing copy fetched from the Express marketing router.
 * The Home Automation SPA is static, so each page asks `/api/<slug>` for its
 * hero, cards, steps and CTA instead of shipping the copy in the bundle.
 */

import type { IconName } from './icons';

export interface MarketingStat {
  value: string;
  label: string;
  foot?: string;
}

export interface MarketingCard {
  icon: IconName;
  title: string;
  body: string;
  tag?: string;
}

export interface MarketingStep {
  number: string;
  title: string;
  body: string;
}

export interface MarketingCta {
  eyebrow?: string;
  title: string;
  body: string;
  label: string;
  href: string;
  secondaryLabel?: string;
  secondaryHref?: string;
}

export interface MarketingPageData {
  slug: string;
  eyebrow: string;
  title: string;
  lede: string;
  stats: MarketingStat[];
  cards: MarketingCard[];
  steps?: MarketingStep[];
  bullets?: string[];
  cta: MarketingCta;
}

export interface ContactChannel {
  icon: IconName;
  label: string;
  value: string;
  href?: string;
}

export interface ContactPageData {
  slug: string;
  eyebrow: string;
  title: string;
  lede: string;
  channels: ContactChannel[];
  details: Array<{ label: string; value: string }>;
  steps: MarketingStep[];
  cta: MarketingCta;
}

/** Paths that have a dedicated marketing page and a matching JSON endpoint. */
export const MARKETING_PATHS = [
  '/platform',
  '/scenes',
  '/security',
  '/solutions/lighting',
  '/solutions/climate',
  '/solutions/audio',
  '/how-it-works',
] as const;

export type MarketingPath = (typeof MARKETING_PATHS)[number];

export function isMarketingPath(path: string): path is MarketingPath {
  return (MARKETING_PATHS as readonly string[]).includes(path);
}

const SITE_ORIGIN = 'https://homeautomate.preyone.com';

function setMeta(selector: string, attr: 'name' | 'property', key: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

/**
 * Keep title, description, canonical and Open Graph tags in sync with the
 * route actually on screen. Every field is optional so route shells can
 * update just the canonical URL while page copy is still loading.
 */
export function applyPageMeta(title?: string, description?: string, path?: string): void {
  if (title) {
    document.title = title;
    setMeta('meta[property="og:title"]', 'property', 'og:title', title);
  }
  if (description) {
    setMeta('meta[name="description"]', 'name', 'description', description);
    setMeta('meta[property="og:description"]', 'property', 'og:description', description);
  }
  if (path) {
    const url = `${SITE_ORIGIN}${path === '/' ? '/' : path}`;
    let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.setAttribute('rel', 'canonical');
      document.head.appendChild(canonical);
    }
    canonical.setAttribute('href', url);
    setMeta('meta[property="og:url"]', 'property', 'og:url', url);
  }
}

export async function fetchMarketingPage<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    signal,
    headers: { Accept: 'application/json' },
    credentials: 'include',
  });
  if (!response.ok) {
    throw new Error(`Content request failed (${response.status})`);
  }
  return (await response.json()) as T;
}
