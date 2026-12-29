// Lease Desk page script. Reads the form, runs the calculator, draws the results, and
// gives the assistant two hooks: read this page, and fill in this form (with Undo).

import "./busy.js";
import { calculateLease, buildSchedule, normalizeInputs } from "./calc/ifrs16.js";
import { commencementEntry, periodEntries, yearTotals } from "./calc/journal.js";
import { vatOnSchedule } from "./calc/vat.js";
import { validateInputs } from "./calc/validate.js";
import { assetWorkings } from "./lease-tools.js";
import { registerPageHooks } from "./site-actions.js";

const LEASE_FIELDS = [
  "payment", "periods", "rate_annual_pct", "payments_per_year", "timing", "rate_convention",
  "initial_direct_costs", "prepaid", "incentives", "residual_guarantee", "depreciation_periods", "currency",
];
const FORM_FIELDS = [...LEASE_FIELDS, "vat_rate_pct"];
const LABELS = {
  payment: "Payment", periods: "Number of payments", rate_annual_pct: "Discount rate",
  payments_per_year: "Payments per year", timing: "Payment timing", rate_convention: "Rate convention",
  initial_direct_costs: "Initial direct costs", prepaid: "Prepaid before the start",
  incentives: "Lease incentives", residual_guarantee: "Residual value guarantee",
  depreciation_periods: "Depreciation periods", currency: "Currency", vat_rate_pct: "VAT rate",
};
const UNITS = { 1: "year", 2: "half-year", 4: "quarter", 12: "month" };
const SHORT_ROWS = 12;

const $ = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const money = (x, cur) => (cur ? `${fmt.format(x)} ${cur}` : fmt.format(x));

let last = { inputs: null, validation: null, summary: null, schedule: null, years: null };
let version = 0;
let showAll = false;
let undoValues = null;

function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function readForm() {
  const v = {};
  for (const f of LEASE_FIELDS) {
    const box = $(f);
    // A number box holding text the browser cannot parse reports "" with badInput.
    if (box.validity && box.validity.badInput) v[f] = "not a number";
    else if (box.value.trim() !== "") v[f] = box.value.trim();
  }
  return v;
}

function vatState() {
  const on = $("show_vat").checked;
  const box = $("vat_rate_pct");
  const text = box.value.trim();
  const rate = text === "" || (box.validity && box.validity.badInput) ? NaN : Number(text);
  const ok = on && Number.isFinite(rate) && rate >= 0 && rate <= 100;
  return { on: ok, rate, bad: on && !ok };
}

// ---- Drawing ----

function renderChecks(validation, vat) {
  const list = $("checks-list");
  list.replaceChildren();
  const described = {};
  const add = (cls, field, message) => {
    const label = LABELS[field] || field;
    const li = el("li", message.startsWith(label) ? message : `${label}: ${message}`, cls);
    list.append(li);
    if (cls === "error" && $(field)) {
      li.id = `err-${field}-${(described[field] ||= []).length + 1}`;
      described[field].push(li.id);
      $(field).setAttribute("aria-invalid", "true");
      const box = $(field).closest?.("details");
      if (box) box.open = true;
    }
  };
  for (const f of FORM_FIELDS) { $(f).removeAttribute("aria-invalid"); $(f).removeAttribute("aria-describedby"); }
  for (const e of validation.errors) add("error", e.field, e.message);
  if (vat.bad) add("error", "vat_rate_pct", "Must be a number from 0 to 100 to show VAT.");
  for (const w of validation.warnings) add("warning", w.field, w.message);
  for (const [f, ids] of Object.entries(described)) $(f).setAttribute("aria-describedby", ids.join(" "));
  if (!list.children.length) list.append(el("li", "Inputs pass every check.", "okay"));
}

function renderFigures(s, years) {
  const cur = s ? s.currency : "";
  const set = (id, x) => { $(id).textContent = s ? money(x, cur) : "-"; };
  set("c-liability", s?.lease_liability);
  set("c-rou", s?.rou_asset);
  set("c-interest", s?.total_interest);
  set("c-dep", s?.depreciation_per_period);
  set("c-year", years?.years[0].expense);
  set("c-current", years?.opening.current_portion);
}

