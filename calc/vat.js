// Lease Desk: VAT helpers. The rate is always an input.
// VAT is shown for information only; it is not part of the IFRS 16
// lease liability (recoverable VAT is not a lease payment).

import { round2 } from "./ifrs16.js";

/**
 * mode "add": amount is net, VAT is added on top.
 * mode "extract": amount is gross, VAT is taken out of it.
 */
export function calcVat({ amount, rate_pct, mode = "add" } = {}) {
  const a = Number(amount);
  const r = Number(rate_pct) / 100;
  if (!Number.isFinite(a) || !Number.isFinite(r)) throw new Error("amount and rate_pct must be numbers");
  if (mode === "add") {
    const net = round2(a);
    const vat = round2(net * r);
    return { net, vat, gross: round2(net + vat) };
  }
  if (mode === "extract") {
    const gross = round2(a);
    const vat = round2((gross * r) / (1 + r));
    return { net: round2(gross - vat), vat, gross };
  }
  throw new Error('mode must be "add" or "extract"');
}

/** VAT added on each schedule payment (payments treated as net amounts). */
export function vatOnSchedule(rows, rate_pct) {
  return (rows || []).map((row) => {
    const v = calcVat({ amount: row.payment, rate_pct, mode: "add" });
    return { period: row.period, payment: row.payment, vat: v.vat, gross: v.gross };
  });
}
