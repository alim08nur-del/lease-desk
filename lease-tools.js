// Lease Desk: the read tools every agent uses, on this page and from other sites.
// Pure functions of their arguments. They call the same calc/ code as the page, so a
// figure in a chat answer always matches the figure on the page. No DOM here: the bridge
// loads this module in a hidden frame that has no page.
//
// A tool refuses bad input by returning {ok: false, reason, field, errors}. It never guesses.

import { calculateLease, buildSchedule } from "./calc/ifrs16.js";
import { commencementEntry, periodEntries, yearTotals } from "./calc/journal.js";
import { calcVat } from "./calc/vat.js";
import { validateInputs } from "./calc/validate.js";

export const DISCLAIMER = "This is an illustration, not accounting advice.";
export const MAX_ROWS = 60;

const number = (description, extra = {}) => ({ type: "number", description, ...extra });

export const LEASE_PROPERTIES = {
  payment: number("Payment per period, before VAT, as the visitor gave it."),
  periods: { type: "integer", description: "Number of payments: years times payments per year. 3 years paid monthly is 36." },
  rate_annual_pct: number("Annual discount rate in percent: 12 for 12%. Ask for it; never assume one."),
  payments_per_year: { type: "integer", enum: [1, 2, 4, 12], description: "1 yearly, 2 half-yearly, 4 quarterly, 12 monthly." },
  timing: { type: "string", enum: ["arrears", "advance"], description: "arrears: paid at the end of each period (default). advance: paid at the start." },
  rate_convention: { type: "string", enum: ["nominal", "effective"], description: "nominal: annual rate divided by payments per year (default). effective: compounded." },
  initial_direct_costs: number("Initial direct costs. Leave out if none."),
  prepaid: number("Lease payments made before the start. Leave out if none."),
  incentives: number("Lease incentives received. Leave out if none."),
  residual_guarantee: number("Residual value guarantee expected to be paid. Leave out if none."),
  depreciation_periods: { type: "integer", description: "Only if the asset is depreciated over another number of periods than the payments." },
  currency: { type: "string", maxLength: 12, description: "Currency label, such as USD. A label only: nothing is converted." },
};

export const REQUIRED = ["payment", "periods", "rate_annual_pct", "payments_per_year"];

const leaseSchema = (extra = {}, required = REQUIRED) => ({
  type: "object",
  additionalProperties: false,
  required,
  properties: { ...LEASE_PROPERTIES, ...extra },
});

function refusal(v) {
  return { ok: false, reason: v.errors.map((e) => `${e.field}: ${e.message}`).join(" "), field: v.errors[0].field, errors: v.errors };
}

const money = (x) => x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** How the right-of-use asset is built, as a sentence, so that an agent never has to reconstruct it. */
export function assetWorkings(lease, summary) {
  const parts = [`${money(summary.lease_liability)} lease liability`];
  if (lease.timing === "advance") parts.push(`+ ${money(summary.paid_at_commencement - (lease.prepaid || 0))} first payment, made on day one`);
  if (lease.prepaid) parts.push(`+ ${money(lease.prepaid)} prepaid`);
  if (lease.initial_direct_costs) parts.push(`+ ${money(lease.initial_direct_costs)} direct costs`);
  if (lease.incentives) parts.push(`- ${money(lease.incentives)} incentive from the landlord`);
  return `${parts.join(" ")} = ${money(summary.rou_asset)} right-of-use asset`;
}

function split(args, names) {
  const lease = { ...args };
  const rest = {};
  for (const n of names) { rest[n] = lease[n]; delete lease[n]; }
  return [lease, rest];
}

