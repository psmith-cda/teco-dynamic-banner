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
      event TEXT NOT NULL,          -- choice | reset
      customer_id TEXT,
      company_id TEXT,
      order_id TEXT,
      taxable BOOLEAN,
      mode TEXT NOT NULL,
      applied BOOLEAN NOT NULL,
      detail TEXT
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
