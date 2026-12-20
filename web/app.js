/* Japan in Motion — GNSS stations during earthquakes
 * Plain JS + Leaflet + canvas overlay. No build step.
 */
(() => {
  'use strict';

  // ------------------------------------------------------------------
  // constants & small helpers
  // ------------------------------------------------------------------
  const SENTINEL = -32768;
  const ARROW_MAX = 46;          // px, length of the longest possible arrow
  const MIN_ARROW_PX = 5;        // shorter displacements are drawn as dots
  const TRAIL_SECONDS = 10;
  const SPEEDS = [1, 5, 20, 50];
  const TAU = Math.PI * 2;
  const JST_OFFSET = 9 * 3600 * 1000;
  const NEUTRAL = [203, 213, 225];
  const UPLIFT = [255, 93, 93];
  const SUBSIDE = [78, 168, 255];
  const SANS = '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif';
  const MONO = 'ui-monospace, "Cascadia Mono", Consolas, monospace';
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];

  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const pad2 = (n) => (n < 10 ? '0' : '') + n;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  /** Signed distance, cm below 1 m, m above. */
  function fmtDist(cm) {
    const sign = cm < 0 ? '−' : '';
    const a = Math.abs(cm);
    if (a >= 100) return sign + (a / 100).toFixed(2) + ' m';
    if (a >= 10) return sign + a.toFixed(1) + ' cm';
    return sign + a.toFixed(2) + ' cm';
  }
  function fmtSigned(cm) {
    if (!Number.isFinite(cm)) return '—';
    if (Math.abs(cm) < 0.005) return '0.0 cm';
    return (cm > 0 ? '+' : '') + fmtDist(cm);
  }

  function jstHms(ms, withSeconds = true) {
    const d = new Date(ms + JST_OFFSET);
    const base = `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
    return withSeconds ? `${base}:${pad2(d.getUTCSeconds())}` : base;
  }
  function utcHms(ms, withSeconds = true) {
    const d = new Date(ms);
    const base = `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
    return withSeconds ? `${base}:${pad2(d.getUTCSeconds())}` : base;
  }
  function dateLabelJst(ms) {
    const d = new Date(ms + JST_OFFSET);
    return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  }
  function deltaLabel(sec) {
    const sign = sec < 0 ? '−' : '+';
    const a = Math.floor(Math.abs(sec) + 1e-6);
    return `T${sign}${pad2(Math.floor(a / 60))}:${pad2(a % 60)}`;
  }
  function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const toRad = Math.PI / 180;
    const dLat = (lat2 - lat1) * toRad;
    const dLon = (lon2 - lon1) * toRad;
    const a = Math.sin(dLat / 2) ** 2
      + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }
  function rgbCss(c, alpha = 1) {
    return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${alpha})`;
  }
  /** Diverging vertical-motion colour: blue (down) — grey — red (up). */
  function vertRGB(u, scale) {
    const a = Math.abs(u);
    if (!(a >= 1.0)) return NEUTRAL;              // below 1 cm: neutral
    const t = Math.min(1, a / scale);
    const k = 0.22 + 0.78 * t;
    const target = u > 0 ? UPLIFT : SUBSIDE;
    return [
      NEUTRAL[0] + (target[0] - NEUTRAL[0]) * k,
      NEUTRAL[1] + (target[1] - NEUTRAL[1]) * k,
      NEUTRAL[2] + (target[2] - NEUTRAL[2]) * k,
    ];
  }

  // ------------------------------------------------------------------
  // state
  // ------------------------------------------------------------------
  const state = {
    events: [],
    cache: new Map(),
    ev: null,
    t: 0,
    speed: 5,
    playing: false,
    loop: false,
    trails: true,
    selected: -1,
    hovered: -1,
    dirty: true,
    lastTs: 0,
  };

  const els = {
    map: $('map'),
    spEnd: $('spEnd'),
    canvas: $('overlay'),
    tabs: $('tabs'),
    eventCard: $('eventCard'),
    legend: $('legend'),
    stationPanel: $('stationPanel'),
    spClose: $('spClose'),
    spCode: $('spCode'),
    spName: $('spName'),
    spSub: $('spSub'),
    valE: $('valE'),
    valN: $('valN'),
    valU: $('valU'),
    chart: $('chart'),
    btnPlay: $('btnPlay'),
    btnRestart: $('btnRestart'),
    iconPlay: $('iconPlay'),
    iconPause: $('iconPause'),
    clockJst: $('clockJst'),
    clockUtc: $('clockUtc'),
    clockDelta: $('clockDelta'),
    speedGroup: $('speedGroup'),
    chkLoop: $('chkLoop'),
    chkTrails: $('chkTrails'),
    timeline: $('timeline'),
    tlFocus: $('tlFocus'),
    tlProgress: $('tlProgress'),
    tlOrigin: $('tlOrigin'),
    tlTicks: $('tlTicks'),
    tlThumb: $('tlThumb'),
    tlLabels: $('tlLabels'),
    tooltip: $('tooltip'),
    loading: $('loading'),
    loadingText: $('loadingText'),
    errorBox: $('errorBox'),
    about: $('about'),
    btnAbout: $('btnAbout'),
    aboutClose: $('aboutClose'),
    btnQuit: $('btnQuit'),
    quitDialog: $('quitDialog'),
    quitTitle: $('quitTitle'),
    quitMsg: $('quitMsg'),
    quitHint: $('quitHint'),
    quitCancel: $('quitCancel'),
    quitConfirm: $('quitConfirm'),
  };
  let quitPending = false;
  let quitMode = 'confirm';   // 'confirm' | 'success' | 'info'

  const ctx = els.canvas.getContext('2d');
  const chartCtx = els.chart.getContext('2d');
  let map = null;

  // ------------------------------------------------------------------
  // map
  // ------------------------------------------------------------------
  function setupMap() {
    map = L.map('map', {
      zoomControl: false,
      attributionControl: false,
      zoomAnimation: false,
      minZoom: 4,
      maxZoom: 14,
      center: [37, 138],
      zoom: 5,
    });
    window.japanInMotion.map = map;
    L.control.zoom({ position: 'bottomleft' }).addTo(map);
    L.control.scale({ position: 'bottomright', imperial: false, maxWidth: 130 }).addTo(map);
    // Esri "World Dark Gray Canvas": a dark, label-light basemap in two layers
    const esri = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';
    L.tileLayer(`${esri}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, {
      maxZoom: 19, maxNativeZoom: 16,
    }).addTo(map);
    L.tileLayer(`${esri}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, {
      maxZoom: 19, maxNativeZoom: 16,
    }).addTo(map);

    map.on('move zoom resize viewreset', () => { state.dirty = true; });
    map.on('click', (e) => {
      if (!state.ev) return;
      const s = nearestStation(e.containerPoint.x, e.containerPoint.y, 15);
      if (s >= 0) selectStation(s); else hideStation();
    });
    map.on('mousemove', (e) => {
      if (!state.ev) return;
      let s = nearestStation(e.containerPoint.x, e.containerPoint.y, 11);
      if (s === state.selected) s = -1;        // panel already shows it
      if (s !== state.hovered) setHovered(s);
      if (s >= 0) placeTooltip(e.originalEvent.clientX, e.originalEvent.clientY);
    });
    els.map.addEventListener('mouseleave', () => setHovered(-1));

    resizeCanvas();
    window.addEventListener('resize', () => {
      map.invalidateSize({ pan: false });
      resizeCanvas();
      if (state.selected >= 0) resizeChart();
      if (state.ev) renderTimeline();
      state.dirty = true;
    });
  }

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth, h = window.innerHeight;
    els.canvas.width = Math.round(w * dpr);
    els.canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    state.dirty = true;
  }

  function fitView(ev) {
    const b = ev.meta.bounds;
    const mobile = window.innerWidth < 860;
    const narrow = window.innerWidth < 1180;
    map.fitBounds(L.latLngBounds([b[0], b[1]]), {
      animate: false,
      paddingTopLeft: mobile ? [16, 236] : [narrow ? 320 : 340, 92],
      paddingBottomRight: mobile ? [16, 204] : [28, 140],
    });
  }

  /** Nearest station (in screen pixels) within maxDist px of (x, y). */
  function nearestStation(x, y, maxDist) {
    const ev = state.ev;
    if (!ev) return -1;
    let best = -1, bd = maxDist * maxDist;
    for (let s = 0; s < ev.S; s++) {
      const p = map.latLngToContainerPoint(ev.latlngs[s]);
      const dx = p.x - x, dy = p.y - y;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }

  // ------------------------------------------------------------------
  // data loading
  // ------------------------------------------------------------------
  /** Fetch the displacement binary: prefers <bin>.gz (the copy committed to
   *  the repo), gunzips it unless the host already decoded it, and falls back
   *  to a plain <bin> when one is present (local development). */
  async function loadStationBuffer(meta) {
    const gzRes = await fetch(`data/${meta.bin}.gz`);
    if (gzRes.ok) {
      const buf = await gzRes.arrayBuffer();
      const u8 = new Uint8Array(buf);
      const isGzip = u8.length >= 2 && u8[0] === 0x1f && u8[1] === 0x8b;
      if (!isGzip) return buf;   // host sent Content-Encoding: gzip and decoded it
      if (typeof DecompressionStream !== 'undefined') {
        const stream = new Blob([buf]).stream()
          .pipeThrough(new DecompressionStream('gzip'));
        return await new Response(stream).arrayBuffer();
      }
    }
    const plain = await fetch(`data/${meta.bin}`);
    if (plain.ok) return await plain.arrayBuffer();
    if (gzRes.ok) {
      throw new Error(
        'This browser cannot decompress the data (DecompressionStream is missing). Please use a current browser.',
      );
    }
    throw new Error(`HTTP ${gzRes.status} while loading data/${meta.bin}.gz`);
  }

  /** The Quit button is only functional when served by scripts/serve.py. */
  async function detectQuitSupport() {
    try {
      const res = await fetch('__session', { cache: 'no-store' });
      if (!res.ok) return false;
      const data = await res.json();
      return typeof data.token === 'string' && data.token.length > 0;
    } catch (_) {
      return false;
    }
  }

  async function loadEvent(id, opts = {}) {
    const { autoplay = true } = opts;
    if (!state.events.some((e) => e.id === id)) return;
    showLoading(true, 'Loading stations…');
    try {
      let ev = state.cache.get(id);
      if (!ev) {
        const res = await fetch(`data/${id}.json`);
        if (!res.ok) throw new Error(`HTTP ${res.status} while loading data/${id}.json`);
        const meta = await res.json();
        const buf = await loadStationBuffer(meta);
        const raw = new Int16Array(buf);
        const n = meta.nSamples, S = meta.stations.length;
        if (raw.length !== S * n * 3) {
          throw new Error(`Unexpected data size for ${id}: ${raw.length} values`);
        }
        ev = {
          meta, raw, n, S,
          latlngs: meta.stations.map((s) => L.latLng(s.lat, s.lon)),
          epi: L.latLng(meta.epicenter.lat, meta.epicenter.lon),
          pxPerCm2: ARROW_MAX / Math.sqrt(meta.maxHoriz),
          nativePx: new Float32Array(S),
          nativePy: new Float32Array(S),
          firstIdx: new Int32Array(S),
          lastIdx: new Int32Array(S).fill(-1),
        };
        // first / last valid sample of each station (used to tell when a
        // station's recording has ended, e.g. Tōhoku stations cut off early)
        for (let s = 0; s < S; s++) {
          const base = s * n * 3;
          for (let i = 0; i < n; i++) {
            if (raw[base + i * 3] === SENTINEL) continue;
            if (ev.lastIdx[s] < 0) ev.firstIdx[s] = i;
            ev.lastIdx[s] = i;
          }
        }
        state.cache.set(id, ev);
      }
      state.ev = ev;
      state.selected = -1;
      state.hovered = -1;
      state.ttRefs = null;
      els.tooltip.classList.add('hidden');
      map.getContainer().style.cursor = '';
      state.t = ev.meta.focusStart;
      state.speed = ev.meta.defaultSpeed || 5;
      state.loop = ev.meta.defaultLoop === true;
      els.chkLoop.checked = state.loop;
      hideStation();
      renderTabs();
      renderEventCard();
      renderLegend();
      renderSpeeds();
      renderTimeline();
      fitView(ev);
      setPlaying(autoplay);
      state.dirty = true;
      history.replaceState(null, '', `#${id}`);
      updateReadouts();
      showLoading(false);
    } catch (err) {
      showLoading(false);
      showError(err);
      console.error(err);
    }
  }

  function showLoading(on, text) {
    if (text) els.loadingText.textContent = text;
    els.loading.classList.toggle('hidden', !on);
  }
  function showError(err) {
    els.errorBox.innerHTML = `<b>Could not load the earthquake data.</b><br>${esc(err.message || err)}<br><br>`
      + 'Serve this folder over HTTP (browsers block local file fetches):<br><code>uv run python scripts/serve.py</code><br>'
      + 'then open <code>http://127.0.0.1:8000</code>.';
    els.errorBox.classList.remove('hidden');
    setTimeout(() => els.errorBox.classList.add('hidden'), 15000);
  }

  // ---- Quit flow: click Quit -> confirm dialog -> stop server -> "closed" ----
  function showQuitDialog(mode, title, msg, hint) {
    quitMode = mode;
    els.quitTitle.textContent = title;
    els.quitMsg.textContent = msg;
    els.quitHint.textContent = hint;
    els.quitCancel.classList.toggle('hidden', mode !== 'confirm');
    els.quitCancel.disabled = false;
    els.quitConfirm.disabled = false;
    els.quitConfirm.textContent = mode === 'confirm' ? 'Stop server' : 'Close';
    els.quitConfirm.classList.toggle('quit-confirm', mode === 'confirm');
    if (!els.quitDialog.open) {
      try {
        els.quitDialog.showModal();
      } catch (_) {
        els.quitDialog.setAttribute('open', '');
      }
    }
    // Default to the safe action when asking; to Close when just informing.
    (mode === 'confirm' ? els.quitCancel : els.quitConfirm).focus();
  }

  function promptQuit() {
    showQuitDialog(
      'confirm',
      'Stop the server?',
      'This will shut down the local Japan in Motion server. The page will stop working until you start it again.',
      'You can restart it later with: uv run python scripts/serve.py',
    );
  }

  async function confirmQuit() {
    if (quitPending) return;
    quitPending = true;
    els.quitConfirm.disabled = true;
    els.quitCancel.disabled = true;
    els.quitConfirm.textContent = 'Stopping…';
    let ok = false;
    try {
      const sres = await fetch('__session', { cache: 'no-store' });
      if (!sres.ok) throw new Error(`session endpoint returned HTTP ${sres.status}`);
      const { token } = await sres.json();
      const qres = await fetch('__quit', {
        method: 'POST',
        headers: { 'X-Quit-Token': token },
        cache: 'no-store',
      });
      if (!qres.ok) throw new Error(`quit endpoint returned HTTP ${qres.status}`);
      ok = true;
    } catch (err) {
      console.warn('Quit request failed:', err);
    }
    quitPending = false;
    if (ok) {
      setPlaying(false);
      els.btnQuit.disabled = true;
      showQuitDialog(
        'success',
        'Application closed',
        'The local server has stopped and the application was closed. You can close this tab now.',
        'To start it again: uv run python scripts/serve.py',
      );
    } else {
      showQuitDialog(
        'info',
        'Could not stop the server',
        'The Quit request did not reach scripts/serve.py. If you started the app another way, stop it in that terminal (Ctrl+C).',
        'For a working Quit button, start the app with: uv run python scripts/serve.py',
      );
    }
  }

  // ------------------------------------------------------------------
  // UI rendering: tabs, event card, legend, speed chips, timeline
  // ------------------------------------------------------------------
  function renderTabs() {
    els.tabs.innerHTML = '';
    for (const e of state.events) {
      const b = document.createElement('button');
      b.type = 'button';
      const active = state.ev && state.ev.meta.id === e.id;
      b.className = 'tab' + (active ? ' active' : '');
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
      b.innerHTML = `<span class="tab-name">${esc(e.name)}</span><span class="tab-mag">M ${e.mag.toFixed(1)}</span>`;
      b.addEventListener('click', () => {
        if (!state.ev || state.ev.meta.id !== e.id) loadEvent(e.id);
      });
      els.tabs.appendChild(b);
    }
  }

  function renderEventCard() {
    const ev = state.ev, m = ev.meta;
    els.eventCard.innerHTML = `
      <div class="ev-eyebrow"><span class="dot"></span><span>${esc(dateLabelJst(m.originMs))} · ${jstHms(m.originMs, false)} JST</span></div>
      <h2 class="ev-title">${esc(m.title)}</h2>
      <div class="ev-place">${esc(m.place)}</div>
      <div class="ev-mag-row">
        <div class="ev-mag">M${m.mag.toFixed(1)}</div>
        <div class="ev-mag-meta"><b>USGS magnitude</b><span>Origin ${jstHms(m.originMs)} JST · ${utcHms(m.originMs)} UTC</span></div>
      </div>
      <div class="stats">
        <div class="stat"><div class="k">Stations</div><div class="v">${ev.S.toLocaleString('en-US')}</div></div>
        <div class="stat"><div class="k">Peak horizontal</div><div class="v">${fmtDist(m.maxHoriz)}</div></div>
        <div class="stat"><div class="k">Max uplift</div><div class="v up">${fmtSigned(m.maxUp)}</div></div>
        <div class="stat"><div class="k">Max subsidence</div><div class="v down">${fmtSigned(m.maxDown)}</div></div>
      </div>
      <div class="ev-meta">
        <p><b>Epicentre</b> ${m.epicenter.lat.toFixed(2)}°N, ${m.epicenter.lon.toFixed(2)}°E · ${m.epicenter.depthKm} km deep · <a href="${esc(m.usgsUrl)}" target="_blank" rel="noopener">USGS event ↗</a></p>
        <p class="src"><span class="lbl">Data</span><span>${esc(m.source.short)} · <a href="${esc(m.source.url)}" target="_blank" rel="noopener">doi:${esc(m.source.doi)} ↗</a> · ${esc(m.source.license)}</span></p>
        <p class="ev-note">${esc(m.source.note)}</p>
      </div>`;
  }

  function arrowSvg(len, color, width = ARROW_MAX + 8) {
    const h = 14, cy = 7, x0 = 2;
    const tip = x0 + len;
    const head = len >= 9 ? Math.min(8, Math.max(5, len * 0.34)) : 0;
    let body;
    if (head) {
      body = `<line x1="${x0}" y1="${cy}" x2="${(tip - head * 0.72).toFixed(1)}" y2="${cy}" stroke="${color}" stroke-width="2.4" stroke-linecap="round"/>`
        + `<path d="M${tip.toFixed(1)} ${cy} L${(tip - head).toFixed(1)} ${(cy - head * 0.5).toFixed(1)} L${(tip - head).toFixed(1)} ${(cy + head * 0.5).toFixed(1)} Z" fill="${color}"/>`;
    } else {
      body = `<line x1="${x0}" y1="${cy}" x2="${tip.toFixed(1)}" y2="${cy}" stroke="${color}" stroke-width="2.4" stroke-linecap="round"/>`;
    }
    return `<svg width="${width}" height="${h}" viewBox="0 0 ${width} ${h}" aria-hidden="true">${body}</svg>`;
  }

  function renderLegend() {
    const ev = state.ev;
    const m = ev.meta;
    const arrowCol = '#e2e8f0';
    const ticks = [1, 0.25, 0.04].map((r) => ({
      len: ARROW_MAX * Math.sqrt(r),
      label: fmtDist(m.maxHoriz * r),
    }));
    const sat = m.maxVert > m.vertScale + 0.5
      ? `<div class="lg-note">Colour saturates at ±${fmtDist(m.vertScale)}; the largest vertical excursion is ${fmtDist(m.maxVert)}.</div>`
      : '';
    const hasEnded = ev.lastIdx.some((l) => l >= 0 && l < ev.n - 1);
    const ended = hasEnded
      ? '<div class="lg-note">A hollow ring (○) marks a station whose recording has ended — hover or click it to see when.</div>'
      : '';
    els.legend.innerHTML = `
      <div class="legend-title">How to read the map</div>
      <div class="legend-block">
        <div class="lg-head"><span class="lg-key">Horizontal</span><span>arrow length ∝ √displacement</span></div>
        <div class="lg-arrows">
          ${ticks.map((t) => `<div class="lg-arrow">${arrowSvg(t.len, arrowCol)}<span>${t.label}</span></div>`).join('')}
        </div>
        <div class="lg-note">Longest arrow = ${fmtDist(m.maxHoriz)}. Pointing direction = motion on the ground (east / north).</div>
      </div>
      <div class="legend-block">
        <div class="lg-head"><span class="lg-key">Vertical</span><span>arrow colour</span></div>
        <div class="vbar"></div>
        <div class="vlabels"><span>${fmtSigned(m.maxDown)} subsidence</span><span>0</span><span>${fmtSigned(m.maxUp)} uplift</span></div>
        ${sat}
      </div>
      ${ended}
      <div class="lg-note legend-foot">Dots are stations with no visible motion yet. Click any station for its East / North / Up time series.</div>`;
  }

  function renderSpeeds() {
    els.speedGroup.innerHTML = '';
    for (const s of SPEEDS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (state.speed === s ? ' active' : '');
      b.textContent = `×${s}`;
      b.title = `${s} second${s > 1 ? 's' : ''} of data per second of playback`;
      b.setAttribute('aria-pressed', state.speed === s ? 'true' : 'false');
      b.addEventListener('click', () => {
        state.speed = s;
        renderSpeeds();
      });
      els.speedGroup.appendChild(b);
    }
  }

  function chooseTicks(m, n, maxIntervals, steps) {
    const start = m.gridStartMs, end = start + (n - 1) * m.stepMs;
    const span = end - start;
    let step = steps[steps.length - 1];
    for (const s of steps) {
      if (Math.floor(span / (s * 1000)) <= maxIntervals) { step = s; break; }
    }
    const ticks = [];
    const first = Math.ceil(start / (step * 1000)) * step * 1000;
    for (let ms = first; ms <= end; ms += step * 1000) {
      ticks.push({ t: (ms - start) / m.stepMs, ms });
    }
    return ticks;
  }

  function renderTimeline() {
    const ev = state.ev, m = ev.meta, n1 = ev.n - 1;
    const pct = (t) => (t / n1) * 100;
    els.tlFocus.style.left = pct(m.focusStart).toFixed(3) + '%';
    els.tlFocus.style.width = (pct(m.focusEnd) - pct(m.focusStart)).toFixed(3) + '%';
    els.tlOrigin.style.left = pct(m.originIndex).toFixed(3) + '%';
    const maxIntervals = window.innerWidth < 640 ? 5 : 10;
    const ticks = chooseTicks(m, ev.n, maxIntervals, [60, 120, 300, 600, 900, 1800, 3600]);
    els.tlTicks.innerHTML = ticks.map((tk) => `<div class="tl-tick" style="left:${pct(tk.t).toFixed(3)}%"></div>`).join('');
    els.tlLabels.innerHTML = ticks.map((tk) => `<div class="tl-label" style="left:${pct(tk.t).toFixed(3)}%">${jstHms(tk.ms, false)}</div>`).join('');
    els.timeline.setAttribute('aria-valuemin', '0');
    els.timeline.setAttribute('aria-valuemax', String(n1));
  }

  // ------------------------------------------------------------------
  // playback
  // ------------------------------------------------------------------
  function setPlaying(p) {
    state.playing = p;
    els.iconPlay.style.display = p ? 'none' : '';
    els.iconPause.style.display = p ? '' : 'none';
    els.btnPlay.setAttribute('aria-label', p ? 'Pause' : 'Play');
    state.dirty = true;
  }

  function togglePlay() {
    const ev = state.ev;
    if (!ev) return;
    if (state.playing) { setPlaying(false); return; }
    const m = ev.meta, n1 = ev.n - 1;
    // At the end of a full (non-looping) pass, or past the loop window with
    // looping on, replay from the focus start (just before the origin).
    if (state.t >= n1 - 0.05 || (state.loop && state.t >= m.focusEnd - 0.05)) {
      state.t = m.focusStart;
    }
    setPlaying(true);
  }

  function restartFocus() {
    const ev = state.ev;
    if (!ev) return;
    state.t = ev.meta.focusStart;
    setPlaying(true);
    state.dirty = true;
  }

  function stepBy(delta) {
    const ev = state.ev;
    if (!ev) return;
    if (state.playing) setPlaying(false);
    state.t = clamp(state.t + delta, 0, ev.n - 1);
    state.dirty = true;
  }

  function advance(dt) {
    const ev = state.ev;
    const m = ev.meta, n1 = ev.n - 1;
    let t = state.t + dt * state.speed;
    if (state.loop) {
      const a = m.focusStart, b = m.focusEnd, span = Math.max(0.001, b - a);
      if (t >= b) t = a + ((t - b) % span);
    } else if (t >= n1) {
      t = n1;
      setPlaying(false);
    }
    state.t = t;
  }

  // ------------------------------------------------------------------
  // station sampling
  // ------------------------------------------------------------------
  /** Interpolated [E, N, U] in cm at fractional index t; null if no data. */
  function sample(ev, s, t) {
    const raw = ev.raw, n = ev.n, base = s * n * 3;
    let i0 = Math.floor(t);
    if (i0 < 0) i0 = 0;
    if (i0 > n - 1) i0 = n - 1;
    const i1 = i0 + 1 < n ? i0 + 1 : i0;
    const f = t - i0;
    const a = base + i0 * 3, b = base + i1 * 3;
    const out = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const va = raw[a + c], vb = raw[b + c];
      if (va === SENTINEL && vb === SENTINEL) return null;
      let v;
      if (va === SENTINEL) v = vb;
      else if (vb === SENTINEL) v = va;
      else v = va + (vb - va) * f;
      out[c] = v * 0.1;
    }
    return out;
  }

  /** Exact epoch [E, N, U] in cm at integer index i; null if missing. */
  function sampleAt(ev, s, i) {
    const idx = s * ev.n * 3 + i * 3;
    const raw = ev.raw;
    const e = raw[idx], n = raw[idx + 1], u = raw[idx + 2];
    if (e === SENTINEL || n === SENTINEL || u === SENTINEL) return null;
    return [e * 0.1, n * 0.1, u * 0.1];
  }

  // ------------------------------------------------------------------
  // map drawing (canvas overlay above Leaflet)
  // ------------------------------------------------------------------
  function drawMap() {
    const ev = state.ev;
    if (!ev) return;
    const W = window.innerWidth, H = window.innerHeight;
    ctx.clearRect(0, 0, W, H);

    const m = ev.meta, raw = ev.raw, n = ev.n, S = ev.S;
    const t = state.t, ti = Math.round(t);
    const pxc = ev.pxPerCm2, vs = m.vertScale;
    const px = ev.nativePx, py = ev.nativePy;
    const margin = 80;

    // project every station once per frame
    for (let s = 0; s < S; s++) {
      const p = map.latLngToContainerPoint(ev.latlngs[s]);
      px[s] = p.x; py[s] = p.y;
    }

    // 1) station dots
    ctx.fillStyle = 'rgba(203,213,225,0.34)';
    ctx.beginPath();
    for (let s = 0; s < S; s++) {
      const x = px[s], y = py[s];
      if (x < -8 || x > W + 8 || y < -8 || y > H + 8) continue;
      ctx.moveTo(x + 1.35, y);
      ctx.arc(x, y, 1.35, 0, TAU);
    }
    ctx.fill();

    // 1b) hollow rings: stations whose recording has ended at this time
    ctx.strokeStyle = 'rgba(203,213,225,0.5)';
    ctx.lineWidth = 1.1;
    for (let s = 0; s < S; s++) {
      const l = ev.lastIdx[s];
      if (l < 0 || l >= n - 1 || ti <= l) continue;
      const x = px[s], y = py[s];
      if (x < -8 || x > W + 8 || y < -8 || y > H + 8) continue;
      ctx.beginPath();
      ctx.arc(x, y, 3.8, 0, TAU);
      ctx.stroke();
    }

    // 2) arrows (and trails)
    const iA = clamp(Math.floor(t), 0, n - 1);
    const iB = Math.min(n - 1, iA + 1);
    const f = t - iA;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const trailStart = Math.max(0, ti - TRAIL_SECONDS);

    for (let s = 0; s < S; s++) {
      const x0 = px[s], y0 = py[s];
      if (x0 < -margin || x0 > W + margin || y0 < -margin || y0 > H + margin) continue;
      const base = s * n * 3;
      const a = base + iA * 3, b = base + iB * 3;

      // interpolated E/N/U (cm)
      let va = raw[a], vb = raw[b];
      if (va === SENTINEL && vb === SENTINEL) continue;
      const e = (va === SENTINEL ? vb : vb === SENTINEL ? va : va + (vb - va) * f) * 0.1;

      va = raw[a + 1]; vb = raw[b + 1];
      if (va === SENTINEL && vb === SENTINEL) continue;
      const nn = (va === SENTINEL ? vb : vb === SENTINEL ? va : va + (vb - va) * f) * 0.1;

      va = raw[a + 2]; vb = raw[b + 2];
      if (va === SENTINEL && vb === SENTINEL) continue;
      const u = (va === SENTINEL ? vb : vb === SENTINEL ? va : va + (vb - va) * f) * 0.1;

      const h = Math.hypot(e, nn);
      const len = pxc * Math.sqrt(h);
      if (!(len >= MIN_ARROW_PX)) continue;      // also rejects NaN
      const ux = h > 0 ? e / h : 1;
      const uy = h > 0 ? nn / h : 0;
      const col = vertRGB(u, vs);
      const colStr = rgbCss(col, 0.95);

      // trail: where the arrow tip has been over the last 10 s
      if (state.trails) {
        let pen = false;
        ctx.beginPath();
        for (let k = trailStart; k <= ti; k++) {
          const q = base + k * 3;
          const te = raw[q], tn = raw[q + 1];
          if (te === SENTINEL || tn === SENTINEL) { pen = false; continue; }
          const ee = te * 0.1, en = tn * 0.1;
          const th = Math.hypot(ee, en);
          const tr = pxc * Math.sqrt(th);
          if (!(th > 0) || tr < 1.2) { pen = false; continue; }
          const tx = x0 + (ee / th) * tr, ty = y0 - (en / th) * tr;
          if (!pen) { ctx.moveTo(tx, ty); pen = true; } else ctx.lineTo(tx, ty);
        }
        ctx.strokeStyle = rgbCss(col, 0.34);
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }

      // arrow shaft + head
      const k = Math.min(1, len / ARROW_MAX);
      const x1 = x0 + ux * len, y1 = y0 - uy * len;
      const lw = 1.15 + 1.55 * k;
      const head = len >= 9 ? clamp(len * 0.34, 4.5, 12) : 0;
      ctx.strokeStyle = colStr;
      ctx.fillStyle = colStr;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      if (head) ctx.lineTo(x1 - ux * head * 0.72, y1 + uy * head * 0.72);
      else ctx.lineTo(x1, y1);
      ctx.stroke();
      if (head) {
        const hw = head * 0.5;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x1 - ux * head + uy * hw, y1 + uy * head + ux * hw);
        ctx.lineTo(x1 - ux * head - uy * hw, y1 + uy * head - ux * hw);
        ctx.closePath();
        ctx.fill();
      }
    }

    // 3) epicentre: pulses, star, label
    const ep = map.latLngToContainerPoint(ev.epi);
    if (t >= m.originIndex) {
      const elapsed = t - m.originIndex;
      for (let r = 0; r < 3; r++) {
        const phase = ((elapsed / 10) + r / 3) % 1;
        const rad = 10 + phase * 54;
        ctx.strokeStyle = `rgba(255,180,84,${((1 - phase) * 0.42).toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(ep.x, ep.y, rad, 0, TAU);
        ctx.stroke();
      }
    }
    ctx.save();
    ctx.translate(ep.x, ep.y);
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 === 0 ? 8.5 : 3.7;
      const ang = -Math.PI / 2 + (i * Math.PI) / 5;
      const x = Math.cos(ang) * rad, y = Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = '#ffb454';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(8,12,18,0.9)';
    ctx.stroke();
    ctx.restore();

    const label = `M${m.mag.toFixed(1)} epicentre`;
    ctx.font = `700 11px ${SANS}`;
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(6,10,16,0.85)';
    const tw = ctx.measureText(label).width;
    let lx = ep.x + 14;
    if (lx + tw > W - 8) { ctx.textAlign = 'right'; lx = ep.x - 14; }
    else ctx.textAlign = 'left';
    ctx.strokeText(label, lx, ep.y + 1);
    ctx.fillStyle = '#ffd28f';
    ctx.fillText(label, lx, ep.y + 1);

    // 4) selected / hovered station highlight
    if (state.hovered >= 0 && state.hovered !== state.selected) {
      const x = px[state.hovered], y = py[state.hovered];
      ctx.beginPath();
      ctx.arc(x, y, 6.5, 0, TAU);
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    if (state.selected >= 0) {
      const x = px[state.selected], y = py[state.selected];
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, TAU);
      ctx.strokeStyle = 'rgba(8,12,18,0.8)';
      ctx.lineWidth = 4.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, TAU);
      ctx.strokeStyle = '#ffb454';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  // ------------------------------------------------------------------
  // clock, readouts, tooltip
  // ------------------------------------------------------------------
  function updateReadouts() {
    const ev = state.ev;
    if (!ev) return;
    const m = ev.meta, n1 = ev.n - 1;
    const ms = m.gridStartMs + state.t * m.stepMs;
    const d = state.t - m.originIndex;
    els.clockJst.textContent = jstHms(ms);
    els.clockUtc.textContent = 'UTC ' + utcHms(ms);
    els.clockDelta.textContent = deltaLabel(d);
    els.clockDelta.style.color = d >= 0 ? 'var(--accent)' : 'var(--muted)';
    const pct = clamp((state.t / n1) * 100, 0, 100);
    els.tlThumb.style.left = pct.toFixed(4) + '%';
    els.tlProgress.style.width = pct.toFixed(4) + '%';
    els.timeline.setAttribute('aria-valuenow', state.t.toFixed(1));
    els.timeline.setAttribute('aria-valuetext', `${jstHms(ms)} JST, ${deltaLabel(d)} from origin`);

    if (state.selected >= 0) {
      const v = sample(ev, state.selected, state.t);
      if (!v) {
        els.valE.textContent = '—';
        els.valN.textContent = '—';
        els.valU.textContent = '—';
        els.valU.style.color = '';
      } else {
        els.valE.textContent = fmtSigned(v[0]);
        els.valN.textContent = fmtSigned(v[1]);
        els.valU.textContent = fmtSigned(v[2]);
        els.valU.style.color = Math.abs(v[2]) >= 1 ? rgbCss(vertRGB(v[2], m.vertScale)) : '';
      }
    }
    if (state.hovered >= 0 && state.ttRefs) {
      const v = sample(ev, state.hovered, state.t);
      const r = state.ttRefs;
      if (v) {
        r.e.textContent = fmtSigned(v[0]);
        r.n.textContent = fmtSigned(v[1]);
        r.u.textContent = fmtSigned(v[2]);
        r.u.style.color = Math.abs(v[2]) >= 1 ? rgbCss(vertRGB(v[2], m.vertScale)) : '';
        r.hint.textContent = 'Click for its time series';
        r.hint.classList.remove('ended');
      } else {
        r.e.textContent = r.n.textContent = r.u.textContent = '—';
        r.u.style.color = '';
        r.hint.textContent = state.ttEndNote;
        r.hint.classList.add('ended');
      }
    }
  }

  /** "14:46:58 JST" — time of a station's last valid sample. */
  function recordEndText(ev, s) {
    const l = ev.lastIdx[s];
    if (l < 0) return '';
    return jstHms(ev.meta.gridStartMs + l * ev.meta.stepMs) + ' JST';
  }

  function setHovered(s) {
    state.hovered = s;
    const el = els.tooltip;
    if (s < 0) {
      el.classList.add('hidden');
      state.ttRefs = null;
      map.getContainer().style.cursor = '';
    } else {
      const ev = state.ev;
      const st = ev.meta.stations[s];
      const l = ev.lastIdx[s];
      state.ttEndNote = l >= 0 && l < ev.n - 1
        ? `Record ends ${recordEndText(ev, s)}`
        : 'No data at this time';
      el.innerHTML = `<div class="tt-head"><b>${esc(st.id)}</b><span>${esc(st.name || '')}</span></div>`
        + '<div class="tt-grid"><span>East</span><b id="ttE">—</b><span>North</span><b id="ttN">—</b><span>Up</span><b id="ttU">—</b></div>'
        + '<div class="tt-hint" id="ttHint">Click for its time series</div>';
      state.ttRefs = { e: $('ttE'), n: $('ttN'), u: $('ttU'), hint: $('ttHint') };
      el.classList.remove('hidden');
      map.getContainer().style.cursor = 'pointer';
      if (state.ev) {
        const v = sample(state.ev, s, state.t);
        if (v) {
          state.ttRefs.e.textContent = fmtSigned(v[0]);
          state.ttRefs.n.textContent = fmtSigned(v[1]);
          state.ttRefs.u.textContent = fmtSigned(v[2]);
        }
      }
    }
    state.dirty = true;
  }

  function placeTooltip(clientX, clientY) {
    const el = els.tooltip;
    const w = el.offsetWidth || 170, h = el.offsetHeight || 84;
    let x = clientX + 16, y = clientY + 16;
    if (x + w > window.innerWidth - 8) x = clientX - w - 12;
    if (y + h > window.innerHeight - 8) y = clientY - h - 12;
    el.style.left = Math.max(8, x) + 'px';
    el.style.top = Math.max(8, y) + 'px';
  }

  // ------------------------------------------------------------------
  // station panel & time-series chart
  // ------------------------------------------------------------------
  function selectStation(s) {
    const ev = state.ev;
    if (!ev) return;
    if (state.hovered === s) setHovered(-1);   // panel replaces the tooltip
    state.selected = s;
    const st = ev.meta.stations[s];
    const m = ev.meta;
    els.spCode.textContent = st.id;
    els.spName.textContent = st.name || '';
    const dist = haversineKm(m.epicenter.lat, m.epicenter.lon, st.lat, st.lon);
    els.spSub.textContent = `${st.lat.toFixed(4)}° N, ${st.lon.toFixed(4)}° E · ${dist < 100 ? dist.toFixed(1) : Math.round(dist)} km from epicentre`;
    const endL = ev.lastIdx[s];
    if (endL >= 0 && endL < ev.n - 1) {
      const rel = deltaLabel(endL - m.originIndex);
      els.spEnd.textContent = `Recording ends ${recordEndText(ev, s)} (${rel}) — the source series stops here; no samples after this time.`;
      els.spEnd.classList.remove('hidden');
    } else {
      els.spEnd.textContent = '';
      els.spEnd.classList.add('hidden');
    }
    els.stationPanel.classList.remove('hidden');
    document.body.classList.add('panel-open');
    resizeChart();
    updateReadouts();
    state.dirty = true;
  }

  function hideStation() {
    state.selected = -1;
    els.stationPanel.classList.add('hidden');
    document.body.classList.remove('panel-open');
    state.dirty = true;
  }

  function resizeChart() {
    const c = els.chart;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = c.clientWidth || 312, h = c.clientHeight || 212;
    const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    chartCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawChart() {
    if (state.selected < 0) return;
    const ev = state.ev, m = ev.meta, raw = ev.raw, n = ev.n;
    const s = state.selected, base = s * n * 3;
    const c = els.chart;
    const W = c.clientWidth, H = c.clientHeight;
    if (!W || !H) return;
    const g = chartCtx;
    g.clearRect(0, 0, W, H);

    const padX = 1, padT = 4, padB = 18, gap = 9;
    const bandH = (H - padT - padB - gap * 2) / 3;
    const x0 = padX, x1 = W - padX, plotW = x1 - x0;
    const X = (i) => x0 + (i / (n - 1)) * plotW;
    const originX = X(m.originIndex), curX = X(state.t);
    const comps = [
      { c: 0, label: 'EAST', color: '#6cc4ff' },
      { c: 1, label: 'NORTH', color: '#68e0a8' },
      { c: 2, label: 'UP', color: '#ffc266' },
    ];
    const step = Math.max(1, Math.ceil(n / 1600));
    const curIdx = clamp(Math.round(state.t), 0, n - 1);

    for (let k = 0; k < 3; k++) {
      const top = padT + k * (bandH + gap);
      const mid = top + bandH / 2;
      const ci = comps[k].c;

      // data range for this component (symmetric around zero)
      let maxAbs = 0;
      for (let i = 0; i < n; i++) {
        const v = raw[base + i * 3 + ci];
        if (v !== SENTINEL) {
          const a = Math.abs(v) * 0.1;
          if (a > maxAbs) maxAbs = a;
        }
      }
      const range = Math.max(maxAbs * 1.12, 1.0);
      const Y = (v) => mid - (v / range) * (bandH / 2);

      // band background
      g.fillStyle = 'rgba(255,255,255,0.025)';
      roundRect(g, x0, top, plotW, bandH, 6);
      g.fill();

      // zero line
      g.strokeStyle = 'rgba(255,255,255,0.09)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x0, mid);
      g.lineTo(x1, mid);
      g.stroke();

      // origin line
      g.strokeStyle = 'rgba(255,180,84,0.55)';
      g.setLineDash([3, 3]);
      g.beginPath();
      g.moveTo(originX, top + 2);
      g.lineTo(originX, top + bandH - 2);
      g.stroke();
      g.setLineDash([]);

      // series
      g.strokeStyle = comps[k].color;
      g.lineWidth = 1.5;
      g.lineJoin = 'round';
      g.beginPath();
      let pen = false;
      for (let i = 0; i < n; i += step) {
        const v = raw[base + i * 3 + ci];
        if (v === SENTINEL) { pen = false; continue; }
        const y = Y(v * 0.1);
        if (!pen) { g.moveTo(X(i), y); pen = true; } else g.lineTo(X(i), y);
      }
      g.stroke();

      // playhead + dot
      g.strokeStyle = 'rgba(255,255,255,0.42)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(curX, top);
      g.lineTo(curX, top + bandH);
      g.stroke();
      const cv = raw[base + curIdx * 3 + ci];
      if (cv !== SENTINEL) {
        const y = Y(cv * 0.1);
        g.beginPath();
        g.arc(curX, y, 3, 0, TAU);
        g.fillStyle = comps[k].color;
        g.fill();
        g.strokeStyle = '#0c1119';
        g.lineWidth = 1.5;
        g.stroke();
      }

      // labels
      g.font = `700 9px ${SANS}`;
      g.fillStyle = 'rgba(203,213,225,0.58)';
      g.textAlign = 'left';
      g.textBaseline = 'top';
      g.fillText(comps[k].label, x0 + 8, top + 6);
      g.font = `10px ${MONO}`;
      g.fillStyle = 'rgba(203,213,225,0.36)';
      g.textAlign = 'right';
      g.fillText('±' + fmtDist(range / 1.12), x1 - 8, top + 5);
    }

    // time axis
    const ticks = chooseTicks(m, n, 5, [120, 300, 600, 900, 1800, 3600]);
    g.font = `9.5px ${MONO}`;
    g.textBaseline = 'top';
    g.fillStyle = 'rgba(140,152,170,0.85)';
    for (let i = 0; i < ticks.length; i++) {
      const tk = ticks[i];
      const x = X(tk.t);
      g.textAlign = i === 0 ? 'left' : i === ticks.length - 1 ? 'right' : 'center';
      g.fillText(jstHms(tk.ms, false), clamp(x, x0 + 1, x1 - 1), H - 13);
    }
  }

  function roundRect(g, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + rr, y);
    g.arcTo(x + w, y, x + w, y + h, rr);
    g.arcTo(x + w, y + h, x, y + h, rr);
    g.arcTo(x, y + h, x, y, rr);
    g.arcTo(x, y, x + w, y, rr);
    g.closePath();
  }

  // ------------------------------------------------------------------
  // main loop
  // ------------------------------------------------------------------
  function frame(ts) {
    const dt = Math.min(0.1, (ts - (state.lastTs || ts)) / 1000);
    state.lastTs = ts;
    if (state.ev) {
      if (state.playing) advance(dt);
      if (state.playing || state.dirty) {
        drawMap();
        if (state.selected >= 0) drawChart();
        updateReadouts();
        state.dirty = false;
      }
    }
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------
  // UI bindings
  // ------------------------------------------------------------------
  function bindUI() {
    els.btnPlay.addEventListener('click', togglePlay);
    els.btnRestart.addEventListener('click', restartFocus);
    els.chkLoop.addEventListener('change', (e) => {
      state.loop = e.target.checked;
      state.dirty = true;
    });
    els.chkTrails.addEventListener('change', (e) => {
      state.trails = e.target.checked;
      state.dirty = true;
    });
    els.spClose.addEventListener('click', hideStation);
    els.btnAbout.addEventListener('click', () => els.about.showModal());
    els.aboutClose.addEventListener('click', () => els.about.close());
    els.about.addEventListener('click', (e) => {
      if (e.target === els.about) els.about.close();
    });
    els.btnQuit.addEventListener('click', promptQuit);
    els.quitCancel.addEventListener('click', () => els.quitDialog.close());
    els.quitConfirm.addEventListener('click', () => {
      if (quitMode === 'confirm') confirmQuit();
      else els.quitDialog.close();
    });
    els.quitDialog.addEventListener('click', (e) => {
      if (e.target === els.quitDialog) els.quitDialog.close();
    });

    window.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      const interactive = ['BUTTON', 'INPUT', 'A', 'TEXTAREA', 'SELECT'].includes(tag);
      if (e.key === 'Escape') {
        if (els.about.open) els.about.close();
        else if (els.quitDialog.open) els.quitDialog.close();
        else hideStation();
        return;
      }
      if (els.about.open || els.quitDialog.open) return;
      if (!state.ev) return;
      if (e.code === 'Space') {
        if (interactive) return;
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepBy(e.shiftKey ? 10 : 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepBy(e.shiftKey ? -10 : -1);
      } else if (e.key === 'r' || e.key === 'R') {
        if (!interactive) restartFocus();
      }
    });

    window.addEventListener('hashchange', () => {
      const id = decodeURIComponent(location.hash.slice(1));
      if (state.ev && state.ev.meta.id === id) return;
      if (state.events.some((e) => e.id === id)) loadEvent(id);
    });

    setupTimeline();
  }

  function setupTimeline() {
    const tl = els.timeline;
    let dragging = false, wasPlaying = false;
    const seek = (clientX) => {
      if (!state.ev) return;
      const r = tl.getBoundingClientRect();
      const f = clamp((clientX - r.left) / r.width, 0, 1);
      state.t = f * (state.ev.n - 1);
      state.dirty = true;
      updateReadouts();
      if (state.selected >= 0) drawChart();
      drawMap();
    };
    tl.addEventListener('pointerdown', (e) => {
      if (!state.ev) return;
      dragging = true;
      wasPlaying = state.playing;
      if (wasPlaying) setPlaying(false);
      try { tl.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      tl.focus({ preventScroll: true });
      seek(e.clientX);
      e.preventDefault();
    });
    tl.addEventListener('pointermove', (e) => { if (dragging) seek(e.clientX); });
    const end = (e) => {
      if (!dragging) return;
      dragging = false;
      try { tl.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      if (wasPlaying) setPlaying(true);
    };
    tl.addEventListener('pointerup', end);
    tl.addEventListener('pointercancel', end);
    tl.addEventListener('lostpointercapture', () => {
      if (dragging) { dragging = false; if (wasPlaying) setPlaying(true); }
    });
  }

  // Small console API for inspection / scripting:
  //   japanInMotion.state, .loadEvent('noto'), .seekTo(120)
  window.japanInMotion = {
    state,
    loadEvent,
    seekTo(t) {
      if (!state.ev) return;
      state.t = clamp(t, 0, state.ev.n - 1);
      state.dirty = true;
    },
  };

  // ------------------------------------------------------------------
  // boot
  // ------------------------------------------------------------------
  async function init() {
    setupMap();
    bindUI();
    // Quit is a serve.py-only convenience; hide it on static hosts (e.g. GitHub Pages).
    detectQuitSupport().then((ok) => {
      els.btnQuit.classList.toggle('hidden', !ok);
    });
    try {
      const res = await fetch('data/index.json');
      if (!res.ok) throw new Error(`HTTP ${res.status} while loading data/index.json`);
      state.events = await res.json();
      renderTabs();
      const wanted = decodeURIComponent(location.hash.slice(1));
      const first = state.events.find((e) => e.id === wanted) || state.events[0];
      await loadEvent(first.id);
      requestAnimationFrame(frame);
    } catch (err) {
      showError(err);
      console.error(err);
      requestAnimationFrame(frame);
    }
  }

  init();
})();
