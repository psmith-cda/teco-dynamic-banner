import pg from 'pg';
import {config} from './config.js';

export const pool = new pg.Pool({connectionString: config.databaseUrl});

export async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_tokens (
      shop TEXT PRIMARY KEY,
      access_token TEXT NOT NULL,
      scope TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS tax_choice_log (
      id BIGSERIAL PRIMARY KEY,
      at TIMESTAMPTZ NOT NULL DEFAULT now(),
      event TEXT NOT NULL,          -- choice | reset | expire
      customer_id TEXT,
      company_id TEXT,
      order_id TEXT,
      taxable BOOLEAN,
      mode TEXT NOT NULL,
      applied BOOLEAN NOT NULL,
      detail TEXT
    );
    -- Buyers who currently have the taxable box ticked, per company. The
    -- company's real external ID is put back only when none are left.
    CREATE TABLE IF NOT EXISTS tax_swaps (
      company_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (company_id, customer_id)
    );
  `);
}

export async function saveToken(shop, accessToken, scope) {
  await pool.query(
    `INSERT INTO shop_tokens (shop, access_token, scope) VALUES ($1, $2, $3)
     ON CONFLICT (shop) DO UPDATE SET access_token = $2, scope = $3, updated_at = now()`,
    [shop, accessToken, scope],
  );
}

export async function getToken(shop) {
  const {rows} = await pool.query('SELECT access_token FROM shop_tokens WHERE shop = $1', [shop]);
  return rows[0]?.access_token ?? null;
}

export async function logEvent(entry) {
  const {event, customerId, companyId, orderId, taxable, mode, applied, detail} = entry;
  await pool.query(
    `INSERT INTO tax_choice_log (event, customer_id, company_id, order_id, taxable, mode, applied, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [event, customerId ?? null, companyId ?? null, orderId ?? null, taxable ?? null, mode, applied, detail ?? null],
  );
}

/**
 * Runs fn while holding a per-company lock, so two buyers of the same company
 * can't change its external ID at the same moment. fn gets helpers for the
 * tax_swaps table that run in the same transaction.
 */
export async function withCompanyLock(companyId, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [companyId]);
    const tx = {
      addPending: (customerId) => client.query(
        `INSERT INTO tax_swaps (company_id, customer_id) VALUES ($1, $2)
         ON CONFLICT (company_id, customer_id) DO UPDATE SET updated_at = now()`,
        [companyId, customerId],
      ),
      removePending: (customerId) => client.query(
        'DELETE FROM tax_swaps WHERE company_id = $1 AND customer_id = $2', [companyId, customerId],
      ),
      countPending: async () => Number((await client.query(
        'SELECT count(*) FROM tax_swaps WHERE company_id = $1', [companyId],
      )).rows[0].count),
    };
    const result = await fn(tx);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Deletes ticks older than ttlMinutes and returns the companies they were for. */
export async function expirePending(ttlMinutes) {
  const {rows} = await pool.query(
    `DELETE FROM tax_swaps WHERE updated_at < now() - make_interval(mins => $1) RETURNING company_id`,
    [ttlMinutes],
  );
  return [...new Set(rows.map((r) => r.company_id))];
}
