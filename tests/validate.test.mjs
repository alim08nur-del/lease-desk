import { test } from "node:test";
import assert from "node:assert/strict";
import { validateInputs } from "../calc/validate.js";

const good = { payment: 10000, periods: 5, rate_annual_pct: 5, payments_per_year: 1 };
const fields = (list) => list.map((x) => x.field);

test("valid inputs pass with no warnings", () => {
  const v = validateInputs(good);
  assert.equal(v.ok, true);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.warnings, []);
});

test("missing and non-numeric fields", () => {
  const v = validateInputs({ payment: "abc", periods: 5 });
  assert.equal(v.ok, false);
  assert.deepEqual(fields(v.errors).sort(), ["payment", "payments_per_year", "rate_annual_pct"]);
  assert.equal(validateInputs(null).ok, false);
  assert.equal(validateInputs({ ...good, prepaid: "x" }).errors[0].field, "prepaid");
});

test("range errors", () => {
  const cases = [
    [{ payment: 0 }, "payment"],
    [{ payment: -5 }, "payment"],
    [{ periods: 2.5 }, "periods"],
    [{ periods: 0 }, "periods"],
    [{ periods: 601 }, "periods"],
    [{ rate_annual_pct: -1 }, "rate_annual_pct"],
    [{ rate_annual_pct: 101 }, "rate_annual_pct"],
    [{ payments_per_year: 3 }, "payments_per_year"],
    [{ timing: "later" }, "timing"],
    [{ rate_convention: "simple" }, "rate_convention"],
    [{ prepaid: -1 }, "prepaid"],
    [{ residual_guarantee: -1 }, "residual_guarantee"],
    [{ initial_direct_costs: -1 }, "initial_direct_costs"],
  ];
  for (const [patch, field] of cases) {
    const v = validateInputs({ ...good, ...patch });
    assert.equal(v.ok, false, JSON.stringify(patch));
    assert.ok(fields(v.errors).includes(field), JSON.stringify(patch));
  }
});

test("incentives larger than the asset", () => {
  // Liability 43,294.77; incentives 50,000 would make the asset negative.
  const v = validateInputs({ ...good, incentives: 50000 });
  assert.equal(v.ok, false);
  assert.equal(v.errors[0].field, "incentives");
  // Exactly equal to the asset before incentives is allowed (asset 0.00).
  assert.equal(validateInputs({ ...good, incentives: 43294.77 }).ok, true);
});

test("warnings", () => {
  assert.ok(fields(validateInputs({ ...good, rate_annual_pct: 0 }).warnings).includes("rate_annual_pct"));
  assert.ok(fields(validateInputs({ ...good, rate_annual_pct: 45 }).warnings).includes("rate_annual_pct"));
  // 12 monthly payments = 12 months: short-term exemption may apply
  const st = validateInputs({ payment: 1000, periods: 12, rate_annual_pct: 5, payments_per_year: 12 });
  assert.ok(fields(st.warnings).includes("periods"));
  const dp = validateInputs({ ...good, depreciation_periods: 8 });
  assert.equal(dp.ok, true);
  assert.ok(fields(dp.warnings).includes("depreciation_periods"));
  const small = validateInputs({ payment: 10, periods: 36, rate_annual_pct: 5, payments_per_year: 12 });
  assert.ok(fields(small.warnings).includes("payment"));
  assert.match(small.warnings.find((w) => w.field === "payment").message, /may apply/);
});

test("strings from a form are accepted", () => {
  assert.equal(validateInputs({ payment: "10000", periods: "5", rate_annual_pct: "5", payments_per_year: "1", timing: "advance" }).ok, true);
});
