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
  // external_id: Option C, not implemented until confirmed.
  taxMode: process.env.TAX_MODE || 'off',
  metafieldNamespace: process.env.TAX_METAFIELD_NAMESPACE || 'tax',
  metafieldKey: process.env.TAX_METAFIELD_KEY || 'override',
  taxableValue: process.env.TAX_TAXABLE_VALUE || 'Taxable',
};
