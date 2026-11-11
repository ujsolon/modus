// Pure-rule tests: Layer-2 redaction targeting + client dimension math + budget export.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { selectRedactionTargets } from '../api/_redact.js';
import { computeTargetDims, fitToBudget } from '../src/preprocess.ts';

// ---- selectRedactionTargets ----

const word = (text) => ({ text, bbox: { x0: 0, y0: 0, x1: 10, y1: 10 } });
const line = (index, texts) => ({ index, words: texts.map(word) });

test('redacts PH mobile numbers in all formats', () => {
  const lines = [line(0, ['Call', '09171234567', 'now']), line(1, ['txt', '+639171234567'])];
  const targets = selectRedactionTargets(lines);
  assert.ok(targets.has('0:1'));
  assert.ok(targets.has('1:1'));
  assert.ok(!targets.has('0:0'));
});

test('redacts PH numbers split across OCR words', () => {
  // OCR splits "09171234567" into multiple words; joined text has spaces
  const split47 = selectRedactionTargets([line(0, ['0917', '1234567'])]);
  assert.ok(split47.has('0:0'));
  assert.ok(split47.has('0:1'));

  const split344 = selectRedactionTargets([line(0, ['091', '7123', '4567'])]);
  assert.ok(split344.has('0:0'));
  assert.ok(split344.has('0:1'));
  assert.ok(split344.has('0:2'));

  const withSpaces = selectRedactionTargets([line(0, ['0917', '123', '4567'])]);
  assert.ok(withSpaces.has('0:0'));
  assert.ok(withSpaces.has('0:1'));
  assert.ok(withSpaces.has('0:2'));

  // international prefix split
  const intl = selectRedactionTargets([line(0, ['+63', '917', '1234567'])]);
  assert.ok(intl.has('0:0'));
  assert.ok(intl.has('0:1'));
  assert.ok(intl.has('0:2'));
});

test('does not redact non-phone digit sequences', () => {
  const targets = selectRedactionTargets([line(0, ['amount', '500', 'pesos'])]);
  assert.equal(targets.size, 0);
});

test('redacts emails', () => {
  const targets = selectRedactionTargets([line(0, ['send', 'to', 'juan.dela-cruz+otp@mail.com.ph', 'pls'])]);
  assert.ok(targets.has('0:2'));
  assert.equal(targets.size, 1);
});

test('redacts digit groups only near OTP keywords', () => {
  const withKw = selectRedactionTargets([line(0, ['Your', 'OTP', 'is', '483920'])]);
  assert.ok(withKw.has('0:3'));

  const withoutKw = selectRedactionTargets([line(0, ['You', 'won', '483920', 'pesos'])]);
  assert.equal(withoutKw.size, 0);
});

test('protects URLs, amounts, and dates (detection signal)', () => {
  const lines = [
    line(0, ['Visit', 'https://gcash.example.com/claim']),
    line(1, ['Send', 'P5,000', 'by', 'Dec', '15']),
  ];
  const targets = selectRedactionTargets(lines);
  assert.equal(targets.size, 0);
});

// ---- computeTargetDims (Jev constraints: sides 256–1568, area 78,400–2,458,624) ----

test('typical phone screenshot passes through downscaled to MAX_SIDE', () => {
  const out = computeTargetDims(1080, 2400);
  assert.ok(!('error' in out));
  assert.equal(out.h, 1568);
  assert.equal(out.w, Math.round((1080 * 1568) / 2400)); // 706
});

test('already-in-range image is untouched', () => {
  assert.deepEqual(computeTargetDims(800, 600), { w: 800, h: 600 });
});

test('too-narrow crop is rejected (min side unreachable)', () => {
  const out = computeTargetDims(200, 2400); // scaled: 131 x 1568 → min side < 256
  assert.ok('error' in out);
});

