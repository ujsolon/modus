// modus v1.0 frontend — F1 screenshot scam check (SPEC.md §2).
// Framework-free vanilla TS. One screen at a time; state in a module object.

import './styles.css';
import { processImage, burnBoxes, fitToBudget, type Box } from './preprocess';
import {
  checkImages,
  explainImages,
  sendFeedback,
  ApiRequestError,
  type CheckResponse,
  type ExplainResponse,
} from './api';

const MAX_IMAGES = 5;
const CONSENT_KEY = 'modus.consent.v1';

interface ImageItem {
  id: string;
  name: string;
  canvas: HTMLCanvasElement; // processed (clamped), intrinsic size
  boxes: Box[]; // redaction boxes, intrinsic coords
}

type Screen = 'add' | 'redact' | 'processing' | 'result';

interface State {
  screen: Screen;
  items: ImageItem[];
  consent: boolean;
  result: CheckResponse | null;
  explain: ExplainResponse | null;
  explainLoading: boolean;
  explainError: string | null;
  explainOpen: boolean;
  guidanceOpen: boolean;
  error: { message: string; code?: string; ackable?: boolean } | null;
  submitted: string[]; // data URLs sent (for Tier-2 re-send)
  feedbackSent: boolean;
}

const state: State = {
  screen: 'add',
  items: [],
  consent: localStorage.getItem(CONSENT_KEY) === '1',
  result: null,
  explain: null,
  explainLoading: false,
  explainError: null,
  explainOpen: false,
  guidanceOpen: false,
  error: null,
  submitted: [],
  feedbackSent: false,
};

const app = document.getElementById('app')!;
const uid = () => Math.random().toString(36).slice(2, 9);

function setScreen(s: Screen) {
  state.screen = s;
  render();
  // Land each screen at its guidance, not at a stale scroll/focus position.
  requestAnimationFrame(() => {
    const target = app.querySelector<HTMLElement>('[data-autofocus]');
    const body = app.querySelector<HTMLElement>('.body');
    if (target) {
      target.focus({ preventScroll: true });
      if (body) body.scrollTop = 0;
      target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } else if (body) {
      body.scrollTop = 0;
    }
  });
}
function setError(message: string, code?: string, ackable = false) {
  state.error = { message, code, ackable };
  render();
}
function clearError() {
  state.error = null;
}

// ---- image ingestion ----
async function addFiles(fileList: FileList | File[] | null) {
  if (!fileList) return;
  const files = Array.from(fileList).filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|heic)$/i.test(f.name));
  if (files.length === 0) {
    setError('That file is not an image. Send a screenshot (PNG/JPEG).');
    return;
  }
  clearError();
  for (const f of files) {
    if (state.items.length >= MAX_IMAGES) {
      setError(`You can add up to ${MAX_IMAGES} screenshots per check.`);
      break;
    }
    try {
      const { canvas } = await processImage(f);
      state.items.push({ id: uid(), name: f.name, canvas, boxes: [] });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not process that image.');
    }
  }
  render();
}

function moveItem(id: string, dir: -1 | 1) {
  const i = state.items.findIndex((x) => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= state.items.length) return;
  const [it] = state.items.splice(i, 1);
  state.items.splice(j, 0, it);
  render();
}
function removeItem(id: string) {
  state.items = state.items.filter((x) => x.id !== id);
  render();
}

// ---- canvas painting (image + redaction boxes) ----
function paintItem(canvas: HTMLCanvasElement, item: ImageItem, live?: Box | null) {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(item.canvas, 0, 0);
  ctx.fillStyle = 'rgba(0,0,0,0.92)';
  for (const b of item.boxes) ctx.fillRect(b.x, b.y, b.w, b.h);
  if (live) {
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(live.x, live.y, live.w, live.h);
    ctx.strokeStyle = '#4c8dff';
    ctx.lineWidth = Math.max(2, canvas.width / 400);
    ctx.strokeRect(live.x, live.y, live.w, live.h);
  }
}

