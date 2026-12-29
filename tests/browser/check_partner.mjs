// Two sites, two origins: Quayside (../agentic-partner) asks Lease Desk through the agentic web.
// Needs ports 8080 and 8081, and agentic-partner/partner.json pointing at http://127.0.0.1:8080.
//   CHROME=/path/to/chrome node tests/browser/check_partner.mjs
// The AI provider is scripted, as in check.mjs. The consent card, the partner's files, the
// bridge and the figures are the real thing.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { reply, encode } from "./scripted_model.mjs";
import { TOOLS } from "../../lease-tools.js";

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const servers = [["8080", "../.."], ["8081", "../../../agentic-partner"]].map(([port, dir]) => spawn(process.execPath, [path("../../tools/serve_local.mjs"), port, path(dir)], { stdio: ["ignore", "pipe", "inherit"] }));
await Promise.all(servers.map((s) => new Promise((ok, no) => { s.stdout.once("data", ok); s.once("exit", () => no(new Error("a port is taken"))); })));
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME, headless: process.env.HEADLESS || true, args: (process.env.CHROME_ARGS || "").split(" ").filter(Boolean) });
try {
  const p = await browser.newPage();
  const problems = [], log = [], toDesk = [];
  p.on("pageerror", (e) => problems.push(e.message));
  p.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); });
  await p.setViewport({ width: 1440, height: 1000 });
  await p.setRequestInterception(true);
  p.on("request", (r) => {
    const u = new URL(r.url());
    if (u.port === "8080") toDesk.push(u.pathname);
    if (u.hostname !== "api.otari.ai") return r.continue();
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
    if (r.method() === "OPTIONS") return r.respond({ status: 204, headers });
    if (!r.url().includes("/chat/completions")) return r.respond({ status: 200, headers, contentType: "application/json", body: JSON.stringify({ object: "list", data: [{ id: "alibaba/qwen3.8-flash", object: "model" }] }) });
    const body = JSON.parse(r.postData()), out = encode(body, reply(body, log));
    return r.respond({ status: 200, headers, contentType: out.type, body: out.text });
  });
  await p.goto("http://localhost:8081/", { waitUntil: "networkidle0" });
  await p.type("#ns-key", "scripted-run");
  await p.click("#ns-apply");
  await new Promise((r) => setTimeout(r, 2000));
  await p.evaluate(() => { for (const d of document.querySelectorAll('#agent-app [data-ns-slot="settings"] details')) d.open = false; });
  const send = async (q) => {
    if (q) await p.$eval("#ns-input", (e, x) => { e.value = x; e.dispatchEvent(new Event("input", { bubbles: true })); }, q);
    await p.click("#ns-send");
    await new Promise((r) => setTimeout(r, 400));
  };
  const done = async () => { await p.waitForFunction(() => document.querySelector(".ns-inputbar").dataset.turnActive === "false", { timeout: 25000 }); return p.$$eval("#ns-msgs .ns-msg.bot", (a) => a.at(-1).innerText); };
  const consent = async (label) => {
    await p.waitForSelector(".ns-consent-actions button", { timeout: 10000 });
    const card = await p.$eval(".ns-consent", (e) => e.innerText);
    if (shots) await p.screenshot({ path: `${shots}/consent_${label.split("|")[0]}.jpg`, type: "jpeg", quality: 85 });
    for (const b of await p.$$(".ns-consent-actions button")) if (new RegExp(label, "i").test(await b.evaluate((e) => e.textContent))) { await b.click(); return card; }
    throw new Error(`no ${label} button: ${card}`);
  };

  await send("We are 11 people. Which office fits?");
  assert.match(await done(), /Slipway fits: 12 desks/);
  assert.equal(await p.$eval("#u-name", (e) => e.textContent), "Slipway");
  console.log("ok    the planner finds an office and the page shows it");

  await p.click('[data-id="sail-loft"]');
  await p.click("#ask-books");
  assert.deepEqual(toDesk, [], "nothing reaches Lease Desk before consent");
  await send();
  const card = await consent("decline|deny|no|don");
  assert.match(card, /Lease Desk/);
  assert.match(card, /127\.0\.0\.1:8080/);
  assert.match(await done(), /did not answer/);
  assert.deepEqual(toDesk, []);
  console.log("ok    the visitor says no: nothing is sent to Lease Desk");

  await p.click("#ask-books");
  await send();
  await consent("allow");
  const answer = await done();
  const own = TOOLS.calculate_lease.run({ payment: 17500, periods: 20, payments_per_year: 4, timing: "advance", rate_annual_pct: 8, incentives: 15000 });
  const show = (x) => x.toLocaleString("en-US", { minimumFractionDigits: 2 });
  assert.ok(answer.includes(show(own.summary.lease_liability)) && answer.includes(show(own.summary.rou_asset)), answer);
  assert.ok(toDesk.includes("/bridge/action-bridge.html"));
  assert.deepEqual(problems, []);
  if (shots) { await p.$eval("#ns-input", (e) => e.scrollIntoView({ block: "center" })); await p.screenshot({ path: `${shots}/partner_answer.jpg`, type: "jpeg", quality: 85 }); }
  console.log(`ok    the visitor says yes: ${answer}`);
} catch (e) { console.log(`FAIL  ${e.message}`); process.exitCode = 1; }
await browser.close();
for (const s of servers) s.kill();
