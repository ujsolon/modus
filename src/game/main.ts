// Local-only "Spot the Scam" demo entry. Separate from F1 on purpose:
// game.html → this module, with no imports from main.ts and no analytics.

import '../styles.css';
import './game.css';
import {
  isCorrect,
  nameKey,
  normalizeName,
  pickRound,
  scoreRound,
  validateManifest,
  type AnswerRecord,
  type GameItem,
  type GameManifest,
  type GroundTruth,
} from './logic';
import { answerLabel, escapeHtml, focusScreen, header, verdictWord } from './ui';

const MANIFEST_URL = '/data/answers.json';
const NAME_KEY = 'modus.game.name';
const HISTORY_KEY = 'modus.game.history.v1';
const ROUND_SIZE = 5;

type Screen = 'loading' | 'welcome' | 'item' | 'feedback' | 'score' | 'error';

interface BestEntry {
  correct: number;
  total: number;
  at: number;
}

interface History {
  lastRound: string[];
  best: Record<string, BestEntry>;
}

interface ViewerState {
  index: number;
  from: number;
}

interface State {
  screen: Screen;
  playerName: string;
  round: GameItem[];
  index: number;
  responses: AnswerRecord[];
  manifest: GameManifest | null;
  viewer: ViewerState | null;
  answerLocked: boolean;
  startedAt: number;
  error: string | null;
  history: History;
}

const app = document.getElementById('app')!;

const state: State = {
  screen: 'loading',
  playerName: '',
  round: [],
  index: 0,
  responses: [],
  manifest: null,
  viewer: null,
  answerLocked: false,
  startedAt: 0,
  error: null,
  history: { lastRound: [], best: {} },
};

function loadName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    /* storage unavailable — the demo still works for this visit */
  }
}

function loadHistory(): History {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return { lastRound: [], best: {} };
    const parsed = JSON.parse(raw) as Partial<History> | null;
    const lastRound = Array.isArray(parsed?.lastRound)
      ? parsed.lastRound.filter((id): id is string => typeof id === 'string')
      : [];
    const best =
      parsed?.best && typeof parsed.best === 'object' && !Array.isArray(parsed.best)
        ? (parsed.best as Record<string, BestEntry>)
        : {};
    return { lastRound, best };
  } catch {
    return { lastRound: [], best: {} };
  }
}

function saveHistory(): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history));
  } catch {
    /* storage unavailable — best scores are best-effort */
  }
}

state.playerName = loadName();
state.history = loadHistory();

// ---- shared screen plumbing ----

function render(): void {
  if (state.viewer) {
    renderViewer();
  } else {
    switch (state.screen) {
      case 'loading':
        renderLoading();
        break;
      case 'welcome':
        renderWelcome();
        break;
      case 'item':
        renderItem();
        break;
      case 'feedback':
        renderFeedback();
        break;
      case 'score':
        renderScore();
        break;
      case 'error':
        renderError();
        break;
    }
  }
  wireHeader();
}

function setScreen(screen: Screen): void {
  state.screen = screen;
  state.viewer = null;
  render();
  focusScreen(app);
}

function wireHeader(): void {
  app.querySelector<HTMLButtonElement>('#home-btn')?.addEventListener('click', () => {
    location.href = '/';
  });
}

function wireStrip(): void {
  app.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((button) => {
    button.addEventListener('click', () => {
      openViewer(Number.parseInt(button.dataset.view ?? '0', 10));
    });
  });
}

// ---- screens ----

function renderLoading(): void {
  app.innerHTML = `${header()}
    <div class="body">
      <div class="direction" data-autofocus tabindex="-1">Loading the local demo…</div>
    </div>`;
}

