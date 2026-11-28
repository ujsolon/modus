// modus v1.0 frontend — F1 screenshot scam check (SPEC.md §2).
// Framework-free vanilla TS. One screen at a time; state in a module object.

import './styles.css';
import { processImage, burnBoxes, fitToBudget, type Box } from './preprocess';
import { wireRedact } from './redaction';
import {
  checkImages,
  explainImages,
  classifyMessage,
  sendFeedback,
  ApiRequestError,
  type CheckResponse,
  type ExplainResponse,
  type RemedyResponse,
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
  sub: 'report' | 'privacy' | 'help' | 'viewer' | null;
  items: ImageItem[];
  consent: boolean;
  result: CheckResponse | null;
  explain: ExplainResponse | null;
  explainLoading: boolean;
  explainError: string | null;
  explainOpen: boolean;
  guidanceOpen: boolean;
  remedy: RemedyResponse | null;
  remedyLoading: boolean;
  remedyError: string | null;
  galleryOpen: boolean;
  viewerIndex: number;
  error: { message: string; code?: string; ackable?: boolean } | null;
  submitted: string[]; // data URLs sent (for Tier-2 re-send)
  feedbackSent: boolean;
  userSaysScam: boolean | null;
  checkGeneration: number;
}

const state: State = {
  screen: 'add',
  sub: null,
  items: [],
  consent: localStorage.getItem(CONSENT_KEY) === '1',
  result: null,
  explain: null,
  explainLoading: false,
  explainError: null,
  explainOpen: false,
  guidanceOpen: false,
  remedy: null,
  remedyLoading: false,
  remedyError: null,
  galleryOpen: true,
  viewerIndex: 0,
  error: null,
  submitted: [],
  feedbackSent: false,
  userSaysScam: null,
  checkGeneration: 0,
};

const app = document.getElementById('app')!;
const uid = () => Math.random().toString(36).slice(2, 9);