const SVG = "http://www.w3.org/2000/svg";
function svg(tag, attrs, text) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}

const BOX = { w: 520, h: 250, l: 46, r: 6, t: 10, b: 24 };
function scale(schedule) {
  const n = schedule.rows.length;
  const owed = [schedule.opening.lease_liability, ...schedule.rows.map((r) => r.closing_liability)];
  const asset = [schedule.opening.rou_asset, ...schedule.rows.map((r) => r.rou_closing)];
  const top = Math.max(...owed, ...asset, 1);
  const step = 10 ** Math.floor(Math.log10(top));
  const tick = [0.2, 0.25, 0.5, 1, 2, 2.5, 5].map((k) => k * step).find((k) => top / k <= 4.5) || step * 5;
  const max = Math.ceil(top / tick) * tick;
  const x = (k) => BOX.l + ((BOX.w - BOX.l - BOX.r) * k) / n;
  const y = (v) => BOX.t + (BOX.h - BOX.t - BOX.b) * (1 - v / max);
  return { n, owed, asset, tick, max, x, y };
}

function renderChart(schedule, summary) {
  const box = $("chart");
  box.replaceChildren();
  if (!schedule) return;
  const { n, owed, asset, tick, max, x, y } = scale(schedule);
  const root = svg("svg", { viewBox: `0 0 ${BOX.w} ${BOX.h}`, "aria-hidden": "true" });
  for (let v = 0; v <= max + tick / 2; v += tick) {
    root.append(svg("line", { x1: BOX.l, x2: BOX.w - BOX.r, y1: y(v), y2: y(v), stroke: v === 0 ? "#6f9a8c" : "#23524a", "stroke-width": 1 }));
    root.append(svg("text", { x: BOX.l - 8, y: y(v) + 4, "text-anchor": "end" }, short.format(v)));
  }
  const path = (a) => a.map((v, k) => `${k ? "L" : "M"}${x(k).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  root.append(svg("path", { d: `${path(owed)}L${x(n)} ${y(0)}L${x(0)} ${y(0)}Z`, fill: "#f0b04a", "fill-opacity": ".16" }));
  root.append(svg("path", { d: path(asset), fill: "none", stroke: "#8fc7b6", "stroke-width": 2.5, "stroke-linejoin": "round" }));
  root.append(svg("path", { d: path(owed), fill: "none", stroke: "#f0b04a", "stroke-width": 3, "stroke-linejoin": "round" }));
  root.append(svg("text", { x: x(0), y: BOX.h - 4 }, "start"));
  root.append(svg("text", { x: x(n), y: BOX.h - 4, "text-anchor": "end" }, `${UNITS[summary.payments_per_year]} ${n}`));
  const mark = svg("g", { id: "marker" });
  mark.append(svg("line", { y1: BOX.t, y2: y(0), stroke: "#fff", "stroke-opacity": ".55", "stroke-width": 1 }), svg("circle", { r: 5, fill: "#8fc7b6" }), svg("circle", { r: 6, fill: "#f0b04a" }));
  root.append(mark);
  const seek = (e) => {
    const b = root.getBoundingClientRect();
    if (!b.width) return;
    const px = ((e.clientX - b.left) / b.width) * BOX.w;
    $("scrub").value = String(Math.max(0, Math.min(n, Math.round(((px - BOX.l) / (BOX.w - BOX.l - BOX.r)) * n))));
    renderMoment();
  };
  root.addEventListener("pointermove", seek);
  root.addEventListener("pointerdown", seek);
  box.append(root);
  box.setAttribute("aria-label", `Line chart. The liability falls from ${money(owed[0], summary.currency)} to 0 over ${n} periods. The right-of-use asset falls in a straight line from ${money(asset[0], summary.currency)}.`);
  $("scrub").max = String(n);
  if (Number($("scrub").value) > n) $("scrub").value = String(n);
}

/** The one period the visitor is looking at: marker, sentence and table row. */
function renderMoment() {
  const s = last.schedule;
  const text = $("scrub-text");
  if (!s) { text.textContent = "The figures come back once the inputs are right."; return; }
  const k = Math.min(Number($("scrub").value) || 0, s.rows.length);
  const cur = last.summary.currency;
  const { x, y, owed, asset } = scale(s);
  const mark = $("marker");
  if (mark) {
    const [lineEl, a, o] = mark.children;
    lineEl.setAttribute("x1", x(k)); lineEl.setAttribute("x2", x(k));
    a.setAttribute("cx", x(k)); a.setAttribute("cy", y(asset[k]));
    o.setAttribute("cx", x(k)); o.setAttribute("cy", y(owed[k]));
  }
  const unit = UNITS[last.summary.payments_per_year];
  if (k === 0) text.textContent = `Day one: ${money(owed[0], cur)} owed. Slide to walk through the lease.`;
  else {
    const r = s.rows[k - 1];
    text.textContent = `${unit[0].toUpperCase()}${unit.slice(1)} ${k}: ${money(r.payment, cur)} paid, ${money(r.interest, cur)} of it interest. ${money(r.closing_liability, cur)} still owed.`;
  }
  $("scrub").setAttribute("aria-valuetext", text.textContent);
  [...$("schedule-body").children].forEach((tr, i) => { tr.className = i + 1 === k ? "now" : ""; });
}

function amountCell(x) { return el("td", x ? fmt.format(x) : ""); }

function entryTable(e) {
  const t = el("table");
  t.append(el("caption", e.title));
  const head = el("tr");
  for (const h of ["Account", "Debit", "Credit"]) { const th = el("th", h); th.scope = "col"; head.append(th); }
  const thead = el("thead"); thead.append(head);
  const body = el("tbody");
  for (const l of e.lines) {
    const tr = el("tr", undefined, l.credit ? "credit" : "debit");
    tr.append(el("td", l.account), amountCell(l.debit), amountCell(l.credit));
    body.append(tr);
  }
  const foot = el("tr");
  const total = el("th", "Total"); total.scope = "row";
  foot.append(total, el("td", fmt.format(e.total_debit)), el("td", fmt.format(e.total_credit)));
  const tfoot = el("tfoot"); tfoot.append(foot);
  t.append(thead, body, tfoot);
  return t;
}

function currentEntries() {
  if (!last.schedule) return [];
  const p = Math.trunc(Number($("period").value)) || 1;
  return [commencementEntry(last.inputs), ...periodEntries(last.inputs, Math.max(1, Math.min(p, last.schedule.rows.length)))];
}

function renderJournal() {
  const box = $("journal-body");
  box.replaceChildren();
  const list = currentEntries();
  if (!list.length) { box.append(el("p", "Fix the inputs above to see the entries.")); return; }
  $("period").max = String(last.schedule.rows.length);
  for (const e of list) box.append(entryTable(e));
}

function renderYears(years) {
  const body = $("years-body");
  body.replaceChildren();
  if (!years) return;
  for (const y of years.years) {
    const tr = el("tr");
    const th = el("th", String(y.year)); th.scope = "row";
    tr.append(th, ...["payment", "interest", "depreciation", "expense", "closing_liability", "current_portion", "non_current_portion"].map((k) => el("td", fmt.format(y[k]))));
    body.append(tr);
  }
}

const COLS = [
  ["period", "Period"], ["opening_liability", "Opening liability"], ["payment", "Payment"],
  ["interest", "Interest"], ["principal", "Principal"], ["closing_liability", "Closing liability"],
  ["depreciation", "Depreciation"], ["rou_closing", "Right-of-use closing"],
];

/** The schedule as numbers: the page formats it, the CSV writes it plain. */
function scheduleTable(schedule, vat) {
  const head = COLS.map((c) => c[1]);
  const vatRows = vat.on ? vatOnSchedule(schedule.rows, vat.rate) : null;
  if (vatRows) head.push(`VAT on payment (${vat.rate}%)`, "Payment incl. VAT");
  const body = schedule.rows.map((r, i) => [...COLS.map(([k]) => r[k]), ...(vatRows ? [vatRows[i].vat, vatRows[i].gross] : [])]);
  const t = schedule.totals;
  const foot = ["Total", "", t.payment, t.interest, t.principal, "", t.depreciation, ""];
  if (vatRows) for (const k of ["vat", "gross"]) foot.push(vatRows.reduce((s, x) => s + Math.round(x[k] * 100), 0) / 100);
  return { head, body, foot };
}

function renderSchedule(schedule, vat) {
  const headRow = $("schedule-head"), tbody = $("schedule-body"), footRow = $("schedule-foot"), more = $("show-all");
  headRow.replaceChildren(); tbody.replaceChildren(); footRow.replaceChildren();
  more.hidden = true;
  $("vat-note").hidden = !vat.on;
  const advance = Boolean(schedule) && last.summary.timing === "advance";
  $("advance-note").hidden = !advance;
  if (advance) $("advance-note").textContent = `The first payment, ${money(Number(last.inputs.payment), last.summary.currency)}, is made on day one. It is in the commencement entry, not in these rows.`;
  if (!schedule) { const tr = el("tr"); tr.append(el("td", "Fix the inputs above to see the schedule.")); tbody.append(tr); return; }
  const t = scheduleTable(schedule, vat);
  for (const h of t.head) { const th = el("th", h); th.scope = "col"; headRow.append(th); }
  const rows = showAll ? t.body : t.body.slice(0, SHORT_ROWS);
  const row = (cells) => cells.map((c, i) => { const td = el(i === 0 ? "th" : "td", typeof c === "number" && i > 0 ? fmt.format(c) : String(c)); if (i === 0) td.scope = "row"; return td; });
  for (const cells of rows) { const tr = el("tr"); tr.append(...row(cells)); tbody.append(tr); }
  footRow.append(...row(t.foot));
  if (t.body.length > SHORT_ROWS) { more.hidden = false; more.textContent = showAll ? `Show the first ${SHORT_ROWS} periods` : `Show all ${t.body.length} periods`; }
}

function pct(x, digits = 4) { return `${(x * 100).toFixed(digits).replace(/\.?0+$/, "")}%`; }

function renderExplain(inputs, s, schedule) {
  const box = $("explain-body");
  box.replaceChildren();
  if (!s) { box.append(el("p", "No calculation yet: the inputs have errors.")); return; }
  const i = normalizeInputs(inputs);
  const cur = s.currency, m = i.payments_per_year, steps = [];
  steps.push(i.rate_convention === "effective"
    ? `The annual rate of ${i.rate_annual_pct}% becomes a rate per period: (1 + ${i.rate_annual_pct}%)^(1/${m}) - 1 = ${pct(s.period_rate)}.`
    : `The annual rate of ${i.rate_annual_pct}% is divided by ${m} payment${m > 1 ? "s" : ""} a year: ${pct(s.period_rate)} per period.`);
  if (i.timing === "advance") {
    const rest = i.periods - 1;
    steps.push(`Payments fall at the start of each period. The first ${money(i.payment, cur)} is paid on day one, so it is part of the asset but not of the liability. ${rest === 0 ? "There are no later payments to discount." : `The remaining ${rest} payment${rest === 1 ? " is" : "s are"} discounted to day one.`}`);
  } else steps.push(`Payments fall at the end of each period. All ${i.periods} payment${i.periods === 1 ? "" : "s"} of ${money(i.payment, cur)} ${i.periods === 1 ? "is" : "are"} discounted to day one.`);
  if (i.residual_guarantee > 0) steps.push(`The residual value guarantee of ${money(i.residual_guarantee, cur)} is discounted from the end of the lease.`);
  steps.push(`Together they are worth ${money(s.lease_liability, cur)} on day one. That is the lease liability.`);
  const parts = [`liability ${money(s.lease_liability, cur)}`];
  if (i.timing === "advance") parts.push(`plus first payment ${money(i.payment, cur)}`);
  if (i.prepaid > 0) parts.push(`plus prepaid ${money(i.prepaid, cur)}`);
  if (i.initial_direct_costs > 0) parts.push(`plus direct costs ${money(i.initial_direct_costs, cur)}`);
  if (i.incentives > 0) parts.push(`minus incentives ${money(i.incentives, cur)}`);
  steps.push(parts.length === 1
    ? `Nothing else was paid or received, so the right-of-use asset is the same: ${money(s.rou_asset, cur)}.`
    : `Right-of-use asset = ${parts.join(", ")} = ${money(s.rou_asset, cur)}.`);
  steps.push(`Each period, interest is the opening liability times ${pct(s.period_rate)}. The rest of the payment reduces the liability. Interest over the lease: ${money(s.total_interest, cur)}.`);
  steps.push(`The asset is depreciated in a straight line over ${i.depreciation_periods} period${i.depreciation_periods === 1 ? "" : "s"}: ${money(s.depreciation_per_period, cur)} per period.`);
  steps.push(`Amounts are rounded to cents. The last period absorbs the rounding, so the liability closes at exactly ${money(schedule.rows[Math.min(i.periods, schedule.rows.length) - 1].closing_liability, cur)}.`);
  const ol = el("ol");
  for (const t of steps) ol.append(el("li", t));
  box.append(ol);
}

function fitInputs() {
  // Browsers without field-sizing need the width in characters.
  for (const f of ["payment", "currency", "periods", "rate_annual_pct"]) {
    const box = $(f);
    box.style.width = `${Math.max((box.value || box.placeholder || "").length, 1) + 1.2}ch`;
  }
  $("unit").textContent = UNITS[$("payments_per_year").value] || "period";
}

function recalc() {
  version++;
  const inputs = readForm();
  const validation = validateInputs(inputs);
  const summary = validation.ok ? calculateLease(inputs) : null;
  const schedule = validation.ok ? buildSchedule(inputs) : null;
  const years = validation.ok ? yearTotals(inputs) : null;
  last = { inputs, validation, summary, schedule, years };
  const vat = vatState();
  fitInputs();
  renderChecks(validation, vat);
  renderFigures(summary, years);
  renderChart(schedule, summary);
  renderSchedule(schedule, vat);
  renderMoment();
  renderJournal();
  renderYears(years);
  renderExplain(inputs, summary, schedule);
  const errs = validation.errors.length + (vat.bad ? 1 : 0);
  $("status").textContent = (summary ? `Lease liability ${money(summary.lease_liability, summary.currency)}. Right-of-use asset ${money(summary.rou_asset, summary.currency)}.` : "No result.")
    + (errs ? ` ${errs} error${errs === 1 ? "" : "s"} in the inputs.` : "");
}

// ---- CSV and copying ----

function csvCell(v) {
  const s = String(v);
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function scheduleCsv() {
  if (!last.schedule) return "";
  const t = scheduleTable(last.schedule, vatState());
  const plain = (cells) => cells.map((c, i) => csvCell(typeof c === "number" && i > 0 ? c.toFixed(2) : c)).join(",");
  return `${[t.head.map(csvCell).join(","), ...t.body.map(plain), plain(t.foot)].join("\r\n")}\r\n`;
}

function downloadCsv() {
  const text = scheduleCsv();
  if (!text) return;
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "lease-schedule.csv";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copy(button, text) {
  const label = button.textContent;
  try { await navigator.clipboard.writeText(text); button.textContent = "Copied"; } catch { button.textContent = "Copy failed"; }
  setTimeout(() => { button.textContent = label; }, 1600);
}

const journalText = () => currentEntries().map((e) => [e.title, "Account\tDebit\tCredit", ...e.lines.map((l) => `${l.account}\t${l.debit ? l.debit.toFixed(2) : ""}\t${l.credit ? l.credit.toFixed(2) : ""}`)].join("\n")).join("\n\n");

// ---- What the assistant can do here ----

/** What the visitor sees, as plain data. */
export function getState() {
  const form = {};
  for (const f of LEASE_FIELDS) { const v = $(f).value.trim(); form[f] = v !== "" && $(f).type === "number" ? Number(v) : v; }
  form.payments_per_year = Number(form.payments_per_year);
  for (const k of Object.keys(form)) if (form[k] === "") delete form[k];
  return {
    version,
    lease: form,
    vat: { rate_pct: Number($("vat_rate_pct").value), shown_in_schedule: $("show_vat").checked },
    ok: last.validation.ok,
    errors: last.validation.errors,
    notes: last.validation.warnings,
    results: last.summary,
    asset_workings: last.summary ? assetWorkings(normalizeInputs(last.inputs), last.summary) : null,
    at_commencement: last.years ? last.years.opening : null,
    first_year: last.years ? last.years.years[0] : null,
  };
}

function snapshot() {
  const v = Object.fromEntries(FORM_FIELDS.map((f) => [f, $(f).value]));
  v.show_vat = $("show_vat").checked;
  return v;
}

function clearMarks() { for (const f of FORM_FIELDS) $(f).classList.remove("changed"); }

/**
 * Put values into the form. Checks the whole lease first and changes nothing when the
 * lease would not calculate. Marks what changed and offers Undo.
 */
export function fillForm(values) {
  const given = Object.entries(values || {}).filter(([, v]) => v !== undefined && v !== null);
  if (!given.length) return { ok: false, reason: "No values were given." };
  const unknown = given.find(([k]) => !FORM_FIELDS.includes(k));
  if (unknown) return { ok: false, field: unknown[0], reason: `There is no field called ${unknown[0]}.` };
  const next = Object.fromEntries(given.map(([k, v]) => [k, String(v).trim()]));
  if ("vat_rate_pct" in next && !(Number(next.vat_rate_pct) >= 0 && Number(next.vat_rate_pct) <= 100)) return { ok: false, field: "vat_rate_pct", reason: "The VAT rate must be from 0 to 100 percent." };
  const lease = readForm();
  for (const [k, v] of Object.entries(next)) if (k !== "vat_rate_pct") lease[k] = v;
  const check = validateInputs(lease);
  if (!check.ok) return { ok: false, field: check.errors[0].field, reason: check.errors.map((e) => `${LABELS[e.field] || e.field}: ${e.message}`).join(" "), errors: check.errors };
  const before = snapshot();
  const changed = [];
  for (const [k, v] of Object.entries(next)) if ($(k).value !== v) { $(k).value = v; changed.push(k); }
  if ("vat_rate_pct" in next) $("show_vat").checked = true;
  if (changed.length) $("scrub").value = "0";
  recalc();
  clearMarks();
  for (const k of changed) { $(k).classList.add("changed"); const box = $(k).closest?.("details"); if (box) box.open = true; }
  if (changed.length) {
    undoValues = before;
    $("change-text").textContent = `The assistant changed ${changed.map((k) => LABELS[k].toLowerCase()).join(", ")}.`;
    $("change-bar").hidden = false;
  }
  return { ok: true, changed: changed.map((k) => ({ field: k, from: before[k], to: $(k).value })), ...getState() };
}

function undo() {
  if (!undoValues) return;
  for (const f of FORM_FIELDS) $(f).value = undoValues[f];
  $("show_vat").checked = undoValues.show_vat;
  settle();
  recalc();
  $("payment").focus();
}

/** The visitor took over: drop the marks and the Undo offer. */
function settle() { undoValues = null; clearMarks(); $("change-bar").hidden = true; }

function init() {
  const form = $("lease-form");
  form.addEventListener("input", () => { settle(); recalc(); });
  form.addEventListener("change", recalc);
  form.addEventListener("submit", (e) => e.preventDefault());
  $("undo").addEventListener("click", undo);
  $("scrub").addEventListener("input", renderMoment);
  $("period").addEventListener("input", renderJournal);
  $("show-all").addEventListener("click", () => { showAll = !showAll; renderSchedule(last.schedule, vatState()); renderMoment(); });
  $("download-csv").addEventListener("click", downloadCsv);
  $("copy-journal").addEventListener("click", (e) => copy(e.currentTarget, journalText()));
  $("network-url").textContent = new URL("lease_calc", document.baseURI || document.URL).href;
  $("copy-url").addEventListener("click", (e) => copy(e.currentTarget, $("network-url").textContent));
  registerPageHooks({ getState, fillForm });
  recalc();
  // demo.json holds the address of the demo site that calls this one, once it is published.
  fetch("./demo.json").then((r) => r.json()).then(({ url }) => {
    if (!/^https?:\/\//.test(url || "")) return;
    $("demo-link").href = url;
    $("demo").hidden = false;
  }).catch(() => {});
}

init();
