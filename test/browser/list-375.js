#!/usr/bin/env node
'use strict';

// 375 px browser check for the unified list.
// Drives a real Chromium-based browser over CDP (length-prefixed framing).
// Five checks: no horizontal overflow, tap-to-expand, red-row chip,
// first-page timing with 2000 rows, feature drag calls postOrder, task drag does not.
//
// Exit codes:
//   0 - all checks PASS
//   1 - any check FAILs or the browser exits early
//   2 - no Chromium-based browser found (prints open item line)

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { spawn } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

// ---------------------------------------------------------------------------
// Browser resolution
// ---------------------------------------------------------------------------

function resolveBrowser() {
  const env = process.env.BROWSER_BIN;
  if (env && fs.existsSync(env) && fs.accessSync(env, fs.constants.X_OK)) {
    return env;
  }
  const fallback = '/usr/bin/brave-browser';
  if (fs.existsSync(fallback) && fs.accessSync(fallback, fs.constants.X_OK)) {
    return fallback;
  }
  return null;
}

// ---------------------------------------------------------------------------
// CDP client with proper length-prefixed framing
// ---------------------------------------------------------------------------

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.pending = new Map();
    this.events = new Map();
    this.seq = 1;

    this.ws.on('message', (data) => this._onMessage(data));
    this.ws.on('close', () => this._onClose());
    this.ws.on('error', () => { /* swallow - close handles it */ });
  }

  _onMessage(data) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    // CDP over browser websocket uses \x00<4-byte big-endian length>\x00<json>
    if (buf.length >= 6 && buf[0] === 0x00 && buf[5] === 0x00) {
      const len = buf.readUInt32BE(1);
      if (buf.length >= 6 + len) {
        const json = buf.slice(5, 5 + len).toString('utf8');
        try {
          const msg = JSON.parse(json);
          this._dispatch(msg);
          return;
        } catch (_) { /* fall through */ }
      }
    }
    // Fallback: raw JSON (some CDP transports use this)
    try {
      const msg = JSON.parse(buf.toString('utf8'));
      this._dispatch(msg);
    } catch (_) { /* ignore malformed */ }
  }

  _dispatch(msg) {
    if (typeof msg.id === 'number' || typeof msg.id === 'string') {
      const pending = this.pending.get(msg.id);
      if (pending) {
        this.pending.delete(msg.id);
        if (msg.error) {
          pending.reject(new Error(JSON.stringify(msg.error)));
        } else {
          pending.resolve(msg.result || {});
        }
        return;
      }
    }
    // Event: no id field
    const handlers = this.events.get(msg.method);
    if (handlers) {
      const params = msg.params || {};
      handlers.forEach((h) => {
        try { h(params); } catch (_) { /* ignore handler errors */ }
      });
    }
  }

  _onClose() {
    for (const [id, p] of this.pending) {
      p.reject(new Error('WebSocket closed'));
      this.pending.delete(id);
    }
  }

  send(method, params) {
    const id = String(this.seq++);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const msg = { id, method, params: params || {} };
      const json = JSON.stringify(msg);
      const frame = Buffer.alloc(5 + json.length);
      frame[0] = 0x00;
      frame.writeUInt32BE(json.length, 1);
      frame[5] = 0x00;
      frame.write(json, 5, 'utf8');
      this.ws.send(frame);
    });
  }

  on(method, handler) {
    if (!this.events.has(method)) {
      this.events.set(method, new Set());
    }
    this.events.get(method).add(handler);
  }

  off(method, handler) {
    const handlers = this.events.get(method);
    if (handlers) {
      handlers.delete(handler);
    }
  }

  close() {
    try { this.ws.close(); } catch (_) { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// Static file server
// ---------------------------------------------------------------------------

function createServer(rootDir) {
  const server = http.createServer((req, res) => {
    let urlPath = decodeURIComponent(req.url.split('?')[0]);
    if (urlPath === '/') urlPath = '/index.html';
    const filePath = path.join(rootDir, urlPath);
    if (!filePath.startsWith(rootDir)) {
      res.writeHead(403);
      res.end('forbidden');
      return;
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      const ext = path.extname(filePath);
      const types = {
        '.html': 'text/html',
        '.js': 'application/javascript',
        '.css': 'text/css',
        '.json': 'application/json',
      };
      res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

// ---------------------------------------------------------------------------
// Launch browser, wait for DevTools port
// ---------------------------------------------------------------------------

function launchBrowser(browser, entryUrl, profileDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(browser, [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-translate',
      '--disable-features=TranslateUI',
      '--remote-debugging-port=0',
      '--user-data-dir=' + profileDir,
      '--window-size=375,812',
      entryUrl,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });

    let resolved = false;
    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        reject(new Error('browser launch timed out'));
        try { child.kill('SIGKILL'); } catch (_) { /* ignore */ }
      }
    }, 15000);

    const stderrBuf = [];
    child.stderr.on('data', (chunk) => {
      stderrBuf.push(chunk);
      const str = chunk.toString();
      const match = str.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match && !resolved) {
        resolved = true;
        clearTimeout(timeout);
        resolve({ child, wsUrl: match[1] });
      }
    });

    child.on('exit', (code) => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        reject(new Error('browser exited early with code ' + code));
      }
    });

    child.on('error', (err) => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        reject(err);
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const browser = resolveBrowser();
  if (!browser) {
    console.log('open item: no Chromium-based browser found (set BROWSER_BIN)');
    process.exit(2);
  }

  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'list-375-'));
  let serverInfo = null;
  let entryUrl = null;
  let child = null;
  let ws = null;

  try {
    // Start static server
    const { server, port: serverPort } = await createServer(REPO_ROOT);
    serverInfo = { server, port: serverPort };
    entryUrl = 'http://127.0.0.1:' + serverPort + '/index.html';

    // Launch browser
    const { child: launched, wsUrl } = await launchBrowser(browser, entryUrl, profileDir);
    child = launched;

    // Parse the DevTools port from the wsUrl: ws://127.0.0.1:PORT
    const portMatch = wsUrl.match(/ws:\/\/127\.0\.0\.1:(\d+)/);
    if (!portMatch) throw new Error('cannot parse DevTools port from: ' + wsUrl);
    const devtoolsPort = portMatch[1];

    // Fetch the target list to get the page's websocket URL
    const listResp = await fetch('http://127.0.0.1:' + devtoolsPort + '/json/list');
    const targets = await listResp.json();
    const pageTarget = targets.find((t) => t.type === 'page');
    if (!pageTarget) throw new Error('no page target found in /json/list');

    // Connect to the page target's websocket
    const WebSocket = globalThis.WebSocket || (await import('ws')).default;
    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.on('open', resolve);
      ws.on('error', (err) => reject(new Error('WebSocket error: ' + err.message)));
    });
    const pageClient = new CdpClient(ws);

    // Enable domains
    await pageClient.send('Page.enable');
    await pageClient.send('Network.enable');
    await pageClient.send('Runtime.enable');
    await pageClient.send('Input.enable');

    // Set viewport to 375 px
    await pageClient.send('Emulation.setDeviceMetricsOverride', {
      width: 375,
      height: 812,
      deviceScaleFactor: 1,
      mobile: true,
    });

    // Wait for page to load
    await new Promise((resolve) => {
      pageClient.on('Page.loadEventFired', resolve);
    });

    // Small delay to ensure rendering is complete
    await new Promise((r) => setTimeout(r, 500));

    // Run checks
    const results = [];

    // Check (a): scrollWidth <= clientWidth
    try {
      const result = await pageClient.send('Runtime.evaluate', {
        expression: 'document.documentElement.scrollWidth <= document.documentElement.clientWidth',
        returnByValue: true,
      });
      if (result.result.value) {
        results.push({ name: '(a) no horizontal overflow', pass: true });
      } else {
        const scrollW = await pageClient.send('Runtime.evaluate', {
          expression: 'document.documentElement.scrollWidth',
          returnByValue: true,
        });
        const clientW = await pageClient.send('Runtime.evaluate', {
          expression: 'document.documentElement.clientWidth',
          returnByValue: true,
        });
        results.push({
          name: '(a) no horizontal overflow',
          pass: false,
          reason: 'scrollWidth=' + scrollW.result.value + ' > clientWidth=' + clientW.result.value,
        });
      }
    } catch (err) {
      results.push({ name: '(a) no horizontal overflow', pass: false, reason: err.message });
    }

    // Check (b): tap-to-expand a collapsed parent
    try {
      // Find a collapsed parent row
      const findResult = await pageClient.send('Runtime.evaluate', {
        expression: `
          (function() {
            const rows = document.querySelectorAll('.row.collapsed[data-kind="feature"]');
            if (rows.length === 0) return null;
            return rows[0].getAttribute('data-id');
          })()
        `,
        returnByValue: true,
      });

      if (!findResult.result.value) {
        results.push({ name: '(b) tap-to-expand', pass: false, reason: 'no collapsed parent row found' });
      } else {
        const parentId = findResult.result.value;
        // Tap the row
        await pageClient.send('Runtime.evaluate', {
          expression: `document.querySelector('[data-id="${parentId}"]').click()`,
        });
        // Wait a tick for the click handler
        await new Promise((r) => setTimeout(r, 100));
        // Check if the row is no longer collapsed
        const expandedResult = await pageClient.send('Runtime.evaluate', {
          expression: `!document.querySelector('[data-id="${parentId}"]').classList.contains('collapsed')`,
          returnByValue: true,
        });
        if (expandedResult.result.value) {
          results.push({ name: '(b) tap-to-expand', pass: true });
        } else {
          results.push({ name: '(b) tap-to-expand', pass: false, reason: 'row remained collapsed after tap' });
        }
      }
    } catch (err) {
      results.push({ name: '(b) tap-to-expand', pass: false, reason: err.message });
    }

    // Check (c): red row shows its chip
    try {
      // Find a red row and its chip text
      const result = await pageClient.send('Runtime.evaluate', {
        expression: `
          (function() {
            const redRow = document.querySelector('.row.severity-red');
            if (!redRow) return null;
            const chip = redRow.querySelector('.chip');
            return chip ? chip.textContent : '';
          })()
        `,
        returnByValue: true,
      });

      const chipText = result.result.value;
      if (!chipText) {
        results.push({ name: '(c) red-row chip', pass: false, reason: 'no red row or chip found' });
      } else {
        // Compute expected chip text using the row model logic
        // chipFor(severity, row, target) - for a top-level red row without a target:
        //   if row.critical: 'CRITICAL', else: 'BLOCKING'
        // We don't know if it's critical, so we check that the chip is non-empty
        // and matches one of the expected values
        if (chipText === 'CRITICAL' || chipText === 'BLOCKING') {
          results.push({ name: '(c) red-row chip', pass: true });
        } else {
          results.push({
            name: '(c) red-row chip',
            pass: false,
            reason: 'unexpected chip text: "' + chipText + '"',
          });
        }
      }
    } catch (err) {
      results.push({ name: '(c) red-row chip', pass: false, reason: err.message });
    }

    // Check (d): first page timing and row count
    try {
      // Clear network events
      const networkEvents = [];
      pageClient.off('Network.requestWillBeSent');
      pageClient.off('Network.loadingFinished');
      pageClient.on('Network.requestWillBeSent', (params) => {
        networkEvents.push({ type: 'sent', timestamp: params.timestamp, url: params.request.url });
      });
      pageClient.on('Network.loadingFinished', (params) => {
        networkEvents.push({ type: 'finished', timestamp: params.timestamp, requestId: params.requestId });
      });

      // Refresh the page to trigger a new fetch
      await pageClient.send('Runtime.evaluate', {
        expression: `if (window.__listView) window.__listView.refresh()`,
      });

      // Wait for the first page request to complete
      const requestSent = await new Promise((resolve) => {
        const handler = (params) => {
          pageClient.off('Network.requestWillBeSent', handler);
          resolve(params);
        };
        pageClient.on('Network.requestWillBeSent', handler);
      });

      const requestFinished = await new Promise((resolve, reject) => {
        const handler = (params) => {
          pageClient.off('Network.loadingFinished', handler);
          resolve(params);
        };
        pageClient.on('Network.loadingFinished', handler);
        setTimeout(() => reject(new Error('timeout waiting for request to finish')), 5000);
      });

      const durationMs = (requestFinished.timestamp - requestSent.timestamp) * 1000;

      // Check row count
      const rowCountResult = await pageClient.send('Runtime.evaluate', {
        expression: 'document.querySelectorAll(".row").length',
        returnByValue: true,
      });
      const rowCount = rowCountResult.result.value;

      if (durationMs <= 3000 && rowCount === 2000) {
        results.push({ name: '(d) first page timing and row count', pass: true });
      } else {
        results.push({
          name: '(d) first page timing and row count',
          pass: false,
          reason: 'duration=' + Math.round(durationMs) + 'ms (must be <=3000), rows=' + rowCount + ' (must be 2000)',
        });
      }
    } catch (err) {
      results.push({ name: '(d) first page timing and row count', pass: false, reason: err.message });
    }

    // Check (e): drag feature calls postOrder, drag task does not
    try {
      // Set up a stub adapter to track postOrder calls
      // We'll use a global variable to track calls
      await pageClient.send('Runtime.evaluate', {
        expression: `
          window.__postOrderCalls = [];
          window.__stubAdapter = {
            fetchIndex: function() { return Promise.resolve([]); },
            fetchPage: function() { return Promise.resolve([]); },
            postOrder: function(ids) {
              window.__postOrderCalls.push(ids.slice());
              return Promise.resolve();
            }
          };
        `,
      });

      // Find a feature row (draggable) and a task row
      const findRowsResult = await pageClient.send('Runtime.evaluate', {
        expression: `
          (function() {
            const features = Array.from(document.querySelectorAll('.row.draggable')).slice(0, 2);
            const tasks = Array.from(document.querySelectorAll('.row[data-kind="task"]')).slice(0, 2);
            return {
              featureIds: features.map(r => r.getAttribute('data-id')),
              taskIds: tasks.map(r => r.getAttribute('data-id'))
            };
          })()
        `,
        returnByValue: true,
      });

      const featureIds = findRowsResult.result.value.featureIds;
      const taskIds = findRowsResult.result.value.taskIds;

      if (featureIds.length === 0 || taskIds.length === 0) {
        results.push({
          name: '(e) drag postOrder',
          pass: false,
          reason: 'need at least one feature and one task row',
        });
      } else {
        // Simulate drag: dispatch pointerdown, pointermove, pointerup on a feature row
        const featureId = featureIds[0];
        const taskId = taskIds[0];

        // Drag feature to feature
        await pageClient.send('Runtime.evaluate', {
          expression: `
            (function() {
              const source = document.querySelector('[data-id="${featureId}"]');
              const target = document.querySelector('[data-id="${featureIds[1] || featureIds[0]}"]');
              if (!source || !target) return 'missing elements';
              // Simulate drag: pointerdown on source, pointermove to target, pointerup
              source.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }));
              target.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, clientX: 10, clientY: 10 }));
              target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 10, clientY: 10 }));
              return 'ok';
            })()
          `,
        });

        await new Promise((r) => setTimeout(r, 100));

        // Check if postOrder was called
        const postOrderCallsResult = await pageClient.send('Runtime.evaluate', {
          expression: 'window.__postOrderCalls.length',
          returnByValue: true,
        });

        if (postOrderCallsResult.result.value > 0) {
          results.push({ name: '(e) drag feature calls postOrder', pass: true });
        } else {
          results.push({
            name: '(e) drag feature calls postOrder',
            pass: false,
            reason: 'postOrder not called when dragging feature',
          });
        }

        // Reset calls and drag task
        await pageClient.send('Runtime.evaluate', {
          expression: 'window.__postOrderCalls = []',
        });

        await pageClient.send('Runtime.evaluate', {
          expression: `
            (function() {
              const source = document.querySelector('[data-id="${taskId}"]');
              const target = document.querySelector('[data-id="${featureId}"]');
              if (!source || !target) return 'missing elements';
              source.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }));
              target.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, clientX: 10, clientY: 10 }));
              target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 10, clientY: 10 }));
              return 'ok';
            })()
          `,
        });

        await new Promise((r) => setTimeout(r, 100));

        const postOrderCallsAfterTask = await pageClient.send('Runtime.evaluate', {
          expression: 'window.__postOrderCalls.length',
          returnByValue: true,
        });

        if (postOrderCallsAfterTask.result.value === 0) {
          results.push({ name: '(e) drag task does not call postOrder', pass: true });
        } else {
          results.push({
            name: '(e) drag task does not call postOrder',
            pass: false,
            reason: 'postOrder called when dragging task',
          });
        }
      }
    } catch (err) {
      results.push({ name: '(e) drag postOrder', pass: false, reason: err.message });
    }

    // Print results
    let allPass = true;
    for (const r of results) {
      if (r.pass) {
        console.log('PASS ' + r.name);
      } else {
        console.log('FAIL ' + r.name + ': ' + (r.reason || 'unknown'));
        allPass = false;
      }
    }

    if (!allPass) {
      process.exit(1);
    }
  } catch (err) {
    console.error('ERROR: ' + err.message);
    process.exit(1);
  } finally {
    // Cleanup
    if (ws) {
      try { ws.close(); } catch (_) { /* ignore */ }
    }
    if (serverInfo) {
      try { serverInfo.server.close(); } catch (_) { /* ignore */ }
    }
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
}

main();
