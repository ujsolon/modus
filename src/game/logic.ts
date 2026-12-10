// Pure game rules. No DOM and no side effects: safe to import from tests.
//
// The demo's data contract intentionally mirrors the future server contract:
// a round is item ids + screenshot URLs, and correctness is decided only when
// an answer is submitted. The local manifest happens to contain ground truth.

export type GroundTruth = 'scam' | 'not_scam';

export interface GameItem {
  id: string;
  ground_truth: GroundTruth;
  screenshots: string[];
  screenshot_count: number;
}

export interface GameManifest {
  version: number;
  provisional?: boolean;
  ground_truth_source?: string;
  generated_at?: string;
  items: GameItem[];
}

export interface AnswerRecord {
  id: string;
  answer: GroundTruth;
  correct: boolean;
  ms: number;
}

/** Fisher–Yates. `exclude` keeps the next round from immediately repeating ids. */
export function pickRound(
  ids: string[],
  n: number,
  rng: () => number = Math.random,
  exclude: Iterable<string> = [],
): string[] {
  if (!Number.isInteger(n) || n < 0) throw new Error('n must be a non-negative integer');
  const skip = new Set(exclude);
  const pool = ids.filter((id) => !skip.has(id));
  if (pool.length < n) throw new Error(`Not enough items: need ${n}, have ${pool.length}`);

  const shuffled = pool.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const roll = Math.min(0.999999999, Math.max(0, rng()));
    const j = Math.floor(roll * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, n);
}

export function normalizeName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 40);
}

/** Stable key for per-name best scores. */
export function nameKey(raw: string): string {
  return normalizeName(raw).toLowerCase();
}

export function isCorrect(item: GameItem, answer: GroundTruth): boolean {
  return item.ground_truth === answer;
}

export function scoreRound(responses: AnswerRecord[]): { correct: number; total: number } {
  return {
    correct: responses.filter((response) => response.correct).length,
    total: responses.length,
  };
}

/** Returns human-readable errors; empty array means the manifest is usable. */
export function validateManifest(manifest: GameManifest): string[] {
  const errors: string[] = [];
  if (!manifest || typeof manifest !== 'object') return ['manifest is not an object'];
  if (manifest.version !== 1) errors.push(`unsupported manifest version ${String(manifest.version)}`);
  if (!Array.isArray(manifest.items) || manifest.items.length === 0) {
    errors.push('manifest has no items');
    return errors;
  }

  const ids = new Set<string>();
  for (const item of manifest.items) {
    if (!item || typeof item.id !== 'string' || item.id.length === 0) {
      errors.push('item missing id');
      continue;
    }
    if (ids.has(item.id)) errors.push(`duplicate item id ${item.id}`);
    ids.add(item.id);

    if (item.ground_truth !== 'scam' && item.ground_truth !== 'not_scam') {
      errors.push(`${item.id}: invalid ground_truth`);
    }

    const screenshots = item.screenshots;
    if (!Array.isArray(screenshots) || screenshots.length === 0) {
      errors.push(`${item.id}: no screenshots`);
    } else {
      if (screenshots.some((path) => typeof path !== 'string' || path.length === 0)) {
        errors.push(`${item.id}: invalid screenshot path`);
      }
      if (item.screenshot_count !== screenshots.length) {
        errors.push(`${item.id}: screenshot_count does not match screenshots`);
      }
    }
  }
  return errors;
}
