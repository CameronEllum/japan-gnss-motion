// Quit-button test (CDP, Node >= 22).
//   node tests/quit_test.mjs serve    # app served by scripts/serve.py (stops it!)
//   node tests/quit_test.mjs static   # app served by a plain static server
// Uses BASE_URL (default: serve -> http://127.0.0.1:8123, static -> http://127.0.0.1:8124)
// and a headless Chrome on CDP port 9333 (CDP_PORT to override). See tests/README.md.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const mode = process.argv[2] || 'serve';
if (!['serve', 'static'].includes(mode)) {
  console.error('usage: node tests/quit_test.mjs serve|static');
  process.exit(2);
}
const BASE = process.env.BASE_URL || (mode === 'serve' ? 'http://127.0.0.1:8123' : 'http://127.0.0.1:8124');
const DEBUG_PORT = process.env.CDP_PORT || '9333';
const SHOT_DIR = join(dirname(fileURLToPath(import.meta.url)), 'screenshots');
mkdirSync(SHOT_DIR, { recursive: true });

const list = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
const page = list.find((t) => t.type === 'page');
if (!page) throw new Error('No Chrome page target found on the debugging port');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res) => ws.addEventListener('open', res, { once: true }));
let id = 0; const pending = new Map(); const errors = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
  else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
const send = (method, params = {}) => new Promise((resolve, reject) => { const mid = ++id; pending.set(mid, { resolve, reject }); ws.send(JSON.stringify({ id: mid, method, params })); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evl = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value; };
const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(SHOT_DIR, `${name}.png`), Buffer.from(r.data, 'base64')); };
const clickSel = async (sel) => {
  const p = await evl(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, vis: r.width > 0 && r.height > 0 }; })()`);
  if (!p.vis) throw new Error(`not visible: ${sel}`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 });
};
const dlg = () => evl(`(() => { const d = document.getElementById('quitDialog'); return { open: d.open, title: document.getElementById('quitTitle').textContent, msg: document.getElementById('quitMsg').textContent, hint: document.getElementById('quitHint').textContent, cancelHidden: document.getElementById('quitCancel').classList.contains('hidden'), confirmText: document.getElementById('quitConfirm').textContent, active: document.activeElement && document.activeElement.id, quitBtnDisabled: document.getElementById('btnQuit').disabled, playing: japanInMotion.state.playing }; })()`);
const serverUp = async (port) => { try { const r = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(700) }); return r.status; } catch { return 'down'; } };
const results = [];
const pass = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${extra}`); };

await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'about:blank' }); await sleep(300);
await send('Page.navigate', { url: `${BASE}/#tohoku` }); await sleep(1600);
for (let i = 0; i < 80; i++) { if (await evl(`!!(window.japanInMotion && japanInMotion.state.ev && japanInMotion.state.ev.meta.id === 'tohoku' && document.getElementById('loading').classList.contains('hidden'))`)) break; await sleep(200); }
await sleep(600);
const port = new URL(BASE).port || '80';
console.log(`mode=${mode} base=${BASE}`);
console.log('scripts:', await evl(`[...document.scripts].map(s => s.getAttribute('src')).join(', ')`));

if (mode === 'static') {
  const display = await evl(`getComputedStyle(document.getElementById('btnQuit')).display`);
  pass('Quit button is hidden on a plain static server', display === 'none', `display=${display}`);
  const dataRes = await evl(`performance.getEntriesByType('resource').map(e => e.name).filter(n => n.includes('/data/tohoku.bin')).join(',')`);
  pass('compressed data (.bin.gz) loads from the static host', dataRes.includes('.bin.gz'), dataRes);
  pass('app still runs on the static server', (await evl('japanInMotion.state.playing')) === true && (await evl('japanInMotion.state.ev.raw.length')) > 0);
} else {
  await sleep(300);
  const display = await evl(`getComputedStyle(document.getElementById('btnQuit')).display`);
  pass('Quit button is shown when served by serve.py', display !== 'none', `display=${display}`);

  await clickSel('#btnQuit');
  await sleep(350);
  let d = await dlg();
  pass('Quit opens a confirmation dialog', d.open && d.title === 'Stop the server?' && d.confirmText === 'Stop server' && !d.cancelHidden, JSON.stringify({ title: d.title, active: d.active }));
  pass('confirmation dialog does not stop the server yet', (await serverUp(port)) === 200);
  pass('Cancel button is the default focus (safe)', d.active === 'quitCancel');
  await shot('quit-confirm');

  await clickSel('#quitCancel');
  await sleep(250);
  d = await dlg();
  pass('Cancel closes the dialog and the server keeps running', !d.open && (await serverUp(port)) === 200 && d.quitBtnDisabled === false);

  await clickSel('#btnQuit'); await sleep(250);
  await clickSel('#quitConfirm');
  await sleep(1600);
  d = await dlg();
  pass('confirming stops the server and shows "Application closed"', d.open && d.title === 'Application closed' && /closed/i.test(d.msg) && d.cancelHidden && d.confirmText === 'Close', JSON.stringify({ title: d.title, msg: d.msg, hint: d.hint }));
  pass('playback stopped and Quit button disabled', d.playing === false && d.quitBtnDisabled === true);
  let down = 'up';
  for (let i = 0; i < 25; i++) { down = await serverUp(port); if (down === 'down') break; await sleep(200); }
  pass('server port is closed after confirming', down === 'down', `fetch=/ -> ${down}`);
  await shot('quit-closed');
  await clickSel('#quitConfirm'); await sleep(200);
  pass('final dialog closes with Close', !(await dlg()).open);
}
if (errors.length) console.log('PAGE ERRORS', errors); else console.log('no page exceptions');
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
ws.close();
process.exit(failed.length || errors.length ? 1 : 0);
