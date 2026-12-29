// Opens the site in a real Chromium and uses it the way a visitor does.
//
//   npm install --no-save puppeteer-core      (anywhere on the import path)
//   CHROME=/path/to/chrome node tests/browser/check.mjs
//
// The chat part runs the contest runtime with a scripted stand-in for the AI provider
// (scripted_model.mjs): it shows that agents, tools and page work together. It says
// nothing about how well a real model answers.
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { reply, encode } from "./scripted_model.mjs";

const server = spawn(process.execPath, [fileURLToPath(new URL("../../tools/serve_local.mjs", import.meta.url)), "0"], { stdio: ["ignore", "pipe", "inherit"] });
const port = await new Promise((ok) => server.stdout.on("data", (d) => { const m = String(d).match(/127\.0\.0\.1:(\d+)/); if (m) ok(m[1]); }));
const SITE = `http://127.0.0.1:${port}/`;
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const browser = await puppeteer.launch({ executablePath: process.env.CHROME, headless: process.env.HEADLESS || true, args: (process.env.CHROME_ARGS || "").split(" ").filter(Boolean) });
const results = [];
async function check(name, fn) {
  try { await fn(); results.push(true); console.log(`ok    ${name}`); }
  catch (e) { results.push(false); console.log(`FAIL  ${name}\n      ${String(e.message).split("\n").slice(0, 22).join("\n      ")}`); }
}
async function open(url = SITE, width = 1440, height = 1000) {
  const page = await browser.newPage();
  page.problems = [];
  page.on("pageerror", (e) => page.problems.push(e.message));
  page.on("console", (m) => { if (["error", "warn", "warning"].includes(m.type())) page.problems.push(m.text()); });
  await page.setViewport({ width, height });
  await page.goto(url, { waitUntil: "networkidle0" });
  return page;
}
const text = (page, s) => page.$eval(s, (e) => e.textContent);
const put = (page, s, v) => page.$eval(s, (e, x) => { if (e.type === "checkbox") e.checked = x; else e.value = x; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); }, v);
const shot = (page, name, fullPage = false) => (shots ? page.screenshot({ path: `${shots}/${name}.jpg`, type: "jpeg", quality: 80, fullPage }) : null);

// ---- Calculator ----
const page = await open();
await check("loads the example with no errors", async () => {
  assert.equal(await text(page, "#c-liability"), "30,107.51");
  assert.deepEqual(page.problems, []);
});
await check("typing changes the figures, the unit and the row count", async () => {
  await put(page, "#payments_per_year", "4");
  await put(page, "#periods", "20");
  await put(page, "#currency", "EUR");
  assert.match(await text(page, "#c-liability"), /EUR$/);
  assert.equal(await text(page, "#unit"), "quarter");
  assert.equal(await text(page, "#show-all"), "Show all 20 periods");
  await page.click("#show-all");
  assert.equal(await page.$$eval("#schedule-body tr", (a) => a.length), 20);
  await page.click("#show-all");
  assert.equal(await page.$$eval("#schedule-body tr", (a) => a.length), 12);
});
await check("the slider walks through the lease and marks the row", async () => {
  await page.focus("#scrub");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  assert.match(await text(page, "#scrub-text"), /^Quarter 2: /);
  assert.equal(await page.$$eval("#schedule-body tr", (a) => a.findIndex((r) => r.className === "now")), 1);
});
await check("a bad value is explained at the field, and no figure is shown", async () => {
  await put(page, "#periods", "0");
  assert.equal(await text(page, "#c-liability"), "-");
  assert.equal(await page.$eval("#periods", (e) => e.getAttribute("aria-invalid")), "true");
  const id = await page.$eval("#periods", (e) => e.getAttribute("aria-describedby"));
  assert.match(await text(page, `#${id}`), /Number of payments/);
  assert.doesNotMatch(await text(page, "main"), /NaN|undefined|Infinity/);
  await shot(page, "error");
  await put(page, "#periods", "20");
  assert.equal(await page.$eval("#periods", (e) => e.getAttribute("aria-invalid")), null);
});
await check("an error in the closed section opens it", async () => {
  await put(page, "#incentives", "-5");
  assert.equal(await page.$eval("#more", (e) => e.open), true);
  await put(page, "#incentives", "0");
});
await check("the CSV holds the schedule with VAT", async () => {
  await put(page, "#show_vat", true);
  const csv = await page.evaluate(async () => (await import("./app.js")).scheduleCsv());
  const lines = csv.trim().split("\r\n");
  assert.equal(lines.length, 22);
  assert.match(lines[0], /VAT on payment \(12%\),Payment incl\. VAT$/);
  assert.equal(lines[1].split(",").length, 10);
  assert.match(lines.at(-1), /^Total,/);
  await put(page, "#show_vat", false);
});
await check("journal entries follow the period", async () => {
  await put(page, "#period", "20");
  assert.match(await text(page, "#journal-body"), /20/);
  assert.doesNotMatch(await text(page, "#journal-body"), /NaN/);
  await put(page, "#period", "1");
});

