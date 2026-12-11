import test from 'node:test';
import assert from 'node:assert/strict';
import {createExternalIdSwitch, SwitchError} from '../src/externalId.js';

const C1 = 'gid://shopify/Company/1';
const C2 = 'gid://shopify/Company/2';
const A = 'gid://shopify/Customer/10';
const B = 'gid://shopify/Customer/20';

// In-memory stand-ins for Shopify and Postgres.
function setup(companies, {uniqueIds = true} = {}) {
  const shop = structuredClone(companies); // id -> {externalId, backup}
  const writes = [];
  const shopify = {
    async getCompanyIds(id) { return {...shop[id]}; },
    async setCompanyBackup(id, value) { writes.push(['backup', id, value]); shop[id].backup = value; },
    async setCompanyExternalId(id, value) {
      if (uniqueIds && Object.entries(shop).some(([other, c]) => other !== id && c.externalId === value)) {
        throw new Error('companyUpdate: TAKEN');
      }
      writes.push(['externalId', id, value]);
      shop[id].externalId = value;
    },
  };
  const pending = new Map(); // companyId -> Map(customerId -> age in minutes)
  const locks = new Map();
  const store = {
    async withCompanyLock(companyId, fn) {
      const prev = locks.get(companyId) || Promise.resolve();
      let release;
      locks.set(companyId, new Promise((r) => (release = r)));
      await prev;
      const before = new Map(pending.get(companyId) || []);
      const rows = () => pending.get(companyId) || pending.set(companyId, new Map()).get(companyId);
      const tx = {
        async addPending(c) { rows().set(c, 0); },
        async removePending(c) { rows().delete(c); },
        async countPending() { return rows().size; },
      };
      try { return await fn(tx); } catch (e) { pending.set(companyId, before); throw e; } finally { release(); }
    },
    async expirePending(ttl) {
      const hit = [];
      for (const [companyId, rows] of pending) {
        for (const [c, age] of rows) if (age >= ttl) { rows.delete(c); hit.push(companyId); }
      }
      return [...new Set(hit)];
    },
  };
  const age = (companyId, customerId, minutes) => pending.get(companyId).set(customerId, minutes);
  return {shop, writes, pending, age, sw: createExternalIdSwitch({shopify, store, prefix: 'TAXABLE-'})};
}

test('ticking changes the ID to TAXABLE-<id> and leaves the backup alone', async () => {
  const {shop, writes, sw} = setup({[C1]: {externalId: '1352827', backup: '1352827'}});
  const r = await sw.choose(C1, A, true);
  assert.equal(shop[C1].externalId, 'TAXABLE-1352827');
  assert.equal(shop[C1].backup, '1352827');
  assert.deepEqual(writes, [['externalId', C1, 'TAXABLE-1352827']]);
  assert.equal(r.changed, true);
});

test('unticking restores the ID from the backup', async () => {
  const {shop, sw} = setup({[C1]: {externalId: '1352827', backup: '1352827'}});
  await sw.choose(C1, A, true);
  const r = await sw.choose(C1, A, false);
  assert.equal(shop[C1].externalId, '1352827');
  assert.equal(r.changed, true);
});

test('placing the order restores the ID', async () => {
  const {shop, sw} = setup({[C1]: {externalId: '1352827', backup: '1352827'}});
  await sw.choose(C1, A, true);
  await sw.orderPlaced(C1, A);
  assert.equal(shop[C1].externalId, '1352827');
});

test('a company created later with no backup gets one before the change', async () => {
  const {shop, writes, sw} = setup({[C1]: {externalId: '777', backup: null}});
  await sw.choose(C1, A, true);
  assert.deepEqual(writes, [['backup', C1, '777'], ['externalId', C1, 'TAXABLE-777']]);
  await sw.choose(C1, A, false);
  assert.equal(shop[C1].externalId, '777');
});

