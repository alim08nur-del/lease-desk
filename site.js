// Starts the Lease Desk assistant with the contest's browser runtime (runtime/, unchanged).
// The calculator works without this file: any failure here becomes one line on the page.

const GREETING = "Tell me about a lease, in your own words. I put it on the page and work out the liability, the asset, the schedule and the journal entries. I can also check the inputs or explain a figure.";

const $ = (s) => document.querySelector(s);
const say = (text) => { const p = $("#assistant-status"); if (p) p.textContent = text; };

/** True while the chat cannot answer: a real model, not paid for by the site, and no key. */
export function needsKey(engine) {
  return !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
}

function connectSamples() {
  for (const b of document.querySelectorAll("[data-ask]")) {
    b.addEventListener("click", () => {
      const box = $("#ns-input");
      if (!box) return;
      box.value = b.dataset.ask;
      box.dispatchEvent(new Event("input", { bubbles: true }));
      box.focus();
      box.scrollIntoView({ block: "center" });
    });
  }
}

export async function start() {
  const base = new URL("./", import.meta.url).href;
  try {
    // Loaded here, so a missing runtime is reported too.
    const { boot } = await import("./runtime/index.js");
    const { engine } = await boot("#agent-app", { originUrl: base, sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", base).href });
    connectSamples();
    if (needsKey(engine)) say("To chat, add your own AI provider key in AI model settings below. The calculator needs no key.");
    else {
      say("Connected to the lease on this page.");
      const first = $("#ns-msgs .ns-msg.bot");
      if (first) first.textContent = GREETING;
    }
    return engine;
  } catch (error) {
    say("The assistant could not load. The calculator works as usual.");
    console.error("Assistant startup failed", error);
    return null;
  }
}

if (typeof document !== "undefined") start();
