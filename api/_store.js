// Request log + daily cost cap (SPEC.md §9.5, §4.6).
// Uses Upstash Redis REST when configured; otherwise an in-memory fallback
// suitable for local/internal testing. No image bytes are ever stored —
// only the metadata fields listed in SPEC.md §9.5.

let redis = null;
const mem = { dayKey: null, costUsd: 0, ambiguous: 0, logs: [] };

function todayUtc() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

function initRedis(cfg) {
  if (!cfg.redisUrl || !cfg.redisToken || redis !== null) return;
  redis = { url: cfg.redisUrl.replace(/\/$/, ''), token: cfg.redisToken };
}

// Upstash REST: POST {url}/command with a Redis command array. HTTP failures
// and error bodies throw instead of yielding undefined — a broken Redis must
// never be mistaken for zero cost (fail-closed: the handler surfaces a 500).
async function redisCommand(command) {
  const r = await fetch(`${redis.url}/command`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${redis.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  if (!r.ok) throw new Error(`Redis HTTP ${r.status}`);
  const j = await r.json();
  if (j?.error) throw new Error(`Redis error: ${j.error}`);
  return j?.result;
}

async function redisIncrByFloat(key, amount) {
  const result = await redisCommand(['INCRBYFLOAT', key, String(amount)]);
  const n = Number.parseFloat(result);
  if (!Number.isFinite(n)) throw new Error(`Redis INCRBYFLOAT returned non-numeric result: ${result}`);
  return n;
}
async function redisExpire(key, seconds) {
  await redisCommand(['EXPIRE', key, String(seconds)]);
}
async function redisGet(key) {
  return redisCommand(['GET', key]);
}

// Add a measured cost; returns the running daily total (USD).
export async function addDailyCost(cfg, usd) {
  initRedis(cfg);
  const day = todayUtc();
  if (redis) {
    const key = `modus:cost:${day}`;
    const total = await redisIncrByFloat(key, usd);
    if (total === usd) await redisExpire(key, 48 * 3600); // first write of the day
    return total;
  }
  if (mem.dayKey !== day) {
    mem.dayKey = day;
    mem.costUsd = 0;
  }
  mem.costUsd += usd;
  return mem.costUsd;
}

export async function getDailyCost(cfg) {
  initRedis(cfg);
  const day = todayUtc();
  if (redis) {
    const raw = await redisGet(`modus:cost:${day}`);
    if (raw === null || raw === undefined) return 0; // key absent — no cost yet
    const n = Number.parseFloat(raw);
    if (!Number.isFinite(n)) throw new Error(`Redis cost key returned non-numeric value: ${raw}`);
    return n;
  }
  return mem.dayKey === day ? mem.costUsd : 0;
}

export async function incrAmbiguous(cfg) {
  initRedis(cfg);
  const day = todayUtc();
  if (redis) return redisIncrByFloat(`modus:ambiguous:${day}`, 1);
  mem.ambiguous += 1;
  return mem.ambiguous;
}

// Append a masked request-log row (SPEC.md §9.5). Kept bounded in memory;
// in Redis it's an LPUSH into a capped list.
export async function logRequest(cfg, row) {
  initRedis(cfg);
  if (redis) {
    const key = 'modus:reqlog';
    await redisCommand(['LPUSH', key, JSON.stringify(row)]);
    await redisCommand(['LTRIM', key, '0', '999']);
    return;
  }
  mem.logs.unshift(row);
  if (mem.logs.length > 1000) mem.logs.length = 1000;
}

export function _memSnapshot() {
  return { ...mem };
}
