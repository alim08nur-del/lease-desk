// Zero-dependency static server for local checks of the Lease Desk site.
// Usage: node tools/serve_local.mjs [port] [folder]   (default 8080, 0 = any free port)
// Serves the given folder, or this site (the parent of tools/), on 127.0.0.1 only.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(process.argv[3] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const arg = process.argv[2];
const PORT = arg !== undefined && /^\d+$/.test(arg) ? Number(arg) : 8080;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.hocon': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  res.end(body);
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    return send(res, 405, 'Method not allowed');
  }
  let pathname;
  try {
    const raw = (req.url || '/').split('?')[0].split('#')[0];
    if (raw.includes('\0')) return send(res, 400, 'Bad request');
    pathname = decodeURIComponent(raw);
  } catch {
    return send(res, 400, 'Bad request');
  }
  if (pathname.includes('\0') || pathname.includes('\\')) return send(res, 400, 'Bad request');
  // Refuse any path with a ".." segment, before and after resolving.
  if (pathname.split('/').some(seg => seg === '..')) return send(res, 403, 'Forbidden');
  let file = path.resolve(ROOT, '.' + (pathname.startsWith('/') ? pathname : '/' + pathname));
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) return send(res, 403, 'Forbidden');

  fs.stat(file, (err, st) => {
    if (!err && st.isDirectory()) file = path.join(file, 'index.html');
    fs.realpath(file, (rerr, real) => {
      if (rerr) return send(res, 404, 'Not found');
      if (real !== ROOT && !real.startsWith(ROOT + path.sep)) return send(res, 403, 'Forbidden');
      fs.readFile(real, (ferr, data) => {
        if (ferr) return send(res, 404, 'Not found');
        const ext = path.extname(real).toLowerCase();
        const headers = { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' };
        if (ext === '.json') {
          headers['Access-Control-Allow-Origin'] = '*';
          headers['Access-Control-Allow-Methods'] = 'GET, HEAD, OPTIONS';
        }
        if (req.method === 'OPTIONS') { res.writeHead(204, headers); return res.end(); }
        res.writeHead(200, headers);
        res.end(req.method === 'HEAD' ? undefined : data);
      });
    });
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Lease Desk local server: http://127.0.0.1:${server.address().port}/`);
});