function setScreen(s: Screen) {
  state.screen = s;
  state.sub = null;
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
  setScreen('add');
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
  setScreen('add');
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
  state.remedy = null;
  state.remedyError = null;
  state.remedyLoading = false;
  state.feedbackSent = false;
  state.userSaysScam = null;
  const gen = ++state.checkGeneration;
  setScreen('processing');

  // burn boxes → export within budget
  const burned = state.items.map((it) => burnBoxes(it.canvas, it.boxes));
  let dataUrls: string[];
  try {
    dataUrls = fitToBudget(burned);
  } catch (e) {
    if (gen !== state.checkGeneration) return;
    state.screen = 'redact';
    setError(e instanceof Error ? e.message : 'Could not compress the screenshots enough to upload.');
    render();
    return;
  }
  state.submitted = dataUrls;

  const slowTimer = setTimeout(() => {
    const slow = document.getElementById('proc-slow');
    if (slow) slow.textContent = 'Taking a little longer than usual…';
  }, 8000);

  try {
    const result = await checkImages(dataUrls, { provider_transmission: true }, { redactionAck });
    if (gen !== state.checkGeneration) {
      clearTimeout(slowTimer);
      return;
    }
    state.result = result;
    state.guidanceOpen = false;
    setScreen('result');
  } catch (e) {
    clearTimeout(slowTimer);
    if (gen !== state.checkGeneration) return;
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

async function runRemedy() {
  const verdict = state.result?.verdict;
  if ((verdict !== 'scam' && verdict !== 'not_scam') || state.submitted.length === 0) return;
  const gen = state.checkGeneration;
  state.remedyLoading = true;
  state.remedyError = null;
  render();
  app.querySelector<HTMLElement>('#guidance-btn')?.focus();
  try {
    const remedy = await classifyMessage(state.submitted, verdict);
    if (gen !== state.checkGeneration) return;
    state.remedy = remedy;
  } catch (e) {
    if (gen !== state.checkGeneration) return;
    state.remedyError = e instanceof Error ? e.message : 'Scam-type lookup unavailable right now.';
  } finally {
    if (gen === state.checkGeneration) {
      state.remedyLoading = false;
      render();
      app.querySelector<HTMLElement>('#guidance-btn')?.focus();
    }
  }
}

function resetAll() {
  state.items = [];
  state.result = null;
  state.explain = null;
  state.explainError = null;
  state.explainOpen = false;
  state.guidanceOpen = false;
  state.remedy = null;
  state.remedyError = null;
  state.remedyLoading = false;
  state.submitted = [];
  state.feedbackSent = false;
  state.userSaysScam = null;
  clearError();
  setScreen('add');
}

// ---- renderers ----
function header(): string {
  return `<div class="hdr"><button class="logo" id="home-btn" aria-label="Back to start">mo<span>dus</span></button><button class="tag" id="help-btn" aria-label="How to use modus">is this a scam?</button></div>`;
}

function errorBanner(): string {
  if (!state.error || state.error.code === 'consent_required') return '';
  return `<div class="error-banner" role="alert">${escapeHtml(state.error.message)}</div>`;
}

function consentBlock(): string {
  const needsConsent = state.error?.code === 'consent_required';
  return `<label class="consent${needsConsent ? ' attention' : ''}" id="consent-block">
      <div class="consent-text">
      <p>
      <input type="checkbox" id="consent" ${state.consent ? 'checked' : ''} />
      I have read and agree to the <button type="button" class="link-btn" id="privacy-link">Modus Privacy Policy</button></p>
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
        <canvas data-canvas="${it.id}" aria-label="Screenshot ${i + 1}"></canvas>
      </div>`,
    )
    .join('');

  const empty =
    state.items.length === 0
      ? `<div class="drop" id="drop" data-autofocus tabindex="-1"><strong>Add a screenshot</strong>Tap below, paste, or drop an image of the conversation.</div>`
      : '';

  app.innerHTML = `${header()}
    <div class="body">
      ${errorBanner()}
      ${consentBlock()}
      ${empty}
      <div class="photos" id="photos" data-mode="add">${cards}</div>
    </div>
    <div class="actions">
      <button class="btn ghost" id="back-add-btn">Back</button>
      <button class="btn ghost" id="add-btn">+ Add</button>
      <button class="btn primary" id="submit-btn" ${state.items.length === 0 ? 'disabled' : ''}>Proceed</button>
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
  app.querySelector('#back-add-btn')!.addEventListener('click', () => {
    if (state.items.length === 0 && !state.result) return;
    resetAll();
  });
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
  const consentEl = app.querySelector<HTMLInputElement>('#consent');
  if (consentEl) {
    consentEl.addEventListener('change', () => {
      state.consent = consentEl.checked;
      if (state.consent) {
        localStorage.setItem(CONSENT_KEY, '1');
        if (state.error?.code === 'consent_required') {
          clearError();
          render();
        }
      } else {
        localStorage.removeItem(CONSENT_KEY);
      }
    });
  }
  const privacyLink = app.querySelector('#privacy-link');
  if (privacyLink) privacyLink.addEventListener('click', showPrivacy);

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
          <button class="chip danger" data-act="clear">Clear</button>
        </div>
        <canvas data-canvas="${it.id}" aria-label="Screenshot ${i + 1} — drag to redact; use two fingers to scroll"></canvas>
      </div>`,
    )
    .join('');

  const ackBar = state.error?.ackable
    ? `<div class="actions" style="position:static;border:0;padding-top:0"><button class="btn primary" id="ack-btn">Submit anyway</button></div>`
    : '';

  app.innerHTML = `${header()}
    <div class="body">
      ${errorBanner()}
      <div class="direction" data-autofocus tabindex="-1">Drag to redact; use two fingers on an image to scroll.</div>
      <div class="photos" data-mode="redact">${cards}</div>
      ${ackBar}
    </div>
    <div class="actions">
      <button class="btn ghost" id="back-btn">Back</button>
      <button class="btn ghost" id="undo-btn" disabled>Undo</button>
      <button class="btn primary" id="send-btn">Submit</button>
    </div>`;

  const undoBtn = app.querySelector<HTMLButtonElement>('#undo-btn')!;
  const syncUndo = () => {
    undoBtn.disabled = !state.items.some((it) => it.boxes.length > 0);
  };

  // paint + wire drag-to-redact per canvas
  for (const it of state.items) {
    const c = app.querySelector<HTMLCanvasElement>(`[data-canvas="${it.id}"]`)!;
    c.width = it.canvas.width;
    c.height = it.canvas.height;
    paintItem(c, it);
    wireRedact(c, () => it.boxes, (live) => {
      paintItem(c, it, live);
      syncUndo();
    });
  }

  app.querySelector('#back-btn')!.addEventListener('click', () => {
    clearError();
    setScreen('add');
  });
  undoBtn.addEventListener('click', () => {
    const item = [...state.items].reverse().find((it) => it.boxes.length > 0);
    if (!item) return;
    item.boxes.pop();
    const card = app.querySelector<HTMLElement>(`.photo-card[data-id="${item.id}"]`)!;
    const c = card.querySelector<HTMLCanvasElement>('canvas')!;
    paintItem(c, item);
    syncUndo();
  });
  app.querySelector('#send-btn')!.addEventListener('click', () => submitCheck(false));
  const ack = app.querySelector('#ack-btn');
  if (ack) ack.addEventListener('click', () => submitCheck(true));

  app.querySelectorAll<HTMLElement>('.photo-card').forEach((card) => {
    const id = card.dataset.id!;
    const item = state.items.find((x) => x.id === id)!;
    card.querySelector('[data-act="clear"]')!.addEventListener('click', () => {
      item.boxes = [];
      const c = card.querySelector<HTMLCanvasElement>('canvas')!;
      paintItem(c, item);
      syncUndo();
    });
  });
  syncUndo();
}

