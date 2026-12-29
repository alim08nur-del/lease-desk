// Lease Desk: IFRS 16 lessee calculations. Pure functions, no DOM.
// All money is handled in integer cents inside the schedule so that
// rounding is exact and totals always reconcile with the rows.

export const DEFAULTS = Object.freeze({
  timing: "arrears",
  rate_convention: "nominal",
  initial_direct_costs: 0,
  prepaid: 0,
  incentives: 0,
  residual_guarantee: 0,
  currency: "",
});

const NUMERIC_FIELDS = [
  "payment", "periods", "rate_annual_pct", "payments_per_year",
  "initial_direct_costs", "prepaid", "incentives", "residual_guarantee",
  "depreciation_periods",
];

/** Round to 2 decimals (half away from zero). */
export function round2(x) {
  const s = Math.sign(x) || 1;
  return (s * Math.round(Math.abs(x) * 100 + 1e-9)) / 100;
}

function toCents(x) {
  const s = Math.sign(x) || 1;
  return s * Math.round(Math.abs(x) * 100 + 1e-9);
}

function fromCents(c) {
  return c / 100;
}

/** Convert form-like values (strings) to numbers and apply defaults. */
export function normalizeInputs(raw = {}) {
  const out = { ...DEFAULTS };
  for (const [k, v] of Object.entries(raw || {})) {
    if (v === undefined || v === null || v === "") continue;
    out[k] = NUMERIC_FIELDS.includes(k) && typeof v === "string" ? Number(v.trim()) : v;
  }
  if (out.depreciation_periods === undefined) out.depreciation_periods = out.periods;
  if (typeof out.timing === "string") out.timing = out.timing.toLowerCase();
  if (typeof out.rate_convention === "string") out.rate_convention = out.rate_convention.toLowerCase();
  out.currency = out.currency == null ? "" : String(out.currency);
  return out;
}

/** Interest rate per payment period, as a decimal. */
export function periodRate(rate_annual_pct, payments_per_year, convention = "nominal") {
  const r = Number(rate_annual_pct) / 100;
  const m = Number(payments_per_year);
  if (r === 0) return 0;
  return convention === "effective" ? Math.pow(1 + r, 1 / m) - 1 : r / m;
}

/** Discount factor for k periods at rate r. Works for r = 0. */
function df(r, k) {
  return Math.pow(1 + r, -k);
}

/**
 * Present value of the payments not yet paid at commencement.
 * arrears: payments at t = 1..n; advance: t = 0..n-1, the t = 0 payment
 * is paid at commencement so it is excluded. Residual guarantee at t = n.
 */
export function leaseLiabilityExact(inputs) {
  const i = normalizeInputs(inputs);
  const r = periodRate(i.rate_annual_pct, i.payments_per_year, i.rate_convention);
  const n = i.periods;
  const last = i.timing === "advance" ? n - 1 : n;
  // Amounts are paid in whole cents, so discount the cent-rounded amounts.
  const P = round2(i.payment);
  let pv = 0;
  for (let k = 1; k <= last; k++) pv += P * df(r, k);
  pv += round2(i.residual_guarantee || 0) * df(r, n);
  return pv;
}

/**
 * Build the full schedule. Liability rows run over the lease term; the
 * right-of-use depreciation runs over depreciation_periods. Row count is
 * the larger of the two.
 *
 * Row payment meaning: the cash that reduces the liability at the END of
 * that period. For "advance" leases, the payment made at the start of
 * period k+1 is the same date as the end of period k, so row k carries
 * the payment for period k+1, and the last row carries only the residual
 * guarantee. The first advance payment is not in any row: it was paid at
 * commencement and went straight into the right-of-use asset.
 */
