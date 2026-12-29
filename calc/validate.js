// Lease Desk: input checks. Returns errors (block the calculation) and
// warnings (the calculation runs, but the user should look again).

import { normalizeInputs, leaseLiabilityExact } from "./ifrs16.js";

const REQUIRED = ["payment", "periods", "rate_annual_pct", "payments_per_year"];
const OPTIONAL_AMOUNTS = ["initial_direct_costs", "prepaid", "incentives", "residual_guarantee"];

function isBlank(v) {
  return v === undefined || v === null || (typeof v === "string" && v.trim() === "");
}

function asNumber(v) {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") return Number(v.trim());
  return NaN;
}

export function validateInputs(raw) {
  const errors = [];
  const warnings = [];
  const err = (field, message) => errors.push({ field, message });
  const warn = (field, message) => warnings.push({ field, message });

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    err("inputs", "Inputs must be an object.");
    return { ok: false, errors, warnings };
  }

  for (const f of REQUIRED) {
    if (isBlank(raw[f])) err(f, "This field is required.");
    else if (!Number.isFinite(asNumber(raw[f]))) err(f, "Must be a number.");
  }
  for (const f of [...OPTIONAL_AMOUNTS, "depreciation_periods"]) {
    if (!isBlank(raw[f]) && !Number.isFinite(asNumber(raw[f]))) err(f, "Must be a number.");
  }
  if (errors.length) return { ok: false, errors, warnings };

  const i = normalizeInputs(raw);

  if (i.payment <= 0) err("payment", "Payment must be greater than 0.");
  else if (i.payment < 0.005) err("payment", "Payment must be at least 0.01: amounts are paid in whole cents.");
  if (!Number.isInteger(i.periods) || i.periods < 1 || i.periods > 600)
    err("periods", "Number of payments must be a whole number from 1 to 600.");
  if (i.rate_annual_pct < 0 || i.rate_annual_pct > 100)
    err("rate_annual_pct", "Annual rate must be between 0 and 100 percent.");
  if (![1, 2, 4, 12].includes(i.payments_per_year))
    err("payments_per_year", "Payments per year must be 1, 2, 4 or 12.");
  if (!["arrears", "advance"].includes(i.timing))
    err("timing", 'Timing must be "arrears" or "advance".');
  if (!["nominal", "effective"].includes(i.rate_convention))
    err("rate_convention", 'Rate convention must be "nominal" or "effective".');
  for (const f of OPTIONAL_AMOUNTS) if (i[f] < 0) err(f, "Must not be negative.");
  // Left blank, it follows the number of payments: a bad number there is reported once, not twice.
  if (!isBlank(raw.depreciation_periods) && (!Number.isInteger(i.depreciation_periods) || i.depreciation_periods < 1 || i.depreciation_periods > 600))
    err("depreciation_periods", "Depreciation periods must be a whole number from 1 to 600.");

  if (!errors.length) {
    const liability = leaseLiabilityExact(i);
    const before = liability + (i.timing === "advance" ? i.payment : 0) + i.prepaid + i.initial_direct_costs;
    if (i.incentives > before + 0.005)
      err("incentives", "Incentives are larger than the right-of-use asset before incentives, so the asset would be negative.");
  }

  if (!errors.length) {
    if (i.rate_annual_pct === 0) warn("rate_annual_pct", "Rate is 0%: no interest is charged and the liability equals the sum of payments.");
    if (i.rate_annual_pct > 40) warn("rate_annual_pct", "Rate is above 40% a year. Check that this is the right discount rate.");
    const months = (i.periods * 12) / i.payments_per_year;
    if (months <= 12) warn("periods", "Lease term is 12 months or less. The short-term lease exemption may apply.");
    if (i.depreciation_periods !== i.periods)
      warn("depreciation_periods", "Depreciation period differs from the lease term. This fits when ownership transfers or a purchase option is reasonably certain; otherwise check it.");
    if (i.payment * i.payments_per_year < 5000)
      warn("payment", "Payments are small. If the underlying asset is of low value when new, the low-value exemption may apply. This tool does not assess that.");
  }

  return { ok: errors.length === 0, errors, warnings };
}