export const TOOLS = {
  calculate_lease: {
    description: "Work out the IFRS 16 figures of a lease: lease liability, right-of-use asset, interest, depreciation, and totals per lease year with the current and non-current split. Call it whenever the visitor describes a lease. Changes nothing on the page.",
    schema: leaseSchema(),
    run(args) {
      const v = validateInputs(args);
      if (!v.ok) return refusal(v);
      const y = yearTotals(args);
      const summary = calculateLease(args);
      return { ok: true, inputs: args, summary, asset_workings: assetWorkings(args, summary), at_commencement: y.opening, lease_years: y.years.slice(0, 50), notes: v.warnings, disclaimer: DISCLAIMER };
    },
  },
  build_schedule: {
    description: `Read rows of the payment schedule: opening liability, payment, interest, principal, closing liability, depreciation. At most ${MAX_ROWS} rows per call; use from_period for later ones. Call it when the visitor asks about one period or month.`,
    schema: leaseSchema({
      from_period: { type: "integer", minimum: 1, maximum: 600, description: "First row to return. Default 1." },
      rows: { type: "integer", minimum: 1, maximum: MAX_ROWS, description: "How many rows. Default 12." },
    }),
    run(args) {
      const [lease, { from_period = 1, rows = 12 }] = split(args, ["from_period", "rows"]);
      const v = validateInputs(lease);
      if (!v.ok) return refusal(v);
      const s = buildSchedule(lease);
      if (from_period > s.rows.length) return { ok: false, field: "from_period", reason: `The schedule has ${s.rows.length} rows.` };
      return { ok: true, total_rows: s.rows.length, rows: s.rows.slice(from_period - 1, from_period - 1 + rows), totals: s.totals, notes: v.warnings, disclaimer: DISCLAIMER };
    },
  },
  journal_entries: {
    description: "Write the journal entries of a lease, with debit and credit for each account: the entry at commencement, and the interest, payment and depreciation entries of one period. Every entry balances.",
    schema: leaseSchema({ period: { type: "integer", minimum: 1, maximum: 600, description: "The period to write entries for. Default 1." } }),
    run(args) {
      const [lease, { period = 1 }] = split(args, ["period"]);
      const v = validateInputs(lease);
      if (!v.ok) return refusal(v);
      const entries = periodEntries(lease, period);
      if (!entries.length) return { ok: false, field: "period", reason: "The lease ends before that period." };
      return { ok: true, commencement: commencementEntry(lease), period, entries, notes: v.warnings, disclaimer: DISCLAIMER };
    },
  },
  validate_inputs: {
    description: "Check lease inputs without calculating. Returns errors that block the calculation and notes worth a second look, such as a short-term lease or an unusual rate. Send what is known; missing required inputs come back as errors.",
    schema: leaseSchema({}, []),
    run(args) {
      const v = validateInputs(args);
      return { ok: v.ok, errors: v.errors, notes: v.warnings, ...(v.ok ? {} : { reason: refusal(v).reason }) };
    },
  },
  calc_vat: {
    description: "Add VAT to a net amount, or take VAT out of a gross amount. The visitor gives the rate. VAT is not part of the lease liability.",
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["amount", "rate_pct", "mode"],
      properties: {
        amount: number("The amount, 0 or more."),
        rate_pct: number("VAT rate in percent, 0 to 100."),
        mode: { type: "string", enum: ["add", "extract"], description: "add: the amount is without VAT. extract: the amount includes VAT." },
      },
    },
    run(args) {
      if (!Number.isFinite(args.amount) || args.amount < 0) return { ok: false, field: "amount", reason: "The amount must be 0 or more." };
      if (!Number.isFinite(args.rate_pct) || args.rate_pct < 0 || args.rate_pct > 100) return { ok: false, field: "rate_pct", reason: "The VAT rate must be from 0 to 100 percent." };
      return { ok: true, ...calcVat(args), rate_pct: args.rate_pct, mode: args.mode };
    },
  },
};

/** The runtime's definition of one read tool. Extra fields say who may call it. */
export function definition(name, extra = {}) {
  const t = TOOLS[name];
  return { name, description: t.description, effect: "read", inputSchema: t.schema, execute: (args) => t.run(args || {}), ...extra };
}
