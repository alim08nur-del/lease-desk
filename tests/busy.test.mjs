import { test } from "node:test";
import assert from "node:assert/strict";
import { patient, waitFor } from "../busy.js";

const LIMIT = JSON.stringify({ error: { message: "Rate limit reached: Limit 8000, Used 5040, Requested 5587. Please try again in 19.702499999s. Need more tokens?" } });
const busy = (text = LIMIT) => new Response(text, { status: 429 });
const run = async (replies, url = "https://api.groq.com/openai/v1/chat/completions", method = "POST") => {
  const waits = [], told = [];
  let calls = 0;
  const f = patient(async () => replies[Math.min(calls++, replies.length - 1)](), (s) => told.push(s), async (ms) => { waits.push(ms); });
  const reply = await f(url, { method });
  return { reply, calls, waits, told };
};

test("waits as long as the provider asks, then goes on", async () => {
  const r = await run([() => busy(), () => new Response("ok")]);
  assert.equal(r.reply.status, 200);
  assert.equal(r.calls, 2);
  assert.ok(Math.abs(r.waits[0] - 20702.5) < 1);
  assert.deepEqual(r.told, [21, 0]);
});

test("a long wait is told to the visitor at once, with the provider's words intact", async () => {
  const day = LIMIT.replace("19.702499999s", "12m4.5s");
  const r = await run([() => busy(day)]);
  assert.equal(r.calls, 1);
  assert.equal(await r.reply.text(), day);
});

test("gives up after three waits", async () => {
  const r = await run([() => busy()]);
  assert.equal(r.reply.status, 429);
  assert.equal(r.calls, 4);
});

test("other requests and other errors pass straight through", async () => {
  assert.equal((await run([() => busy()], "https://example.com/links.json", "GET")).calls, 1);
  assert.equal((await run([() => new Response("no", { status: 401 })])).calls, 1);
});

test("reads milliseconds, minutes and the header", () => {
  assert.equal(waitFor(null, "try again in 500ms"), 1.5);
  assert.equal(waitFor(null, "try again in 1m2s"), null);
  assert.equal(waitFor("7", "slow down"), 8);
  assert.equal(waitFor(null, "slow down"), null);
});

test("a stopped message stops waiting", async () => {
  const stop = new AbortController();
  const f = patient(async () => busy());
  setTimeout(() => stop.abort(new Error("stopped")), 20);
  await assert.rejects(f("https://x.test/chat/completions", { method: "POST", signal: stop.signal }), /stopped/);
});
