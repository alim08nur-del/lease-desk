import test from "node:test";
import assert from "node:assert/strict";
import { TOOLS } from "../lease-tools.js";

const run = (x) => TOOLS.calculate_lease.run({ payments_per_year: 4, periods: 20, timing: "advance", rate_annual_pct: 8, ...x });

test("the workings of the asset add up to the asset", () => {
  for (const x of [{ payment: 17500, incentives: 15000 }, { payment: 5000, rate_annual_pct: 10 }, { payment: 1000, timing: "arrears" }, { payment: 900.55, prepaid: 100, initial_direct_costs: 250.4, incentives: 33.33 }]) {
    const r = run(x);
    assert.equal(r.ok, true, r.reason);
    const [left, right] = r.asset_workings.replaceAll(",", "").split(" = ");
    const sum = [...left.matchAll(/(^|[+-] )(\d+\.\d\d)/g)].reduce((a, m) => a + (m[1] === "- " ? -1 : 1) * Math.round(m[2] * 100), 0);
    assert.equal(sum, Math.round(r.summary.rou_asset * 100), r.asset_workings);
    assert.equal(Math.round(parseFloat(right) * 100), sum);
  }
});

test("the Sail Loft lease, word for word", () => {
  assert.equal(run({ payment: 17500, incentives: 15000 }).asset_workings,
    "274,373.09 lease liability + 17,500.00 first payment, made on day one - 15,000.00 incentive from the landlord = 276,873.09 right-of-use asset");
});
