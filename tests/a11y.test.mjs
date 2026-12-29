// Accessibility checks read from the page files. No browser, no dependencies.
// Run: node --test tests/a11y.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const HTML = read('index.html');
const CSS = read('style.css');
const APP = read('app.js');

const attr = (tag, name) => (tag.match(new RegExp(`\\b${name}="([^"]*)"`)) || [])[1];

test('every input, select and textarea has a label', () => {
  const controls = [...HTML.matchAll(/<(input|select|textarea)\b[^>]*>/g)].map((m) => m[0]);
  assert.ok(controls.length >= 14, 'controls found');
  const wrapped = new Set();
  for (const m of HTML.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/g)) {
    for (const c of m[1].matchAll(/<(?:input|select|textarea)\b[^>]*>/g)) wrapped.add(attr(c[0], 'id'));
  }
  const forIds = new Set([...HTML.matchAll(/<label\b[^>]*\bfor="([^"]+)"/g)].map((m) => m[1]));
  for (const c of controls) {
    const id = attr(c, 'id');
    assert.ok(id, `control has an id: ${c}`);
    assert.ok(wrapped.has(id) || forIds.has(id) || /aria-label(ledby)?="/.test(c), `label for ${id}`);
  }
});

test('required fields say so in their label text', () => {
  for (const m of HTML.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/g)) {
    const required = /<(input|select)\b[^>]*\brequired\b/.test(m[1]) || /<select\b[^>]*id="payments_per_year"/.test(m[1]);
    if (required) assert.match(m[1], /\(required\)/, m[1].slice(0, 60));
  }
});

test('html has a lang attribute and exactly one h1', () => {
  assert.match(HTML, /<html\b[^>]*\blang="[a-z]{2}/);
  assert.equal((HTML.match(/<h1\b/g) || []).length, 1);
});

test('every table has a caption and static th cells have scope', () => {
  const tables = [...HTML.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/g)];
  assert.ok(tables.some((t) => /id="schedule"/.test(t[0])), 'schedule table present');
  for (const t of tables) assert.match(t[1], /^\s*<caption\b[^>]*>[^<]+<\/caption>/, 'caption first in table');
  for (const th of HTML.matchAll(/<th\b[^>]*>/g)) assert.match(th[0], /scope="(col|row)"/);
  assert.match(APP, /scope = "col"/);
  assert.match(APP, /scope = "row"/);
});

test('a polite live region exists and app.js writes to it', () => {
  const m = HTML.match(/<[a-z]+\b[^>]*\bid="status"[^>]*>/);
  assert.ok(m, 'status element');
  assert.match(m[0], /aria-live="polite"/);
  assert.match(m[0], /role="status"/);
  assert.match(APP, /\$\("status"\)/);
});

test('app.js sets and clears aria-invalid and aria-describedby', () => {
  assert.match(APP, /setAttribute\("aria-invalid", "true"\)/);
  assert.match(APP, /removeAttribute\("aria-invalid"\)/);
  assert.match(APP, /setAttribute\("aria-describedby"/);
  assert.match(APP, /removeAttribute\("aria-describedby"\)/);
});

test('numbers are right-aligned with tabular figures', () => {
  assert.match(CSS, /th, td \{[^}]*text-align: right/);
  assert.match(CSS, /\ntd \{ font-variant-numeric: tabular-nums/);
});

test('focus is always visible', () => {
  assert.match(CSS, /:focus-visible \{ outline: 3px solid/);
  assert.doesNotMatch(CSS, /outline:\s*(none|0)\b/);
});

test('no animation without a reduced-motion rule', () => {
  if (/\b(animation|transition)\s*:/.test(CSS)) assert.match(CSS, /prefers-reduced-motion/);
});

// Contrast, page width on a phone and errors are measured in a real browser:
// tests/browser/check_page.mjs
