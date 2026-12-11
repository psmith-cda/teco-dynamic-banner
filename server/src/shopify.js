import {config} from './config.js';
import {getToken} from './db.js';

export async function adminGraphql(query, variables = {}) {
  const token = await getToken(config.shop);
  if (!token) throw new Error('Store not connected: open /auth to approve the app');
  const res = await fetch(`https://${config.shop}/admin/api/${config.apiVersion}/graphql.json`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Shopify-Access-Token': token},
    body: JSON.stringify({query, variables}),
  });
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error(`Admin API error: ${JSON.stringify(body.errors || res.status)}`);
  return body.data;
}

/** True if the customer is a contact of the company. */
export async function customerBelongsToCompany(customerId, companyId) {
  const data = await adminGraphql(
    `query($id: ID!) { customer(id: $id) { companyContactProfiles { company { id } } } }`,
    {id: customerId},
  );
  return (data.customer?.companyContactProfiles || []).some((p) => p.company?.id === companyId);
}

/** Option B: set or clear the company's tax override metafield. */
export async function setCompanyOverride(companyId, taxable) {
  if (taxable) {
    const data = await adminGraphql(
      `mutation($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { userErrors { field message } } }`,
      {m: [{ownerId: companyId, namespace: config.metafieldNamespace, key: config.metafieldKey,
        type: 'single_line_text_field', value: config.taxableValue}]},
    );
    const errors = data.metafieldsSet.userErrors;
    if (errors.length) throw new Error(`metafieldsSet: ${JSON.stringify(errors)}`);
  } else {
    const data = await adminGraphql(
      `mutation($m: [MetafieldIdentifierInput!]!) { metafieldsDelete(metafields: $m) { userErrors { field message } } }`,
      {m: [{ownerId: companyId, namespace: config.metafieldNamespace, key: config.metafieldKey}]},
    );
    const errors = data.metafieldsDelete.userErrors;
    if (errors.length) throw new Error(`metafieldsDelete: ${JSON.stringify(errors)}`);
  }
}

/** The company's external ID and the backup copy in the company metafield. */
export async function getCompanyIds(companyId) {
  const data = await adminGraphql(
    `query($id: ID!, $ns: String!, $key: String!) {
      company(id: $id) { externalId metafield(namespace: $ns, key: $key) { value } }
    }`,
    {id: companyId, ns: config.backupNamespace, key: config.backupKey},
  );
  if (!data.company) throw new Error(`Company not found: ${companyId}`);
  return {externalId: data.company.externalId || null, backup: data.company.metafield?.value || null};
}

export async function setCompanyBackup(companyId, value) {
  const data = await adminGraphql(
    `mutation($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { userErrors { field message } } }`,
    {m: [{ownerId: companyId, namespace: config.backupNamespace, key: config.backupKey,
      type: 'single_line_text_field', value}]},
  );
  const errors = data.metafieldsSet.userErrors;
  if (errors.length) throw new Error(`metafieldsSet: ${JSON.stringify(errors)}`);
}

export async function setCompanyExternalId(companyId, externalId) {
  const data = await adminGraphql(
    `mutation($id: ID!, $input: CompanyInput!) {
      companyUpdate(companyId: $id, input: $input) { userErrors { field message code } }
    }`,
    {id: companyId, input: {externalId}},
  );
  const errors = data.companyUpdate.userErrors;
  if (errors.length) throw new Error(`companyUpdate: ${JSON.stringify(errors)}`);
}