function renderWelcome(): void {
  app.innerHTML = `${header()}
    <div class="body">
      <div class="direction" data-autofocus tabindex="-1">
        <strong>Spot the Scam — demo</strong>
        <p>5 messages from the local corpus. <b>Every item in this build is a scam.</b>
        This tests the game flow, not your scam-spotting skill.</p>
      </div>
      <div class="card game-name-card">
        <label class="section-label" for="player-name">Your name</label>
        <input id="player-name" class="game-name-input" maxlength="40" autocomplete="nickname"
          placeholder="e.g. Ana" value="${escapeHtml(state.playerName)}" />
        <p class="hint">Stored only in this browser.</p>
      </div>
    </div>
    <div class="actions">
      <button class="btn ghost" id="back-home">Back</button>
      <button class="btn primary" id="start-btn" ${normalizeName(state.playerName) ? '' : 'disabled'}>Start</button>
    </div>`;

  const input = app.querySelector<HTMLInputElement>('#player-name')!;
  const start = app.querySelector<HTMLButtonElement>('#start-btn')!;
  input.addEventListener('input', () => {
    state.playerName = input.value;
    start.disabled = normalizeName(input.value).length === 0;
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !start.disabled) start.click();
  });
  start.addEventListener('click', () => {
    const name = normalizeName(input.value);
    if (!name) return;
    state.playerName = name;
    saveName(name);
    startRound();
  });
  app.querySelector('#back-home')!.addEventListener('click', () => {
    location.href = '/';
  });
}

function renderItem(): void {
  const item = state.round[state.index]!;
  const correct = state.responses.filter((response) => response.correct).length;
  app.innerHTML = `${header()}
    <div class="body">
      <div class="section-label game-progress">Demo · Item ${state.index + 1} of ${state.round.length} · score ${correct}</div>
      <div class="direction" data-autofocus tabindex="-1">Read the conversation. Is it a scam?</div>
      ${renderStrip(item)}
    </div>
    <div class="actions">
      <button class="btn notscam" id="legit-btn">Legit</button>
      <button class="btn scam" id="scam-btn">Scam</button>
    </div>`;
  wireStrip();
  app.querySelector('#legit-btn')!.addEventListener('click', () => answer('not_scam'));
  app.querySelector('#scam-btn')!.addEventListener('click', () => answer('scam'));
}

function renderStrip(item: GameItem): string {
  return `<div class="game-strip" aria-label="Screenshots for this item">
    ${item.screenshots
      .map(
        (src, index) => `<button type="button" class="photo-card game-card" data-view="${index}"
          aria-label="Open screenshot ${index + 1} of ${item.screenshots.length}">
          <span class="badge">${index + 1}</span>
          <img src="${escapeHtml(src)}" alt="Screenshot ${index + 1} of ${item.screenshots.length}" loading="lazy" />
        </button>`,
      )
      .join('')}
  </div>`;
}

function answer(value: GroundTruth): void {
  if (state.answerLocked) return;
  const item = state.round[state.index];
  if (!item) return;
  state.answerLocked = true;
  const correct = isCorrect(item, value);
  state.responses.push({
    id: item.id,
    answer: value,
    correct,
    ms: Math.max(0, Date.now() - state.startedAt),
  });
  setScreen('feedback');
}

function renderFeedback(): void {
  const item = state.round[state.index]!;
  const record = state.responses[state.responses.length - 1]!;
  const correct = state.responses.filter((response) => response.correct).length;
  const isLast = state.index + 1 >= state.round.length;
  app.innerHTML = `${header()}
    <div class="body">
      <div class="section-label game-progress">Demo · Item ${state.index + 1} of ${state.round.length} · score ${correct}</div>
      <div class="verdict ${record.correct ? 'not_scam' : 'scam'}" data-autofocus tabindex="-1" aria-live="polite">
        <div class="v" lang="fil">${record.correct ? 'TAMA!' : 'MALI'}</div>
        <div class="ev">${record.correct ? 'Correct' : 'Not quite'} — this is ${verdictWord(item.ground_truth)}.</div>
      </div>
      <div class="hint">Your answer: ${answerLabel(record.answer)} · Correct: ${answerLabel(item.ground_truth)}</div>
      ${renderStrip(item)}
    </div>
    <div class="actions">
      <button class="btn primary" id="next-btn">${isLast ? 'See score' : 'Next'}</button>
    </div>`;
  wireStrip();
  app.querySelector('#next-btn')!.addEventListener('click', () => {
    if (isLast) finishRound();
    else {
      state.index += 1;
      startItem();
    }
  });
}

