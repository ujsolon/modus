// Layer-2 server-side redaction backstop (SPEC.md §6.2).
// OFF by default for local/internal testing — Layer-1 client boxing is the
// active protection. When enabled, OCRs each image and blanks digit-pattern
// PII at the word bounding boxes, then re-encodes. Never redacts URLs, sender
// handles, amounts, or dates (those are detection signal).
//
// Degrades gracefully: if tesseract.js / pngjs are absent or OCR fails, the
// caller returns 422 redaction_unavailable → warn-not-block (SPEC.md §3).

// --- PII detection patterns (PH context; port the phone pattern from runlog.py) ---
const PHONE_RE = /(?:\+63[\s-]?|0[\s-]?)?9(?:[\s-]?\d){9,10}/g; // PH mobile, tolerant of OCR word splits and formatting
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const OTP_KEYWORDS = /\b(otp|code|password|passcode|one[\s-]?time|pin|reference\s*no|ref\s*no)\b/i;
const OTP_GROUP_RE = /\b\d{4,8}\b/g;

// Pure rule: given OCR words [{text, bbox:{x0,y0,x1,y1}}] grouped into lines,
// decide which word indices must be blanked. Exported for unit testing without
// any image dependency. Over-redaction of digits is acceptable; URLs/amounts
// are protected by only matching the patterns above.
export function selectRedactionTargets(lines) {
  const targets = new Set();
  for (const line of lines) {
    const words = line.words || [];
    const fullText = words.map((w) => w.text).join(' ');
    const lineHasOtpKeyword = OTP_KEYWORDS.test(fullText);

    // Collect character-range matches across the joined line text.
    const ranges = [];
    for (const re of [PHONE_RE, EMAIL_RE]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(fullText)) !== null) ranges.push([m.index, m.index + m[0].length]);
    }
    if (lineHasOtpKeyword) {
      OTP_GROUP_RE.lastIndex = 0;
      let m;
      while ((m = OTP_GROUP_RE.exec(fullText)) !== null) ranges.push([m.index, m.index + m[0].length]);
    }
    if (ranges.length === 0) continue;

    // Map char ranges back to word indices via cumulative offsets.
    let offset = 0;
    for (let i = 0; i < words.length; i++) {
      const wStart = offset;
      const wEnd = offset + words[i].text.length;
      for (const [rs, re2] of ranges) {
        if (wStart < re2 && rs < wEnd) {
          targets.add(`${line.index}:${i}`);
          break;
        }
      }
      offset = wEnd + 1; // +1 for the join space
    }
  }
  return targets; // set of "lineIndex:wordIndex"
}

// --- guarded OCR + blanking (only runs when cfg.backstopEnabled) ---

async function loadImageLibs() {
  const [tesseract, pngjs] = await Promise.all([
    import('tesseract.js').then((m) => m.default || m).catch(() => null),
    import('pngjs').then((m) => m).catch(() => null),
  ]);
  if (!tesseract || !pngjs) return null;
  return { tesseract, PNG: pngjs.PNG };
}

function dataUrlToBuffer(url) {
  const comma = url.indexOf(',');
  return Buffer.from(url.slice(comma + 1), 'base64');
}
function bufferToPngDataUrl(buf) {
  return `data:image/png;base64,${buf.toString('base64')}`;
}

function blankBoxes(png, boxes) {
  const { width, height, data } = png;
  for (const b of boxes) {
    const x0 = Math.max(0, Math.floor(b.x0));
    const y0 = Math.max(0, Math.floor(b.y0));
    const x1 = Math.min(width, Math.ceil(b.x1));
    const y1 = Math.min(height, Math.ceil(b.y1));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const idx = (y * width + x) * 4;
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 255;
      }
    }
  }
}

// Redact a single PNG data URL. Returns { url, redacted, boxes } or throws on
// OCR failure so the caller can warn-not-block.
async function redactOne(dataUrl, worker) {
  const buf = dataUrlToBuffer(dataUrl);
  const { PNG } = await import('pngjs');
  const png = PNG.sync.read(buf);
  const { data: out } = await worker.recognize(png);
  // Build lines with word bboxes from tesseract output.
  const lines = (out.lines || []).map((ln, li) => ({
    index: li,
    words: (ln.words || []).map((w) => ({ text: w.text, bbox: w.bbox })),
  }));
  const targets = selectRedactionTargets(lines);
  const boxes = [];
  for (const key of targets) {
    const [li, wi] = key.split(':').map(Number);
    const w = lines[li]?.words?.[wi];
    if (w?.bbox) boxes.push(w.bbox);
  }
  if (boxes.length > 0) {
    blankBoxes(png, boxes);
    const outBuf = PNG.sync.write(png);
    return { url: bufferToPngDataUrl(outBuf), redacted: boxes.length, boxes };
  }
  return { url: dataUrl, redacted: 0, boxes: [] };
}

// Main entry. cfg.backstopEnabled=false → passthrough (skipped). Enabled but
// libs missing / OCR error → { unavailable:true, reason } for warn-not-block.
export async function redactImages(dataUrls, cfg, deadlineMs = Infinity) {
  if (!cfg.backstopEnabled) {
    return { images: dataUrls, skipped: true, unavailable: false, note: 'backstop disabled (Layer-1 client boxing only)' };
  }
  const libs = await loadImageLibs();
  if (!libs) {
    return { images: dataUrls, skipped: false, unavailable: true, reason: 'redaction libs not installed' };
  }
  let worker = null;
  try {
    worker = await libs.tesseract.createWorker('eng');
    const out = [];
    let totalRedacted = 0;
    for (const url of dataUrls) {
      if (Date.now() >= deadlineMs) {
        return { images: dataUrls, skipped: false, unavailable: true, reason: 'redaction timed out' };
      }
      const r = await redactOne(url, worker);
      out.push(r.url);
      totalRedacted += r.redacted;
    }
    return { images: out, skipped: false, unavailable: false, redacted: totalRedacted };
  } catch (e) {
    return { images: dataUrls, skipped: false, unavailable: true, reason: String(e?.message || e) };
  } finally {
    if (worker?.terminate) await worker.terminate().catch(() => {});
  }
}
