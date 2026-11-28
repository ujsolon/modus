import type { Box } from './preprocess';

interface PointerPosition {
  x: number;
  y: number;
}

export function wireRedact(
  canvas: HTMLCanvasElement,
  getBoxes: () => Box[],
  paint: (live?: Box | null) => void,
) {
  const pointers = new Map<number, PointerPosition>();
  const scrollContainer = canvas.closest<HTMLElement>('.body');
  let activePointerId: number | null = null;
  let start: { x: number; y: number } | null = null;
  let live: Box | null = null;
  let scrollY: number | null = null;

  const toIntrinsic = (ev: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / rect.width;
    const sy = canvas.height / rect.height;
    return { x: (ev.clientX - rect.left) * sx, y: (ev.clientY - rect.top) * sy };
  };

  const centroidY = () => {
    const [a, b] = Array.from(pointers.values());
    return (a.y + b.y) / 2;
  };

  const scrollTarget = () => {
    if (scrollContainer && scrollContainer.scrollHeight > scrollContainer.clientHeight) return scrollContainer;
    return document.scrollingElement;
  };

  const resetRedaction = () => {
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
    const isMouse = ev.pointerType === 'mouse';
    if (isMouse && (!ev.isPrimary || ev.button !== 0)) return;
    if (!isMouse && !ev.isPrimary && pointers.size === 0) return;
    if (pointers.has(ev.pointerId) || pointers.size >= 2) return;

    ev.preventDefault();
    canvas.setPointerCapture(ev.pointerId);
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

    if (pointers.size === 2) {
      resetRedaction();
      paint();
      scrollY = centroidY();
      return;
    }

    activePointerId = ev.pointerId;
    start = toIntrinsic(ev);
    live = { x: start.x, y: start.y, w: 0, h: 0 };
  });

  canvas.addEventListener('pointermove', (ev) => {
    const pointer = pointers.get(ev.pointerId);
    if (!pointer) return;
    pointer.x = ev.clientX;
    pointer.y = ev.clientY;
    ev.preventDefault();

    if (pointers.size >= 2 && scrollY !== null) {
      const nextY = centroidY();
      const target = scrollTarget();
      if (target) {
        const maxScroll = Math.max(0, target.scrollHeight - target.clientHeight);
        target.scrollTop = Math.max(0, Math.min(maxScroll, target.scrollTop - (nextY - scrollY)));
      }
      scrollY = nextY;
      return;
    }

    if (ev.pointerId !== activePointerId || !start || !live) return;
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
    if (!pointers.delete(ev.pointerId)) return;

    if (scrollY !== null) {
      if (pointers.size < 2) {
        scrollY = null;
        resetRedaction();
        paint();
      }
    } else if (ev.pointerId === activePointerId && live) {
      if (live.w > 6 && live.h > 6) getBoxes().push({ ...live });
      resetRedaction();
      paint();
    }

    release(ev.pointerId);
  });

  const cancel = (ev: PointerEvent) => {
    if (!pointers.delete(ev.pointerId)) return;
    if (scrollY !== null || ev.pointerId === activePointerId) {
      scrollY = null;
      resetRedaction();
      paint();
    }
    release(ev.pointerId);
  };
  canvas.addEventListener('pointercancel', cancel);
  canvas.addEventListener('lostpointercapture', cancel);
}
