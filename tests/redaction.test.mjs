import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { wireRedact } from '../src/redaction.ts';

function mockCanvas() {
  const listeners = new Map();
  const captured = new Set();
  const body = { scrollTop: 300, scrollHeight: 2000, clientHeight: 400 };
  return {
    width: 1000,
    height: 2000,
    captured,
    body,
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
    closest(selector) {
      return selector === '.body' ? body : null;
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
  wireRedact(canvas, () => boxes, (live) => paints.push(live));
  return { canvas, boxes, paints, body: canvas.body };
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

test('redaction commits to the current box array after Clear replaces it', () => {
  const canvas = mockCanvas();
  const staleBoxes = [{ x: 0, y: 0, w: 20, h: 20 }];
  let boxes = staleBoxes;
  wireRedact(canvas, () => boxes, () => {});

  boxes = [];
  canvas.dispatch('pointerdown', { clientX: 110, clientY: 220 });
  canvas.dispatch('pointermove', { clientX: 210, clientY: 420 });
  canvas.dispatch('pointerup', { clientX: 210, clientY: 420 });

  assert.deepEqual(staleBoxes, [{ x: 0, y: 0, w: 20, h: 20 }]);
  assert.deepEqual(boxes, [{ x: 500, y: 1000, w: 500, h: 1000 }]);
});

test('unrelated pointers do not replace the active redaction gesture', () => {
  const { canvas, boxes } = setup();
  canvas.dispatch('pointerdown', { pointerId: 7, clientX: 110, clientY: 220 });
  const unrelated = canvas.dispatch('pointermove', { pointerId: 99, clientX: 210, clientY: 420 });
  assert.equal(unrelated.prevented, false);
  canvas.dispatch('pointerup', { pointerId: 99, clientX: 210, clientY: 420 });
  assert.equal(boxes.length, 0);

  canvas.dispatch('pointermove', { pointerId: 7, clientX: 210, clientY: 420 });
  canvas.dispatch('pointerup', { pointerId: 7, clientX: 210, clientY: 420 });
  assert.deepEqual(boxes, [{ x: 500, y: 1000, w: 500, h: 1000 }]);
});

test('two-finger movement scrolls the body and discards the unfinished box', () => {
  const { canvas, boxes, paints, body } = setup();
  canvas.dispatch('pointerdown', { pointerId: 7, clientX: 110, clientY: 220 });
  canvas.dispatch('pointermove', { pointerId: 7, clientX: 160, clientY: 270 });
  const second = canvas.dispatch('pointerdown', { pointerId: 8, isPrimary: false, clientX: 210, clientY: 320 });
  assert.equal(second.prevented, true);
  assert.equal(paints.at(-1), undefined);

  canvas.dispatch('pointermove', { pointerId: 7, clientX: 160, clientY: 320 });
  assert.equal(body.scrollTop, 275);
  canvas.dispatch('pointermove', { pointerId: 8, clientX: 210, clientY: 370 });
  assert.equal(body.scrollTop, 250);

  canvas.dispatch('pointerup', { pointerId: 7, clientX: 160, clientY: 320 });
  canvas.dispatch('pointermove', { pointerId: 8, clientX: 210, clientY: 420 });
  assert.equal(body.scrollTop, 250);
  canvas.dispatch('pointerup', { pointerId: 8, clientX: 210, clientY: 420 });
  assert.equal(boxes.length, 0);
  assert.equal(canvas.captured.size, 0);

  canvas.dispatch('pointerdown', { pointerId: 9, clientX: 110, clientY: 220 });
  canvas.dispatch('pointermove', { pointerId: 9, clientX: 210, clientY: 420 });
  canvas.dispatch('pointerup', { pointerId: 9, clientX: 210, clientY: 420 });
  assert.deepEqual(boxes, [{ x: 500, y: 1000, w: 500, h: 1000 }]);
});

test('two-finger scrolling falls back to the document when the body does not scroll', () => {
  const canvas = mockCanvas();
  canvas.body.scrollHeight = canvas.body.clientHeight;
  const root = { scrollTop: 100, scrollHeight: 2000, clientHeight: 400 };
  globalThis.document = { scrollingElement: root };
  const boxes = [];
  wireRedact(canvas, () => boxes, () => {});

  try {
    canvas.dispatch('pointerdown', { pointerId: 1, clientY: 100 });
    canvas.dispatch('pointerdown', { pointerId: 2, isPrimary: false, clientY: 200 });
    canvas.dispatch('pointermove', { pointerId: 1, clientY: 160 });
    canvas.dispatch('pointermove', { pointerId: 2, clientY: 260 });
    assert.equal(root.scrollTop, 40);
    canvas.dispatch('pointerup', { pointerId: 1, clientY: 160 });
    canvas.dispatch('pointerup', { pointerId: 2, clientY: 260 });
    assert.equal(boxes.length, 0);
  } finally {
    delete globalThis.document;
  }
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

test('upload canvases allow native one-finger vertical scrolling', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.photos\[data-mode="add"\] \.photo-card canvas\s*\{[^}]*touch-action:\s*pan-y pinch-zoom\s*;/);
});

test('redaction canvases opt out of browser touch gestures', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.photos\[data-mode="redact"\] \.photo-card canvas\s*\{[^}]*touch-action:\s*none\s*;/);
});

test('direction and consent instructions share one card style', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.direction,\s*\.consent\s*\{[^}]*font-size:\s*16px\s*;[^}]*\}/);
  assert.doesNotMatch(css, /\.consent p\s*\{[^}]*font-size/);
});