// ---- Looks: width on a phone, contrast ----
const contrast = () => {
  const rgb = (c) => { const n = (c.match(/[\d.]+/g) || []).map(Number); return c.startsWith("color(srgb") ? n.map((x, i) => (i < 3 ? x * 255 : x)) : n; };
  const lum = ([r, g, b]) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bad = [];
  for (const e of document.querySelectorAll("body *")) {
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || !e.checkVisibility() || e.closest(".sr-only, .skip, option, svg")) continue;
    const s = getComputedStyle(e);
    let bg = null;
    for (let p = e; p && !bg; p = p.parentElement) { const c = rgb(getComputedStyle(p).backgroundColor); if (c.length === 3 || c[3] === 1) bg = c; }
    const [a, b] = [lum(rgb(s.color)), lum(bg || [255, 255, 255])].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05), size = parseFloat(s.fontSize);
    if (ratio < (size >= 24 || (size >= 18.66 && s.fontWeight >= 700) ? 3 : 4.5)) bad.push(`${e.tagName}.${e.className} "${e.textContent.trim().slice(0, 30)}" ${ratio.toFixed(2)}`);
  }
  return bad;
};
const wide = () => {
  const w = document.documentElement.clientWidth;
  const out = document.documentElement.scrollWidth > w ? [`page is ${document.documentElement.scrollWidth} wide`] : [];
  for (const e of document.querySelectorAll("body *")) { const r = e.getBoundingClientRect(); if (r.width && r.right > w + 1 && e.checkVisibility() && !e.closest(".tablewrap, .sr-only, .skip, svg, .ns-graph, [data-ns-slot=agents]")) out.push(`${e.tagName}#${e.id}.${e.className} ${Math.round(r.right)}`); }
  return out.slice(0, 5);
};
for (const [w, h] of [[1440, 900], [768, 1000], [390, 844], [320, 640]]) {
  await check(`${w} px: nothing sticks out, all text has enough contrast`, async () => {
    const p = await open(SITE, w, h);
    await p.evaluate(() => { for (const d of document.querySelectorAll("details")) d.open = true; });
    assert.deepEqual(await p.evaluate(wide), []);
    assert.deepEqual(await p.evaluate(contrast), []);
    await shot(p, `w${w}`, true);
    await p.close();
  });
}

await check("the page tells the assistant how the asset is built", async () => {
  const p = await open();
  const got = await p.evaluate(async () => {
    const { fillForm, getState } = await import("./app.js");
    const filled = fillForm({ payment: 5000, periods: 20, payments_per_year: 4, rate_annual_pct: 10, timing: "advance", initial_direct_costs: 1200 });
    return [filled.asset_workings, getState().asset_workings];
  });
  assert.equal(got[0], "74,894.46 lease liability + 5,000.00 first payment, made on day one + 1,200.00 direct costs = 81,094.46 right-of-use asset");
  assert.equal(got[1], got[0]);
  await put(p, "#payment", "-5");
  assert.equal(await p.evaluate(async () => (await import("./app.js")).getState().asset_workings), null);
  await p.close();
});

