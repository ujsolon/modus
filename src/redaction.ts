import type { Box } from './preprocess';

export function wireRedact(
  canvas: HTMLCanvasElement,
  boxes: Box[],
  paint: (live?: Box | null) => void,
) {
  let activePointerId: number | null = null;
  let start: { x: number; y: number } | null = null;
  let live: Box | null = null;

  const toIntrinsic = (ev: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / rect.width;
    const sy = canvas.height / rect.height;
    return { x: (ev.clientX - rect.left) * sx, y: (ev.clientY - rect.top) * sy };
  };

  const reset = () => {
    activePointerId = null;
    start = null;
    live = null;
  };

  const release = (pointerId: number) => {
    try {
      canvas.releasePointerCapture(pointerId);
    } catch {
      /* Capture may already be released by the browser. */
    }
  };

  canvas.addEventListener('pointerdown', (ev) => {
    if (activePointerId !== null || !ev.isPrimary || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
    ev.preventDefault();
    activePointerId = ev.pointerId;
    canvas.setPointerCapture(ev.pointerId);
    start = toIntrinsic(ev);
    live = { x: start.x, y: start.y, w: 0, h: 0 };
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (ev.pointerId !== activePointerId || !start || !live) return;
    ev.preventDefault();
    const p = toIntrinsic(ev);
    live = {
      x: Math.min(start.x, p.x),
      y: Math.min(start.y, p.y),
      w: Math.abs(p.x - start.x),
      h: Math.abs(p.y - start.y),
    };
    paint(live);
  });

  canvas.addEventListener('pointerup', (ev) => {
    if (ev.pointerId !== activePointerId || !live) return;
    if (live.w > 6 && live.h > 6) boxes.push({ ...live });
    reset();
    paint();
    release(ev.pointerId);
  });

  const cancel = (ev: PointerEvent) => {
    if (ev.pointerId !== activePointerId) return;
    reset();
    paint();
    release(ev.pointerId);
  };
  canvas.addEventListener('pointercancel', cancel);
  canvas.addEventListener('lostpointercapture', cancel);
}
