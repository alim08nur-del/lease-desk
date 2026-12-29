// Writes the public agent files from tools/network_source.mjs. No dependencies.
import { readFile, writeFile } from "node:fs/promises";
import * as src from "./network_source.mjs";

const root = new URL("../", import.meta.url);
const json = (x) => `${JSON.stringify(x, null, 2)}\n`;

/** The network as published: one toolbox entry for each website tool an agent lists. */
export function publishedNetwork() {
  const net = structuredClone(src.network);
  const names = new Set(net.tools.flatMap((t) => t.tools).filter((n) => n.startsWith("website_")));
  for (const name of names) net.tools.push({ name, toolbox: name });
  return net;
}

/** Headers for Netlify, Cloudflare Pages and hosts that read the same file. */
function headers() {
  const open = ["agent-manifest.json", `${src.NAME}.network.json`, "links.json", "agent-mcp.json", `.well-known/${src.PROTOCOL}.json`, `.well-known/${src.PROTOCOL}-agent.json`];
  return `${open.map((f) => `/${f}\n  Access-Control-Allow-Origin: *\n`).join("")}/runtime/sandbox-worker.js\n  Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'\n`;
}

export function outputs() {
  const head = `# Lease Desk agent network. Generated from tools/network_source.mjs by tools/build.mjs.\n# JSON is valid HOCON, so the contest's build script reads this file as it is.\n`;
  return {
    [`${src.NAME}.hocon`]: head + json(src.network),
    [`${src.NAME}.network.json`]: json(publishedNetwork()),
    "agent-manifest.json": json(src.manifest),
    "links.json": json(src.links),
    "agent-mcp.json": json(src.agent_mcp),
    [`.well-known/${src.PROTOCOL}.json`]: json(src.linking),
    [`.well-known/${src.PROTOCOL}-agent.json`]: json(src.agent_mcp),
    "bridge/agent-manifest.json": json(src.bridgeManifest),
    _headers: headers(),
  };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  let stale = 0;
  for (const [file, text] of Object.entries(outputs())) {
    if (process.argv.includes("--check")) {
      const now = await readFile(new URL(file, root), "utf8").catch(() => "");
      if (now.replace(/\r\n/g, "\n") !== text) { stale++; console.log(`STALE ${file}`); }
    } else { await writeFile(new URL(file, root), text); console.log(`wrote ${file}`); }
  }
  if (stale) process.exitCode = 1;
}
