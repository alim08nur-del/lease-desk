// Lease Desk: what the assistant can do on this page.
// agent-manifest.json names this module in actions.module; the runtime calls
// registerActions() and gives each agent the website_* tools its network entry lists.

import { TOOLS, LEASE_PROPERTIES, definition } from "./lease-tools.js";

// The page script connects these two. Without a page they stay null.
let hooks = { getState: null, fillForm: null };

/** Called once by app.js, which owns the form. */
export function registerPageHooks(h = {}) {
  hooks = { getState: h.getState || null, fillForm: h.fillForm || null };
}

const NOT_ON_THIS_SITE = [
  "lease modifications and remeasurement",
  "variable or indexed payments",
  "currency conversion",
  "choosing the discount rate",
  "lessor accounting, sale and leaseback",
  "tax advice, saving leases, sending files or posting entries to an accounting system",
];

const PAGE_TOOLS = {
  get_state: {
    description: "Read what the visitor sees now: the lease in the form, its results, checks and notes, and what this site cannot do. Call it before answering about \"this lease\", \"my lease\" or the numbers on the page, and again in each turn that needs it.",
    effect: "read",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    execute() {
      if (!hooks.getState) throw new Error("The page is not ready.");
      return { ...hooks.getState(), not_on_this_site: NOT_ON_THIS_SITE };
    },
  },
  fill_form: {
    description: "Put a lease into the calculator form, so the page shows its results, chart, journal and schedule. Call it when the visitor describes a lease to work with or asks to change the page. Only the fields given change; the page marks them and offers Undo. Returns the new results.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { ...LEASE_PROPERTIES, vat_rate_pct: { type: "number", description: "VAT rate in percent for the schedule's VAT column. Shows the column." } },
    },
    execute(args) {
      if (!hooks.fillForm) throw new Error("The page is not ready.");
      return hooks.fillForm({ ...args });
    },
  },
};

export const ACTION_NAMES = [...Object.keys(TOOLS), ...Object.keys(PAGE_TOOLS)];

export function registerActions(actions) {
  for (const name of Object.keys(TOOLS)) actions.register(definition(name));
  for (const [name, t] of Object.entries(PAGE_TOOLS)) actions.register({ name, ...t });
}