// ---- submit flow ----
async function submitCheck(redactionAck = false) {
  if (state.items.length === 0) return;
  if (!state.consent) {
    setError('Please accept the analysis consent to continue.');
    return;
  }
  localStorage.setItem(CONSENT_KEY, '1');
  clearError();
  state.explain = null;
  state.explainError = null;
  state.explainOpen = false;
  state.guidanceOpen = false;
  state.feedbackSent = false;
  setScreen('processing');

  // burn boxes → export within budget
  const burned = state.items.map((it) => burnBoxes(it.canvas, it.boxes));
  const dataUrls = fitToBudget(burned);
  state.submitted = dataUrls;

  const slowTimer = setTimeout(() => {
    const slow = document.getElementById('proc-slow');
    if (slow) slow.textContent = 'Taking a little longer than usual…';
  }, 8000);

  try {
    const result = await checkImages(dataUrls, { provider_transmission: true }, { redactionAck });
    state.result = result;
    state.guidanceOpen = result.verdict === 'scam';
    setScreen('result');
  } catch (e) {
    clearTimeout(slowTimer);
    if (e instanceof ApiRequestError && e.code === 'redaction_unavailable') {
      // warn-not-block: return to redact screen with an ack option
      state.screen = 'redact';
      setError(e.message, e.code, true);
      render();
      return;
    }
    state.screen = 'redact';
    setError(e instanceof Error ? e.message : 'Analysis failed. Please try again.');
    render();
    return;
  } finally {
    clearTimeout(slowTimer);
  }
}

async function runExplain() {
  if (!state.result || state.submitted.length === 0) return;
  state.explainLoading = true;
  state.explainError = null;
  render();
  try {
    state.explain = await explainImages(state.submitted, state.result.verdict);
    state.explainOpen = true;
  } catch (e) {
    state.explainError = e instanceof Error ? e.message : 'Explanation unavailable right now.';
  } finally {
    state.explainLoading = false;
    render();
  }
}

function resetAll() {
  state.items = [];
  state.result = null;
  state.explain = null;
  state.explainError = null;
  state.explainOpen = false;
  state.guidanceOpen = false;
  state.submitted = [];
  state.feedbackSent = false;
  clearError();
  setScreen('add');
}

// ---- renderers ----
function header(): string {
  return `<div class="hdr"><div class="logo">mo<span>dus</span></div><div class="tag">is this a scam?</div></div>`;
}

function errorBanner(): string {
  if (!state.error || state.error.code === 'consent_required') return '';
  return `<div class="error-banner">${escapeHtml(state.error.message)}</div>`;
}

function consentBlock(): string {
  const needsConsent = state.error?.code === 'consent_required';
  return `<label class="consent${needsConsent ? ' attention' : ''}" id="consent-block">
    <input type="checkbox" id="consent" ${state.consent ? 'checked' : ''} />
    <div class="consent-text">
      <p>Screenshots I add — after my redactions — are sent to OpenRouter (Jev model) for analysis and to our server to auto-blank numbers. modus does not store my images. <a href="/privacy.html" target="_blank" rel="noopener">Privacy</a></p>
      ${needsConsent ? `<span class="consent-error">${escapeHtml(state.error!.message)}</span>` : ''}
    </div>
  </label>`;
}

