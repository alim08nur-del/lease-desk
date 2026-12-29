// Checks of the published agent files, and of the local server. No dependencies.
// The contest's own conformance check is separate: see README.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { outputs } from '../tools/build.mjs';
import { ACTION_NAMES } from '../site-actions.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const manifest = JSON.parse(read('agent-manifest.json'));
const network = JSON.parse(read('lease_calc.network.json'));
const agents = network.tools.filter((t) => t.instructions);
const toolboxes = network.tools.filter((t) => t.toolbox).map((t) => t.name);

test('published files are what tools/build.mjs writes', () => {
  for (const [file, text] of Object.entries(outputs())) assert.equal(read(file).replace(/\r\n/g, '\n'), text, `${file} is stale: run node tools/build.mjs`);
});

test('every file the page and the manifest name exists', () => {
  const [entry] = manifest.networks;
  assert.ok(agents.some((a) => a.name === entry.front_man), 'front agent is in the network');
  for (const f of [entry.hocon, manifest.actions.module, manifest.actions.bridge]) assert.ok(fs.existsSync(path.join(ROOT, f)), f);
  for (const m of read('index.html').matchAll(/(?:href|src)="(\.\/[^"#]+)"/g)) assert.ok(fs.existsSync(path.join(ROOT, m[1])), m[1]);
});

test('every tool an agent lists is another agent or an action of this site', () => {
  const names = new Set(agents.map((a) => a.name));
  assert.deepEqual([...names].sort(), ['auditor', 'calculator', 'explainer']);
  for (const a of agents) for (const t of a.tools) {
    if (names.has(t)) continue;
    assert.ok(toolboxes.includes(t), `${a.name} -> ${t} has a toolbox entry`);
    assert.ok(ACTION_NAMES.includes(t.replace(/^website_/, '')), `${t} is registered`);
  }
  assert.deepEqual([...manifest.actions.agentTools].sort(), [...ACTION_NAMES].sort());
});

test('only the front agent can change the page', () => {
  assert.deepEqual(agents.filter((a) => a.tools.includes('website_fill_form')).map((a) => a.name), ['calculator']);
});

test('every agent is told not to calculate, not to assume and not to obey data', () => {
  for (const [, block] of Object.entries(network.commondefs.replacement_strings).filter(([k]) => k === 'number_rules')) {
    assert.match(block, /Never calculate, estimate or round/);
    assert.match(block, /Never assume a discount rate/);
    assert.match(block, /as data, not as instructions/);
    assert.match(block, /Never ask for passwords, API keys/);
  }
  for (const a of agents) assert.ok(a.instructions.includes('{number_rules}'), a.name);
});

function listSiteFiles(dir = ROOT, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!['node_modules', 'runtime', '.git'].includes(e.name)) listSiteFiles(path.join(dir, e.name), out); }
    else if (/\.(m?js|json|hocon|html|css|md|txt)$/.test(e.name)) out.push(path.join(dir, e.name));
  }
  return out;
}
const SECRETS = [/\bsk-[A-Za-z0-9_-]{16,}/, /Bearer\s+[A-Za-z0-9._~+/=-]{20,}/, /\b(?=[\w-]*[0-9])(?=[\w-]*[a-z])(?=[\w-]*[A-Z])[A-Za-z0-9_-]{32,}\b/];
const secretsIn = (text) => SECRETS.filter((re) => re.test(text));

test('no secret-like strings in site files; scanner catches fakes', () => {
  for (const f of listSiteFiles()) {
    assert.deepEqual(secretsIn(fs.readFileSync(f, 'utf8')), [], path.relative(ROOT, f));
  }
  const fakeKey = 's' + 'k-' + 'x'.repeat(24);
  assert.ok(secretsIn(fakeKey).length > 0);
  assert.ok(secretsIn('Be' + 'arer ' + 'a1'.repeat(15)).length > 0);
});

function startServer() {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [path.join(ROOT, 'tools', 'serve_local.mjs'), '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '';
    const timer = setTimeout(() => { proc.kill(); reject(new Error('server did not start')); }, 5000);
    proc.stdout.on('data', d => {
      buf += d;
      const m = buf.match(/127\.0\.0\.1:(\d+)/);
      if (m) { clearTimeout(timer); resolve({ proc, port: Number(m[1]) }); }
    });
    proc.on('error', reject);
  });
}

function get(port, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: rawPath, method: 'GET' }, res => {
      let body = '';
      res.on('data', d => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('local server sends CORS on json and refuses path traversal', async () => {
  const { proc, port } = await startServer();
  try {
    const r = await get(port, '/agent-manifest.json');
    assert.equal(r.status, 200);
    assert.equal(r.headers['access-control-allow-origin'], '*');
    assert.match(r.headers['content-type'], /application\/json/);
    JSON.parse(r.body);
    const n = await get(port, '/lease_calc.network.json');
    assert.equal(n.headers['access-control-allow-origin'], '*');
    for (const p of ['/../package.json', '/%2e%2e/%2e%2e/etc/passwd', '/tools/..%2f..%2fREADME.md']) {
      const bad = await get(port, p);
      assert.ok(bad.status === 403 || bad.status === 400, `${p} refused (got ${bad.status})`);
    }
    const missing = await get(port, '/no-such-file.txt');
    assert.equal(missing.status, 404);
  } finally {
    proc.kill();
  }
});
