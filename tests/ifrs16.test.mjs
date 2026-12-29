import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateLease, buildSchedule, periodRate, round2 } from "../calc/ifrs16.js";

const cents = (x) => Math.round(x * 100);
const sum = (rows, k) => rows.reduce((s, r) => s + cents(r[k]), 0) / 100;

function reconciles(inputs) {
  const s = buildSchedule(inputs);
  const last = s.rows[s.rows.length - 1];
  assert.equal(last.closing_liability, 0);
  assert.equal(last.rou_closing, 0);
  assert.equal(sum(s.rows, "payment"), s.totals.payment);
  assert.equal(sum(s.rows, "interest"), s.totals.interest);
  assert.equal(sum(s.rows, "principal"), s.totals.principal);
  assert.equal(sum(s.rows, "depreciation"), s.totals.depreciation);
  // Principal repaid = opening liability; depreciation = opening asset.
  assert.equal(s.totals.principal, s.opening.lease_liability);
  assert.equal(s.totals.depreciation, s.opening.rou_asset);
  // Each row: closing = opening + interest - payment.
  for (const r of s.rows) {
    assert.equal(cents(r.closing_liability), cents(r.opening_liability) + cents(r.interest) - cents(r.payment));
  }
  return s;
}

const base = { payment: 10000, periods: 5, rate_annual_pct: 5, payments_per_year: 1 };

test("(a) annual arrears: 10,000 x 5 at 5%", () => {
  // PV = 10000 * (1 - 1.05^-5) / 0.05
  //    = 10000 * (1 - 0.783526) / 0.05 = 10000 * 4.329477 = 43,294.77
  const r = calculateLease({ ...base, timing: "arrears" });
  assert.equal(r.lease_liability, 43294.77);
  assert.equal(r.rou_asset, 43294.77);
  assert.equal(r.period_rate, 0.05);
  assert.equal(r.total_payments, 50000);
  // Interest = 50,000 - 43,294.77 = 6,705.23
  assert.equal(r.total_interest, 6705.23);
  // Depreciation 43,294.77 / 5 = 8,658.954 -> 8,658.95
  assert.equal(r.depreciation_per_period, 8658.95);
  // Year 1 interest 43,294.77 * 5% = 2,164.74 (2,164.7385)
  assert.equal(r.first_period_expense, round2(2164.74 + 8658.95));
  assert.equal(r.total_expense, round2(6705.23 + 43294.77));
  reconciles({ ...base, timing: "arrears" });
});

test("(b) annual advance: first payment at commencement", () => {
  // Liability = PV of 4 remaining payments = 10000 * (1 - 1.05^-4) / 0.05
  //           = 10000 * 3.545951 = 35,459.51
  // Asset = 35,459.51 + 10,000 paid at commencement = 45,459.51
  const inp = { ...base, timing: "advance" };
  const r = calculateLease(inp);
  assert.equal(r.lease_liability, 35459.51);
  assert.equal(r.rou_asset, 45459.51);
  assert.equal(r.paid_at_commencement, 10000);
  // Interest = 40,000 - 35,459.51 = 4,540.49
  assert.equal(r.total_interest, 4540.49);
  const s = reconciles(inp);
  assert.equal(s.rows.length, 5);
  assert.equal(s.rows[4].payment, 0); // no payment at end of the term
  assert.equal(s.totals.payment, 40000);
});

