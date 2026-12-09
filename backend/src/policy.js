// Owner-approved policy facts used in server messages. Legal wording needs review before release.
export const POLICY = {
  returnsDays: 30,
  deliveryUk: '3 to 5 working days',
  deliveryInternational: '8 to 10 days',
  preorderWorkingDays: 20,
  sampleWeeks: '2 to 3 weeks',
  bulkWeeks: '4 to 6 weeks',
  tradePayment: '50% in advance and 50% at shipment',
  duties: 'Any customs or import duties are payable by the recipient where they apply.'
};
/** @param {string} country @param {boolean} preorder */
export function deliveryLine(country, preorder) {
  const transit = country === 'GB' ? POLICY.deliveryUk : POLICY.deliveryInternational;
  const base = preorder
    ? `Pre-order items are expected to be available within ${POLICY.preorderWorkingDays} working days; delivery time of ${transit} follows.`
    : `Estimated delivery: ${transit} after dispatch.`;
  return country === 'GB' ? base : `${base} ${POLICY.duties}`;
}
