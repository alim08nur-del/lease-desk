import { test } from "node:test";
import assert from "node:assert/strict";
import { calcVat, vatOnSchedule } from "../calc/vat.js";

test("(g) add VAT", () => {
  // 1,000 net at 12%: VAT 120, gross 1,120
  assert.deepEqual(calcVat({ amount: 1000, rate_pct: 12, mode: "add" }), { net: 1000, vat: 120, gross: 1120 });
  // 99.99 at 20%: VAT 19.998 -> 20.00, gross 119.99
  assert.deepEqual(calcVat({ amount: 99.99, rate_pct: 20, mode: "add" }), { net: 99.99, vat: 20, gross: 119.99 });
});

test("(g) extract VAT", () => {
  // 1,120 gross at 12%: VAT = 1120 * 12 / 112 = 120, net 1,000
  assert.deepEqual(calcVat({ amount: 1120, rate_pct: 12, mode: "extract" }), { net: 1000, vat: 120, gross: 1120 });
  // 100 gross at 0%: no VAT
  assert.deepEqual(calcVat({ amount: 100, rate_pct: 0, mode: "extract" }), { net: 100, vat: 0, gross: 100 });
});

test("(g) round trip add then extract", () => {
  for (const rate of [5, 12, 16, 20, 25]) {
    for (const amt of [1, 10.01, 333.33, 8658.95, 123456.78]) {
      const a = calcVat({ amount: amt, rate_pct: rate, mode: "add" });
      const b = calcVat({ amount: a.gross, rate_pct: rate, mode: "extract" });
      assert.equal(b.gross, a.gross);
      assert.ok(Math.abs(b.net - a.net) <= 0.01, `net drift at ${amt} / ${rate}%`);
      assert.equal(Math.round(b.net * 100) + Math.round(b.vat * 100), Math.round(b.gross * 100));
    }
  }
});

test("bad mode throws", () => {
  assert.throws(() => calcVat({ amount: 1, rate_pct: 1, mode: "x" }));
});

test("vatOnSchedule adds a column per row", () => {
  const rows = [{ period: 1, payment: 1000 }, { period: 2, payment: 0 }];
  assert.deepEqual(vatOnSchedule(rows, 12), [
    { period: 1, payment: 1000, vat: 120, gross: 1120 },
    { period: 2, payment: 0, vat: 0, gross: 0 },
  ]);
});
