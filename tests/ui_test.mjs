// Headless-browser regression test for the Japan in Motion UI (CDP, Node >= 22).
// Prerequisite: the app is served at BASE_URL (default http://127.0.0.1:8123)
// by `uv run python scripts/serve.py --port 8123 --no-browser`, and a headless
// Chrome with --remote-debugging-port=9333 is running. See tests/README.md.
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8123';
const DEBUG_PORT = process.env.CDP_PORT || '9333';

const list = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
const page = list.find((t) => t.type === 'page');
if (!page) throw new Error('No Chrome page target found on the debugging port');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res) => ws.addEventListener('open', res, { once: true }));
let id = 0;
const pending = new Map();
const errors = [];
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    errors.push('[exception] ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
  }
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const mid = ++id;
  pending.set(mid, { resolve, reject });
  ws.send(JSON.stringify({ id: mid, method, params }));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(r.exceptionDetails));
  return r.result.value;
};
const key = async (key, code, vk, modifiers = 0, text) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers, text });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
};
const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${extra}`); };

await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'about:blank' }); await sleep(300);
await send('Page.navigate', { url: `${BASE}/#tohoku` }); await sleep(1500);
for (let i = 0; i < 80; i++) {
  if (await evaluate(`!!(window.japanInMotion && japanInMotion.state.ev && japanInMotion.state.ev.meta.id === 'tohoku' && document.getElementById('loading').classList.contains('hidden'))`)) break;
  await sleep(200);
}
await sleep(800);

const snap = () => evaluate(`(() => { const s = japanInMotion.state, m = s.ev.meta; return { t: s.t, playing: s.playing, speed: s.speed, loop: s.loop, chk: document.getElementById('chkLoop').checked, fs: m.focusStart, fe: m.focusEnd, n: s.ev.n, oi: m.originIndex }; })()`);
let st = await snap();
check('compressed data (.bin.gz) is fetched and decoded', (await evaluate(`performance.getEntriesByType('resource').map(e => e.name).filter(n => n.includes('/data/tohoku.bin')).join(',')`)).includes('.bin.gz'), await evaluate(`performance.getEntriesByType('resource').map(e => e.name).filter(n => n.includes('/data/tohoku.bin')).join(',')`));
check('Quit button is shown when served by scripts/serve.py', (await evaluate(`getComputedStyle(document.getElementById('btnQuit')).display !== 'none'`)) === true);
check('defaults: loop OFF, speed x5, autoplay running from focus start',
  st.playing && st.loop === false && st.chk === false && st.speed === 5 && st.t >= st.fs && st.t < st.fe, JSON.stringify(st));
check('Tohoku focus window is 20 s before to origin+240 s',
  Math.abs(st.fs - (st.oi - 20)) < 0.01 && Math.abs(st.fe - (st.oi + 240)) < 0.01, `fs=${st.fs} fe=${st.fe} oi=${st.oi}`);

const chips = await evaluate(`[...document.querySelectorAll('#speedGroup .chip')].map(b => b.textContent)`);
check('speed chips are ×1 ×5 ×20 ×50 (no ×100)', JSON.stringify(chips) === JSON.stringify(['×1', '×5', '×20', '×50']), JSON.stringify(chips));

await evaluate(`japanInMotion.seekTo(japanInMotion.state.ev.meta.focusEnd - 2)`);
await sleep(900);
st = await snap();
check('loop off: playback continues past focusEnd', st.playing && st.t > st.fe + 1 && st.t < st.n - 1, `t=${st.t.toFixed(1)} fe=${st.fe}`);

await evaluate(`[...document.querySelectorAll('#speedGroup .chip')].find(b => b.textContent === '×50').click()`);
await evaluate(`japanInMotion.seekTo(japanInMotion.state.ev.n - 40)`);
await sleep(1400);
st = await snap();
check('loop off: playback stops at the last sample', !st.playing && Math.abs(st.t - (st.n - 1)) < 0.01 && st.speed === 50, `t=${st.t} n=${st.n} speed=${st.speed}`);

await evaluate(`document.getElementById('chkLoop').click()`);
await evaluate(`japanInMotion.seekTo(japanInMotion.state.ev.meta.focusEnd - 5)`);
await evaluate(`document.getElementById('btnPlay').click()`);
await sleep(1500);
st = await snap();
const wrapped = st.t >= st.fs && st.t <= st.fe && st.t < st.fe - 1;
check('loop on: playhead wraps back inside the 4-min window at x50', st.playing && st.loop && st.chk && wrapped, `t=${st.t.toFixed(1)} fs=${st.fs} fe=${st.fe}`);
await evaluate(`document.getElementById('btnPlay').click()`);