function renderAdd() {
  const cards = state.items
    .map(
      (it, i) => `<div class="photo-card" data-id="${it.id}">
        <div class="badge">${i + 1}</div>
        <div class="photo-tools">
          <button class="chip" data-act="left" ${i === 0 ? 'disabled' : ''} aria-label="Move earlier">←</button>
          <button class="chip" data-act="right" ${i === state.items.length - 1 ? 'disabled' : ''} aria-label="Move later">→</button>
          <button class="chip danger" data-act="del" aria-label="Remove">✕</button>
        </div>
        <canvas data-canvas="${it.id}"></canvas>
      </div>`,
    )
    .join('');

  const empty =
    state.items.length === 0
      ? `<div class="drop" id="drop"><strong>Add a screenshot</strong>Tap below, paste, or drop an image of the conversation.</div>`
      : '';

  app.innerHTML = `${header()}
    <div class="body">
      ${errorBanner()}
      ${empty}
      ${state.items.length > 0 ? '<div class="hint">Include the sender header (name/number) and as much of the thread as you can. Add screenshots in conversation order (1 = earliest).</div>' : ''}
      <div class="photos" id="photos">${cards}</div>
      ${consentBlock()}
    </div>
    <div class="actions">
      <button class="btn ghost" id="add-btn">+ Add</button>
      <button class="btn primary" id="submit-btn" ${state.items.length === 0 ? 'disabled' : ''}>Submit</button>
    </div>
    <input type="file" id="file-input" accept="image/*" multiple class="hidden" />
    <input type="file" id="cam-input" accept="image/*" capture="environment" class="hidden" />`;

  // paint canvases
  for (const it of state.items) {
    const c = app.querySelector<HTMLCanvasElement>(`[data-canvas="${it.id}"]`)!;
    c.width = it.canvas.width;
    c.height = it.canvas.height;
    paintItem(c, it);
  }

  const fileInput = app.querySelector<HTMLInputElement>('#file-input')!;
  const camInput = app.querySelector<HTMLInputElement>('#cam-input')!;
  app.querySelector('#add-btn')!.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    addFiles(fileInput.files);
    fileInput.value = '';
  });
  camInput.addEventListener('change', () => {
    addFiles(camInput.files);
    camInput.value = '';
  });
  app.querySelector('#submit-btn')!.addEventListener('click', () => {
    if (state.items.length === 0) return;
    if (!state.consent) {
      setError('Please accept the analysis consent to continue.', 'consent_required');
      app.querySelector<HTMLElement>('#consent-block')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      app.querySelector<HTMLInputElement>('#consent')?.focus({ preventScroll: true });
      return;
    }
    clearError();
    setScreen('redact');
  });
  const consentEl = app.querySelector<HTMLInputElement>('#consent')!;
  consentEl.addEventListener('change', () => {
    state.consent = consentEl.checked;
    if (state.consent) {
      localStorage.setItem(CONSENT_KEY, '1');
      if (state.error?.code === 'consent_required') {
        clearError();
        render();
      }
    }
  });

  // per-card tools
  app.querySelectorAll<HTMLElement>('.photo-card').forEach((card) => {
    const id = card.dataset.id!;
    card.querySelectorAll<HTMLButtonElement>('.chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.act;
        if (act === 'del') removeItem(id);
        else if (act === 'left') moveItem(id, -1);
        else if (act === 'right') moveItem(id, 1);
      });
    });
  });

  // drop zone
  const drop = app.querySelector('#drop');
  if (drop) drop.addEventListener('click', () => fileInput.click());
}