test('an out-of-date backup is refreshed from the current ID', async () => {
  const {shop, sw} = setup({[C1]: {externalId: '888', backup: '777'}});
  await sw.choose(C1, A, true);
  assert.equal(shop[C1].backup, '888');
  await sw.orderPlaced(C1, A);
  assert.equal(shop[C1].externalId, '888');
});

test('ticking twice does not stack prefixes', async () => {
  const {shop, sw} = setup({[C1]: {externalId: '5', backup: '5'}});
  await sw.choose(C1, A, true);
  const r = await sw.choose(C1, A, true);
  assert.equal(shop[C1].externalId, 'TAXABLE-5');
  assert.equal(r.changed, false);
});

test('two companies can be taxable at the same time', async () => {
  const {shop, sw} = setup({[C1]: {externalId: '1', backup: '1'}, [C2]: {externalId: '2', backup: '2'}});
  await Promise.all([sw.choose(C1, A, true), sw.choose(C2, B, true)]);
  assert.equal(shop[C1].externalId, 'TAXABLE-1');
  assert.equal(shop[C2].externalId, 'TAXABLE-2');
});

test('the ID stays taxable until the last buyer of the company is done', async () => {
  const {shop, sw} = setup({[C1]: {externalId: '1', backup: '1'}});
  await Promise.all([sw.choose(C1, A, true), sw.choose(C1, B, true)]);
  const r = await sw.orderPlaced(C1, A);
  assert.equal(r.waitingOnOtherBuyers, true);
  assert.equal(shop[C1].externalId, 'TAXABLE-1');
  await sw.orderPlaced(C1, B);
  assert.equal(shop[C1].externalId, '1');
});

test('an order from a buyer who never ticked restores a leftover TAXABLE ID', async () => {
  const {shop, sw} = setup({[C1]: {externalId: 'TAXABLE-1', backup: '1'}});
  await sw.orderPlaced(C1, B);
  assert.equal(shop[C1].externalId, '1');
});

test('orders for normal companies change nothing', async () => {
  const {writes, sw} = setup({[C1]: {externalId: '1', backup: '1'}});
  const r = await sw.orderPlaced(C1, A);
  assert.equal(r.changed, false);
  assert.deepEqual(writes, []);
});

test('abandoned ticks are undone after the time limit, fresh ones are kept', async () => {
  const {shop, age, sw} = setup({[C1]: {externalId: '1', backup: '1'}, [C2]: {externalId: '2', backup: '2'}});
  await sw.choose(C1, A, true);
  await sw.choose(C2, B, true);
  age(C1, A, 61);
  age(C2, B, 10);
  const results = await sw.expire(60);
  assert.deepEqual(results.map((r) => [r.companyId, r.changed]), [[C1, true]]);
  assert.equal(shop[C1].externalId, '1');
  assert.equal(shop[C2].externalId, 'TAXABLE-2');
});

test('a company with no external ID is refused and nothing is recorded', async () => {
  const {shop, writes, pending, sw} = setup({[C1]: {externalId: null, backup: null}});
  await assert.rejects(sw.choose(C1, A, true), (e) => e instanceof SwitchError && e.code === 'no_external_id');
  assert.deepEqual(writes, []);
  assert.equal(pending.get(C1).size, 0);
  assert.equal(shop[C1].externalId, null);
});

test('restores from the TAXABLE- suffix if the backup was deleted', async () => {
  const {shop, sw} = setup({[C1]: {externalId: 'TAXABLE-42', backup: null}});
  await sw.orderPlaced(C1, A);
  assert.equal(shop[C1].externalId, '42');
});

test('a failed Shopify update does not leave the buyer recorded as ticked', async () => {
  // Another company already holds TAXABLE-1, so Shopify refuses the change.
  const {pending, sw} = setup({[C1]: {externalId: '1', backup: '1'}, [C2]: {externalId: 'TAXABLE-1', backup: 'x'}});
  await assert.rejects(sw.choose(C1, A, true), /TAKEN/);
  assert.equal(pending.get(C1).size, 0);
});
