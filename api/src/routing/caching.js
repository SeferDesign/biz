// Every response is no-store, except a signed-in user's JSON reads: the user's own client may keep those but has to
// revalidate each time. Express already sends an ETag and answers a matching If-None-Match with 304.

// Sign-in, tokens and payments are never kept.
const unstoredPaths = /^\/v1\/(?:auth|oauth|mcp)(?:\/|$)|\/(?:stripe|payment-options|checkout|access-token)(?:\/|$)/i;
const secretKeys = /token|secret|password/i;

// A single client or invoice carries the token of its public link, as does any URL built from it. Lists leave it out.
function holdsSecret(value) {
  if (typeof value === 'string') return value.includes('access_token=');
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, item]) => (secretKeys.test(key) && Boolean(item)) || holdsSecret(item));
}

// req.authSource is only set for a user's own credential, not for a record's public link. A token in the URL stays out too.
const mayStore = (req, res) => (req.method === 'GET' || req.method === 'HEAD') && res.statusCode < 300 &&
  Boolean(req.authSource) && req.query.access_token === undefined && !unstoredPaths.test(req.originalUrl.split('?')[0]);

export function cachePolicy(req, res, next) {
  res.set('Cache-Control', 'no-store');
  const json = res.json;
  res.json = function (body) {
    if (mayStore(req, this) && !holdsSecret(body)) {
      this.set('Cache-Control', 'private, no-cache');
      this.vary('Authorization');
      this.vary('Cookie');
    }
    return json.call(this, body);
  };
  return next();
}
