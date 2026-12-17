import '@shopify/ui-extensions/preact';
import {render} from 'preact';
import {useEffect, useState} from 'preact/hooks';

const SERVER = 'https://teco-tax-choice.onrender.com/api/tax-choice';
const NAMESPACE = '$app';
const KEY = 'tax_choice';
const TAXABLE = 'Taxable';

export default async () => {
  render(<TaxChoice />, document.body);
};

function savedChoice() {
  const entry = (shopify.appMetafields.value || []).find(
    (e) => e.target.type === 'cart' && e.metafield.key === KEY,
  );
  return entry?.metafield.value === TAXABLE;
}

async function tellServer(companyId, taxable) {
  const token = await shopify.sessionToken.get();
  const res = await fetch(SERVER, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`},
    body: JSON.stringify({companyId, taxable}),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.ok) throw new Error(body.error || `HTTP ${res.status}`);
}

// "Only show to company IDs" setting: numeric IDs or GIDs, comma separated.
function companyAllowed(setting, companyId) {
  const ids = String(setting || '').split(/[\s,]+/).filter(Boolean)
    .map((s) => (/^\d+$/.test(s) ? `gid://shopify/Company/${s}` : s));
  return ids.length === 0 || ids.includes(companyId);
}

function errorMessage(err) {
  return ['no_external_id', 'not_enabled'].includes(err?.message)
    ? "Tax choice isn't available for your account yet. Please contact us."
    : "We couldn't save your tax choice. Please try again.";
}

// Saving the choice on the checkout also copies it onto the order (for NetSuite)
// and makes checkout recalculate tax.
async function saveOnCheckout(taxable) {
  const result = await shopify.applyMetafieldChange(
    taxable
      ? {type: 'updateCartMetafield', metafield: {namespace: NAMESPACE, key: KEY, value: TAXABLE, type: 'single_line_text_field'}}
      : {type: 'removeCartMetafield', namespace: NAMESPACE, key: KEY},
  );
  if (result.type === 'error') throw new Error(result.message);
}

function TaxChoice() {
  const s = shopify.settings.value || {};
  // Only present for B2B buyers, and only with protected customer data access.
  const company = shopify.buyerIdentity?.purchasingCompany?.value?.company;
  const [checked, setChecked] = useState(savedChoice);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const visible = s.show_checkbox === true && Boolean(company) && companyAllowed(s.only_company_ids, company.id);

  // Coming back to a checkout with the box already ticked: tell the server
  // again, since an unused tick is undone after a time limit. If that fails,
  // untick so the box never says "taxable" when it isn't.
  useEffect(() => {
    if (!visible || !savedChoice()) return;
    tellServer(company.id, true).catch(async (err) => {
      setChecked(false);
      setError(errorMessage(err));
      await saveOnCheckout(false).catch(() => {});
    });
  }, [visible, company?.id]);

  // Hidden unless switched on, and only for B2B buyers.
  if (!visible) return null;

  const onChange = async (event) => {
    const taxable = event.currentTarget.checked;
    setChecked(taxable);
    setSaving(true);
    setError('');
    try {
      await tellServer(company.id, taxable);
      await saveOnCheckout(taxable);
    } catch (err) {
      setChecked(!taxable);
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <s-stack direction="block" gap="small">
      <s-checkbox
        label={s.label || 'Purchase for internal use (taxable)'}
        checked={checked}
        disabled={saving}
        onChange={onChange}
      />
      {s.help_text && <s-text color="subdued">{s.help_text}</s-text>}
      {error && <s-banner tone="critical">{error}</s-banner>}
    </s-stack>
  );
}
