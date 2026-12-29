// Edge cases: long schedules, extreme rates, sub-cent amounts, rounding drift.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSchedule, calculateLease } from "../calc/ifrs16.js";
import { validateInputs } from "../calc/validate.js";

const c = (x) => Math.round(x * 100);

function invariants(inp) {
  const s = buildSchedule(inp);
  const sum = calculateLease(inp);
  const n = Number(inp.periods);
  let prev = s.opening.lease_liability;
  let tp = 0, ti = 0, tr = 0, td = 0;
  s.rows.forEach((r, k) => {
    for (const v of Object.values(r)) { assert.ok(Number.isFinite(v)); assert.ok(!Object.is(v, -0)); }
    if (k < n) {
      assert.equal(c(r.opening_liability), c(prev), `opening row ${k + 1}`);
      assert.ok(r.interest >= 0, `interest row ${k + 1} is ${r.interest}`);
    }
    assert.equal(c(r.interest) + c(r.principal), c(r.payment), `row ${k + 1}`);
    prev = r.closing_liability;
    tp += c(r.payment); ti += c(r.interest); tr += c(r.principal); td += c(r.depreciation);
  });
  const last = s.rows[s.rows.length - 1];
  assert.equal(c(last.closing_liability), 0);
  assert.equal(c(last.rou_closing), 0);
  assert.equal(tp, c(s.totals.payment));
  assert.equal(ti, c(s.totals.interest));
  assert.equal(tr, c(s.opening.lease_liability));
  assert.equal(td, c(s.opening.rou_asset));
  assert.equal(ti, c(sum.total_interest));
  return { s, sum };
}

// Last liability row: interest within 2 cents of opening x rate (no drift).
function noInterestDrift(s, sum, n) {
  const r = s.rows[n - 1];
  const expected = c(r.opening_liability) * sum.period_rate;
  assert.ok(Math.abs(c(r.interest) - expected) <= 2, `last row interest ${r.interest}, expected about ${expected / 100}`);
}

test("600 monthly periods at 100%: no rounding drift, no negative interest", () => {
  for (const timing of ["arrears", "advance"]) {
    const inp = { payment: 1000, periods: 600, rate_annual_pct: 100, payments_per_year: 12, timing };
    const { s, sum } = invariants(inp);
    noInterestDrift(s, sum, 600);
  }
});

test("600 annual periods at 100% and long low-rate schedules stay exact", () => {
  for (const inp of [
    { payment: 1000, periods: 600, rate_annual_pct: 100, payments_per_year: 1 },
    { payment: 1234.57, periods: 600, rate_annual_pct: 7, payments_per_year: 12, depreciation_periods: 599 },
    { payment: 0.01, periods: 600, rate_annual_pct: 6, payments_per_year: 12 },
  ]) {
    const { s, sum } = invariants(inp);
    noInterestDrift(s, sum, 600);
  }
});

test("depreciation: last row differs from the others by at most a cent", () => {
  for (const inp of [
    { payment: 1000, periods: 600, rate_annual_pct: 0.0001, payments_per_year: 12 },
    { payment: 1000, periods: 36, rate_annual_pct: 6, payments_per_year: 12, depreciation_periods: 600 },
  ]) {
    const { s } = invariants(inp);
    const D = s.rows.length;
    const dep = s.rows.map((r) => c(r.depreciation));
    assert.ok(Math.max(...dep) - Math.min(...dep) <= 1, `depreciation spread ${Math.min(...dep)}..${Math.max(...dep)} over ${D}`);
  }
});

test("payment with fractions of a cent: summary matches the schedule", () => {
  const inp = { payment: 10.005, periods: 600, rate_annual_pct: 6, payments_per_year: 12 };
  const { s, sum } = invariants(inp);
  assert.equal(c(sum.total_payments), c(s.totals.payment));
  noInterestDrift(s, sum, 600);
});

test("payment below half a cent is rejected", () => {
  const v = validateInputs({ payment: 0.004, periods: 36, rate_annual_pct: 6, payments_per_year: 12 });
  assert.equal(v.ok, false);
  assert.equal(v.errors[0].field, "payment");
});

test("one period, in advance: liability zero, nothing divides by zero", () => {
  const { s, sum } = invariants({ payment: 1000, periods: 1, rate_annual_pct: 6, payments_per_year: 12, timing: "advance" });
  assert.equal(sum.lease_liability, 0);
  assert.equal(sum.rou_asset, 1000);
  assert.equal(s.rows.length, 1);
});

test("calc_vat: blank amount or rate is an error, not a silent 0", async () => {
  const { TOOLS } = await import("../lease-tools.js");
  for (const args of [
    { amount: "", rate_pct: 20, mode: "add" },
    { amount: " ", rate_pct: 20, mode: "extract" },
    { amount: 100, rate_pct: "", mode: "add" },
  ]) {
    const r = TOOLS.calc_vat.run(args);
    assert.equal(r.ok, false, JSON.stringify(args));
  }
  const { net, vat, gross } = TOOLS.calc_vat.run({ amount: 100, rate_pct: 0, mode: "add" });
  assert.deepEqual({ net, vat, gross }, { net: 100, vat: 0, gross: 100 });
});
