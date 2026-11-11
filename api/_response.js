// JSON response helpers + the error codes defined in SPEC.md §3.
// Handlers use res.status(n).json(obj); the local dev server shims these onto
// Node's http.ServerResponse so the same handlers run on Vercel and locally.

export function json(res, status, obj) {
  return res.status(status).json(obj);
}

// Error body shape: { error: { code, message, retryable } }
export function err(res, status, code, message, retryable = false) {
  return json(res, status, { error: { code, message, retryable } });
}

// Convenience constructors matching the SPEC.md §3 error table.
export const badRequest = (res, message) =>
  err(res, 400, 'bad_request', message, false);

export const imageConstraint = (res, message) =>
  err(res, 422, 'image_constraint', message, false);

export const redactionUnavailable = (res, message) =>
  json(res, 422, { error: { code: 'redaction_unavailable', message, retryable: false } });

export const upstreamBusy = (res, message = 'Analysis service busy — please try again.') =>
  err(res, 502, 'upstream_busy', message, true);

export const billingAmbiguous = (res, message) =>
  json(res, 504, { error: { code: 'billing_ambiguous', message, retryable: false } });

export const dailyLimit = (res) =>
  err(res, 503, 'daily_limit', 'Daily analysis limit reached. Please try again tomorrow.', false);
