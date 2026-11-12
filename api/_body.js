// Shared request-body normalization for the API handlers. Vercel may deliver
// req.body as a parsed object or a raw JSON string; the dev server shims the
// same shape. Returns null for anything that isn't a JSON object.

export function getBody(req) {
  const b = req.body;
  if (typeof b === 'string') {
    try {
      return JSON.parse(b);
    } catch {
      return null;
    }
  }
  return b && typeof b === 'object' ? b : null;
}
