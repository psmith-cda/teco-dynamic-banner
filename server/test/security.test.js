import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {verifySessionToken, verifyWebhook, verifyOAuthQuery, makeState, checkState} from '../src/security.js';

const opts = {apiKey: 'client-id', apiSecret: 'shh', shop: 'teco.myshopify.com', now: 1000};
const sign = (claims, secret = 'shh', alg = 'HS256') => {
  const h = Buffer.from(JSON.stringify({alg, typ: 'JWT'})).toString('base64url');
  const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const s = crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url');
  return `${h}.${p}.${s}`;
};
const good = {dest: 'teco.myshopify.com', aud: 'client-id', exp: 1200, nbf: 900, sub: 'gid://shopify/Customer/1'};

test('accepts a valid session token', () => {
  assert.equal(verifySessionToken(sign(good), opts).sub, 'gid://shopify/Customer/1');
});
test('accepts dest with https:// prefix', () => {
  assert.ok(verifySessionToken(sign({...good, dest: 'https://teco.myshopify.com'}), opts));
});
for (const [name, token] of [
  ['wrong secret', sign(good, 'other')],
  ['expired', sign({...good, exp: 900})],
  ['not yet valid', sign({...good, nbf: 1100})],
  ['wrong audience', sign({...good, aud: 'someone-else'})],
  ['wrong shop', sign({...good, dest: 'evil.myshopify.com'})],
  ['alg none', sign(good, 'shh', 'none')],
  ['garbage', 'abc'],
]) {
  test(`rejects token: ${name}`, () => assert.throws(() => verifySessionToken(token, opts)));
}

test('webhook HMAC', () => {
  const body = Buffer.from('{"id":1}');
  const hmac = crypto.createHmac('sha256', 'shh').update(body).digest('base64');
  assert.ok(verifyWebhook(body, hmac, 'shh'));
  assert.ok(!verifyWebhook(Buffer.from('{"id":2}'), hmac, 'shh'));
  assert.ok(!verifyWebhook(body, undefined, 'shh'));
});

test('OAuth query HMAC', () => {
  const params = new URLSearchParams({code: 'abc', shop: 'teco.myshopify.com', state: 'x', timestamp: '1'});
  const msg = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('&');
  params.set('hmac', crypto.createHmac('sha256', 'shh').update(msg).digest('hex'));
  assert.ok(verifyOAuthQuery(params, 'shh'));
  params.set('code', 'tampered');
  assert.ok(!verifyOAuthQuery(params, 'shh'));
});

test('OAuth state is signed and expires', () => {
  const state = makeState('shh', 0);
  assert.ok(checkState(state, 'shh', 1000));
  assert.ok(!checkState(state, 'other', 1000));
  assert.ok(!checkState(state, 'shh', 11 * 60 * 1000));
  assert.ok(!checkState(state.replace(/^./, 'z'), 'shh', 1000));
});
