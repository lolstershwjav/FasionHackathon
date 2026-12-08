/**
 * Garment digitizing pipeline, all in the browser:
 *   photo -> downscale -> background removal (ML model, lazy-loaded) -> crop to the garment
 *   -> transparent PNG cutout (shown in the locker, stored on this device)
 * For try-on we flatten the cutout onto white as a JPEG and upload it to Clothsy (free, 24 h id).
 */
import { colorName, rgbToHex } from './color';

const MAX_SIDE = 1024;

export async function loadImage(src: Blob | string): Promise<HTMLImageElement> {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  try {
    return await new Promise((res, rej) => {
      const i = new Image();
      i.crossOrigin = 'anonymous';
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
  } finally {
    if (typeof src !== 'string') setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function canvasFor(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })!] as const;
}

/** Downscale so the longest side is at most `max`. */
export function downscale(img: CanvasImageSource & { width: number; height: number }, max = MAX_SIDE) {
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const [c, ctx] = canvasFor(Math.round(img.width * k), Math.round(img.height * k));
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

const toBlob = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), type, q));

/** Background removal with an in-browser model (first run downloads it, then it's cached). */
async function removeBackground(c: HTMLCanvasElement): Promise<HTMLCanvasElement> {
  const { removeBackground } = await import('@imgly/background-removal');
  const out = await removeBackground(await toBlob(c, 'image/png'), { output: { format: 'image/png' } });
  const img = await loadImage(out);
  const [c2, ctx] = canvasFor(img.width, img.height);
  ctx.drawImage(img, 0, 0);
  return c2;
}

/** Crop to the non-transparent pixels, with a little padding. */
function cropToAlpha(c: HTMLCanvasElement): HTMLCanvasElement {
  const ctx = c.getContext('2d')!;
  const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3] > 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return c; // nothing detected: keep as is
  const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.04);
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad);
  const [out, octx] = canvasFor(x1 - x0 + 1, y1 - y0 + 1);
  octx.drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

/** Average colour of the garment's opaque pixels (fallback tagging + swatches). */
export function dominantColor(c: HTMLCanvasElement): string {
  const small = downscale(c, 64);
  const { data } = small.getContext('2d')!.getImageData(0, 0, small.width, small.height);
  let r = 0, g = 0, b = 0, n = 0;
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3] < 128) continue;
    r += data[p]; g += data[p + 1]; b += data[p + 2]; n++;
  }
  if (!n) return '#888888';
  return rgbToHex(r / n, g / n, b / n);
}

/** Luminance spread over the garment: high = patterned. */
export function looksPatterned(c: HTMLCanvasElement): boolean {
  const small = downscale(c, 64);
  const { data } = small.getContext('2d')!.getImageData(0, 0, small.width, small.height);
  const lum: number[] = [];
  for (let p = 0; p < data.length; p += 4) if (data[p + 3] >= 128) lum.push(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]);
  if (!lum.length) return false;
  const mean = lum.reduce((a, v) => a + v, 0) / lum.length;
  return Math.sqrt(lum.reduce((a, v) => a + (v - mean) ** 2, 0) / lum.length) > 42;
}

export interface Digitized {
  cutout: string; // PNG data URL with transparent background
  thumb: string; // 384 px JPEG data URL for the AI tagger (small = fewer image tokens)
  color: string;
  colorName: string;
  patterned: boolean;
  aspect: number; // h / w
  bgRemoved: boolean;
  imageHash: string;
  perceptualHash: string;
}

export async function digitize(file: Blob, onStep?: (step: number) => void): Promise<Digitized> {
  onStep?.(0);
  if (file.size > 20 * 1024 * 1024) throw new Error('Choose a garment photo under 20 MB.');
  const image = await loadImage(file).catch(() => { throw new Error('Could not read this image. Try a clear JPEG, PNG or WebP.'); });
  if (Math.min(image.naturalWidth, image.naturalHeight) < 100) throw new Error('Choose an image at least 100 × 100 pixels.');
  const base = downscale(image);
  onStep?.(1);
  let cut = base;
  let bgRemoved = false;
  try {
    cut = await removeBackground(base);
    bgRemoved = true;
  } catch (e) {
    console.warn('Background removal failed, keeping the photo as is', e);
  }
  onStep?.(2);
  const cropped = bgRemoved ? cropToAlpha(cut) : cut;
  const final = downscale(cropped, 640);
  const color = dominantColor(final);
  return {
    cutout: final.toDataURL('image/png'),
    thumb: (await flattenToJpegCanvas(final, 384)).toDataURL('image/jpeg', 0.8),
    color,
    colorName: colorName(color),
    patterned: looksPatterned(final),
    aspect: final.height / final.width,
    bgRemoved,
    imageHash: await imageDigest(file),
    perceptualHash: await differenceHash(final),
  };
}

async function flattenToJpegCanvas(src: CanvasImageSource & { width: number; height: number }, max = 1024) {
  const k = Math.min(1, max / Math.max(src.width, src.height));
  const [c, ctx] = canvasFor(Math.round(src.width * k), Math.round(src.height * k));
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/** Cutout (data URL) -> white-background JPEG blob, the format Clothsy handles best. */
export async function garmentUploadBlob(dataUrl: string): Promise<Blob> {
  const c = await flattenToJpegCanvas(await loadImage(dataUrl));
  return toBlob(c, 'image/jpeg', 0.9);
}

/** Any image file -> JPEG data URL for the AI (inspiration photos). */
export async function fileToJpegDataUrl(file: Blob, max = 768): Promise<string> {
  return (await flattenToJpegCanvas(await loadImage(file), max)).toDataURL('image/jpeg', 0.85);
}

/**
 * Shrink a person photo for Clothsy (JPEG/PNG, max 4 MB; ~1600 px recommended).
 * Steps down size and quality until it fits. Also strips EXIF (location etc.) as a side effect.
 */
export async function compressPhoto(file: Blob, maxBytes = 4 * 1024 * 1024): Promise<Blob> {
  const img = await loadImage(file);

  for (const [side, q] of [[1600, 0.9], [1400, 0.85], [1200, 0.8], [1000, 0.75]] as const) {
    const blob = await toBlob(await flattenToJpegCanvas(img, side), 'image/jpeg', q);
    if (blob.size <= maxBytes) return blob;
  }
  throw new Error('too large');
}

export async function imageDigest(image: Blob | string): Promise<string> {
  const bytes = typeof image === 'string' ? new TextEncoder().encode(image) : await image.arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function differenceHash(source: HTMLCanvasElement) {
  const small = await flattenToJpegCanvas(source, 64);
  const [sample, context] = canvasFor(9, 8);
  context.drawImage(small, 0, 0, sample.width, sample.height);
  const { data } = context.getImageData(0, 0, sample.width, sample.height);
  const light = (offset: number) => data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114;
  let bits = '';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const offset = (y * 9 + x) * 4;
      bits += light(offset) > light(offset + 4) ? '1' : '0';
    }
  }
  return bits;
}
