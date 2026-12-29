// Lease Desk: journal entries and lease-year totals, built from the schedule.
// Pure functions, no DOM. Every entry balances to the cent.

import { buildSchedule, normalizeInputs, round2 } from "./ifrs16.js";

const line = (account, debit, credit) => ({ account, debit: round2(debit), credit: round2(credit) });

/** Put a signed amount on the right side: positive is a debit, negative a credit. */
function signed(account, amount) {
  const a = round2(amount);
  return a >= 0 ? line(account, a, 0) : line(account, 0, -a);
}

function entry(title, lines) {
  const kept = lines.filter((l) => l.debit !== 0 || l.credit !== 0);
  const sum = (k) => round2(kept.reduce((s, l) => s + Math.round(l[k] * 100), 0) / 100);
  return { title, lines: kept, total_debit: sum("debit"), total_credit: sum("credit") };
}

/** The entry on the day the lease starts. */
export function commencementEntry(inputs) {
  const i = normalizeInputs(inputs);
  const s = buildSchedule(i);
  const first = i.timing === "advance" ? round2(i.payment) : 0;
  return entry("At commencement", [
    line("Right-of-use asset", s.opening.rou_asset, 0),
    line("Cash (incentives received)", i.incentives || 0, 0),
    line("Lease liability", 0, s.opening.lease_liability),
    line("Cash (first payment)", 0, first),
    line("Prepaid lease payments", 0, i.prepaid || 0),
    line("Cash (initial direct costs)", 0, i.initial_direct_costs || 0),
  ]);
}

/** The entries for one payment period: interest and payment, then depreciation. */
export function periodEntries(inputs, period = 1) {
  const s = buildSchedule(inputs);
  const row = s.rows[period - 1];
  if (!row) return [];
  return [
    entry(`Period ${period}: interest and payment`, [
      line("Interest expense", row.interest, 0),
      signed("Lease liability", row.principal),
      line("Cash", 0, row.payment),
    ]),
    entry(`Period ${period}: depreciation`, [
      line("Depreciation expense", row.depreciation, 0),
      line("Accumulated depreciation, right-of-use asset", 0, row.depreciation),
    ]),
  ].filter((e) => e.lines.length);
}

/**
 * Totals by lease year (12 months from commencement), with the split of the
 * closing liability into the part repaid in the next 12 months (current) and the rest.
 */
export function yearTotals(inputs) {
  const i = normalizeInputs(inputs);
  const s = buildSchedule(i);
  const m = i.payments_per_year;
  const at = (k) => (k <= 0 ? s.opening.lease_liability : k > s.rows.length ? 0 : s.rows[k - 1].closing_liability);
  const cents = (rows, k) => rows.reduce((t, r) => t + Math.round(r[k] * 100), 0);
  const years = [];
  for (let y = 0; y * m < s.rows.length; y++) {
    const rows = s.rows.slice(y * m, (y + 1) * m);
    const interest = cents(rows, "interest");
    const depreciation = cents(rows, "depreciation");
    const closing = at((y + 1) * m);
    years.push({
      year: y + 1,
      payment: cents(rows, "payment") / 100,
      interest: interest / 100,
      depreciation: depreciation / 100,
      expense: (interest + depreciation) / 100,
      closing_liability: closing,
      current_portion: round2(closing - at((y + 2) * m)),
      non_current_portion: at((y + 2) * m),
      rou_closing: rows[rows.length - 1].rou_closing,
    });
  }
  return {
    opening: {
      lease_liability: s.opening.lease_liability,
      current_portion: round2(s.opening.lease_liability - at(m)),
      non_current_portion: at(m),
    },
    years,
  };
}
