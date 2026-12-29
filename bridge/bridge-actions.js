// The tools Lease Desk shares with other agent sites, through its action bridge.
// Another site's assistant can send a lease here and get real IFRS 16 figures back.
//
// Each tool is a pure function of its arguments and returns only what this public page
// shows anyone, so every site may call it. Nothing here can read a visitor's form.

import { TOOLS, definition } from "../lease-tools.js";

export function registerActions(actions) {
  for (const name of Object.keys(TOOLS)) actions.register(definition(name, { availability: "bridge", callerOrigins: ["*"] }));
}
