// All configuration comes from environment variables set in Render.
function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

export const config = {
  port: Number(process.env.PORT || 3000),
  apiKey: required('SHOPIFY_API_KEY'), // the app's client ID (not secret)
  apiSecret: required('SHOPIFY_API_SECRET'), // the app's client secret
  shop: required('SHOP_DOMAIN'), // e.g. tecotechnology.myshopify.com
  appUrl: required('APP_URL').replace(/\/$/, ''), // this server's public URL
  databaseUrl: required('DATABASE_URL'),
  apiVersion: process.env.SHOPIFY_API_VERSION || '2026-10',
  scopes: process.env.SHOPIFY_SCOPES || 'read_customers,write_companies,write_orders',
  // off: verify and log only, change nothing (default until Avalara confirms).
  // metafield: Option B, write a company metafield.
  // external_id: Option C, temporarily change the company's external ID to
  //   TAXABLE-<original ID> so Avalara finds no exemption certificate.
  taxMode: process.env.TAX_MODE || 'off',
  metafieldNamespace: process.env.TAX_METAFIELD_NAMESPACE || 'tax',
  metafieldKey: process.env.TAX_METAFIELD_KEY || 'override',
  taxableValue: process.env.TAX_TAXABLE_VALUE || 'Taxable',
  // external_id mode settings.
  externalIdPrefix: process.env.TAX_EXTERNAL_ID_PREFIX || 'TAXABLE-',
  backupNamespace: process.env.TAX_BACKUP_NAMESPACE || 'custom',
  backupKey: process.env.TAX_BACKUP_KEY || 'original_external_id',
  // A ticked box that never turns into an order is undone after this long.
  swapTtlMinutes: Number(process.env.TAX_SWAP_TTL_MINUTES || 60),
  // For testing: only act on these companies (numeric IDs or GIDs, comma
  // separated). Leave unset to act on every company.
  testCompanyIds: process.env.TAX_TEST_COMPANY_IDS || '',
};
