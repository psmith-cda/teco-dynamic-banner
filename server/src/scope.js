// Optional allow list of companies the server may act on, for testing.
// Accepts numeric IDs (664338564) or GIDs (gid://shopify/Company/664338564),
// separated by commas or spaces. Empty means every company.

export function parseCompanyList(text) {
  return new Set(
    String(text || '')
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => (/^\d+$/.test(s) ? `gid://shopify/Company/${s}` : s)),
  );
}

export function makeScope(text) {
  const ids = parseCompanyList(text);
  return {
    limited: ids.size > 0,
    ids,
    includes: (companyId) => ids.size === 0 || ids.has(companyId),
  };
}
