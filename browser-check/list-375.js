#!/usr/bin/env node
'use strict';

// Browser check of the list at a 375 px phone viewport: `npm run test:browser`.
// A local stub host serves the 2000-row fixture through the adapter calls, and a real Chromium-based browser
// (headless, driven over the DevTools protocol) taps and drags it with touch input.
// It lives outside test/ so that `node --test` does not start a browser.
//
// BROWSER_BIN names the browser; SHOTS names a folder to save screenshots in (optional).
// Exit codes: 0 every check passed, 1 a check failed, 2 no browser found.

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const { buildRows } = require('../src/row-model.js');
const { countsOf, mergeFeatureOrder } = require('../src/list-paging.js');

const PAGE_LIMIT = 50;
const SLOW_MS = 3000; // FF-3: a page request slower than this is a defect

function findBrowser() {
  const candidates = [process.env.BROWSER_BIN, '/usr/bin/brave-browser', '/usr/bin/chromium', '/usr/bin/google-chrome'];
  return candidates.find((bin) => {
    if (!bin) return false;
    try { fs.accessSync(bin, fs.constants.X_OK); return true; } catch { return false; }
  }) || null;
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/src/list-view.css">
<style>body{margin:0;padding:8px;font:14px system-ui,sans-serif}</style></head><body>
<div id="list"></div>
<script src="/src/row-model.js"></script>
<script src="/src/list-renderer.js"></script>
<script src="/src/list-paging.js"></script>
<script src="/src/list-view.js"></script>
<script>
let pending = 0; const waiting = [];
window.__posted = [];
window.__opened = [];
window.__ran = [];
// Time from opening the page to the first row on screen.
new MutationObserver((changes, observer) => {
  if (document.querySelector('.row')) { window.__firstRowMs = Math.round(performance.now()); observer.disconnect(); }
}).observe(document.getElementById('list'), { childList: true, subtree: true });
async function get(url, options) {
  pending++;
  try {
    const reply = await fetch(url, options);
    if (!reply.ok) throw new Error(String(reply.status));
    return await reply.json();
  } finally {
    if (--pending === 0) waiting.splice(0).forEach((done) => done());
  }
}
// Resolves when no request is in flight and the view has painted the replies.
window.__idle = () => new Promise((done) => {
  const settle = () => requestAnimationFrame(() => pending ? waiting.push(settle) : done());
  settle();
});
ListView.createListView({ root: document.getElementById('list'), pageLimit: ${PAGE_LIMIT} }, {
  fetchCounts: () => get('/api/counts'),
  fetchPage: (filter, offset, limit) => get('/api/page?offset=' + offset + '&limit=' + limit + (filter ? '&severity=' + filter : '')),
  reorderFeatures: (ids) => { window.__posted.push(ids); return get('/api/order', { method: 'POST', body: JSON.stringify(ids) }); },
  // Fixes carry two buttons, one of them with a long label; the second always fails.
  rowActions: (row) => row.kind !== 'fix' ? [] : [
    { label: 'Archive', run: (r) => { window.__ran.push(r.id); } },
    { label: 'Discuss this fix with the grill before it is built', run: () => Promise.reject(new Error('stub')) },
  ],
  openRow: (row) => { window.__opened.push(row.id); },
}).render();
</script></body></html>`;

// The stub host: what a real host does with its order file, on the fixture.
function createHost() {
  const fixture = require('../test/fixtures/stub-rows.js').map((row) => ({ ...row }));
  // One very long unbroken name in the first page, to show that it wraps instead of scrolling sideways.
  fixture[1].name = 'Stub-' + 'unbroken'.repeat(20);
  const host = { requests: [], failNextPage: false };
  host.server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://stub');
    const send = (status, type, body) => { res.writeHead(status, { 'content-type': type }); res.end(body); };
    const json = (value) => send(200, 'application/json', JSON.stringify(value));
    if (url.pathname === '/') return send(200, 'text/html', PAGE);
    if (url.pathname.startsWith('/src/')) {
      const file = path.join(ROOT, 'src', path.basename(url.pathname));
      const type = file.endsWith('.css') ? 'text/css' : 'application/javascript';
      return fs.readFile(file, (err, data) => (err ? send(404, 'text/plain', 'not found') : send(200, type, data)));
    }
    if (url.pathname === '/api/counts') return json(countsOf(buildRows({ rows: fixture }).rows));
    if (url.pathname === '/api/page') {
      const offset = Number(url.searchParams.get('offset'));
      const limit = Number(url.searchParams.get('limit'));
      const severity = url.searchParams.get('severity');
      host.requests.push({ offset, limit, severity });
      if (host.failNextPage) { host.failNextPage = false; return send(500, 'text/plain', 'stub failure'); }
      const all = buildRows({ rows: fixture }).rows;
      const rows = all.filter((r) => !severity || r.severity === severity);
      return json({ rows: rows.slice(offset, offset + limit), counts: countsOf(all) });
    }
    if (url.pathname === '/api/order') return json({ ok: true });
    return send(404, 'text/plain', 'not found');
  });
  return host;
}

function startBrowser(bin, profile) {
  const child = spawn(bin, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const address = new Promise((resolve, reject) => {
    let seen = '';
    child.stderr.on('data', (chunk) => {
      seen += chunk;
      const match = seen.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) resolve(match[1]);
    });
    child.on('error', reject);
    child.on('exit', (code) => reject(new Error('browser exited early with code ' + code + ': ' + seen.slice(-500))));
  });
  return { child, address };
}

// DevTools protocol over the built-in WebSocket.
async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve);
    socket.addEventListener('error', () => reject(new Error('cannot open ' + url)));
  });
  const pending = new Map();
  let seq = 0;
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(JSON.stringify(message.error)));
    else waiter.resolve(message.result);
  });
  socket.addEventListener('close', () => pending.forEach((w) => w.reject(new Error('browser connection closed'))));
  return {
    socket,
    send(method, params = {}) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
  };
}

async function main() {
  const bin = findBrowser();
  if (!bin) {
    console.log('open item: no Chromium-based browser found (set BROWSER_BIN)');
    process.exit(2);
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'list-375-'));
  const host = createHost();
  await new Promise((resolve) => host.server.listen(0, '127.0.0.1', resolve));
  const browser = startBrowser(bin, profile);
  let failed = 0;
  let page = null;
  try {
    const port = new URL(await browser.address).port;
    // A tab of our own: the browser's first tab may not be listed yet when the DevTools port opens.
    const target = await (await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' })).json();
    page = await connect(target.webSocketDebuggerUrl);

    const js = async (expression) => {
      const reply = await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception.description);
      return reply.result.value;
    };
    const idle = () => js('window.__idle()');
    const check = (name, pass, detail) => {
      if (!pass) failed += 1;
      console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail === undefined ? '' : ' -- ' + JSON.stringify(detail)));
    };
    const shot = async (name) => {
      if (!process.env.SHOTS) return;
      const image = await page.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from(image.data, 'base64'));
    };

    // Centre of an element, after scrolling it into view.
    const centre = (selector) => js(`(() => { const e = document.querySelector(${JSON.stringify(selector)});
      if (!e) return null; e.scrollIntoView({ block: 'center' });
      const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const touch = (type, point) => page.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
    const tap = async (selector) => {
      const point = await centre(selector);
      if (!point) throw new Error('nothing to tap: ' + selector);
      // The click that follows a touch arrives after the touch call returns: wait for it in the page.
      await js('window.__clicked = new Promise((done) => document.addEventListener("click", () => done(true), { once: true })), 0');
      await touch('touchStart', point);
      await touch('touchEnd');
      await js('window.__clicked');
      await idle();
    };
    const overflow = () => js(`(() => {
      const wide = [...document.querySelectorAll('#list *')].filter((e) => e.getBoundingClientRect().right > 375.5);
      return { scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, wide: wide.length }; })()`);
    const checkWidth = async (when) => {
      const o = await overflow();
      check('no sideways scroll ' + when, o.clientWidth === 375 && o.scrollWidth <= 375 && o.wide === 0, o);
    };
    const small = (selector) => js(`[...document.querySelectorAll(${JSON.stringify(selector)})]
      .map((e) => [e.className, Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)])
      .filter((s) => s[1] < 40 || s[2] < 40)`);
    const rows = () => js(`[...document.querySelectorAll('.row')].map((e) => ({ id: e.dataset.id, kind: e.dataset.kind,
      depth: Number(e.dataset.depth), cls: e.className, expanded: e.getAttribute('aria-expanded'),
      chip: e.querySelector('.chip') && e.querySelector('.chip').textContent,
      colour: getComputedStyle(e).backgroundColor, handle: !!e.querySelector('.drag-handle') }))`);
    const text = (selector) => js(`(document.querySelector(${JSON.stringify(selector)}) || {}).textContent || null`);

    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await page.send('Page.navigate', { url: 'http://127.0.0.1:' + host.server.address().port + '/' });
    await js(`new Promise((done) => { const ready = () => document.querySelector('.row') ? done(true) : false;
      if (ready()) return; new MutationObserver((list, observer) => { if (ready()) observer.disconnect(); })
      .observe(document, { childList: true, subtree: true }); })`);
    await idle();

    // First page
    const timing = await js(`performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/page'))
      .map((e) => Math.round(e.duration))`);
    check('first page request within 3 s with 2000 rows behind it', timing.length === 1 && timing[0] <= SLOW_MS, { ms: timing });
    // Counted from the moment the browser sends the page request: a fresh headless profile can hold that first request
    // back for seconds while the browser itself starts, which says nothing about the list.
    const firstRow = await js(`window.__firstRowMs - Math.round(performance.getEntriesByType('navigation')[0].requestStart)`);
    check('first rows on screen within 3 s of asking for the page', firstRow > 0 && firstRow <= SLOW_MS, { ms: firstRow });
    check('only one page of rows is asked for', host.requests.length === 1 && host.requests[0].limit === PAGE_LIMIT && host.requests[0].offset === 0, host.requests);
    check('filter buttons carry the order file counts', /All 2000/.test(await text('[data-severity="none"]')) &&
      /Critical 500/.test(await text('[data-severity="red"]')), await text('.filter-chips'));
    await checkWidth('on the first page');
    check('chips, Sort and Show more are at least 40 px', (await small('.filter-chip, .sort-toggle, .show-more')).length === 0,
      await small('.filter-chip, .sort-toggle, .show-more'));
    check('every row is at least 40 px tall', await js(`[...document.querySelectorAll('.row')].every((e) => e.getBoundingClientRect().height >= 40)`));
    let shown = await rows();
    check('no drag handle outside Sort mode', shown.every((r) => !r.handle));
    const red = shown.find((r) => r.cls.includes('severity-red'));
    check('a red row shows its chip on a red background', !!red && !!red.chip && red.colour === 'rgb(254, 226, 226)', red);
    await shot('1-first-page');

    // Collapse and expand
    const parent = shown.find((r) => r.expanded === 'false');
    check('a parent in the first page starts collapsed', !!parent, parent);
    check('names, open/close and host buttons are at least 40 px', (await small('.row-name, .row-toggle, .row-action')).length === 0,
      await small('.row-name, .row-toggle, .row-action'));
    await tap(`.row[data-id="${parent.id}"] .row-toggle`);
    shown = await rows();
    const at = shown.findIndex((r) => r.id === parent.id);
    check('tapping the collapsed parent opens it', shown[at].expanded === 'true' && shown[at + 1].depth === 1, shown.slice(at, at + 3));
    await checkWidth('with a parent open');
    await shot('2-parent-open');
    // The empty part of the row, between its chip and its arrow. (A finger near the name lands on the name.)
    const gap = await js(`(() => { const row = document.querySelector('.row[data-id="${parent.id}"]'); row.scrollIntoView({ block: 'center' });
      const left = row.querySelector('.chip').getBoundingClientRect().right;
      const toggle = row.querySelector('.row-toggle').getBoundingClientRect();
      return { x: (left + toggle.left) / 2, y: toggle.top + toggle.height / 2, width: toggle.left - left }; })()`);
    await js('window.__clicked = new Promise((done) => document.addEventListener("click", () => done(true), { once: true })), 0');
    await touch('touchStart', { x: gap.x, y: gap.y });
    await touch('touchEnd');
    await js('window.__clicked');
    await idle();
    shown = await rows();
    check('tapping the empty part of the row closes it again', shown.find((r) => r.id === parent.id).expanded === 'false' && shown[at + 1].depth === 0 && (await js('window.__opened.length')) === 0, { gapPx: Math.round(gap.width) });

    // The host's buttons and openRow
    await tap(`.row[data-id="${parent.id}"] .row-name`);
    check('tapping a name opens the row in the host', (await js('window.__opened.join()')) === parent.id, await js('window.__opened'));
    const fix = shown.find((r) => r.kind === 'fix' && r.depth === 0);
    await tap(`.row[data-id="${fix.id}"] .row-action[data-index="0"]`);
    check('a host button runs for its row and does not open it',
      (await js('window.__ran.join()')) === fix.id && (await js('window.__opened.length')) === 1, await js('window.__ran'));
    await tap(`.row[data-id="${fix.id}"] .row-action[data-index="1"]`);
    check('a failed host button says so on its row', /failed\./.test(await text(`.row[data-id="${fix.id}"] .row-error`)),
      await text(`.row[data-id="${fix.id}"] .row-error`));
    await checkWidth('with host buttons and a row error');
    await shot('2b-host-buttons');

    // Show more fails, then Retry
    const before = shown.map((r) => r.id);
    host.failNextPage = true;
    await tap('.show-more');
    shown = await rows();
    check('a failed Show more keeps the rows and offers Retry', shown.length === before.length && !!(await centre('.retry')) &&
      /Could not load more rows/.test(await text('.list-status.failed')), await text('.list-status.failed'));
    check('Retry is at least 40 px', (await small('.retry')).length === 0, await small('.retry'));
    await shot('3-failed-show-more');
    await tap('.retry');
    shown = await rows();
    const last = host.requests.slice(-2);
    check('Retry fetches that next page again', shown.length > before.length && last[0].offset === 50 && last[1].offset === 50, last);

    // Severity filter over the whole list
    await tap('[data-severity="red"]');
    shown = await rows();
    check('the Critical chip shows a full page of red rows from the whole list',
      shown.length === 50 && shown.every((r) => r.cls.includes('severity-red')) && /of 500/.test(await text('.list-status.idle')),
      { rows: shown.length, status: await text('.list-status.idle') });
    await tap('.show-more');
    shown = await rows();
    const asked = host.requests[host.requests.length - 1];
    check('Show more continues within the filter', shown.length === 100 && shown.every((r) => r.cls.includes('severity-red')) &&
      asked.severity === 'red' && asked.offset === 50, asked);
    await checkWidth('when filtered');
    await shot('4-critical-filter');
    await tap('[data-severity="none"]');
    shown = await rows();
    check('All returns to the unfiltered list', shown.some((r) => !r.cls.includes('severity-red')) && /of 2000/.test(await text('.list-status.idle')));
    check('all rows are never fetched at once', host.requests.every((r) => r.limit === PAGE_LIMIT), host.requests.length);

    // Sort mode: touch drag
    await tap('.sort-toggle');
    shown = await rows();
    check('Sort mode puts a handle on features only', shown.some((r) => r.handle) && shown.every((r) => r.handle === (r.kind === 'feature')));
    check('drag handles are at least 40 px', (await small('.drag-handle')).length === 0, await small('.drag-handle'));
    await checkWidth('in Sort mode');
    await shot('5-sort-mode');
    const features = shown.filter((r) => r.kind === 'feature').map((r) => r.id);
    const drag = async (fromSelector, toSelector) => {
      await centre(toSelector);
      const from = await js(`(() => { const r = document.querySelector(${JSON.stringify(fromSelector)}).getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      const to = await js(`(() => { const r = document.querySelector(${JSON.stringify(toSelector)}).getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      // Wait for the release to reach the page before looking at what it did.
      await js(`window.__released = new Promise((done) => { const end = () => done(true);
        document.addEventListener('pointerup', end, { once: true }); document.addEventListener('pointercancel', end, { once: true }); }), 0`);
      await touch('touchStart', from);
      await touch('touchMove', { x: from.x, y: (from.y + to.y) / 2 });
      await touch('touchMove', to);
      await touch('touchEnd');
      await js('window.__released');
      await idle();
    };
    await drag(`.row[data-id="${features[1]}"] .drag-handle`, `.row[data-id="${features[0]}"] .row-number`);
    const posted = await js('window.__posted');
    check('dragging a feature with a finger sends the new order of the loaded features through the adapter',
      posted.length === 1 && posted[0].length === features.length && posted[0][0] === features[1] && posted[0][1] === features[0],
      { posts: posted.length, ids: posted[0] && posted[0].length, first: posted[0] && posted[0].slice(0, 3) });
    const ranking = buildRows({ rows: require('../test/fixtures/stub-rows.js') }).rows.filter((r) => r.kind === 'feature').map((r) => r.id);
    const merged = mergeFeatureOrder(ranking, posted[0]);
    check('merging it keeps every feature of the 2000 rows ranked', merged.length === ranking.length && new Set(merged).size === ranking.length &&
      merged[0] === features[1] && merged[merged.length - 1] === ranking[ranking.length - 1], { all: ranking.length, sent: posted[0].length });
    shown = await rows();
    check('the dragged feature is now first', shown.filter((r) => r.kind === 'feature')[0].id === features[1]);
    const task = shown.find((r) => r.kind === 'task' && r.depth === 0);
    await drag(`.row[data-id="${task.id}"]`, `.row[data-id="${features[1]}"] .row-number`);
    check('dragging a task posts nothing', (await js('window.__posted.length')) === 1);
  } catch (err) {
    failed += 1;
    console.log('FAIL the check could not finish -- ' + err.message);
  } finally {
    if (page) { page.send('Browser.close').catch(() => {}); }
    else browser.child.kill();
    if (browser.child.exitCode === null) await new Promise((resolve) => browser.child.once('exit', resolve));
    host.server.close();
    host.server.closeAllConnections();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
  console.log(failed ? failed + ' check(s) failed' : 'all checks passed');
  process.exitCode = failed ? 1 : 0;
}

main();