// ---- Assistant, with the scripted provider ----
const log = [];
await check("the agents fill in the page, answer, and refuse a bad lease", async () => {
  const p = await browser.newPage();
  p.problems = [];
  p.on("pageerror", (e) => p.problems.push(e.message));
  p.on("console", (m) => { if (m.type() === "error") p.problems.push(m.text()); });
  await p.setViewport({ width: 1440, height: 1000 });
  await p.setRequestInterception(true);
  p.on("request", (r) => {
    if (!r.url().startsWith("https://api.otari.ai")) return r.continue();
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
    if (r.method() === "OPTIONS") return r.respond({ status: 204, headers });
    if (!r.url().includes("/chat/completions")) return r.respond({ status: 200, headers, contentType: "application/json", body: JSON.stringify({ object: "list", data: [{ id: "alibaba/qwen3.8-flash", object: "model" }] }) });
    const body = JSON.parse(r.postData());
    const out = encode(body, reply(body, log));
    return r.respond({ status: 200, headers, contentType: out.type, body: out.text });
  });
  await p.goto(SITE, { waitUntil: "networkidle0" });
  assert.match(await text(p, "#assistant-status"), /add your own AI provider key/);
  await p.evaluate(() => { for (const d of document.querySelectorAll("#agent-app details")) d.open = true; });
  await p.type("#ns-key", "scripted-run");
  await p.click("#ns-apply");
  await new Promise((r) => setTimeout(r, 2000));
  await p.evaluate(() => { for (const d of document.querySelectorAll('#agent-app [data-ns-slot="settings"] details')) d.open = false; });
  const ask = async (q) => {
    await p.$eval("#ns-input", (e, x) => { e.value = x; e.dispatchEvent(new Event("input", { bubbles: true })); }, q);
    await p.click("#ns-send");
    await new Promise((r) => setTimeout(r, 400));
    await p.waitForFunction(() => document.querySelector(".ns-inputbar").dataset.turnActive === "false", { timeout: 20000 });
    return p.$$eval("#ns-msgs .ns-msg.bot", (a) => a.at(-1).innerText);
  };
  assert.match(await ask(await p.$eval("[data-ask]", (b) => b.dataset.ask)), /74,894\.46/);
  assert.equal(await text(p, "#c-liability"), "74,894.46 USD");
  assert.match(await text(p, "#change-text"), /The assistant changed payment/);
  assert.ok((await ask("Check the lease on this page. Would an auditor question anything?")).length > 20);
  assert.match(await ask("Write the journal entries for the first period of this lease."), /5,000\.00/);
  const before = await text(p, "#c-liability");
  await ask("bad lease please");
  assert.equal(await text(p, "#c-liability"), before);
  await shot(p, "chat", true);
  await p.click("#undo");
  assert.equal(await text(p, "#c-liability"), "30,107.51");
  assert.equal(await p.$eval("#change-bar", (e) => e.hidden), true);
  assert.deepEqual(p.problems, []);
});

// ---- Bridge: another origin asks the shared tools ----
await check("another site can reach the bridge page", async () => {
  const other = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end("<!doctype html><title>Other site</title>"); }).listen(0, "127.0.0.1");
  await new Promise((r) => other.on("listening", r));
  const p = await open(`http://localhost:${other.address().port}/`);
  const loaded = await p.evaluate((src) => new Promise((ok) => { const f = document.createElement("iframe"); f.onload = () => ok(true); f.onerror = () => ok(false); f.src = src; document.body.append(f); }), `${SITE}bridge/action-bridge.html`);
  assert.equal(loaded, true);
  const frame = p.frames().find((f) => f.url().includes("/bridge/"));
  await new Promise((r) => setTimeout(r, 800));
  assert.ok(frame, "frame is there");
  assert.deepEqual(p.problems, []);
  other.close();
});

await browser.close();
server.kill();
const failed = results.filter((x) => !x).length;
console.log(`${results.length - failed} of ${results.length} checks passed`);
process.exitCode = failed ? 1 : 0;