function renderRedact() {
  const cards = state.items
    .map(
      (it, i) => `<div class="photo-card" data-id="${it.id}">
        <div class="badge">${i + 1}</div>
        <div class="photo-tools">
          <button class="chip" data-act="undo">↶ Undo</button>
          <button class="chip danger" data-act="clear">Clear</button>
        </div>
        <canvas data-canvas="${it.id}"></canvas>
      </div>`,
    )
    .join('');

  const ackBar = state.error?.ackable
    ? `<div class="actions" style="position:static;border:0;padding-top:0"><button class="btn primary" id="ack-btn">Submit anyway</button></div>`
    : '';

  app.innerHTML = `${header()}
    <div class="body">
      ${errorBanner()}
      <div class="section-label" data-autofocus tabindex="-1">Black out anything sensitive</div>      <div class="hint">Drag on an image to cover names, numbers, or addresses. We also auto-blank phone numbers and codes on our server before analysis.</div>
      <div class="photos">${cards}</div>
      ${ackBar}
    </div>
    <div class="actions">
      <button class="btn ghost" id="back-btn">Back</button>
      <button class="btn primary" id="send-btn">Submit</button>
    </div>`;

  // paint + wire drag-to-redact per canvas
  for (const it of state.items) {
    const c = app.querySelector<HTMLCanvasElement>(`[data-canvas="${it.id}"]`)!;
    c.width = it.canvas.width;
    c.height = it.canvas.height;
    paintItem(c, it);
    wireRedact(c, it);
  }

  app.querySelector('#back-btn')!.addEventListener('click', () => {
    clearError();
    setScreen('add');
  });
  app.querySelector('#send-btn')!.addEventListener('click', () => submitCheck(false));
  const ack = app.querySelector('#ack-btn');
  if (ack) ack.addEventListener('click', () => submitCheck(true));

  app.querySelectorAll<HTMLElement>('.photo-card').forEach((card) => {
    const id = card.dataset.id!;
    const item = state.items.find((x) => x.id === id)!;
    card.querySelector('[data-act="undo"]')!.addEventListener('click', () => {
      item.boxes.pop();
      const c = card.querySelector<HTMLCanvasElement>('canvas')!;
      paintItem(c, item);
    });
    card.querySelector('[data-act="clear"]')!.addEventListener('click', () => {
      item.boxes = [];
      const c = card.querySelector<HTMLCanvasElement>('canvas')!;
      paintItem(c, item);
    });
  });
}

function wireRedact(canvas: HTMLCanvasElement, item: ImageItem) {
  let start: { x: number; y: number } | null = null;
  let live: Box | null = null;

  const toIntrinsic = (ev: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / rect.width;
    const sy = canvas.height / rect.height;
    return { x: (ev.clientX - rect.left) * sx, y: (ev.clientY - rect.top) * sy };
  };

  canvas.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    canvas.setPointerCapture(ev.pointerId);
    start = toIntrinsic(ev);
    live = { x: start.x, y: start.y, w: 0, h: 0 };
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!start || !live) return;
    const p = toIntrinsic(ev);
    live = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
    paintItem(canvas, item, live);
  });
  const commit = (ev: PointerEvent) => {
    if (!start || !live) return;
    if (live.w > 6 && live.h > 6) item.boxes.push({ ...live });
    start = null;
    live = null;
    paintItem(canvas, item);
    try {
      canvas.releasePointerCapture(ev.pointerId);
    } catch {
      /* ignore */
    }
  };
  canvas.addEventListener('pointerup', commit);
  canvas.addEventListener('pointercancel', commit);
}

function renderProcessing() {
  app.innerHTML = `${header()}
    <div class="proc">
      <div class="spin"></div>
      <div>Analyzing your screenshot${state.items.length > 1 ? 's' : ''}…</div>
      <div class="slow" id="proc-slow"></div>
      <button class="btn ghost" id="cancel-btn" style="max-width:200px">Cancel</button>
    </div>`;
  app.querySelector('#cancel-btn')!.addEventListener('click', () => {
    state.screen = 'redact';
    render();
  });
}

function verdictMeta(v: string): { label: string; cls: string } {
  if (v === 'scam') return { label: 'SCAM', cls: 'scam' };
  if (v === 'not_scam') return { label: 'NOT SCAM', cls: 'not_scam' };
  return { label: "CAN'T TELL YET", cls: 'invalid' };
}
function evidenceText(r: CheckResponse): string {
  if (r.verdict === 'invalid') return 'Limited evidence — more context would help.';
  if (r.evidence_state === 'high') return 'High confidence.';
  if (r.evidence_state === 'moderate') return 'Some uncertainty — more context would help.';
  return 'Limited evidence.';
}
function evidenceLevel(r: CheckResponse): string {
  if (r.verdict === 'invalid') return 'low';
  if (r.evidence_state === 'high') return 'high';
  if (r.evidence_state === 'moderate') return 'moderate';
  return 'low';
}