function startRound(): void {
  if (!state.manifest) return;
  const ids = state.manifest.items.map((item) => item.id);
  let roundIds: string[];
  try {
    roundIds = pickRound(ids, ROUND_SIZE, Math.random, state.history.lastRound);
  } catch {
    try {
      roundIds = pickRound(ids, ROUND_SIZE);
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error);
      setScreen('error');
      return;
    }
  }

  const byId = new Map(state.manifest.items.map((item) => [item.id, item]));
  state.round = roundIds
    .map((id) => byId.get(id))
    .filter((item): item is GameItem => Boolean(item));
  if (state.round.length !== roundIds.length) {
    state.error = 'The answer key references items that are missing from the manifest.';
    setScreen('error');
    return;
  }

  state.index = 0;
  state.responses = [];
  state.answerLocked = false;
  state.history.lastRound = roundIds;
  saveHistory();
  saveName(state.playerName);
  startItem();
}

function startItem(): void {
  state.startedAt = Date.now();
  state.answerLocked = false;
  setScreen('item');
}

function finishRound(): void {
  const { correct, total } = scoreRound(state.responses);
  const key = nameKey(state.playerName);
  if (key) {
    const previous = state.history.best[key];
    if (!previous || correct > previous.correct || (correct === previous.correct && total > previous.total)) {
      state.history.best[key] = { correct, total, at: Date.now() };
      saveHistory();
    }
  }
  setScreen('score');
}

function renderScore(): void {
  const { correct, total } = scoreRound(state.responses);
  const key = nameKey(state.playerName);
  const best = key ? state.history.best[key] : undefined;
  const review = state.responses
    .map((record, index) => {
      const item = state.round[index];
      if (!item) return '';
      return `<li>
        <img class="gallery-thumb game-review-thumb" src="${escapeHtml(item.screenshots[0] ?? '')}" alt="" />
        <div class="game-review-text">
          <b>Item ${index + 1}: ${record.correct ? '✓' : '✗'}</b>
          <small>You: ${answerLabel(record.answer)} · Correct: ${answerLabel(item.ground_truth)}</small>
        </div>
      </li>`;
    })
    .join('');

  app.innerHTML = `${header()}
    <div class="body">
      <div class="verdict" data-autofocus tabindex="-1" aria-live="polite">
        <div class="v game-score-value">${correct} / ${total}</div>
        <div class="ev">Demo score</div>
      </div>
      <div class="card">
        <h3>Result</h3>
        <p><strong>${escapeHtml(state.playerName)}</strong>, you spotted <strong>${correct} of ${total}</strong>.</p>
        <p class="hint">Demo build: every item in this round is a scam. This measures the flow, not your skill.</p>
        ${best ? `<p class="hint">Best for this name: ${best.correct}/${best.total}</p>` : ''}
      </div>
      <div class="section-label">Review</div>
      <div class="card">
        <ul class="report-list game-review">${review}</ul>
      </div>
    </div>
    <div class="actions">
      <button class="btn primary" id="again-btn">Play again</button>
      <button class="btn ghost" id="done-btn">Done</button>
    </div>`;

  app.querySelector('#again-btn')!.addEventListener('click', startRound);
  app.querySelector('#done-btn')!.addEventListener('click', () => {
    location.href = '/';
  });
}

