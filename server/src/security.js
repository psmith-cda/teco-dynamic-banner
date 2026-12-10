import crypto from 'node:crypto';

const b64url = (buf) => Buffer.from(buf).toString('base64url');

function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const bareShop = (value) => String(value || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');

/**
 * Verifies a checkout/customer-account session token (HS256 JWT signed with the
 * app's client secret). Returns its claims, or throws.
 */
export function verifySessionToken(token, {apiKey, apiSecret, shop, now = Date.now() / 1000}) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('malformed token');
  const [header, payload, signature] = parts;
  const {alg} = JSON.parse(Buffer.from(header, 'base64url').toString());
  if (alg !== 'HS256') throw new Error('unexpected algorithm');
  const expected = b64url(crypto.createHmac('sha256', apiSecret).update(`${header}.${payload}`).digest());
  if (!safeEqual(expected, signature)) throw new Error('bad signature');
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
  const leeway = 10;
  if (typeof claims.exp !== 'number' || now > claims.exp + leeway) throw new Error('token expired');
  if (typeof claims.nbf === 'number' && now < claims.nbf - leeway) throw new Error('token not yet valid');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(apiKey)) throw new Error('wrong audience');
  if (bareShop(claims.dest) !== shop) throw new Error('wrong shop');
  return claims;
}

/** Verifies the X-Shopify-Hmac-Sha256 header of a webhook against its raw body. */
export function verifyWebhook(rawBody, hmacHeader, apiSecret) {
  if (!hmacHeader) return false;
  const digest = crypto.createHmac('sha256', apiSecret).update(rawBody).digest('base64');
  return safeEqual(digest, hmacHeader);
}

/** Verifies the hmac parameter Shopify adds to the OAuth callback query string. */
export function verifyOAuthQuery(searchParams, apiSecret) {
  const hmac = searchParams.get('hmac');
  if (!hmac) return false;
  const message = [...searchParams.entries()]
    .filter(([key]) => key !== 'hmac' && key !== 'signature')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  const digest = crypto.createHmac('sha256', apiSecret).update(message).digest('hex');
  return safeEqual(digest, hmac);
}

/** Signed, short-lived OAuth state, so no session storage is needed. */
export function makeState(apiSecret, now = Date.now()) {
  const nonce = crypto.randomBytes(16).toString('hex');
  const body = `${nonce}.${now}`;
  return `${body}.${crypto.createHmac('sha256', apiSecret).update(body).digest('hex')}`;
}

export function checkState(state, apiSecret, now = Date.now(), maxAgeMs = 10 * 60 * 1000) {
  const [nonce, issued, sig] = String(state || '').split('.');
  if (!nonce || !issued || !sig) return false;
  const expected = crypto.createHmac('sha256', apiSecret).update(`${nonce}.${issued}`).digest('hex');
  return safeEqual(expected, sig) && now - Number(issued) < maxAgeMs;
}