function renderResult() {
  const r = state.result!;
  const vm = verdictMeta(r.verdict);
  const isScam = r.verdict === 'scam';

  const explainBlock = !isScam
    ? ''
    : `<div class="accordion ${state.explainOpen ? 'open' : ''}" id="explain-acc">
        <button class="accordion-header" id="why-btn">
          <span>Why is this a scam?</span>
          <span class="accordion-caret"></span>
        </button>
        ${state.explainOpen
          ? `<div class="accordion-body">${
              state.explain
                ? `<div class="card">
                    ${state.explain.note ? `<div class="hint explain-note">${escapeHtml(state.explain.note)}</div>` : ''}
                    <ul class="flags">${state.explain.red_flags.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul>
                    ${state.explain.scam_type ? `<div class="hint">Type: ${escapeHtml(state.explain.scam_type)} · Platform: ${escapeHtml(state.explain.platform || 'unknown')}</div>` : ''}
                  </div>`
                : state.explainLoading
                  ? `<div class="card"><div class="hint">Loading…</div></div>`
                  : state.explainError
                    ? `<div class="card"><div class="limit">${escapeHtml(state.explainError)}</div></div>`
                    : `<div class="card"><div class="hint">Loading…</div></div>`
            }</div>`
          : ''}
      </div>`;

  const guidanceBlock = isScam
    ? `<div class="accordion ${state.guidanceOpen ? 'open' : ''}" id="guidance-acc">
        <button class="accordion-header" id="guidance-btn">
          <span>What to do now</span>
          <span class="accordion-caret"></span>
        </button>
        ${state.guidanceOpen
          ? `<div class="accordion-body"><div class="card"><ol class="steps">${r.next_steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol></div></div>`
          : ''}
      </div>`
    : `<div class="card"><h3>What to do now</h3><ol class="steps">${r.next_steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol></div>`;

  app.innerHTML = `${header()}
    <div class="body">
      <div class="verdict ${vm.cls}" data-autofocus tabindex="-1">
        <div class="v">${vm.label}</div>
        <div class="ev" data-evidence="${evidenceLevel(r)}">${evidenceText(r)}</div>
      </div>
      ${r.limitation ? `<div class="card"><div class="limit">${escapeHtml(r.limitation)}</div></div>` : ''}
      ${guidanceBlock}
      ${explainBlock}
      ${
        r.verdict === 'invalid'
          ? `<button class="btn primary" id="addmore-btn">Add more screenshots</button>`
          : `<div class="action-bar">
              <button class="icon-action" id="share-btn" aria-label="Share result">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
                  <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/>
                  <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
                </svg>
                <span>Share</span>
              </button>
              <button class="icon-action" id="report-btn" aria-label="Report to authorities">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M4 22V4a1 1 0 0 1 1-1h11l-2 4 2 4H5"/>
                  <path d="M4 22h12"/>
                </svg>
                <span>Report</span>
              </button>
              <button class="icon-action" id="privacy-btn" aria-label="Privacy information">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 2 4 6v6c0 5 3.5 9 8 10 4.5-1 8-5 8-10V6l-8-4z"/>
                  <path d="M9 12l2 2 4-4"/>
                </svg>
                <span>Privacy</span>
              </button>
            </div>
            <div class="feedback" id="fb">
              <span id="fb-info">Was this helpful?</span>
              <button class="icon-action icon-action--inline" data-fb="1" aria-label="Yes, helpful">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H7V10l5-8a2 2 0 0 1 2 2z"/>
                </svg>
              </button>
              <button class="icon-action icon-action--inline" data-fb="0" aria-label="No, not helpful">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H17v12l-5 8a2 2 0 0 1-2-2z"/>
                </svg>
              </button>
            </div>`
      }
      <div class="disclaim">${escapeHtml(r.disclaimer)}</div>
    </div>
    <div class="actions">
      <button class="btn primary" id="again-btn">Check another</button>
    </div>
    ${r.mock ? '<div class="mock-note">MOCK verdict — no billing</div>' : ''}`;

  app.querySelector('#again-btn')!.addEventListener('click', resetAll);
  const addMore = app.querySelector('#addmore-btn');
  if (addMore)
    addMore.addEventListener('click', () => {
      // keep existing items, go back to add screen
      state.result = null;
      clearError();
      setScreen('add');
    });
  const why = app.querySelector('#why-btn');
  if (why) why.addEventListener('click', () => {
    if (state.explain) {
      state.explainOpen = !state.explainOpen;
      render();
    } else if (!state.explainLoading) {
      runExplain();
    }
  });
  const guidance = app.querySelector('#guidance-btn');
  if (guidance) guidance.addEventListener('click', () => {
    state.guidanceOpen = !state.guidanceOpen;
    render();
  });
  const share = app.querySelector('#share-btn');
  if (share) share.addEventListener('click', () => shareResult(r));
  const report = app.querySelector('#report-btn');
  if (report) report.addEventListener('click', showReport);
  const privacy = app.querySelector('#privacy-btn');
  if (privacy) privacy.addEventListener('click', () => { location.href = '/privacy.html'; });

  app.querySelectorAll<HTMLButtonElement>('#fb button').forEach((b) => {
    b.addEventListener('click', () => {
      if (state.feedbackSent) return;
      state.feedbackSent = true;
      sendFeedback(r.request_id, b.dataset.fb === '1', r.verdict);
      const fb = app.querySelector('#fb');
      if (fb) fb.innerHTML = '<span>Thanks for the feedback.</span>';
    });
  });
}

async function shareResult(r: CheckResponse) {
  const vm = verdictMeta(r.verdict);
  const text = `modus verdict: ${vm.label}. ${r.next_steps[0] || ''} (AI may be wrong — verify before acting.)`;
  try {
    if (navigator.share) {
      await navigator.share({ title: 'modus scam check', text, url: location.origin });
    } else {
      await navigator.clipboard.writeText(`${text} ${location.origin}`);
      setError('Result copied to clipboard.');
      setTimeout(clearError, 2000);
    }
  } catch {
    /* user cancelled share */
  }
}

function showReport() {
  app.innerHTML = `${header()}
    <div class="body">
      <div class="section-label">Report to authorities</div>
      <div class="card"><ul class="report-list">
        <li><b>1326 — National Anti-Scam Hotline</b><small>DICT nationwide hotline (call 1326)</small></li>
        <li><b>PNP Anti-Cybercrime Group</b><small>pcg.pnp.gov.ph</small></li>
        <li><b>NBI Cybercrime Division</b><small>nbi.gov.ph</small></li>
      </ul></div>
      <div class="hint">Reporting helps protect others. Keep the original screenshots as evidence.</div>
    </div>
    <div class="actions"><button class="btn ghost" id="back-res">Back to result</button></div>`;
  app.querySelector('#back-res')!.addEventListener('click', () => render());
}

function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

function render() {
  if (state.screen === 'add') renderAdd();
  else if (state.screen === 'redact') renderRedact();
  else if (state.screen === 'processing') renderProcessing();
  else renderResult();
}

// ---- global paste + drag/drop (add screen) ----
window.addEventListener('paste', (e) => {
  if (state.screen !== 'add') return;
  const files = Array.from(e.clipboardData?.files || []);
  if (files.length) addFiles(files);
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  if (state.screen !== 'add' && state.screen !== 'redact') return;
  if (e.dataTransfer?.files?.length) {
    if (state.screen === 'redact') setScreen('add');
    addFiles(e.dataTransfer.files);
  }
});

// ---- PWA: register service worker ----
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* non-fatal */
    });
  });
}

render();