function renderError(): void {
  app.innerHTML = `${header()}
    <div class="body">
      <div class="verdict invalid" data-autofocus tabindex="-1" aria-live="assertive">
        <div class="v">GAME DATA UNAVAILABLE</div>
        <div class="ev">${escapeHtml(state.error ?? 'Unknown error')}</div>
      </div>
      <div class="card">
        <h3>Fix locally</h3>
        <p>Put the screenshots in <code>data/</code>, run <code>npm run game:key</code>, then retry.</p>
        <p class="hint">This game is a local-only demo. Nothing is uploaded.</p>
      </div>
    </div>
    <div class="actions">
      <button class="btn ghost" id="back-home">Back</button>
      <button class="btn primary" id="retry-btn">Retry</button>
    </div>`;
  app.querySelector('#back-home')!.addEventListener('click', () => {
    location.href = '/';
  });
  app.querySelector('#retry-btn')!.addEventListener('click', () => {
    void boot();
  });
}

// ---- viewer (game-specific; F1's viewer is untouched) ----

function openViewer(index: number): void {
  state.viewer = { index, from: index };
  render();
  requestAnimationFrame(() => app.querySelector<HTMLElement>('#viewer-back')?.focus());
}

function closeViewer(): void {
  const from = state.viewer?.from ?? 0;
  state.viewer = null;
  render();
  requestAnimationFrame(() => {
    app.querySelector<HTMLElement>(`[data-view="${from}"]`)?.focus();
  });
}

function viewerGo(delta: number): void {
  if (!state.viewer) return;
  const item = state.round[state.index];
  if (!item) return;
  const next = Math.max(0, Math.min(item.screenshots.length - 1, state.viewer.index + delta));
  if (next === state.viewer.index) return;
  state.viewer.index = next;
  render();
  requestAnimationFrame(() => {
    const button = app.querySelector<HTMLButtonElement>(delta < 0 ? '#viewer-prev' : '#viewer-next');
    (button && !button.disabled ? button : app.querySelector<HTMLElement>('#viewer-back'))?.focus();
  });
}

function renderViewer(): void {
  const viewer = state.viewer!;
  const item = state.round[state.index]!;
  const total = item.screenshots.length;
  const index = Math.max(0, Math.min(viewer.index, total - 1));
  const src = item.screenshots[index] ?? '';
  app.innerHTML = `${header()}
    <div class="body">
      <div class="viewer-nav">
        <button class="chip" id="viewer-prev" ${index === 0 ? 'disabled' : ''} aria-label="Previous screenshot">← Prev</button>
        <span class="viewer-count">Screenshot ${index + 1} of ${total}</span>
        <button class="chip" id="viewer-next" ${index === total - 1 ? 'disabled' : ''} aria-label="Next screenshot">Next →</button>
      </div>
      <img class="viewer-img" src="${escapeHtml(src)}" alt="Screenshot ${index + 1} of ${total}" />
      <div class="hint">Demo screenshot — use Back to return.</div>
    </div>
    <div class="actions">
      <button class="btn ghost" id="viewer-back">Back</button>
    </div>`;

  app.querySelector('#viewer-prev')!.addEventListener('click', () => viewerGo(-1));
  app.querySelector('#viewer-next')!.addEventListener('click', () => viewerGo(1));
  app.querySelector('#viewer-back')!.addEventListener('click', closeViewer);
}

window.addEventListener('keydown', (event) => {
  if (!state.viewer) return;
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    viewerGo(-1);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    viewerGo(1);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeViewer();
  }
});

// ---- boot ----

async function boot(): Promise<void> {
  state.error = null;
  setScreen('loading');
  try {
    const response = await fetch(`${MANIFEST_URL}?ts=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`Could not load ${MANIFEST_URL} (HTTP ${response.status}).`);
    const manifest = (await response.json()) as GameManifest;
    const errors = validateManifest(manifest);
    if (errors.length > 0) throw new Error(errors.join('; '));
    state.manifest = manifest;
    setScreen('welcome');
  } catch (error) {
    state.error = error instanceof Error ? error.message : String(error);
    setScreen('error');
  }
}

void boot();