test('small-but-valid image gets upscaled to MIN_AREA without exceeding MAX_SIDE', () => {
  const out = computeTargetDims(300, 256); // area 76,800 < 78,400
  assert.ok(!('error' in out));
  assert.ok(out.w * out.h >= 78400);
  assert.ok(Math.max(out.w, out.h) <= 1568);
});

test('upscale that would break MAX_SIDE is rejected', () => {
  // 1568 x 40: min side rejected earlier; use 400 x 180 → after min-side rule 180<256 → rejected
  const out = computeTargetDims(400, 180);
  assert.ok('error' in out);
});

test('invalid inputs are rejected', () => {
  for (const [w, h] of [[0, 100], [100, -5], [NaN, 300], [Infinity, 300]]) {
    assert.ok('error' in computeTargetDims(w, h), `${w}x${h}`);
  }
});

// ---- fitToBudget (mock canvas; encoded size modeled as width×height×factor) ----

function installMockDocument(bytesPerPixel) {
  const created = [];
  const makeCtx = () => ({
    set imageSmoothingQuality(_v) {},
    drawImage() {},
  });
  globalThis.document = {
    createElement: () => {
      const c = {
        width: 0,
        height: 0,
        getContext: makeCtx,
        toDataURL: (fmt, q) => {
          const quality = fmt === 'image/jpeg' ? (q ?? 0.92) : 1;
          const len = Math.round(c.width * c.height * bytesPerPixel * quality);
          return `data:${fmt};base64,${'x'.repeat(len)}`;
        },
      };
      created.push(c);
      return c;
    },
  };
  return created;
}

function mockCanvas(w, h) {
  const created = globalThis.document.createElement('canvas');
  created.width = w;
  created.height = h;
  return created;
}

test('fitToBudget returns PNG unchanged when under budget', () => {
  installMockDocument(0.01); // tiny encodes
  const c = mockCanvas(800, 600);
  const urls = fitToBudget([c]);
  assert.equal(urls.length, 1);
  assert.ok(urls[0].startsWith('data:image/png'));
  const total = urls.reduce((n, u) => n + u.length, 0);
  assert.ok(total <= 3_900_000);
  delete globalThis.document;
});

test('fitToBudget downscales to JPEG until under budget, never exceeding it', () => {
  // bpp=4: 1568² JPEG even at q0.5 ≈ 4.9M chars → forces the downscale path
  const created = installMockDocument(4);
  const c = mockCanvas(1568, 1568);
  const urls = fitToBudget([c]);
  const total = urls.reduce((n, u) => n + u.length, 0);
  assert.ok(total <= 3_900_000, `over budget: ${total}`);
  assert.ok(urls[0].startsWith('data:image/jpeg'));
  assert.ok(created.some((x) => x.width > 0 && x.width < 1568), 'expected a downscaled canvas');
  delete globalThis.document;
});

test('fitToBudget stops at the Jev dimension/area floor and throws when unreachable', () => {
  // bpp=50: even at the 280x280 floor, two JPEG q0.6 images ≈ 4.7M chars > budget
  const created = installMockDocument(50);
  const a = mockCanvas(1568, 1568);
  const b = mockCanvas(1568, 1568);
  assert.throws(() => fitToBudget([a, b]), /too large to upload/i);
  // every intermediate canvas must satisfy MIN_SIDE=256 and MIN_AREA=78400,
  // and the descent must have reached the exact floor (280x280 = 78400)
  let reachedFloor = false;
  for (const canvas of created) {
    if (canvas.width === 0) continue; // allocated but unused
    assert.ok(Math.min(canvas.width, canvas.height) >= 256, `side below floor: ${canvas.width}x${canvas.height}`);
    assert.ok(canvas.width * canvas.height >= 78400, `area below floor: ${canvas.width}x${canvas.height}`);
    if (canvas.width * canvas.height === 78400) reachedFloor = true;
  }
  assert.ok(reachedFloor, 'downscale never reached the MIN_AREA floor');
  delete globalThis.document;
});
