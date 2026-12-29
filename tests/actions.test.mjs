// The assistant's tools, called the way the contest runtime calls them: registerActions()
// receives a registry, and each definition's execute() gets checked arguments.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTION_NAMES, registerActions, registerPageHooks } from "../site-actions.js";
import { TOOLS, MAX_ROWS } from "../lease-tools.js";

const lease = { payment: 10000, periods: 5, rate_annual_pct: 5, payments_per_year: 1 };
const registry = new Map();
registerActions({ register: (d) => { assert.ok(!registry.has(d.name)); registry.set(d.name, d); } });
const run = (name, args) => registry.get(name).execute(args);

test("seven tools are registered, and only fill_form changes the page", () => {
  assert.deepEqual([...registry.keys()].sort(), [...ACTION_NAMES].sort());
  assert.equal(registry.size, 7);
  for (const d of registry.values()) {
    assert.ok(d.description.length > 40, d.name);
    assert.equal(d.inputSchema.type, "object");
    assert.equal(d.inputSchema.additionalProperties, false, d.name);
    for (const p of Object.values(d.inputSchema.properties)) assert.ok(p.description, `${d.name}: every input is described`);
  }
  assert.deepEqual([...registry.values()].filter((d) => d.effect === "write").map((d) => d.name), ["fill_form"]);
});

test("calculate_lease returns the figures, the current split and the years", () => {
  const r = run("calculate_lease", lease);
  assert.equal(r.ok, true);
  assert.equal(r.summary.lease_liability, 43294.77); // see ifrs16 test (a)
  assert.equal(r.lease_years.length, 5);
  assert.equal(Math.round((r.at_commencement.current_portion + r.at_commencement.non_current_portion) * 100), 4329477);
  assert.equal(run("calculate_lease", { ...lease, timing: "advance" }).summary.rou_asset, 45459.51); // see ifrs16 test (b)
});

test("a refused lease says which input and why, and gives no figures", () => {
  for (const name of ["calculate_lease", "build_schedule", "journal_entries"]) {
    const r = run(name, { ...lease, payment: 0 });
    assert.equal(r.ok, false);
    assert.equal(r.field, "payment");
    assert.match(r.reason, /payment/);
    assert.equal(r.summary ?? r.rows ?? r.entries, undefined);
  }
  assert.equal(run("calculate_lease", { payment: 1 }).ok, false);
});

test("build_schedule pages through a long lease", () => {
  const long = { payment: 1000, periods: 120, rate_annual_pct: 12, payments_per_year: 12 };
  const first = run("build_schedule", long);
  assert.equal(first.rows.length, 12);
  assert.equal(first.total_rows, 120);
  const tail = run("build_schedule", { ...long, from_period: 110, rows: MAX_ROWS });
  assert.equal(tail.rows.length, 11);
  assert.equal(tail.rows.at(-1).period, 120);
  assert.equal(tail.rows.at(-1).closing_liability, 0);
  assert.equal(run("build_schedule", { ...long, from_period: 121 }).field, "from_period");
});

test("journal_entries balance and stop at the end of the lease", () => {
  const r = run("journal_entries", { ...lease, period: 5 });
  for (const e of [r.commencement, ...r.entries]) assert.equal(e.total_debit, e.total_credit);
  assert.equal(run("journal_entries", { ...lease, period: 6 }).field, "period");
});

test("validate_inputs reports notes and missing inputs", () => {
  assert.equal(run("validate_inputs", { ...lease, rate_annual_pct: 0 }).notes[0].field, "rate_annual_pct");
  const bad = run("validate_inputs", { payment: 5 });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length >= 3);
});

test("calc_vat adds and extracts", () => {
  const { net, vat, gross } = run("calc_vat", { amount: 1000, rate_pct: 12, mode: "add" });
  assert.deepEqual({ net, vat, gross }, { net: 1000, vat: 120, gross: 1120 });
  assert.equal(run("calc_vat", { amount: 1120, rate_pct: 12, mode: "extract" }).net, 1000);
  assert.equal(run("calc_vat", { amount: -1, rate_pct: 12, mode: "add" }).ok, false);
  assert.equal(run("calc_vat", { amount: 1, rate_pct: 120, mode: "add" }).ok, false);
});

test("page tools need the page, and pass the values on unchanged", () => {
  assert.throws(() => run("get_state", {}), /not ready/);
  assert.throws(() => run("fill_form", { payment: 1 }), /not ready/);
  let got = null;
  registerPageHooks({ getState: () => ({ lease }), fillForm: (v) => { got = v; return { ok: true }; } });
  assert.deepEqual(run("get_state", {}).lease, lease);
  assert.ok(run("get_state", {}).not_on_this_site.length > 3);
  run("fill_form", { payment: 700, timing: "advance" });
  assert.deepEqual(got, { payment: 700, timing: "advance" });
  registerPageHooks({});
});

test("the bridge shares every read tool with other sites, and nothing that touches the page", async () => {
  const shared = new Map();
  const mod = await import("../bridge/bridge-actions.js");
  mod.registerActions({ register: (d) => shared.set(d.name, d) });
  assert.deepEqual([...shared.keys()].sort(), Object.keys(TOOLS).sort());
  for (const d of shared.values()) assert.equal(d.effect, "read");
  assert.equal(shared.get("calculate_lease").execute(lease).summary.lease_liability, 43294.77);
});
