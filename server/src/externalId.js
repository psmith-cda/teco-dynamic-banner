// Option C: while a buyer has the taxable box ticked, the company's external ID
// is changed to <prefix><original ID> (e.g. TAXABLE-1352827). Avalara finds no
// exemption certificate under that code, so the order is taxed. The original ID
// is kept in a company metafield and put back when the box is unticked, when
// the order is placed, or when the tick expires.

export class SwitchError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * shopify: {getCompanyIds, setCompanyBackup, setCompanyExternalId}
 * store:   {withCompanyLock(companyId, fn(tx)), expirePending(ttlMinutes)}
 *          tx: {addPending(customerId), removePending(customerId), countPending()}
 */
export function createExternalIdSwitch({shopify, store, prefix}) {
  const isTemporary = (id) => typeof id === 'string' && id.startsWith(prefix);

  async function makeTaxable(companyId) {
    const {externalId, backup} = await shopify.getCompanyIds(companyId);
    if (isTemporary(externalId)) return {changed: false, externalId};
    if (!externalId) throw new SwitchError('no_external_id', `${companyId} has no external ID`);
    // Back up the current ID first. If the ID changed since the last backup
    // (e.g. NetSuite reassigned it), the current one is the right one to keep.
    if (backup !== externalId) await shopify.setCompanyBackup(companyId, externalId);
    const temporary = `${prefix}${externalId}`;
    await shopify.setCompanyExternalId(companyId, temporary);
    return {changed: true, externalId: temporary, previous: externalId};
  }

  async function restore(companyId) {
    const {externalId, backup} = await shopify.getCompanyIds(companyId);
    if (!isTemporary(externalId)) return {changed: false, externalId};
    // The backup is the source of truth; the part after the prefix is the
    // same value and is only used if the backup is missing.
    const original = backup || externalId.slice(prefix.length);
    if (!original) throw new SwitchError('no_backup', `${companyId} has no backup ID to restore`);
    await shopify.setCompanyExternalId(companyId, original);
    const note = backup && backup !== externalId.slice(prefix.length)
      ? `backup ${backup} differs from ${externalId}` : undefined;
    return {changed: true, externalId: original, previous: externalId, note};
  }

  // Put the real ID back only once no other buyer of the company still has
  // the box ticked.
  async function release(tx, companyId, customerId) {
    if (customerId) await tx.removePending(customerId);
    if ((await tx.countPending()) > 0) return {changed: false, waitingOnOtherBuyers: true};
    return restore(companyId);
  }

  return {
    /** Buyer ticked or unticked the box. */
    choose(companyId, customerId, taxable) {
      return store.withCompanyLock(companyId, async (tx) => {
        if (!taxable) return release(tx, companyId, customerId);
        await tx.addPending(customerId); // rolled back if the change below fails
        return makeTaxable(companyId);
      });
    },

    /** An order was placed for the company. */
    orderPlaced(companyId, customerId) {
      return store.withCompanyLock(companyId, (tx) => release(tx, companyId, customerId));
    },

    /** Undo ticks that never became orders. Returns one result per company. */
    async expire(ttlMinutes) {
      const companies = await store.expirePending(ttlMinutes);
      const results = [];
      for (const companyId of companies) {
        try {
          results.push({companyId, ...(await store.withCompanyLock(companyId, (tx) => release(tx, companyId, null)))});
        } catch (err) {
          results.push({companyId, error: err.message});
        }
      }
      return results;
    },
  };
}
