// Full-page screenshots of PATHS on each origin through Chrome's DevTools protocol.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
const [out, ...origins] = process.argv.slice(2);
const PATHS = {
  code: '/2016/09/symfony-forms-and-radar-part-2/',
  image: '/2020/12/fediverse-of-federated-things/',
  video: '/2012/09/dead-drops-how-to/',
  podcast: '/2012/03/world-outline-podcast-7/',
  status: '/2026/04/wheres-the-ai-max-headroom/',
  substack: '/2025/04/great-at-setting-bad-goals/',
  about: '/about/', contact: '/contact/', search: '/search/', notes: '/notes/', essays: '/essays/', home: '/',
};
const profile = mkdtempSync(join(out, 'profile-'));
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${profile}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
let targets;
for (let i = 0; i < 50; i++) { try { targets = await (await fetch('http://127.0.0.1:9333/json')).json(); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let seq = 0; const pending = new Map(); const waiters = [];
ws.addEventListener('message', ({ data }) => { const m = JSON.parse(data); if (m.id) pending.get(m.id)?.(m); else waiters.forEach(w => w(m)); });
const send = (method, params = {}) => new Promise(r => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const event = (name) => new Promise(r => { const w = (m) => { if (m.method === name) { waiters.splice(waiters.indexOf(w), 1); r(m); } }; waiters.push(w); });
await send('Page.enable');
for (const width of [1280, 390]) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
  for (const origin of origins) for (const [name, path] of Object.entries(PATHS)) {
    const loaded = event('Page.loadEventFired');
    await send('Page.navigate', { url: origin + path }); await loaded; await new Promise(r => setTimeout(r, 1200));
    const { result } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const host = new URL(origin).host.replace(/[:.]/g, '_');
    writeFileSync(join(out, `${name}-${width}-${host}.png`), Buffer.from(result.data, 'base64'));
  }
}
chrome.kill(); process.exit(0);
