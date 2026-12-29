import test from "node:test";
import assert from "node:assert/strict";
import { commencementEntry, periodEntries, yearTotals } from "../calc/journal.js";
import { buildSchedule, calculateLease } from "../calc/ifrs16.js";

const BASE = { payment: 10000, periods: 5, rate_annual_pct: 5, payments_per_year: 1 };
const amount = (e, account, side) => (e.lines.find((l) => l.account === account) || { [side]: 0 })[side];

test("commencement entry for the default lease, worked out by hand", () => {
  const e = commencementEntry(BASE);
  assert.equal(amount(e, "Right-of-use asset", "debit"), 43294.77);
  assert.equal(amount(e, "Lease liability", "credit"), 43294.77);
  assert.equal(e.lines.length, 2);
});

test("commencement entry carries every part of the asset", () => {
  const e = commencementEntry({ ...BASE, timing: "advance", initial_direct_costs: 500, prepaid: 1000, incentives: 300 });
  assert.equal(amount(e, "Cash (first payment)", "credit"), 10000);
  assert.equal(amount(e, "Prepaid lease payments", "credit"), 1000);
  assert.equal(amount(e, "Cash (initial direct costs)", "credit"), 500);
  assert.equal(amount(e, "Cash (incentives received)", "debit"), 300);
  assert.equal(e.total_debit, e.total_credit);
});

test("period 1 of the default lease", () => {
  const [pay, dep] = periodEntries(BASE, 1);
  assert.equal(amount(pay, "Interest expense", "debit"), 2164.74);
  assert.equal(amount(pay, "Lease liability", "debit"), 7835.26);
  assert.equal(amount(pay, "Cash", "credit"), 10000);
  assert.equal(amount(dep, "Depreciation expense", "debit"), 8658.95);
});

test("every entry balances over many leases", () => {
  for (const timing of ["arrears", "advance"])
    for (const m of [1, 2, 4, 12])
      for (const rate of [0, 0.7, 12, 38])
        for (const periods of [1, 2, 7, 36])
          for (const extra of [{}, { residual_guarantee: 9000 }, { incentives: 50, prepaid: 77.77, initial_direct_costs: 3.33 }, { depreciation_periods: periods + 3 }]) {
            const lease = { payment: 1234.56, periods, rate_annual_pct: rate, payments_per_year: m, timing, ...extra };
            const all = [commencementEntry(lease)];
            for (let k = 1; k <= buildSchedule(lease).rows.length; k++) all.push(...periodEntries(lease, k));
            for (const e of all) {
              assert.equal(e.total_debit, e.total_credit, `${e.title} ${JSON.stringify(lease)}`);
              for (const l of e.lines) assert.ok(l.debit >= 0 && l.credit >= 0);
            }
          }
});

test("lease years add up to the schedule and split the liability", () => {
  const lease = { payment: 1000, periods: 36, rate_annual_pct: 12, payments_per_year: 12 };
  const { opening, years } = yearTotals(lease);
  const s = buildSchedule(lease);
  assert.equal(years.length, 3);
  const sum = (k) => Math.round(years.reduce((t, y) => t + y[k] * 100, 0)) / 100;
  assert.equal(sum("interest"), s.totals.interest);
  assert.equal(sum("depreciation"), s.totals.depreciation);
  assert.equal(sum("payment"), 36000);
  assert.equal(years[0].closing_liability, s.rows[11].closing_liability);
  assert.equal(opening.lease_liability, calculateLease(lease).lease_liability);
  for (const y of [opening, ...years]) {
    const total = y.closing_liability ?? y.lease_liability;
    assert.equal(Math.round((y.current_portion + y.non_current_portion) * 100), Math.round(total * 100));
  }
  assert.equal(years[1].non_current_portion, 0);
  assert.equal(years[2].closing_liability, 0);
});

test("a part year at the end is its own lease year", () => {
  const { years } = yearTotals({ payment: 500, periods: 7, rate_annual_pct: 6, payments_per_year: 4 });
  assert.equal(years.length, 2);
  assert.equal(years[1].payment, 1500);
});

test("there is no entry past the end of the lease", () => {
  assert.deepEqual(periodEntries(BASE, 6), []);
});