export function buildSchedule(inputs) {
  const i = normalizeInputs(inputs);
  const n = i.periods;
  const D = i.depreciation_periods;
  const r = periodRate(i.rate_annual_pct, i.payments_per_year, i.rate_convention);
  const P = toCents(i.payment);
  const RG = toCents(i.residual_guarantee || 0);
  const advance = i.timing === "advance";

  const liabilityC = toCents(leaseLiabilityExact(i));
  const atCommencementC = (advance ? P : 0) + toCents(i.prepaid || 0);
  const rouC = liabilityC + atCommencementC + toCents(i.initial_direct_costs || 0) - toCents(i.incentives || 0);

  // Cash that reduces the liability at the end of each period, in cents.
  const pay = [0];
  for (let k = 1; k <= n; k++) pay.push(advance ? (k < n ? P : RG) : (k < n ? P : P + RG));
  // Exact (unrounded) liability after each period, worked backwards from 0
  // at the end. Rounding each closing balance from this exact value keeps
  // per-row rounding from compounding over long schedules.
  const exact = new Array(n + 1).fill(0);
  for (let k = n; k >= 1; k--) exact[k - 1] = (exact[k] + pay[k]) / (1 + r);

  const rows = [];
  let open = liabilityC;
  let rouLeft = rouC;
  // Straight line on a cumulative basis: each row is within a cent of the
  // others, so the last row never absorbs more than a cent of rounding.
  const depTo = (k) => (D > 0 ? Math.round((rouC * k) / D) : 0);
  const count = Math.max(n, D);
  const t = { payment: 0, interest: 0, principal: 0, depreciation: 0 };

  for (let k = 1; k <= count; k++) {
    let payment = 0, interest = 0, principal = 0, closing = 0;
    if (k <= n) {
      payment = pay[k];
      if (k < n) {
        closing = Math.round(exact[k]);
        // Never show negative interest from rounding.
        if (payment - open + closing < 0) closing = open - payment;
        principal = open - closing;
        interest = payment - principal;
      } else {
        // Last period absorbs rounding: the liability closes at exactly 0.
        principal = open;
        interest = payment - open;
        closing = 0;
      }
    }
    let dep = 0;
    if (k <= D) {
      dep = k < D ? depTo(k) - depTo(k - 1) : rouLeft;
      rouLeft -= dep;
    }
    t.payment += payment; t.interest += interest; t.principal += principal; t.depreciation += dep;
    rows.push({
      period: k,
      opening_liability: fromCents(k <= n ? open : 0),
      payment: fromCents(payment),
      interest: fromCents(interest),
      principal: fromCents(principal),
      closing_liability: fromCents(closing),
      depreciation: fromCents(dep),
      rou_closing: fromCents(rouLeft),
    });
    open = closing;
  }

  return {
    rows,
    totals: {
      payment: fromCents(t.payment),
      interest: fromCents(t.interest),
      principal: fromCents(t.principal),
      depreciation: fromCents(t.depreciation),
      expense: fromCents(t.interest + t.depreciation),
    },
    opening: {
      lease_liability: fromCents(liabilityC),
      rou_asset: fromCents(rouC),
      paid_at_commencement: fromCents(atCommencementC),
    },
  };
}

/** Summary figures for the lease. */
export function calculateLease(inputs) {
  const i = normalizeInputs(inputs);
  const s = buildSchedule(i);
  const r = periodRate(i.rate_annual_pct, i.payments_per_year, i.rate_convention);
  const first = s.rows[0] || { interest: 0, depreciation: 0 };
  const firstDep = s.rows.length ? s.rows[0].depreciation : 0;
  return {
    lease_liability: s.opening.lease_liability,
    rou_asset: s.opening.rou_asset,
    period_rate: r,
    period_rate_pct: round2(r * 100 * 10000) / 10000,
    payments_in_liability: s.totals.payment,
    paid_at_commencement: s.opening.paid_at_commencement,
    // All lease cash: every periodic payment plus the residual guarantee.
    total_payments: fromCents(toCents(i.payment) * i.periods + toCents(i.residual_guarantee || 0)),
    total_interest: s.totals.interest,
    depreciation_per_period: firstDep,
    total_depreciation: s.totals.depreciation,
    total_expense: s.totals.expense,
    first_period_expense: round2(first.interest + first.depreciation),
    periods: i.periods,
    depreciation_periods: i.depreciation_periods,
    payments_per_year: i.payments_per_year,
    timing: i.timing,
    rate_convention: i.rate_convention,
    currency: i.currency,
  };
}
