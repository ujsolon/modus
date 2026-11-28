import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { wireRedact } from '../src/redaction.ts';

function mockCanvas() {
  const listeners = new Map();
  const captured = new Set();
  return {
    width: 1000,
    height: 2000,
    captured,
    addEventListener(type, handler) {
      const handlers = listeners.get(type) ?? [];
      handlers.push(handler);
      listeners.set(type, handlers);
    },
    setPointerCapture(pointerId) {
      captured.add(pointerId);
    },
    releasePointerCapture(pointerId) {
      captured.delete(pointerId);
    },
    getBoundingClientRect() {
      return { left: 10, top: 20, width: 200, height: 400 };
    },
    dispatch(type, init = {}) {
      const event = {
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        button: 0,
        clientX: 0,
        clientY: 0,
        prevented: false,
        preventDefault() {
          this.prevented = true;
        },
        ...init,
      };
      for (const handler of listeners.get(type) ?? []) handler(event);
      return event;
    },
  };
}

function setup() {
  const canvas = mockCanvas();
  const boxes = [];
  const paints = [];
  wireRedact(canvas, boxes, (live) => paints.push(live));
  return { canvas, boxes, paints };
}

test('touch drag commits a box in intrinsic image coordinates', () => {
  const { canvas, boxes, paints } = setup();
  const down = canvas.dispatch('pointerdown', { clientX: 110, clientY: 220 });
  assert.equal(down.prevented, true);
  assert.deepEqual([...canvas.captured], [1]);

  canvas.dispatch('pointermove', { clientX: 10, clientY: 420 });
  assert.deepEqual(paints.at(-1), { x: 0, y: 1000, w: 500, h: 1000 });
  canvas.dispatch('pointerup', { clientX: 10, clientY: 420 });

  assert.deepEqual(boxes, [{ x: 0, y: 1000, w: 500, h: 1000 }]);
  assert.equal(paints.at(-1), undefined);
  assert.equal(canvas.captured.size, 0);
});

test('secondary touches and unrelated pointers do not replace the active gesture', () => {
  const { canvas, boxes } = setup();
  canvas.dispatch('pointerdown', { pointerId: 7, clientX: 110, clientY: 220 });
  const secondary = canvas.dispatch('pointerdown', { pointerId: 8, isPrimary: false, clientX: 210, clientY: 320 });
  assert.equal(secondary.prevented, false);

  canvas.dispatch('pointermove', { pointerId: 8, clientX: 210, clientY: 420 });
  canvas.dispatch('pointerup', { pointerId: 8, clientX: 210, clientY: 420 });
  assert.equal(boxes.length, 0);

  canvas.dispatch('pointermove', { pointerId: 7, clientX: 210, clientY: 420 });
  canvas.dispatch('pointerup', { pointerId: 7, clientX: 210, clientY: 420 });
  assert.deepEqual(boxes, [{ x: 500, y: 1000, w: 500, h: 1000 }]);
});

test('pointer cancellation discards the unfinished redaction', () => {
  const { canvas, boxes, paints } = setup();
  canvas.dispatch('pointerdown', { clientX: 110, clientY: 220 });
  canvas.dispatch('pointermove', { clientX: 210, clientY: 420 });
  canvas.dispatch('pointercancel');
  assert.equal(boxes.length, 0);
  assert.equal(paints.at(-1), undefined);
  assert.equal(canvas.captured.size, 0);

  canvas.dispatch('pointerup', { clientX: 210, clientY: 420 });
  assert.equal(boxes.length, 0);
});

test('lost pointer capture discards the unfinished redaction', () => {
  const { canvas, boxes } = setup();
  canvas.dispatch('pointerdown', { clientX: 110, clientY: 220 });
  canvas.dispatch('pointermove', { clientX: 210, clientY: 420 });
  canvas.dispatch('lostpointercapture');
  assert.equal(boxes.length, 0);
  assert.equal(canvas.captured.size, 0);
});

test('non-primary mouse buttons do not start a redaction', () => {
  const { canvas, boxes } = setup();
  const down = canvas.dispatch('pointerdown', { pointerType: 'mouse', button: 2 });
  assert.equal(down.prevented, false);
  canvas.dispatch('pointermove', { pointerType: 'mouse', button: 2, clientX: 210, clientY: 420 });
  canvas.dispatch('pointerup', { pointerType: 'mouse', button: 2, clientX: 210, clientY: 420 });
  assert.equal(boxes.length, 0);
});

test('redaction canvases opt out of browser touch gestures', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.photo-card canvas\s*\{[^}]*touch-action:\s*none\s*;/);
});
