// Client-side image pipeline (SPEC.md §5) — decode, EXIF-strip via re-encode,
// clamp to Jev's verified constraints (handoff §3), and export within the
// Vercel body budget. All work happens on <canvas>; re-encoding strips EXIF and
// bakes in orientation (createImageBitmap/Image respect image-orientation).

export interface Box {
  x: number; // intrinsic-image coordinates
  y: number;
  w: number;
  h: number;
}

// Jev constraints (handoff §3)
const MIN_SIDE = 256;
const MAX_SIDE = 1568;
const MIN_AREA = 78400;
const MAX_AREA = 2458624;
// Local body budget: keep total base64 under Vercel's 4.5MB with JSON headroom.
const BODY_BUDGET_CHARS = 3_900_000;

export function computeTargetDims(w: number, h: number): { w: number; h: number } | { error: string } {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { error: 'Could not read the image.' };
  }
  // 1) downscale so the longest side <= MAX_SIDE (aspect preserved)
  let scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  let nw = Math.round(w * scale);
  let nh = Math.round(h * scale);
  // 2) if the shortest side fell below MIN_SIDE, the crop is too narrow to fix
  if (Math.min(nw, nh) < MIN_SIDE) {
    return { error: 'Image is too cropped — include more of the conversation.' };
  }
  // 3) if area is under MIN_AREA, upscale just enough (re-check MAX_SIDE)
  const area = nw * nh;
  if (area < MIN_AREA) {
    const up = Math.sqrt(MIN_AREA / area);
    const uw = Math.round(nw * up);
    const uh = Math.round(nh * up);
    if (Math.max(uw, uh) > MAX_SIDE) {
      return { error: 'Image is too small — send a larger screenshot.' };
    }
    nw = uw;
    nh = uh;
  }
  if (Math.max(nw, nh) > MAX_SIDE || Math.min(nw, nh) < MIN_SIDE) {
    return { error: 'Image dimensions are outside the accepted range.' };
  }
  if (nw * nh > MAX_AREA) {
    return { error: 'Image is too large — send a smaller screenshot.' };
  }
  return { w: nw, h: nh };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image failed to decode (unsupported or corrupt file).'));
    img.src = src;
  });
}

// Decode a File/Blob into a clamped canvas (EXIF orientation applied + stripped).
export async function processImage(file: File | Blob): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const objUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objUrl);
    const dims = computeTargetDims(img.naturalWidth, img.naturalHeight);
    if ('error' in dims) throw new Error(dims.error);
    const canvas = document.createElement('canvas');
    canvas.width = dims.w;
    canvas.height = dims.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable in this browser.');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, dims.w, dims.h);
    return { canvas, width: dims.w, height: dims.h };
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

// Burn redaction boxes (intrinsic coords) into a copy of the canvas.
export function burnBoxes(src: HTMLCanvasElement, boxes: Box[]): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = src.width;
  out.height = src.height;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(src, 0, 0);
  ctx.fillStyle = '#000';
  for (const b of boxes) {
    const x = Math.max(0, Math.min(src.width, b.x));
    const y = Math.max(0, Math.min(src.height, b.y));
    const w = Math.max(0, Math.min(src.width - x, b.w));
    const h = Math.max(0, Math.min(src.height - y, b.h));
    ctx.fillRect(x, y, w, h);
  }
  return out;
}

function totalChars(urls: string[]): number {
  return urls.reduce((a, u) => a + u.length, 0);
}

// Smallest scale factor for which w×h still satisfies Jev's MIN_SIDE and
// MIN_AREA constraints; ≥ 1 means the canvas cannot shrink further.
function floorScale(w: number, h: number): number {
  return Math.max(MIN_SIDE / Math.min(w, h), Math.sqrt(MIN_AREA / (w * h)));
}

function downscaleTowardFloor(c: HTMLCanvasElement): HTMLCanvasElement | null {
  const scale = Math.max(0.75, floorScale(c.width, c.height));
  if (scale >= 0.999) return null;
  const w = Math.round(c.width * scale);
  const h = Math.round(c.height * scale);
  if (Math.min(w, h) < MIN_SIDE || w * h < MIN_AREA) return null; // rounding broke the floor
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(c, 0, 0, w, h);
  return out;
}

// Export canvases to data URLs, staying under the body budget via a
// PNG→JPEG→progressive-downscale ladder (SPEC.md §5). Every step re-checks the
// actual encoded size; downscaling stops at the smallest dimensions that still
// satisfy Jev's side/area constraints. Throws if the budget is unreachable —
// never returns an over-budget payload.
export function fitToBudget(canvases: HTMLCanvasElement[]): string[] {
  let urls = canvases.map((c) => c.toDataURL('image/png'));
  if (totalChars(urls) <= BODY_BUDGET_CHARS) return urls;

  for (const q of [0.85, 0.75, 0.6, 0.5]) {
    urls = canvases.map((c) => c.toDataURL('image/jpeg', q));
    if (totalChars(urls) <= BODY_BUDGET_CHARS) return urls;
  }

  let current = canvases;
  for (;;) {
    let shrank = false;
    current = current.map((c) => {
      const next = downscaleTowardFloor(c);
      if (next) {
        shrank = true;
        return next;
      }
      return c;
    });
    if (!shrank) break;
    urls = current.map((c) => c.toDataURL('image/jpeg', 0.6));
    if (totalChars(urls) <= BODY_BUDGET_CHARS) return urls;
  }

  throw new Error(
    'These screenshots are too large to upload even after compression. Remove one screenshot or capture a smaller area.',
  );
}
