/**
 * Document logo resolution and normalisation.
 *
 * Two problems used to make invoice logos look poor:
 *
 * 1. House templates (Preyone Classic / Preyone Signature) still consumed the
 *    tenant's uploaded mark. `houseOnly` was enforced when assigning a
 *    template, but the document renderer never used it.
 * 2. Uploaded marks often contain a huge transparent canvas around a small
 *    emblem. With `height: 23mm; width: auto` the visible art ended up tiny and
 *    off-centre, and the vector PDF fallback repeated the same geometry.
 *
 * This module is shared by the DOM sheet, the browser print path and the
 * jsPDF fallback so all three use the same source and the same trimmed crop.
 */
import type { InvoiceTemplate } from './api';
import type { SheetCompany } from './DocumentSheet';

export const HOUSE_DOCUMENT_LOGO = '/brand/Preyone.svg';

export interface NormalizedLogo {
  /** PNG data URL, safe for `<img>`, html-to-image and jsPDF alike. */
  src: string;
  width: number;
  height: number;
  /** Aspect ratio of the visible artwork, not of the transparent canvas. */
  visibleRatio: number;
  trimmed: boolean;
}

export interface TrimBox {
  x: number;
  y: number;
  width: number;
  height: number;
  trimmed: boolean;
}

/** Pick the logo source for a document sheet. */
export function resolveDocumentLogo(
  company?: SheetCompany | null,
  template?: InvoiceTemplate | null
): string {
  if (template?.houseOnly) return HOUSE_DOCUMENT_LOGO;
  const configured = String(company?.logo_url || '').trim();
  if (configured) return configured;
  const path = String(company?.logo_path || '').trim();
  if (path) return `/images/${path}`;
  return HOUSE_DOCUMENT_LOGO;
}

/**
 * Compute the visible bounding box of RGBA pixels. Pure so it can be unit
 * tested without a canvas. A tiny 1% breathing room keeps antialiased edges
 * from being clipped.
 */
export function visibleTrimBox(
  pixels: ArrayLike<number>,
  width: number,
  height: number,
  alphaThreshold = 12,
  paddingRatio = 0.01
): TrimBox | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixels[(y * width + x) * 4 + 3] > alphaThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  const pad = Math.max(1, Math.round(Math.min(width, height) * paddingRatio));
  const x = Math.max(0, minX - pad);
  const y = Math.max(0, minY - pad);
  const right = Math.min(width - 1, maxX + pad);
  const bottom = Math.min(height - 1, maxY + pad);
  const boxWidth = right - x + 1;
  const boxHeight = bottom - y + 1;
  return {
    x,
    y,
    width: boxWidth,
    height: boxHeight,
    // Only report a meaningful trim; tiny rounding noise should not swap the
    // original URL for a re-encoded data URL.
    trimmed: boxWidth < width * 0.92 || boxHeight < height * 0.92,
  };
}

const cache = new Map<string, Promise<NormalizedLogo | null>>();

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Logo could not be loaded'));
    img.src = src;
  });
}

/**
 * Fetch, rasterise and transparent-trim a logo once per source. The result is
 * a PNG data URL so html-to-image and jsPDF never depend on CORS or SVG
 * intrinsic-size quirks. Failures return null and callers keep the original
 * source.
 */
export function normalizeDocumentLogo(source: string): Promise<NormalizedLogo | null> {
  const key = String(source || '').trim();
  if (!key) return Promise.resolve(null);
  const cached = cache.get(key);
  if (cached) return cached;

  const task = (async (): Promise<NormalizedLogo | null> => {
    if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
    let objectUrl: string | null = null;
    try {
      let loadSrc = key;
      if (!key.startsWith('data:')) {
        if (typeof fetch !== 'function') return null;
        const response = await fetch(key, { credentials: 'include' });
        if (!response.ok) return null;
        const blob = await response.blob();
        if (!blob.type.startsWith('image/')) return null;
        objectUrl = URL.createObjectURL(blob);
        loadSrc = objectUrl;
      }

      const img = await loadImage(loadSrc);
      const nw = img.naturalWidth || img.width;
      const nh = img.naturalHeight || img.height;
      if (!nw || !nh) return null;

      const scale = Math.min(1, 1200 / Math.max(nw, nh));
      const sampleW = Math.max(1, Math.round(nw * scale));
      const sampleH = Math.max(1, Math.round(nh * scale));
      const sample = document.createElement('canvas');
      sample.width = sampleW;
      sample.height = sampleH;
      const ctx = sample.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, sampleW, sampleH);

      const pixels = ctx.getImageData(0, 0, sampleW, sampleH).data;
      const box = visibleTrimBox(pixels, sampleW, sampleH);
      if (!box) return null;

      // Always re-encode: jsPDF cannot add an arbitrary URL and html-to-image
      // cannot be trusted with a cross-origin / viewBox-only SVG.
      const out = document.createElement('canvas');
      out.width = box.width;
      out.height = box.height;
      const outCtx = out.getContext('2d');
      if (!outCtx) return null;
      outCtx.drawImage(
        sample,
        box.x,
        box.y,
        box.width,
        box.height,
        0,
        0,
        box.width,
        box.height
      );
      return {
        src: out.toDataURL('image/png'),
        width: box.width,
        height: box.height,
        visibleRatio: box.width / box.height,
        trimmed: box.trimmed,
      };
    } catch {
      return null;
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  })();

  cache.set(key, task);
  return task;
}