test("(c) monthly payments, nominal vs effective", () => {
  const inp = { payment: 1000, periods: 36, rate_annual_pct: 6, payments_per_year: 12 };
  // nominal: r = 6% / 12 = 0.5%; PV = 1000 * (1 - 1.005^-36) / 0.005 = 32,871.02
  const n = calculateLease({ ...inp, rate_convention: "nominal" });
  assert.equal(n.period_rate, 0.005);
  assert.equal(n.lease_liability, 32871.02);
  // effective: r = 1.06^(1/12) - 1 = 0.00486755; PV = 1000 * (1 - 1.06^-3) / r
  //   1.06^-3 = 0.839619; (1 - 0.839619) / 0.00486755 = 32.94896 -> 32,948.96
  const e = calculateLease({ ...inp, rate_convention: "effective" });
  assert.ok(Math.abs(e.period_rate - 0.00486755) < 1e-8);
  assert.equal(e.lease_liability, 32948.96);
  assert.equal(periodRate(6, 12), 0.005); // default convention is nominal
  reconciles({ ...inp, rate_convention: "nominal" });
  reconciles({ ...inp, rate_convention: "effective", timing: "advance" });
});

test("(d) zero rate", () => {
  // No discounting: liability = 12 * 500 = 6,000 (arrears); 11 * 500 = 5,500 (advance)
  const inp = { payment: 500, periods: 12, rate_annual_pct: 0, payments_per_year: 12 };
  const a = calculateLease(inp);
  assert.equal(a.lease_liability, 6000);
  assert.equal(a.total_interest, 0);
  assert.equal(a.depreciation_per_period, 500);
  const b = calculateLease({ ...inp, timing: "advance", rate_convention: "effective" });
  assert.equal(b.lease_liability, 5500);
  assert.equal(b.rou_asset, 6000);
  reconciles(inp);
  reconciles({ ...inp, timing: "advance" });
});

test("(e) residual guarantee, initial direct costs, incentives, prepaid", () => {
  // 10,000 x 3 annual in arrears at 8%, residual guarantee 5,000 at the end
  //   annuity: 10000 * (1 - 1.08^-3) / 0.08 = 25,770.97
  //   guarantee: 5000 / 1.08^3 = 5000 / 1.259712 = 3,969.16
  //   liability = 29,740.13
  //   asset = 29,740.13 + 1,000 IDC + 500 prepaid - 2,000 incentives = 29,240.13
  const inp = {
    payment: 10000, periods: 3, rate_annual_pct: 8, payments_per_year: 1,
    residual_guarantee: 5000, initial_direct_costs: 1000, prepaid: 500, incentives: 2000,
  };
  const r = calculateLease(inp);
  assert.equal(r.lease_liability, 29740.13);
  assert.equal(r.rou_asset, 29240.13);
  assert.equal(r.total_payments, 35000);
  const s = reconciles(inp);
  assert.equal(s.rows[2].payment, 15000); // last payment + guarantee
  // Interest = 35,000 - 29,740.13 = 5,259.87
  assert.equal(r.total_interest, 5259.87);
});

test("(f) schedule closes at 0.00, longer depreciation, string inputs", () => {
  const inp = { payment: "1234.56", periods: "60", rate_annual_pct: "7.35", payments_per_year: "12", depreciation_periods: "72", timing: "advance" };
  const s = reconciles(inp);
  assert.equal(s.rows.length, 72);
  assert.equal(s.rows[59].closing_liability, 0);
  assert.equal(s.rows[60].payment, 0);
  // Odd rates and many periods still reconcile exactly.
  for (const rate of [0.01, 3.3, 12.75, 99.9]) {
    reconciles({ payment: 777.77, periods: 241, rate_annual_pct: rate, payments_per_year: 4, residual_guarantee: 1234.5 });
  }
});

test("single payment edge cases", () => {
  // 1 payment in advance: nothing left to pay, liability 0, asset = payment
  const r = calculateLease({ payment: 100, periods: 1, rate_annual_pct: 5, payments_per_year: 1, timing: "advance" });
  assert.equal(r.lease_liability, 0);
  assert.equal(r.rou_asset, 100);
  reconciles({ payment: 100, periods: 1, rate_annual_pct: 5, payments_per_year: 1, timing: "advance" });
  // 1 payment in arrears: 100 / 1.05 = 95.24
  assert.equal(calculateLease({ payment: 100, periods: 1, rate_annual_pct: 5, payments_per_year: 1 }).lease_liability, 95.24);
});
