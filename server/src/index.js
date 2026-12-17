import http from 'node:http';
import {config} from './config.js';
import {migrate, saveToken, logEvent, withCompanyLock, expirePending} from './db.js';
import {verifySessionToken, verifyWebhook, verifyOAuthQuery, makeState, checkState} from './security.js';
import {
  customerBelongsToCompany, setCompanyOverride, getCompanyIds, setCompanyBackup, setCompanyExternalId,
} from './shopify.js';
import {createExternalIdSwitch, SwitchError} from './externalId.js';
import {makeScope} from './scope.js';

const scope = makeScope(config.testCompanyIds);

const externalIdSwitch = createExternalIdSwitch({
  shopify: {getCompanyIds, setCompanyBackup, setCompanyExternalId},
  store: {withCompanyLock, expirePending},
  prefix: config.externalIdPrefix,
});

// Short text for the log's detail column.
const describe = (r) => r.waitingOnOtherBuyers
  ? 'another buyer still has the box ticked; ID left as is'
  : [r.changed ? `${r.previous} -> ${r.externalId}` : `unchanged (${r.externalId})`, r.note].filter(Boolean).join('; ');

const COMPANY_GID = /^gid:\/\/shopify\/Company\/\d+$/;
const CORS = {
  // Checkout extensions run in a sandbox with no fixed origin; requests are
  // authenticated by the session token instead.
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string';
  res.writeHead(status, {'Content-Type': isJson ? 'application/json' : 'text/html; charset=utf-8', ...headers});
  res.end(isJson ? JSON.stringify(body) : body);
}

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// --- One-time store approval (OAuth authorization code grant) ---------------

function startAuth(res) {
  const params = new URLSearchParams({
    client_id: config.apiKey,
    scope: config.scopes,
    redirect_uri: `${config.appUrl}/auth/callback`,
    state: makeState(config.apiSecret),
  });
  res.writeHead(302, {Location: `https://${config.shop}/admin/oauth/authorize?${params}`});
  res.end();
}

