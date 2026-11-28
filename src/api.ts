// Thin API client for the frontend (SPEC.md §3, §11).

export interface CheckResponse {
  request_id: string;
  verdict: 'scam' | 'not_scam' | 'invalid';
  top_probability: number | null;
  probabilities: Record<string, number> | null;
  evidence_state: 'high' | 'moderate' | 'limited';
  limitation: string | null;
  next_steps: string[];
  disclaimer: string;
  cost_usd: number | null;
  model: string;
  mock: boolean;
}

export interface ExplainResponse {
  red_flags: string[];
  scam_type?: string | null;
  language?: string | null;
  platform?: string | null;
  static?: boolean;
  note?: string;
  disclaimer?: string;
}

export interface RemedyResponse {
  request_id: string;
  scam_type: string | null;
  message_type: string | null;
  label: string | null;
  next_steps: string[];
  note: string | null;
  top_probability: number | null;
  disclaimer: string;
  cost_usd: number | null;
  model: string;
  mock: boolean;
}

export interface ApiError {
  code: string;
  message: string;
  retryable?: boolean;
}

async function parse(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return { error: { code: 'bad_gateway', message: 'Unexpected response from server.' } };
  }
}

export class ApiRequestError extends Error {
  code: string;
  status: number;
  retryable: boolean;
  constructor(status: number, e: ApiError) {
    super(e.message || 'Request failed.');
    this.code = e.code || 'error';
    this.status = status;
    this.retryable = !!e.retryable;
  }
}

export async function checkImages(
  images: string[],
  consent: { provider_transmission: boolean },
  opts: { redactionAck?: boolean } = {},
): Promise<CheckResponse> {
  const res = await fetch('/api/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ images, consent, redaction_ack: !!opts.redactionAck }),
  });
  const data = (await parse(res)) as CheckResponse | { error: ApiError };
  if (!res.ok || (data && 'error' in data)) {
    throw new ApiRequestError(res.status, (data as { error: ApiError }).error);
  }
  return data as CheckResponse;
}

export async function explainImages(images: string[], verdict: string): Promise<ExplainResponse> {
  const res = await fetch('/api/explain', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ images, verdict }),
  });
  const data = (await parse(res)) as ExplainResponse | { error: ApiError };
  if (!res.ok || (data && 'error' in data)) {
    throw new ApiRequestError(res.status, (data as { error: ApiError }).error);
  }
  return data as ExplainResponse;
}

export async function classifyMessage(images: string[], verdict: 'scam' | 'not_scam'): Promise<RemedyResponse> {
  const res = await fetch('/api/remedy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ images, verdict }),
  });
  const data = (await parse(res)) as RemedyResponse | { error: ApiError };
  if (!res.ok || (data && 'error' in data)) {
    throw new ApiRequestError(res.status, (data as { error: ApiError }).error);
  }
  return data as RemedyResponse;
}

export async function sendFeedback(
  requestId: string,
  helpful: boolean | null,
  verdict?: string,
  userSaysScam?: boolean,
): Promise<void> {
  try {
    await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_id: requestId, helpful, verdict, user_says_scam: userSaysScam }),
    });
  } catch {
    /* feedback is best-effort */
  }
}
