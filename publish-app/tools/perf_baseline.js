#!/usr/bin/env node
/**
 * CI／開發機可重現性能基準（soft GPU 常見）。
 * 對三檔 ?q=low|med|high&bench=1 各跑一次，讀 window.__GZ_PERF_BENCH__。
 *
 * 用法：
 *   node tools/perf_baseline.js              # 自啟 server（PORT 或 3417）
 *   BASE_URL=http://127.0.0.1:3000 node tools/perf_baseline.js
 *
 * 輸出 JSON 到 stdout；可選 --out path。
 * 數字係軟渲染相對回歸，唔好填入真機表。
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const TIERS = ['low', 'med', 'high'];
const ROOT = path.join(__dirname, '..');
const CHROME =
  process.env.CHROME_PATH ||
  ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/local/bin/google-chrome', '/usr/bin/chromium'].find((p) =>
    fs.existsSync(p)
  );

function parseArgs(argv) {
  const out = { out: null, url: process.env.BASE_URL || null, port: +(process.env.PERF_PORT || 3417) };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--out') out.out = argv[++i];
    else if (argv[i] === '--url') out.url = argv[++i];
    else if (argv[i] === '--port') out.port = +argv[++i];
  }
  return out;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(d));
          } catch (e) {
            reject(e);
          }
        });
      })
      .on('error', reject);
  });
}

async function waitHttp(url, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      await new Promise((resolve, reject) => {
        http
          .get(url, (res) => {
            res.resume();
            res.statusCode < 500 ? resolve() : reject(new Error('status ' + res.statusCode));
          })
          .on('error', reject);
      });
      return;
    } catch (e) {
      await sleep(200);
    }
  }
  throw new Error('server not up: ' + url);
}

function cdpSession(wsUrl) {
  if (!global.WebSocket) return Promise.reject(new Error('global WebSocket missing (need Node ≥22)'));
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    const send = (m, p) =>
      new Promise((res, rej) => {
        const i = ++id;
        pending.set(i, { res, rej });
        ws.send(JSON.stringify({ id: i, method: m, params: p || {} }));
      });
    ws.addEventListener('open', () => resolve({ send, close: () => ws.close() }));
    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString());
      } catch (e) {
        return;
      }
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
      }
    });
    ws.addEventListener('error', reject);
  });
}

async function openSession(port) {
  const list = await fetchJson('http://127.0.0.1:' + port + '/json/list');
  const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) || list[0];
  if (!page || !page.webSocketDebuggerUrl) throw new Error('no CDP page');
  return cdpSession(page.webSocketDebuggerUrl);
}

async function measureTier(baseUrl, debugPort, tier) {
  const session = await openSession(debugPort);
  const url = baseUrl.replace(/\/$/, '') + '/?q=' + tier + '&bench=1&fps=1&autogate=0';
  await session.send('Page.enable');
  await session.send('Runtime.enable');
  await session.send('Page.navigate', { url });
  const t0 = Date.now();
  let bench = null;
  while (Date.now() - t0 < 90000) {
    await sleep(400);
    try {
      const r = await session.send('Runtime.evaluate', {
        expression: 'window.__GZ_PERF_BENCH__ && window.__GZ_PERF_BENCH__.ready ? JSON.stringify(window.__GZ_PERF_BENCH__) : null',
        returnByValue: true,
      });
      const v = r && r.result && r.result.value;
      if (v) {
        bench = JSON.parse(v);
        break;
      }
    } catch (e) {
      /* page navigating */
    }
  }
  session.close();
  if (!bench) throw new Error('timeout waiting for __GZ_PERF_BENCH__ tier=' + tier);
  return bench;
}

async function main() {
  const args = parseArgs(process.argv);
  if (!CHROME) {
    console.error(JSON.stringify({ error: 'chrome not found', hint: 'set CHROME_PATH' }));
    process.exit(2);
  }
  if (!global.WebSocket) {
    console.error(JSON.stringify({ error: 'global WebSocket missing (need Node ≥22)' }));
    process.exit(2);
  }

  let serverProc = null;
  let baseUrl = args.url;
  if (!baseUrl) {
    const port = args.port;
    serverProc = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
      cwd: ROOT,
      env: Object.assign({}, process.env, { PORT: String(port), GANTZ_DEV: '1' }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    baseUrl = 'http://127.0.0.1:' + port;
    await waitHttp(baseUrl + '/', 15000);
  }

  const debugPort = 9222 + Math.floor(Math.random() * 200);
  const userData = fs.mkdtempSync(path.join(require('os').tmpdir(), 'gz-perf-'));
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--window-size=1280,720',
      '--user-data-dir=' + userData,
      '--remote-debugging-port=' + debugPort,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  try {
    await waitHttp('http://127.0.0.1:' + debugPort + '/json/version', 20000);
    await sleep(400);
    const results = {};
    for (const tier of TIERS) {
      results[tier] = await measureTier(baseUrl, debugPort, tier);
    }
    const report = {
      kind: 'ci-soft-baseline',
      note: '軟渲染／CI 相對基準；唔代表真機 FPS。真機請填 Library docs/perf-benchmark.md §5。',
      at: new Date().toISOString(),
      baseUrl,
      chrome: CHROME,
      results,
    };
    const text = JSON.stringify(report, null, 2);
    if (args.out) fs.writeFileSync(args.out, text + '\n');
    console.log(text);
  } finally {
    try {
      chrome.kill('SIGKILL');
    } catch (e) {}
    if (serverProc) {
      try {
        serverProc.kill('SIGKILL');
      } catch (e) {}
    }
    try {
      fs.rmSync(userData, { recursive: true, force: true });
    } catch (e) {}
  }
}

main().catch((e) => {
  console.error(JSON.stringify({ error: String(e && e.stack ? e.stack : e) }));
  process.exit(1);
});
