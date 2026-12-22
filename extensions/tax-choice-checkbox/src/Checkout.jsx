import '@shopify/ui-extensions/preact';
import {render} from 'preact';
import {useEffect, useState} from 'preact/hooks';

const SERVER = 'https://teco-tax-choice.onrender.com/api/tax-choice';
const NAMESPACE = '$app';
const KEY = 'tax_choice';
const TAXABLE = 'Taxable';
// Hidden cart line property (a leading underscore hides it from the buyer).
// Changing a line makes checkout ask Avalara for a fresh tax calculation, and
// tax apps can be set up to read it from the calculation request.
const LINE_PROPERTY = '_tax_choice';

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

const lineMarked = (line) => (line.attributes || []).some((a) => a.key === LINE_PROPERTY && a.value === TAXABLE);
const linesNeedingChange = (taxable) => (shopify.lines.value || []).filter((l) => lineMarked(l) !== taxable);

// Adds or removes the hidden property on every cart line. Each change makes
// checkout recalculate tax, so this runs after the company ID has switched.
// Other properties on the line are kept.
async function markLines(taxable) {
  const lines = linesNeedingChange(taxable);
  if (lines.length === 0) return;
  if (shopify.instructions?.value?.lines?.canUpdateCartLine === false) throw new Error('lines_locked');
  for (const line of lines) {
    // Look the line up again: IDs can change after each update.
    const current = (shopify.lines.value || []).find((l) => l.id === line.id) || line;
    const others = (current.attributes || []).filter((a) => a.key !== LINE_PROPERTY);
    const result = await shopify.applyCartLinesChange({
      type: 'updateCartLine',
      id: current.id,
      attributes: taxable ? [...others, {key: LINE_PROPERTY, value: TAXABLE}] : others,
    });
    if (result.type === 'error') throw new Error(result.message);
  }
}

// Saving the choice on the checkout copies it onto the order (for NetSuite).
async function saveOnCheckout(taxable) {
  const result = await shopify.applyMetafieldChange(
    taxable
      ? {type: 'updateCartMetafield', metafield: {namespace: NAMESPACE, key: KEY, value: TAXABLE, type: 'single_line_text_field'}}
      : {type: 'removeCartMetafield', namespace: NAMESPACE, key: KEY},
  );
  if (result.type === 'error') throw new Error(result.message);
}

// Order matters: switch the company ID first, then change the lines so the
// recalculation sees the new ID, then record the choice.
async function applyChoice(companyId, taxable) {
  await tellServer(companyId, taxable);
  await markLines(taxable);
  await saveOnCheckout(taxable);
}

// Best effort: put everything back to "not taxable".
async function undoTaxable(companyId) {
  await tellServer(companyId, false).catch(() => {});
  await markLines(false).catch(() => {});
  await saveOnCheckout(false).catch(() => {});
}

function TaxChoice() {
  const s = shopify.settings.value || {};
  // Only present for B2B buyers, and only with protected customer data access.
  const company = shopify.buyerIdentity?.purchasingCompany?.value?.company;
  const lines = shopify.lines?.value || [];
  const [checked, setChecked] = useState(savedChoice);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const visible = s.show_checkbox === true && Boolean(company) && companyAllowed(s.only_company_ids, company.id);

  // Coming back to a checkout with the box already ticked: tell the server
  // again, since an unused tick is undone after a time limit, and make sure
  // every line is marked. If that fails, untick so the box never says
  // "taxable" when it isn't.
  useEffect(() => {
    if (!visible || !savedChoice()) return;
    (async () => {
      try {
        await tellServer(company.id, true);
        await markLines(true);
      } catch (err) {
        setChecked(false);
        setError(errorMessage(err));
        await undoTaxable(company.id);
      }
    })();
  }, [visible, company?.id]);

  // Lines added after the box was ticked get the property too.
  const unmarked = checked && !saving ? lines.filter((l) => !lineMarked(l)).length : 0;
  useEffect(() => {
    if (visible && unmarked > 0) markLines(true).catch(() => {});
  }, [visible, unmarked]);

  // Hidden unless switched on, and only for B2B buyers.
  if (!visible) return null;

  const onChange = async (event) => {
    const taxable = event.currentTarget.checked;
    setChecked(taxable);
    setSaving(true);
    setError('');
    try {
      await applyChoice(company.id, taxable);
    } catch (err) {
      setError(errorMessage(err));
      if (taxable) {
        // Don't leave the company switched when the checkout wasn't updated.
        setChecked(false);
        await undoTaxable(company.id);
      } else {
        setChecked(true);
      }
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