function renderProcessing() {
  app.innerHTML = `${header()}
    <div class="proc">
      <div class="spin"></div>
      <div>Analyzing your screenshot${state.items.length > 1 ? 's' : ''}…</div>
      <div class="slow" id="proc-slow" aria-live="polite"></div>
    </div>
    <div class="actions">
      <button class="btn ghost" id="cancel-btn" aria-label="Return to editing (analysis continues)">Edit redactions</button>
    </div>`;
  app.querySelector('#cancel-btn')!.addEventListener('click', () => {
    state.checkGeneration++;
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
  if (r.verdict === 'invalid') return '<span lang="fil">Hindi sigurado</span> — kailangan ng karagdagang konteksto.';
  if (r.evidence_state === 'high') return '<span lang="fil">Sigurado.</span>';
  if (r.evidence_state === 'moderate') return '<span lang="fil">Siguro.</span>';
  return '<span lang="fil">Hindi sigurado.</span>';
}
function evidenceLevel(r: CheckResponse): string {
  if (r.verdict === 'invalid') return 'low';
  if (r.evidence_state === 'high') return 'high';
  if (r.evidence_state === 'moderate') return 'moderate';
  return 'low';
}
function verdictLabel(r: CheckResponse): string {
  return r.verdict === 'scam' ? 'SCAM' : r.verdict === 'not_scam' ? 'NOT SCAM' : 'INVALID';
}

function beliefFeedbackBlock(): string {
  if (state.userSaysScam !== null) {
    const answer = state.userSaysScam ? 'you think this is a scam' : 'you agree it is not a scam';
    return `<div class="card"><h3>Do you think this is a scam?</h3>
      <div class="feedback-thanks" id="feedback-thanks" tabindex="-1" role="status">Thanks — noted: ${answer}. This helps us catch mistakes.</div>
    </div>`;
  }
  return `<div class="card"><h3>Do you think this is a scam?</h3>
    <div class="feedback-choices">
      <button class="feedback-choice yes" id="says-scam-yes"><span class="fc-mark" aria-hidden="true">✓</span> Yes</button>
      <button class="feedback-choice no" id="says-scam-no"><span class="fc-mark" aria-hidden="true">✕</span> No</button>
    </div>
    <div class="hint">Your answer is logged without your images, and helps us catch mistakes.</div>
  </div>`;
}

function guidanceBody(r: CheckResponse): string {
  const isScam = r.verdict === 'scam';
  if (state.remedyLoading) {
    const loadingText = isScam ? 'Identifying the scam type…' : 'Identifying what this is…';
    return `<div class="card"><div class="remedy-loading" role="status"><span class="spin spin-sm"></span><span>${loadingText}</span></div></div>`;
  }
  if (state.remedy) {
    const m = state.remedy;
    const intro = m.label ? `${m.label} — ${isScam ? 'what to do' : 'what this is'}` : 'What to do now';
    return `<div class="card">
      <div class="remedy-intro">${escapeHtml(intro)}</div>
      ${m.note ? `<div class="hint remedy-note">${escapeHtml(m.note)}</div>` : ''}
      ${m.mock ? '<div class="hint remedy-note">Mock classification — canned answer, no provider call.</div>' : ''}
      <ol class="steps">${m.next_steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>
    </div>`;
  }
  const steps = `<ol class="steps">${r.next_steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>`;
  if (state.remedyError) {
    return `<div class="card"><div class="limit">${escapeHtml(state.remedyError)}</div>${steps}<button class="remedy-retry" id="remedy-retry">Try again</button></div>`;
  }
  return `<div class="card">${steps}</div>`;
}

function renderResult() {
  const r = state.result!;
  const vm = verdictMeta(r.verdict);
  const isScam = r.verdict === 'scam';

  const explainBlock = !isScam
    ? (r.verdict === 'not_scam' ? beliefFeedbackBlock() : '')
    : `<div class="accordion ${state.explainOpen ? 'open' : ''}" id="explain-acc">
        <button class="accordion-header" id="why-btn" aria-expanded="${state.explainOpen}" aria-controls="explain-body">
          <span>Why is this a scam?</span>
          <span class="accordion-caret"></span>
        </button>
        ${state.explainOpen
          ? `<div class="accordion-body" id="explain-body">${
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

  const guidanceBlock = r.verdict === 'invalid'
    ? `<div class="card"><h3>What to do now</h3><ol class="steps">${r.next_steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol></div>`
    : `<div class="accordion ${state.guidanceOpen ? 'open' : ''}" id="guidance-acc">
        <button class="accordion-header" id="guidance-btn" aria-expanded="${state.guidanceOpen}" aria-controls="guidance-body">
          <span>${isScam ? 'What to do now' : 'What is this then'}</span>
          <span class="accordion-caret"></span>
        </button>
        ${state.guidanceOpen
          ? `<div class="accordion-body" id="guidance-body">${guidanceBody(r)}</div>`
          : ''}
      </div>`;

  app.innerHTML = `${header()}
    <div class="body">
      <div class="verdict ${vm.cls}" data-autofocus tabindex="-1">
        <div class="v">${verdictLabel(r)}</div>
        <div class="ev" data-evidence="${evidenceLevel(r)}">${evidenceText(r)}</div>
      </div>
      ${r.limitation ? `<div class="card"><div class="limit">${escapeHtml(r.limitation)}</div></div>` : ''}
      ${guidanceBlock}
      ${explainBlock}
      ${state.submitted.length > 0
        ? `<div class="accordion ${state.galleryOpen ? 'open' : ''}" id="gallery-acc">
            <button class="accordion-header" id="gallery-btn" aria-expanded="${state.galleryOpen}" aria-controls="gallery-body">
              <span>Submitted screenshots</span>
              <span class="accordion-caret"></span>
            </button>
            ${state.galleryOpen
              ? `<div class="accordion-body" id="gallery-body">
                  <div class="gallery-grid">
                    ${state.submitted
                      .map(
                        (src, i) =>
                          `<button class="gallery-thumb-btn" data-view="${i}" aria-label="View screenshot ${i + 1} full size"><img class="gallery-thumb" src="${src}" alt="" /></button>`,
                      )
                      .join('')}
                  </div>
                </div>`
              : ''}
          </div>`
        : ''}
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
              <button class="icon-action" id="like-btn" aria-label="Mark result helpful" ${state.feedbackSent ? 'disabled' : ''}>
                <svg viewBox="0 0 24 24" fill="${state.feedbackSent ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 1 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
                </svg>
                <span>${state.feedbackSent ? 'Thanks' : 'Helpful?'}</span>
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
      app.querySelector<HTMLElement>('#why-btn')?.focus();
    } else if (!state.explainLoading) {
      runExplain();
    }
  });
  const guidance = app.querySelector('#guidance-btn');
  if (guidance) guidance.addEventListener('click', () => {
    state.guidanceOpen = !state.guidanceOpen;
    if (state.guidanceOpen && !state.remedy && !state.remedyLoading && !state.remedyError) {
      runRemedy();
      return;
    }
    render();
    app.querySelector<HTMLElement>('#guidance-btn')?.focus();
  });
  const remedyRetry = app.querySelector('#remedy-retry');
  if (remedyRetry) remedyRetry.addEventListener('click', () => runRemedy());
  const answerBelief = (saysScam: boolean) => {
    if (state.userSaysScam !== null || !state.result) return;
    state.userSaysScam = saysScam;
    sendFeedback(state.result.request_id, null, state.result.verdict, saysScam);
    render();
    app.querySelector<HTMLElement>('#feedback-thanks')?.focus();
  };
  const saysYes = app.querySelector('#says-scam-yes');
  if (saysYes) saysYes.addEventListener('click', () => answerBelief(true));
  const saysNo = app.querySelector('#says-scam-no');
  if (saysNo) saysNo.addEventListener('click', () => answerBelief(false));
  const gallery = app.querySelector('#gallery-btn');
  if (gallery) gallery.addEventListener('click', () => {
    state.galleryOpen = !state.galleryOpen;
    render();
    app.querySelector<HTMLElement>('#gallery-btn')?.focus();
  });
  app.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => openViewer(Number(btn.dataset.view)));
  });
  const share = app.querySelector('#share-btn');
  if (share) share.addEventListener('click', () => shareResult(r));
  const report = app.querySelector('#report-btn');
  if (report) report.addEventListener('click', showReport);
  const privacy = app.querySelector('#privacy-btn');
  if (privacy) privacy.addEventListener('click', showPrivacy);
  const like = app.querySelector('#like-btn');
  if (like) like.addEventListener('click', () => {
    if (state.feedbackSent) return;
    state.feedbackSent = true;
    sendFeedback(r.request_id, true, r.verdict);
    render();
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

function openViewer(index: number) {
  if (state.submitted.length === 0) return;
  state.viewerIndex = Math.max(0, Math.min(index, state.submitted.length - 1));
  state.sub = 'viewer';
  render();
  requestAnimationFrame(() => app.querySelector<HTMLElement>('#viewer-back')?.focus());
}

function renderViewer() {
  const n = state.submitted.length;
  const i = Math.max(0, Math.min(state.viewerIndex, n - 1));
  app.innerHTML = `${header()}
    <div class="body">
      <div class="viewer-nav">
        <button class="chip" id="viewer-prev" ${i === 0 ? 'disabled' : ''} aria-label="Previous screenshot">← Prev</button>
        <span class="viewer-count">Screenshot ${i + 1} of ${n}</span>
        <button class="chip" id="viewer-next" ${i === n - 1 ? 'disabled' : ''} aria-label="Next screenshot">Next →</button>
      </div>
      <img class="viewer-img" src="${state.submitted[i]}" alt="Submitted screenshot ${i + 1}, full size" />
      <div class="hint">This is the redacted image that was analyzed.</div>
    </div>
    <div class="actions">
      <button class="btn ghost" id="viewer-back">Back</button>
      <button class="btn primary" id="viewer-edit">Edit redactions</button>
    </div>`;
  const go = (delta: number) => {
    state.viewerIndex = i + delta;
    render();
    requestAnimationFrame(() => {
      const same = app.querySelector<HTMLButtonElement>(delta < 0 ? '#viewer-prev' : '#viewer-next');
      const target = same && !same.disabled ? same : app.querySelector<HTMLElement>('#viewer-back');
      target?.focus();
    });
  };
  app.querySelector('#viewer-prev')!.addEventListener('click', () => go(-1));
  app.querySelector('#viewer-next')!.addEventListener('click', () => go(1));
  app.querySelector('#viewer-back')!.addEventListener('click', () => {
    state.sub = null;
    render();
    requestAnimationFrame(() => {
      const g = app.querySelector<HTMLElement>('#gallery-btn');
      g?.focus();
      g?.scrollIntoView({ block: 'nearest' });
    });
  });
  app.querySelector('#viewer-edit')!.addEventListener('click', () => {
    clearError();
    setScreen('redact');
  });
}

function showReport() {
  state.sub = 'report';
  render();
  requestAnimationFrame(() => app.querySelector<HTMLElement>('#back-res')?.focus());
}

function renderReport() {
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
  app.querySelector('#back-res')!.addEventListener('click', () => {
    state.sub = null;
    render();
    requestAnimationFrame(() => app.querySelector<HTMLElement>('[data-autofocus]')?.focus());
  });
}

function showPrivacy() {
  state.sub = 'privacy';
  render();
  requestAnimationFrame(() => app.querySelector<HTMLElement>('#back-res')?.focus());
}

function renderHelp() {
  app.innerHTML = `${header()}
    <div class="body">
      <h1 class="privacy-title">How to use modus</h1>
      <p class="lede"><strong>modus</strong> checks if a message conversation is a scam. Here's how it works in 3 steps.</p>

      <h2>1. Add screenshots</h2>
      <ul>
        <li>Take a screenshot of the suspicious conversation on your phone or computer.</li>
        <li>Tap <strong>+ Add</strong> or drop the image onto the upload area.</li>
        <li>Include the sender's name or phone number at the top, and as much of the thread as you can.</li>
        <li>You can add up to 5 screenshots. Arrange them in conversation order — 1 is the earliest.</li>
      </ul>

      <h2>2. Redact sensitive info</h2>
      <ul>
        <li>On the next screen, drag on the image to black out anything private — names, phone numbers, bank account numbers, balances.</li>
        <li>We may also auto-blank phone numbers and OTP codes on our server as a backstop, if enabled.</li>
        <li>The redacted image is what gets analyzed — not the original.</li>
      </ul>

      <h2>3. Get your verdict</h2>
      <ul>
        <li>Tap <strong>Submit</strong>. In a few seconds you'll see <strong>Scam</strong>, <strong>Not Scam</strong>, or <strong>Invalid</strong>.</li>
        <li>Tap <strong>Why is this a scam?</strong> to see the red flags the AI spotted.</li>
        <li>Tap <strong>What to do now</strong> — modus identifies the scam type and shows the matching next steps: who to report to, what to block.</li>
        <li>On a Not Scam result, tap <strong>What is this then</strong> to see what the message likely is, and answer <strong>Do you think this is a scam?</strong> if you disagree — it helps us catch mistakes.</li>
      </ul>

      <h2>Tips</h2>
      <ul>
        <li>The more context you include, the better the verdict. A single "Hi" message is hard to judge.</li>
        <li>modus is a second opinion, not a guarantee. When in doubt, don't click links, don't send money, and ask someone you trust.</li>
      </ul>
    </div>
    <div class="actions"><button class="btn ghost" id="back-res">Back</button></div>`;
  app.querySelector('#back-res')!.addEventListener('click', () => {
    state.sub = null;
    render();
    requestAnimationFrame(() => app.querySelector<HTMLElement>('[data-autofocus]')?.focus());
  });
}

function renderPrivacy() {
  app.innerHTML = `${header()}
    <div class="body">
      <h1 class="privacy-title">Privacy Notice</h1>
      <p class="lede"><strong>modus</strong> screens message screenshots for scam indicators. This notice explains what happens to your data, in plain terms.</p>

      <h2>What you send</h2>
      <ul>
        <li>Only the screenshot(s) you choose to submit (1–5 images).</li>
        <li>We do not ask for accounts, names, phone numbers, or contact lists.</li>
      </ul>

      <h2>Redaction before analysis</h2>
      <ul>
        <li>Draw black boxes over sensitive parts (names, numbers, balances) before submitting — these are burnt into the image pixels.</li>
        <li><strong>Client-side redaction is the only redaction layer in v1.</strong> No server-side OCR backstop is enabled.</li>
        <li>You are responsible for covering sensitive fields. modus cannot guarantee that all personal information has been removed.</li>
      </ul>

      <h2>Who sees your images</h2>
      <ul>
        <li>Your (redacted) images are sent to our AI screening provider (OpenRouter, model <code>perplexity/pplx-decider-v1.3:free</code>) to produce the Scam / Not Scam / Invalid verdict. Sending images to this provider is processing under the Data Privacy Act of 2012 (RA 10173), which is why we ask for your explicit consent first.</li>
        <li>The current "Why is this a scam?" panel uses static guidance and does not send your images to a second model.</li>
        <li>Tapping <strong>What to do now</strong> on a Scam result, or <strong>What is this then</strong> on a Not Scam result, sends the same redacted screenshots to the same provider once more, to classify the message and pick the matching guidance. The answer is kept for that check only — reopening the panel does not send again.</li>
      </ul>

      <h2>What we keep</h2>
      <ul>
        <li><strong>We do not store your images</strong> in v1. They are processed in memory and discarded after the verdict is returned.</li>
        <li>We keep a small request log: verdict label, probabilities, timestamp, latency, and cost — <strong>no image bytes, no message content</strong>. This is for accuracy monitoring and cost accounting only.</li>
        <li>Feedback taps are logged with the verdict, never with your images.</li>
      </ul>

      <h2>Your choices</h2>
      <ul>
        <li>Consent is optional — without it, the check does not run.</li>
        <li>You can withdraw consent at any time by unchecking the consent box; it is remembered only in your own browser (localStorage).</li>
        <li>Redact as much as you like before submitting — the verdict works on whatever remains visible.</li>
      </ul>

      <h2>Contact</h2>
      <p>Questions about this notice: contact the modus maintainer via the project repository.</p>

      <p class="updated"><em>Last updated: 2026-11-28.</em></p>
    </div>
    <div class="actions"><button class="btn ghost" id="back-res">Back to result</button></div>`;
  app.querySelector('#back-res')!.addEventListener('click', () => {
    state.sub = null;
    render();
    requestAnimationFrame(() => app.querySelector<HTMLElement>('[data-autofocus]')?.focus());
  });
}

function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

function render() {
  if (state.sub === 'report') { renderReport(); wireHome(); return; }
  if (state.sub === 'privacy') { renderPrivacy(); wireHome(); return; }
  if (state.sub === 'help') { renderHelp(); wireHome(); return; }
  if (state.sub === 'viewer') { renderViewer(); wireHome(); return; }
  if (state.screen === 'add') renderAdd();
  else if (state.screen === 'redact') renderRedact();
  else if (state.screen === 'processing') renderProcessing();
  else renderResult();
  wireHome();
}

function wireHome() {
  const home = app.querySelector('#home-btn');
  if (home) home.addEventListener('click', () => {
    if (state.screen === 'add' && state.items.length === 0 && !state.result) return;
    resetAll();
  });
  const help = app.querySelector('#help-btn');
  if (help) help.addEventListener('click', () => {
    state.sub = 'help';
    render();
    requestAnimationFrame(() => app.querySelector<HTMLElement>('#back-res')?.focus());
  });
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

setScreen('add');
