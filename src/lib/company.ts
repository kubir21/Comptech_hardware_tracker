/**
 * Business details printed on receipts. Kept in code, not env, because they are
 * public facts that should be reviewed in a diff, not secrets.
 *
 * Fields left null are not printed at all, so a receipt never shows a dummy
 * GSTIN or footer to a customer. Fill them in when Comptech confirms them.
 */
export const COMPANY = {
  name: "Comptech Enterprises",
  // Placeholder: GSTIN to be shared by Comptech. Printed under the name when set.
  gstin: null as string | null,
  // Placeholder: footer or terms line for the bottom of every receipt.
  footer: null as string | null,
  address: null as string | null,
  phone: null as string | null,
  email: null as string | null,
} as const;
