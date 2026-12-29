// Records the six scenes of the contest video, one file each. Script: most/agentic/VIDEO.md
//
//   npm install --no-save puppeteer-core     and ffmpeg on the PATH
//   CHROME=... LLM_KEY=... node tools/record_scenes.mjs <folder> [lease desk url] [quayside url]
//
// LLM_KEY is an Otari key; it is typed into the page before the recording starts and is
// never printed or saved. SCRIPTED=1 rehearses without a key, on a scripted provider: do
// not publish those clips, because they do not show a real model. STILLS=1 saves only the
// last picture of each scene.
import { mkdirSync } from "node:fs";
import puppeteer from "puppeteer-core";

const [out = "scenes", DESK = "http://127.0.0.1:8080/", QUAY = "http://localhost:8081/"] = process.argv.slice(2);
const scripted = process.env.SCRIPTED ? await import("../tests/browser/scripted_model.mjs") : null;
const key = scripted ? "scripted-run" : process.env.LLM_KEY;
if (!key) throw new Error("Set LLM_KEY, or SCRIPTED=1 to rehearse.");
mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({ executablePath: process.env.CHROME, headless: process.env.HEADLESS || true, defaultViewport: { width: 1920, height: 1080, deviceScaleFactor: 1 }, args: (process.env.CHROME_ARGS || "").split(" ").filter(Boolean) });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(url) {
  const p = await browser.newPage();
  if (scripted) {
    await p.setRequestInterception(true);
    p.on("request", (r) => {
      if (!r.url().startsWith("https://api.otari.ai")) return r.continue();
      const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
      if (r.method() === "OPTIONS") return r.respond({ status: 204, headers });
      if (!r.url().includes("/chat/completions")) return r.respond({ status: 200, headers, contentType: "application/json", body: '{"object":"list","data":[]}' });
      const body = JSON.parse(r.postData()), a = scripted.encode(body, scripted.reply(body));
      return r.respond({ status: 200, headers, contentType: a.type, body: a.text });
    });
  }
  await p.goto(url, { waitUntil: "networkidle0" });
  await connect(p);
  await stage(p);
  return p;
}
/** Bigger text for a small video, and a drawn pointer: a recording has none of its own. */
async function stage(p, zoom = 1.25) {
  await p.evaluate((z) => { document.documentElement.style.zoom = z; }, zoom);
  await p.evaluate(() => {
    const c = document.createElement("div");
    c.id = "rec-pointer";
    c.style.cssText = "position:fixed;left:0;top:0;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:#ffffffcc;border:2px solid #10201b;z-index:9999;pointer-events:none;transform:translate(900px,500px);transition:transform .7s cubic-bezier(.3,0,.2,1),scale .15s";
    document.body.append(c);
  });
}
async function connect(p) {
  await p.evaluate(() => { for (const d of document.querySelectorAll('#agent-app [data-ns-slot="settings"] details')) d.open = true; });
  await p.$eval("#ns-key", (e, k) => { e.value = k; e.dispatchEvent(new Event("input", { bubbles: true })); }, key);
  await p.$eval("#ns-apply", (e) => e.click());
  await wait(3000);
  await p.evaluate(() => { for (const d of document.querySelectorAll('#agent-app [data-ns-slot="settings"] details')) d.open = false; scrollTo(0, 0); });
}
const view = (p, sel, block = "center") => p.$eval(sel, (e, b) => e.scrollIntoView({ block: b, behavior: "smooth" }), block).then(() => wait(1100));
async function point(p, sel) {
  await p.$eval(sel, (e) => {
    const z = Number(document.documentElement.style.zoom) || 1, b = e.getBoundingClientRect();
    document.querySelector("#rec-pointer").style.transform = `translate(${(b.left + b.width / 2) / (e.currentCSSZoom ? z : 1)}px,${(b.top + b.height / 2) / (e.currentCSSZoom ? z : 1)}px)`;
  });
  await wait(850);
}
async function click(p, sel) {
  await point(p, sel);
  await p.$eval("#rec-pointer", (e) => { e.style.scale = ".7"; setTimeout(() => { e.style.scale = "1"; }, 160); });
  await p.$eval(sel, (e) => (e.click ? e.click() : e.dispatchEvent(new MouseEvent("click", { bubbles: true }))));
  await wait(500);
}
async function type(p, sel, text) {
  await point(p, sel);
  await p.$eval(sel, (e) => { e.focus({ preventScroll: true }); if (e.select) e.select(); });
  await p.keyboard.type(text, { delay: 45 });
  await wait(700);
}
const settled = (p) => p.waitForFunction(() => document.querySelector(".ns-inputbar").dataset.turnActive === "false", { timeout: 120000 });
async function scene(p, name, fn) {
  if (process.env.STILLS) { await fn(p); await p.screenshot({ path: `${out}/${name}.png` }); return; }
  const rec = await p.screencast({ path: `${out}/${name}.webm`, fps: 30 });
  try { await wait(600); await fn(p); await wait(1500); } finally { await rec.stop(); }
  console.log(`${out}/${name}.webm`);
}

const quay = await open(QUAY);
await scene(quay, "1_quayside", async (p) => {
  for (const id of ["lantern", "signal-room", "boathouse", "slipway", "chart-room", "sail-loft"]) { await click(p, `[data-id="${id}"]`); await wait(300); }
  await view(p, ".unit");
  await wait(2000);
});
await scene(quay, "2_ask", async (p) => {
  await click(p, "#ask-books");
  await wait(1800);
  await click(p, "#ns-send");
  await p.waitForSelector(".ns-consent-actions button", { timeout: 120000 });
  await wait(3500);
  await click(p, ".ns-consent-actions button");
  await settled(p);
  await wait(4000);
});
await quay.close();

const desk = await open(DESK);
await scene(desk, "3_desk", async (p) => {
  await type(p, "#payment", "2500");
  await type(p, "#periods", "60");
  await type(p, "#rate_annual_pct", "7");
  await point(p, "#scrub");
  for (let k = 1; k <= 60; k++) { await p.$eval("#scrub", (e, v) => { e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); }, k); await wait(70); }
  await view(p, "#schedule-h", "start");
  await wait(1500);
});
await scene(desk, "4_words", async (p) => {
  await view(p, "#ns-input");
  await click(p, "[data-ask]");
  await wait(1500);
  await click(p, "#ns-send");
  await settled(p);
  await wait(3500);
  await p.evaluate(() => scrollTo({ top: 0, behavior: "smooth" }));
  await wait(3500);
  await view(p, "#change-bar");
  await point(p, "#undo");
  await wait(1500);
});
await scene(desk, "5_audit", async (p) => {
  await view(p, "#ns-input");
  await click(p, "[data-ask]:nth-of-type(2)");
  await click(p, "#ns-send");
  await settled(p);
  await wait(3500);
  await view(p, "#journal", "start");
  await wait(3500);
});
await scene(desk, "6_open", async (p) => {
  await view(p, "#sites");
  await wait(1200);
  await point(p, "#copy-url");
  await wait(3500);
});
await browser.close();
