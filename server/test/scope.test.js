import test from 'node:test';
import assert from 'node:assert/strict';
import {makeScope} from '../src/scope.js';

const T = 'gid://shopify/Company/664338564';
const O = 'gid://shopify/Company/1';

test('unset means every company', () => {
  for (const v of [undefined, '', '  ']) {
    const s = makeScope(v);
    assert.equal(s.limited, false);
    assert.ok(s.includes(O));
  }
});
test('a numeric ID limits to that company', () => {
  const s = makeScope('664338564');
  assert.ok(s.includes(T));
  assert.ok(!s.includes(O));
});
test('accepts GIDs, commas and spaces', () => {
  const s = makeScope(` ${T}, 1 `);
  assert.ok(s.includes(T) && s.includes(O));
  assert.ok(!s.includes('gid://shopify/Company/2'));
});
test('a partial ID does not match', () => {
  assert.ok(!makeScope('66433856').includes(T));
});