async function finishAuth(url, res) {
  const q = url.searchParams;
  if (q.get('shop') !== config.shop) return send(res, 400, 'Unknown store.');
  if (!verifyOAuthQuery(q, config.apiSecret)) return send(res, 400, 'Invalid signature.');
  if (!checkState(q.get('state'), config.apiSecret)) return send(res, 400, 'Link expired. Open /auth again.');
  const tokenRes = await fetch(`https://${config.shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({client_id: config.apiKey, client_secret: config.apiSecret, code: q.get('code')}),
  });
  if (!tokenRes.ok) return send(res, 502, 'Shopify did not issue a token. Try again.');
  const {access_token: accessToken, scope} = await tokenRes.json();
  await saveToken(config.shop, accessToken, scope);
  console.log(`Store connected with scopes: ${scope}`);
  send(res, 200, `<p>Connected to ${config.shop}. You can close this page.</p>`);
}

// --- Checkout checkbox -------------------------------------------------------

async function taxChoice(req, res) {
  const auth = req.headers.authorization || '';
  let claims;
  try {
    claims = verifySessionToken(auth.replace(/^Bearer\s+/i, ''), config);
  } catch (err) {
    return send(res, 401, {ok: false, error: 'unauthorized'}, CORS);
  }
  if (!claims.sub) return send(res, 401, {ok: false, error: 'login_required'}, CORS);

  let body;
  try {
    body = JSON.parse((await readBody(req, 10_000)).toString() || '{}');
  } catch {
    return send(res, 400, {ok: false, error: 'bad_request'}, CORS);
  }
  const {companyId, taxable} = body;
  if (!COMPANY_GID.test(companyId || '') || typeof taxable !== 'boolean') {
    return send(res, 400, {ok: false, error: 'bad_request'}, CORS);
  }

  const customerId = claims.sub;
  if (!(await customerBelongsToCompany(customerId, companyId))) {
    await logEvent({event: 'choice', customerId, companyId, taxable, mode: config.taxMode, applied: false, detail: 'not a contact of this company'});
    return send(res, 403, {ok: false, error: 'forbidden'}, CORS);
  }

  if (!scope.includes(companyId)) {
    await logEvent({event: 'choice', customerId, companyId, taxable, mode: config.taxMode, applied: false, detail: 'not in TAX_TEST_COMPANY_IDS'});
    return send(res, 409, {ok: false, error: 'not_enabled'}, CORS);
  }

  let applied = false;
  let detail;
  if (config.taxMode === 'metafield') {
    await setCompanyOverride(companyId, taxable);
    applied = true;
  } else if (config.taxMode === 'external_id') {
    try {
      const result = await externalIdSwitch.choose(companyId, customerId, taxable);
      applied = result.changed;
      detail = describe(result);
    } catch (err) {
      await logEvent({event: 'choice', customerId, companyId, taxable, mode: config.taxMode, applied: false, detail: err.message});
      if (err instanceof SwitchError) return send(res, 409, {ok: false, error: err.code}, CORS);
      throw err;
    }
  } else if (config.taxMode !== 'off') {
    await logEvent({event: 'choice', customerId, companyId, taxable, mode: config.taxMode, applied: false, detail: 'unknown mode'});
    return send(res, 501, {ok: false, error: 'mode_not_implemented'}, CORS);
  }
  await logEvent({event: 'choice', customerId, companyId, taxable, mode: config.taxMode, applied, detail});
  send(res, 200, {ok: true, mode: config.taxMode, applied}, CORS);
}

// --- Reset after each order -------------------------------------------------

async function ordersCreate(req, res) {
  const raw = await readBody(req);
  if (!verifyWebhook(raw, req.headers['x-shopify-hmac-sha256'], config.apiSecret)) {
    return send(res, 401, {ok: false});
  }
  send(res, 200, {ok: true}); // acknowledge fast; Shopify retries slow webhooks
  const order = JSON.parse(raw.toString());
  const companyNumericId = order.company?.id;
  if (!companyNumericId) return;
  const companyId = `gid://shopify/Company/${companyNumericId}`;
  if (!scope.includes(companyId)) return; // testing: leave other companies alone
  const orderId = order.admin_graphql_api_id;
  const customerId = order.customer?.admin_graphql_api_id || null;
  try {
    let applied = false;
    let detail;
    if (config.taxMode === 'metafield') {
      await setCompanyOverride(companyId, false);
      applied = true;
    } else if (config.taxMode === 'external_id') {
      const result = await externalIdSwitch.orderPlaced(companyId, customerId);
      applied = result.changed;
      detail = describe(result);
    }
    await logEvent({event: 'reset', customerId, companyId, orderId, mode: config.taxMode, applied, detail});
  } catch (err) {
    console.error(`Reset failed for ${companyId} after ${orderId}: ${err.message}`);
    await logEvent({event: 'reset', companyId, orderId, mode: config.taxMode, applied: false, detail: err.message}).catch(() => {});
  }
}

// --- Router -------------------------------------------------------------------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, config.appUrl);
  try {
    if (req.method === 'GET' && url.pathname === '/health') {
      return send(res, 200, {ok: true, mode: config.taxMode, testCompanies: scope.limited ? scope.ids.size : 'all'});
    }
    if (req.method === 'GET' && url.pathname === '/auth') return startAuth(res);
    if (req.method === 'GET' && url.pathname === '/auth/callback') return await finishAuth(url, res);
    if (url.pathname === '/api/tax-choice') {
      if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
      if (req.method === 'POST') return await taxChoice(req, res);
    }
    if (req.method === 'POST' && url.pathname === '/webhooks/orders-create') return await ordersCreate(req, res);
    send(res, 404, {ok: false, error: 'not_found'});
  } catch (err) {
    console.error(`${req.method} ${url.pathname} failed: ${err.message}`);
    if (!res.headersSent) send(res, 500, {ok: false, error: 'server_error'}, url.pathname.startsWith('/api/') ? CORS : {});
  }
});

// --- Safety reset for abandoned checkouts -----------------------------------

async function expireAbandoned() {
  if (config.taxMode !== 'external_id') return;
  try {
    for (const r of await externalIdSwitch.expire(config.swapTtlMinutes)) {
      if (r.error) console.error(`Expiry restore failed for ${r.companyId}: ${r.error}`);
      await logEvent({event: 'expire', companyId: r.companyId, mode: config.taxMode,
        applied: Boolean(r.changed), detail: r.error || describe(r)});
    }
  } catch (err) {
    console.error(`Expiry sweep failed: ${err.message}`);
  }
}

await migrate();
server.listen(config.port, () => console.log(
  `Listening on ${config.port}, TAX_MODE=${config.taxMode}, companies: ${scope.limited ? [...scope.ids].join(', ') : 'all'}`,
));
setInterval(expireAbandoned, 5 * 60 * 1000);
expireAbandoned();
