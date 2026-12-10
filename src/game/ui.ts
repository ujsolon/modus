// Small game-only DOM helpers. Deliberately duplicated from main.ts instead of
// extracting shared UI: the game is a separate local entry and F1 stays untouched.

import type { GroundTruth } from './logic';

export function escapeHtml(value: string): string {
  return String(value).replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] as string,
  );
}

export function header(): string {
  return `<div class="hdr">
    <button class="logo" id="home-btn" aria-label="Back to start">mo<span>dus</span></button>
    <span class="game-demo" title="All items in this build are scams">DEMO</span>
  </div>`;
}

export function answerLabel(answer: GroundTruth): string {
  return answer === 'scam' ? 'Scam' : 'Legit';
}

export function verdictWord(answer: GroundTruth): string {
  return answer === 'scam' ? 'a scam' : 'not a scam';
}

/** Moves focus to the screen's guidance (and resets scroll), matching F1. */
export function focusScreen(root: HTMLElement): void {
  requestAnimationFrame(() => {
    const target = root.querySelector<HTMLElement>('[data-autofocus]');
    const body = root.querySelector<HTMLElement>('.body');
    if (target) {
      target.focus({ preventScroll: true });
      if (body) body.scrollTop = 0;
      target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } else if (body) {
      body.scrollTop = 0;
    }
  });
}