await evaluate(`document.getElementById('chkLoop').click(); japanInMotion.seekTo(japanInMotion.state.ev.n - 1)`);
await sleep(100);
check('paused at end', (await snap()).playing === false);
await evaluate('document.activeElement && document.activeElement.blur()');
await key(' ', 'Space', 32, 0, ' ');
await sleep(350);
st = await snap();
check('Space at end restarts full playback from focus start', st.playing && st.t >= st.fs && st.t < st.fs + 30, `t=${st.t.toFixed(1)} fs=${st.fs}`);
await key(' ', 'Space', 32, 0, ' ');
await sleep(200);
check('Space pauses playback', (await snap()).playing === false);

await evaluate('japanInMotion.seekTo(200)');
await evaluate('document.activeElement && document.activeElement.blur()');
await key('ArrowRight', 'ArrowRight', 39);
await sleep(100);
check('ArrowRight steps +1 s', Math.abs((await evaluate('japanInMotion.state.t')) - 201) < 0.01);
await key('ArrowRight', 'ArrowRight', 39, 8);
await sleep(100);
check('Shift+ArrowRight steps +10 s', Math.abs((await evaluate('japanInMotion.state.t')) - 211) < 0.01);

const rect = await evaluate(`(() => { const r = document.getElementById('timeline').getBoundingClientRect(); return {x: r.left, y: r.top, w: r.width, h: r.height}; })()`);
const mx = rect.x + rect.w * 0.5, my = rect.y + rect.h * 0.5;
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx, y: my });
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: mx, y: my, button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mx, y: my, button: 'left', clickCount: 1 });
await sleep(250);
const midT = await evaluate('japanInMotion.state.t');
check('timeline click seeks to ~50%', Math.abs(midT - (await evaluate('japanInMotion.state.ev.n - 1')) * 0.5) < 15, `t=${midT}`);

const pos = await evaluate(`(() => {
  const { state, map } = japanInMotion; const ev = state.ev;
  let best = -1, bd = 1e9;
  for (let s = 0; s < ev.S; s++) { const p = map.latLngToContainerPoint(ev.latlngs[s]); if (p.x < 420 || p.x > 1000 || p.y < 180 || p.y > 650) continue; const d = Math.abs(p.x - 760) + Math.abs(p.y - 420); if (d < bd) { bd = d; best = s; } }
  const p = map.latLngToContainerPoint(ev.latlngs[best]);
  return { s: best, id: ev.meta.stations[best].id, x: p.x, y: p.y };
})()`);
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x, y: pos.y });
await sleep(150);
check('hover shows tooltip', await evaluate(`!document.getElementById('tooltip').classList.contains('hidden')`), pos.id);
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
await sleep(300);
check('click opens station panel', await evaluate(`!document.getElementById('stationPanel').classList.contains('hidden')`) === true, await evaluate(`document.getElementById('spCode').textContent`));
check('tooltip hidden after selecting', await evaluate(`document.getElementById('tooltip').classList.contains('hidden')`) === true);
check('legend hidden while panel open', await evaluate(`getComputedStyle(document.getElementById('legend')).display === 'none'`) === true);
const chartOk = await evaluate(`(() => { const c = document.getElementById('chart'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n; })()`);
check('chart has drawn pixels', chartOk > 1000, String(chartOk));
await key('Escape', 'Escape', 27);
await sleep(150);
check('Escape closes panel', await evaluate(`document.getElementById('stationPanel').classList.contains('hidden')`) === true);
check('legend restored', await evaluate(`getComputedStyle(document.getElementById('legend')).display !== 'none'`) === true);

await evaluate(`document.querySelectorAll('#tabs .tab')[1].click()`);
for (let i = 0; i < 60; i++) { if (await evaluate(`japanInMotion.state.ev.meta.id === 'noto' && document.getElementById('loading').classList.contains('hidden')`)) break; await sleep(200); }
await sleep(400);
const st2 = await snap();
check('tab switches to Noto', (await evaluate(`japanInMotion.state.ev.meta.id`)) === 'noto' && (await evaluate('location.hash')) === '#noto', await evaluate(`document.getElementById('clockJst').textContent + ' ' + document.getElementById('clockDelta').textContent`));
check('Noto event card shows M7.5', (await evaluate(`document.querySelector('.ev-mag').textContent`)) === 'M7.5');
check('Noto defaults again: loop off, speed x5, full autoplay from focus start', st2.playing && !st2.loop && !st2.chk && st2.speed === 5 && st2.t >= st2.fs && st2.t < st2.fs + 20, JSON.stringify({t: st2.t, fs: st2.fs, fe: st2.fe}));
check('Noto focus window is origin-20 .. origin+240', Math.abs(st2.fs - (st2.oi - 20)) < 0.01 && Math.abs(st2.fe - (st2.oi + 240)) < 0.01);
check('Noto view zoom ~8.6', Math.abs((await evaluate('japanInMotion.map.getZoom()')) - 8.62) < 0.7, String(await evaluate('japanInMotion.map.getZoom()')));

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed` + (failed.length ? ' | FAILED: ' + failed.map((f) => f.name).join('; ') : ''));
if (errors.length) console.log('browser errors:\n' + errors.join('\n')); else console.log('no browser errors logged');
ws.close();
process.exit(failed.length || errors.length ? 1 : 0);
