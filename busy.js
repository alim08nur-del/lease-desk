// busy.js: a free AI plan allows only so many tokens a minute, and one question here is
// several model calls. When the provider answers "limit reached, try again in 20 s", wait
// that long and ask again, instead of handing the visitor half an answer.
const LONGEST = 40; // seconds; a longer wait (a daily limit) is told to the visitor at once
const TRIES = 3;

/** Seconds the provider asks us to wait, or null when it does not say or it is too long. */
export function waitFor(retryAfter, text) {
  const said = /try again in (?:(\d+)m)?([\d.]+)(ms|s)/i.exec(text || "");
  let s = NaN;
  if (said) s = Number(said[1] || 0) * 60 + Number(said[2]) / (said[3].toLowerCase() === "ms" ? 1000 : 1);
  else if (retryAfter) s = Number(retryAfter);
  return Number.isFinite(s) && s >= 0 && s <= LONGEST ? s + 1 : null;
}

const pause = (ms, signal) => new Promise((done, stop) => {
  if (signal?.aborted) return stop(signal.reason);
  const halt = () => { clearTimeout(timer); stop(signal.reason); };
  const timer = setTimeout(() => { signal?.removeEventListener("abort", halt); done(); }, ms);
  signal?.addEventListener("abort", halt, { once: true });
});

/** A fetch that waits out a short rate limit on model calls and leaves every other request alone. */
export function patient(fetch, tell = () => {}, sleep = pause) {
  return async (url, options) => {
    const model = options?.method === "POST" && /\/chat\/completions$/.test(String(url));
    for (let k = 0; ; k++) {
      const reply = await fetch(url, options);
      if (!model || reply.status !== 429 || k >= TRIES) return reply;
      const s = waitFor(reply.headers.get("Retry-After"), await reply.clone().text().catch(() => ""));
      if (s === null) return reply;
      tell(Math.ceil(s));
      try { await sleep(s * 1000, options.signal); } finally { tell(0); }
    }
  };
}

if (typeof document !== "undefined") {
  let note;
  const tell = (s) => {
    if (!note) {
      note = document.createElement("p");
      note.className = "busy";
      note.setAttribute("role", "status");
      document.querySelector("#agent-app")?.before(note);
    }
    note.textContent = s ? `This AI plan allows only so much a minute. Going on in ${s} seconds.` : "";
  };
  globalThis.fetch = patient(globalThis.fetch.bind(globalThis), tell);
}
