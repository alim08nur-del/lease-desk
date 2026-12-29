// A scripted stand-in for the AI provider, so the agents can be tested without a key.
// It answers the runtime's own requests: it picks tool calls by script and writes its last
// reply only from tool results, the way the agents are told to.
const money = (x) => Number(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The last tool result as an object, and its receipt. */
function lastResult(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") return null;
    if (messages[i].role === "tool") {
      const text = typeof messages[i].content === "string" ? messages[i].content : JSON.stringify(messages[i].content);
      try { const r = JSON.parse(text); return r.cruse ? r.text : r.result ?? r; } catch { return text; }
    }
  }
  return null;
}

export function reply(body, log = []) {
  const tools = (body.tools || []).map((t) => t.function?.name || t.name);
  const system = body.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
  const user = [...body.messages].reverse().find((m) => m.role === "user");
  const text = typeof user.content === "string" ? user.content : JSON.stringify(user.content);
  const r = lastResult(body.messages);
  const agent = /You are the auditor/.test(system) ? "auditor" : /You are the explainer/.test(system) ? "explainer" : /assistant of Quayside/.test(system) ? "host" : /space planner/.test(system) ? "planner" : "calculator";
  log.push({ agent, tools, text: text.slice(0, 160), result: r === null ? null : typeof r === "string" ? r.slice(0, 300) : r });
  const call = (name, args) => ({ call: { name, arguments: JSON.stringify(args) } });
  const say = (t) => ({ text: t });
  const tail = " This is an illustration, not accounting advice.";
  if (agent === "auditor") {
    if (!r) return call("website_validate_inputs", JSON.parse(text.match(/\{.*\}/s)[0]));
    return say(r.errors.length ? `Errors: ${r.errors.map((e) => e.message).join(" ")}` : `Inputs pass. Notes: ${r.notes.map((n) => n.message).join(" ") || "none"}`);
  }
  if (agent === "explainer") {
    if (!r) return call("website_build_schedule", { ...JSON.parse(text.match(/\{.*\}/s)[0]), rows: 2 });
    return say(`Interest is ${money(r.rows[0].interest)} in period 1 and ${money(r.rows[1].interest)} in period 2, because ${money(r.rows[0].principal)} of the debt was paid off in between.`);
  }
  // Quayside, the demo site that asks Lease Desk.
  if (agent === "planner") {
    if (!r) return call("website_list_offices", { desks: Number(text.match(/\d+/)[0]) });
    const [a, b] = r.offices;
    return say(`First choice: ${a.name}, ${a.desks} desks. Roomier: ${b.name}, ${b.desks} desks.`);
  }
  if (agent === "host") {
    if (/people/.test(text)) {
      if (!r) return call("planner", { request: text });
      if (typeof r === "string") return call("website_show_office", { name: r.match(/First choice: ([^,]+)/)[1] });
      return say(`The **${r.name}** fits: ${r.desks} desks, ${r.lease_in_words}.`);
    }
    if (!r) return call("website_get_office", {});
    if (r.lease_in_words) return call("lease_calc", { request: `${r.lease_in_words}, 8% a year. Liability, asset, first-year cost?` });
    return say(/^(The user declined|Skipped|Error from)/.test(String(r)) ? `Lease Desk did not answer: ${r}` : `Lease Desk says: ${r}`);
  }
  if (/first-year cost/i.test(text)) {
    if (!r) {
      const [, pay, cur, every, years] = text.match(/([\d,]+) (\w+) a (month|quarter), (\d+) years/);
      const per = every === "month" ? 12 : 4, inc = text.match(/incentive ([\d,]+)/);
      const num = (x) => Number(x.replace(/,/g, ""));
      return call("website_calculate_lease", { payment: num(pay), currency: cur, periods: years * per, payments_per_year: per, timing: "advance", rate_annual_pct: Number(text.match(/([\d.]+)% a year/)[1]), ...(inc ? { incentives: num(inc[1]) } : {}) });
    }
    return say(`the lease liability is ${money(r.summary.lease_liability)} ${r.summary.currency}, the right-of-use asset ${money(r.summary.rou_asset)} and the first-year expense ${money(r.lease_years[0].expense)}.${tail}`);
  }
  if (/warehouse/i.test(text)) {
    if (!r) return call("website_fill_form", { payment: 5000, periods: 20, payments_per_year: 4, rate_annual_pct: 10, timing: "advance", currency: "USD" });
    return say(`It is on the page. The **lease liability** is ${money(r.results.lease_liability)} USD and the **right-of-use asset** is ${money(r.results.rou_asset)} USD. The asset is larger because the first payment of ${money(r.lease.payment)} is made on day one.${tail}`);
  }
  if (/check|auditor/i.test(text)) {
    if (!r) return call("website_get_state", {});
    if (r.lease) return call("auditor", { request: `Review ${JSON.stringify(r.lease)}` });
    return say(`The auditor says: ${String(r)}`);
  }
  if (/journal/i.test(text)) {
    if (!r) return call("website_get_state", {});
    if (r.lease) return call("website_journal_entries", { ...r.lease, period: 1 });
    const rows = r.entries.flatMap((e) => e.lines).map((l) => `| ${l.account} | ${l.debit ? money(l.debit) : ""} | ${l.credit ? money(l.credit) : ""} |`).join("\n");
    return say(`Entries for period 1:\n\n| Account | Debit | Credit |\n|---|---:|---:|\n${rows}\n\n${tail.trim()}`);
  }
  if (/interest/i.test(text)) {
    if (!r) return call("website_get_state", {});
    if (r.lease) return call("explainer", { request: `Why does interest fall? ${JSON.stringify(r.lease)}` });
    return say(String(r));
  }
  if (/bad lease/i.test(text)) {
    if (!r) return call("website_fill_form", { payment: -5 });
    return say(`Refused: ${r.reason}`);
  }
  return say("What are the payment, the term, how often you pay, and the discount rate?");
}

/** The reply as an OpenAI-style answer: a stream when the request asks for one. */
export function encode(body, out) {
  const base = { id: "scripted", object: "chat.completion.chunk", created: 1, model: body.model };
  const calls = out.call ? [{ index: 0, id: `call_${body.messages.length}`, type: "function", function: out.call }] : undefined;
  if (!body.stream) {
    return { type: "application/json", text: JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, finish_reason: calls ? "tool_calls" : "stop", message: { role: "assistant", content: out.text || null, tool_calls: calls } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }) };
  }
  const parts = [
    { ...base, choices: [{ index: 0, delta: { role: "assistant", content: out.text || "", ...(calls ? { tool_calls: calls } : {}) }, finish_reason: null }] },
    { ...base, choices: [{ index: 0, delta: {}, finish_reason: calls ? "tool_calls" : "stop" }] },
  ];
  return { type: "text/event-stream", text: `${parts.map((p) => `data: ${JSON.stringify(p)}`).join("\n\n")}\n\ndata: [DONE]\n\n` };
}
