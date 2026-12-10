import {useEffect, useState} from 'preact/hooks';

const TONES = ['info', 'success', 'warning', 'critical'];
const API = 'shopify://customer-account/api/2026-10/graphql.json';

// Placeholder fallbacks used until the merchant fills in the editor settings.
const DEFAULTS = {
  profile: {heading: 'Welcome back, {first_name}', message: 'Keep your details up to date so we can reach you about your orders.'},
  'order-status': {heading: 'Thanks for your order {order_name}', message: 'We will email you as soon as it ships.'},
  'order-index': {heading: 'Your orders, {first_name}', message: 'Track shipments and reorder in one click.'},
};

function isLive(startsAt, endsAt) {
  const now = Date.now();
  if (startsAt && now < Date.parse(startsAt)) return false;
  if (endsAt && now > Date.parse(endsAt)) return false;
  return true;
}

function fill(text, vars) {
  return (text || '')
    .replace(/\{(\w+)\}/g, (_, key) => vars[key] ?? '')
    .replace(/\s+([,.!?])/g, '$1') // tidy "Welcome back ," when a value is missing
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const normalize = (tag) => tag.trim().toLowerCase();
const parseTags = (list) => (list || '').split(',').map(normalize).filter(Boolean);

async function query(field) {
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({query: `{ customer { ${field} } }`}),
    });
    const {data, errors} = await res.json();
    const value = data?.customer?.[field];
    if (errors?.length || value === undefined || value === null) return {ok: false};
    return {ok: true, value};
  } catch {
    return {ok: false};
  }
}

// Customers who open the order status page from an email link without logging in
// are "pre-authenticated": Shopify refuses customer data for them, so don't ask.
function isPreAuthenticated() {
  return shopify.authenticationState?.value === 'pre_authenticated';
}

// Asks only for what this banner uses, in separate requests,
// so a refused name can't block the tag check.
// `ok: false` means the tags couldn't be read.
async function fetchCustomer({needName, needTags}) {
  if (isPreAuthenticated()) return {ok: false, firstName: '', tags: []};
  const [name, tags] = await Promise.all([
    needName ? query('firstName') : {ok: true, value: ''},
    needTags ? query('tags') : {ok: true, value: []},
  ]);
  return {
    ok: tags.ok,
    firstName: name.ok ? name.value : '',
    tags: tags.ok ? tags.value.map(normalize) : [],
  };
}

// Returns true/false once the customer is loaded; null while still loading.
function matchesTagRules(customer, showTags, hideTags) {
  if (!showTags.length && !hideTags.length) return true;
  if (!customer) return null;
  // Can't tell who this is, so keep a tag-limited banner hidden.
  if (!customer.ok) return false;
  if (hideTags.some((t) => customer.tags.includes(t))) return false;
  if (showTags.length && !showTags.some((t) => customer.tags.includes(t))) return false;
  return true;
}

export function Banner({page, orderName = ''}) {
  const s = shopify.settings.value || {};
  const defaults = DEFAULTS[page];
  const storageKey = `dismissed:${page}:${s.heading || ''}:${s.message || ''}`;

  const [customer, setCustomer] = useState(null);
  const [loggingIn, setLoggingIn] = useState(false);
  // Changes to fully_authenticated after the visitor logs in, which re-runs the lookup.
  const authState = shopify.authenticationState?.value;
  const [dismissed, setDismissed] = useState(false);

  const showTags = parseTags(s.show_tags);
  const hideTags = parseTags(s.hide_tags);
  const needTags = showTags.length > 0 || hideTags.length > 0;
  const needName = /\{first_name\}/.test(`${s.heading ?? defaults.heading} ${s.message ?? defaults.message}`);

  useEffect(() => {
    if (!needName && !needTags) return;
    fetchCustomer({needName, needTags}).then(setCustomer);
  }, [needName, needTags, authState]);

  useEffect(() => {
    shopify.storage?.read(storageKey).then((v) => setDismissed(Boolean(v))).catch(() => {});
  }, [storageKey]);

  // `enabled` is undefined until the merchant touches it; treat that as on.
  if (s.enabled === false || dismissed || !isLive(s.starts_at, s.ends_at)) return null;
  // Email-link visitors: their tags can't be read until they log in.
  if (needTags && authState === 'pre_authenticated') {
    if (s.login_prompt_off) return null;
    const onLogin = () => {
      setLoggingIn(true);
      // Resolves when the prompt closes, whether or not they logged in.
      shopify.requireLogin().catch(() => {}).finally(() => setLoggingIn(false));
    };
    return (
      <s-banner tone="info">
        <s-stack direction="block" gap="small">
          <s-text>{s.login_prompt_text || 'Log in to see offers for your account.'}</s-text>
          <s-button variant="secondary" loading={loggingIn} onClick={onLogin}>
            Log in
          </s-button>
        </s-stack>
      </s-banner>
    );
  }
  if (matchesTagRules(customer, showTags, hideTags) !== true) return null;

  const vars = {first_name: customer?.firstName ?? '', order_name: orderName};
  const heading = fill(s.heading ?? defaults.heading, vars);
  const message = fill(s.message ?? defaults.message, vars);
  const tone = TONES.includes(s.tone) ? s.tone : 'info';
  const showCta = s.cta_label && /^https:\/\//.test(s.cta_url || '');

  const onDismiss = () => {
    setDismissed(true);
    shopify.storage?.write(storageKey, true).catch(() => {});
  };

  return (
    <s-banner heading={heading} tone={tone} dismissible={Boolean(s.dismissible)} onDismiss={onDismiss}>
      <s-stack direction="block" gap="small">
        {message && <s-text>{message}</s-text>}
        {showCta && (
          <s-link href={s.cta_url} target="_blank">
            {s.cta_label}
          </s-link>
        )}
      </s-stack>
    </s-banner>
  );
}
