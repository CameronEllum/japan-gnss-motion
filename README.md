# Japan in Motion — GNSS stations during earthquakes

Watch Japan's GEONET GNSS network **move in real time** during three earthquakes:
the 2011 Tōhoku M9.1, the 2024 Noto Peninsula M7.5 and the 2026 Kumamoto M6.8.
A dark interactive map plays the 1-second station positions back in slow motion,
so you can see the rupture front sweep outward from the epicentre and stations
settle into their permanent offsets.

**Live:** <https://cameronellum.github.io/japan-gnss-motion/> · **Code:** MIT
([LICENSE](LICENSE)) · **Data:** open licences with attribution ([NOTICE](NOTICE))

![2011 Tōhoku earthquake at T+120 s](docs/tohoku.png)

| | |
|---|---|
| ![2024 Noto](docs/noto.png) | ![2026 Kumamoto](docs/kumamoto.png) |
| ![Station panel](docs/station-panel.png) | |

## Run it

**Hosted copy:** <https://cameronellum.github.io/japan-gnss-motion/> (GitHub Pages
— the Quit button is hidden there because Pages only serves static files).

**Local copy.** The processed datasets are committed under `web/data/`
(`*.json` + `*.bin.gz`, ~20 MB total), so a fresh clone only needs:

```powershell
uv sync
uv run python scripts/serve.py          # serves http://127.0.0.1:8000 and opens your browser
```

To rebuild the processed data from the original sources (optional — this is
what produced the committed files; ~175 MB download, ~1 min processing):

```powershell
uv run python scripts/download.py       # PANGAEA / GSI archives (one-time)
uv run python scripts/process.py        # builds web/data/*.json + *.bin / *.bin.gz
uv run python scripts/check_data.py     # integrity check (also run in CI)
```

`scripts/serve.py` is a small local server that also powers the **Quit** button
in the page: clicking it opens a confirmation dialog ("Stop the server?" —
Cancel / Stop server); confirming stops the server process, exits it, and shows
an **"Application closed"** message in the page, so you don't have to go back to
the terminal. It binds to `127.0.0.1` only and prints the URL; use
`--no-browser` to skip opening the browser automatically, or `--port 8123` to
pick another port. Press **Ctrl+C** in the terminal as an alternative to Quit.

`index.html` loads `app.js?v=3` / `style.css?v=3`; bump the `?v=` query when you
change those files so browsers never pair new HTML with an old cached script.

Under the hood, the page obtains a random per-run token from `GET /__session`
and sends it in `X-Quit-Token` to `POST /__quit`; both endpoints only answer
loopback `Host` headers, and a cross-origin page cannot read the token or pass
the preflight, so other websites can't stop the server.

Any plain static server still works (`python -m http.server 8000 -d web`) and so
does GitHub Pages. The page probes `GET /__session` on load and only shows the
**Quit** button when `scripts/serve.py` answers, so on static hosts it is hidden
rather than broken. Opening `index.html` directly from disk does not work —
browsers block the data fetches.

Map tiles are loaded from Esri's World Dark Gray Canvas service, so the basemap
needs an internet connection; Leaflet is vendored locally, and the displacement
data is served from the repository itself (no download needed to view the app).

## Earthquakes

| Event | Origin (UTC / JST) | USGS M | Epicentre | Stations | Recording (UTC) | Peak horizontal |
|---|---|---|---|---|---|---|
| Tōhoku 2011 | 11 Mar 2011 · 05:46:24 / 14:46:24 | 9.1 | 38.30°N, 142.37°E · 29 km | 1,220 (1,221 minus 1 QC outlier) | 05:45:00–06:30:00 (45 min) | 6.13 m |
| Noto 2024 | 1 Jan 2024 · 07:10:09 / 16:10:09 | 7.5 | 37.49°N, 137.27°E · 10 km | 1,313 | 06:39:42–07:39:41 (60 min) | 1.50 m |
| Kumamoto 2026 | 28 Jul 2026 · 07:27:14 / 16:27:14 | 6.8 | 32.62°N, 130.66°E · 8 km | 31 (within 60 km) | 07:19:42–07:39:41 (20 min) | 91.8 cm |

Origin times, epicentres and magnitudes are from the USGS event catalogue
(the 2026 Kumamoto event is `us6000tgb9`). The app's clock and slider are
shown in **JST** (UTC+9), with UTC beneath.

### Sources and licences

- **Tōhoku 2011** — Shu, Y.; Xu, P. (2020): *1-Hz PPP displacements at GEONET
  stations during the 2011 Tohoku Mw9.0 earthquake*. PANGAEA.
  <https://doi.org/10.1594/PANGAEA.914110> · CC BY 4.0.
  1,221 stations nationwide, 14:45–15:30 JST, processed from GEONET observations
  with PANDA PPP.
- **Noto 2024** — Geospatial Information Authority of Japan (2025): *The 2024
  Noto Peninsula earthquake: GNSS position data (1 sec)*.
  <https://doi.org/10.57499/RESEARCH_2025_017> · GSI Website Terms of Use.
  1 Hz kinematic PPP positions (PRIDE-PPPAR) for 1,313 GEONET sites.
- **Kumamoto 2026** — Geospatial Information Authority of Japan (2026):
  *令和8年熊本地震時1秒解析データ / A one-second coordinate time series dataset
  during the 2026 Kumamoto earthquake*.
  <https://doi.org/10.57499/GSI_GNSS_2026_002> · GSI Website Terms of Use.
  31 stations within 60 km of the epicentre, 20 minutes around the rupture.
- Underlying GNSS observations: Geospatial Information Authority of Japan
  (GEONET). Basemap: Esri World Dark Gray Canvas — © Esri, HERE, Garmin,
  © OpenStreetMap contributors, and the GIS user community. Mapping library:
  [Leaflet](https://leafletjs.com/) 1.9.4 (BSD-2-Clause, vendored in
  `web/vendor/leaflet/`).

The full data-licence details, required attribution and the exact list of
modifications made to each dataset are in [NOTICE](NOTICE). The source code is
released under the MIT License ([LICENSE](LICENSE)); the GNSS data and derived
`web/data/*.bin.gz` files are **not** covered by the MIT License and remain
under the licences above. Raw source archives are not redistributed here;
`scripts/download.py` fetches them from the publishers.

## Using the map

- **Play / pause** (or <kbd>Space</kbd>) plays the 1 Hz record at the selected
  speed: ×1 is real time, ×5 (default) shows 5 seconds of data per second, and
  ×20 / ×50 fast-forward.
- **Default playback is the full recording, once.** A freshly opened event
  auto-plays from the focus start — 20 s before the origin (12 s for Kumamoto)
  — through the end of the recording, then stops. For Tōhoku that is
  14:46:04 → 15:30:00 JST; the post-seismic tail is long, so switch to ×20 or
  ×50 to get through it in about two minutes or under a minute. Pressing play
  at the end replays from the same focus start. Drag the slider to scrub
  anywhere.
- **Loop quake** is **off by default**. Tick it to repeat the highlighted
  window — **from 20 s before the origin to 4 min after it** — and jump back to
  its start at the end of each pass:
  - Tōhoku: 14:46:04–14:50:24 JST (origin 14:46:24)
  - Noto: 16:09:49–16:14:09 JST (origin 16:10:09)
  - Kumamoto: 16:27:02–16:31:14 JST (origin 16:27:14)

  At ×5 one loop takes 52 s (Tōhoku and Noto) or 50 s (Kumamoto); at ×20
  about 13 s. The window sits in the first few percent of the timeline, so a
  loop pass is visible as the highlight band at the far left.
- **Hollow rings** mark stations whose recording has ended at the current
  time: their arrow disappears and the dot gets a thin ring. Hover the station
  or open its panel to see exactly when its series stops.
- **Trails** draws where each arrow tip has been over the previous 10 seconds —
  the shaking path during the rupture.
- **Click any station** to pin its East / North / Up time series. The panel
  values and chart playhead update live, and the dashed amber line marks the
  origin time. Hover for a compact readout.
- **Keys**: <kbd>←</kbd>/<kbd>→</kbd> step 1 s (<kbd>Shift</kbd> = 10 s),
  <kbd>R</kbd> restart from the focus start (20 s before the origin) and play,
  <kbd>Esc</kbd> closes the panel.
- **About the data** (top right) explains the reading conventions and method.
- **Quit** (top right, power icon) is shown only when the page is served by
  `scripts/serve.py`. It opens a confirmation dialog — **Cancel** or
  **Stop server**. Confirming shuts down the local server, exits the process,
  and shows **"Application closed"**. On static hosts (GitHub Pages, a plain
  `python -m http.server`) the button is hidden.

Visual encoding:

- **Arrow direction** = direction of horizontal motion on the ground (east / north).
- **Arrow length** is square-root scaled: `L = Lmax · √(d / dmax)` with
  `Lmax = 46 px` and `dmax` the largest horizontal displacement in the event.
  Ticks in the legend are dmax (100 %), 25 % and 4 % of dmax (100 %, 50 % and
  20 % of the maximum length). Sqrt scaling keeps small far-field motions
  visible; it is not a linear vector map.
- **Arrow colour** shows vertical motion: red uplift, blue subsidence, grey
  below 1 cm. Colour ramps linearly to ±`vertScale` and saturates beyond it.
  `vertScale = max(98th percentile of each station's peak |U|, 30 % of the
  largest |U|)` so a handful of huge near-field values do not wash out the rest.
- Arrows shorter than 5 px are drawn as dots only; stations are always shown
  as small dots.
- Each event has its own arrow scale and map view (focus on where the signal is).

## Processing

`scripts/process.py` turns the three raw formats into web-ready series:

1. **Regular grid.** Samples are placed on a 1-second grid spanning the
   recording; missing epochs are NaN. (31 Tōhoku stations end before the
   window does; 4 Noto stations do, and 14 have some missing epochs.)
2. **Local displacement.** Positions are expressed as East/North/Up in
   centimetres relative to each station's **median position before the
   earthquake** (all valid samples earlier than `origin − 4 s`). For Noto and
   Kumamoto, ECEF XYZ is converted to ENU around the station's mean position;
   Tōhoku files already contain East/North/Up displacement in cm.
3. **Noise suppression.** A 5-second centred, NaN-aware moving average is
   applied to each component. This reduces 1 Hz positioning noise by about
   √5 without hiding the several-second rupture onset. Smoothed values are
   only written between the first and last real sample of a station, so the
   filter cannot extend a record past the moment its data ends.
4. **Quantisation.** Values are stored as Int16 in units of 0.1 cm (1 mm);
   `-32768` encodes missing. Nothing is clipped in these datasets.
5. **Metadata.** Station coordinates (Kumamoto names/coordinates come from
   GSI's `station_metadata.csv`; Noto coordinates are derived from the mean
   ECEF positions; Tōhoku files carry lat/lon), per-event statistics, view
   bounds, focus window, epicentre and citations are written to JSON.

### Time standards (important)

- **Tōhoku** files are stamped in **Japan local time (JST)**; the grid starts at
  14:45:00 JST = 05:45:00 UTC.
- **Noto and Kumamoto** GSI files are stamped in **GPS time**. GPST ran 18 s
  ahead of UTC in 2024–2026, so the grid starts at 06:39:42 UTC (Noto) and
  07:19:42 UTC (Kumamoto). This was checked against the data: the Noto
  wavefront arrival times regress to an origin near 07:10:27 GPST, matching
  the USGS origin 07:10:09 UTC + 18 s; treating the files as UTC would imply
  an unphysical 22 s delay. The app therefore displays true UTC/JST.

### Quality control decisions

- **Tōhoku station 0616 is excluded** (listed in `data/events.json`). Its PPP
  series in Gifu (far field) shows a non-physical excursion ramping to about
  +4.7 m vertical at 15:19 JST and then jumping. No other station is removed.
  The Tōhoku PPP data do contain centimetre-to-decimetre noise in the far field
  (e.g. Hokkaido stations jitter by several centimetres), which is visible as
  small twitching arrows; that is a property of the published dataset, not the
  earthquake.
- **Kumamoto Float epochs are masked.** GSI's CSV carries a quality flag
  (`Q`: 1 = Fix, 2 = Float) and warns that coordinates can jump when quality
  changes. Only `Q = 1` samples are used. Three stations switch permanently to
  Float after the earthquake — 0461 at 07:35:30 GPST, 0478 at 07:36:25 GPST
  and 0704 at 07:36:05 GPST — so their series end there and their markers stop
  producing arrows. (The switch jumps by 18–33 cm in ECEF, which is why the
  Float tail is not shown.)
- **Records that end early are left as they are** (no extrapolation). The data
  simply stops, the arrow disappears and the station gets a hollow ring; the
  panel reads e.g. *"Recording ends 14:46:58 JST (T+00:33) — the source series
  stops here"*.
  - **Tōhoku:** 31 of 1,220 stations end before 15:30 JST. 17 stop within
    ~5 minutes of the origin, between **14:46:58 and 14:49:52 JST** — the
    earliest is station 0036 near Oshika (34 s after origin, mid-rupture,
    last value +23 cm east), then 0178 at 14:47:16 and 15 more through
    14:49:52. Fourteen more stop late in the window, 15:22:44–15:29:28 JST
    (e.g. 0550, the largest horizontal station, ends 15:25:10). The other
    1,189 stations cover the full 2,701 s. About 46,000 epochs (1.4 %) are
    missing in total, mostly from those truncated stations. These cut-offs
    are in the published PANGAEA PPP series themselves (likely loss of lock
    in strong shaking); they are not caused by this pipeline.
  - **Noto:** 4 of 1,313 stations end before the window closes — 0252 at
    07:10:52 GPST (07:10:34 UTC, shortly after the 07:10:27.5 GPST origin),
    0971 at 07:10:42 GPST, p111 at 06:58:17 GPST (before the quake) and p101
    at 07:39:18 GPST. 14 stations have some missing epochs (11,519 epochs in
    total, from GSI's kinematic PPP gaps).
  - **Kumamoto:** the three Float switches described above (stations 0461,
    0478, 0704, from about 07:35–07:36 GPST onward).
- **Baselines are simple pre-event medians.** They are not tectonic-plate
  corrected; over a 20–60 minute window secular motion is negligible compared
  with the coseismic signals (and a median is robust to a few pre-event PPP
  spikes, e.g. at Noto station 0253).
- **No real-time latency correction** is attempted for the kinematic PPP
  solutions; the data are shown as published.

## Project layout

```
japan-gnss-motion/
├─ data/
│  ├─ events.json              event definitions (origin, grids, focus, sources, QC)
│  └─ raw/                     downloads (gitignored; scripts/download.py fetches)
├─ docs/                       screenshots used in this README
├─ scripts/
│  ├─ download.py              fetch + unpack PANGAEA / GSI archives (cached)
│  ├─ process.py               raw -> web/data (regular grid, baseline, smoothing)
│  ├─ check_data.py            validate web/data (also run in CI)
│  └─ serve.py                 local server for web/ + tokenised Quit endpoint
├─ tests/
│  ├─ ui_test.mjs              headless-Chrome UI regression test (26 checks)
│  ├─ quit_test.mjs            Quit-flow test (serve.py) / hidden-on-static test
│  ├─ README.md                how to run the browser tests
│  └─ screenshots/             produced by the tests (gitignored)
├─ web/
│  ├─ index.html, style.css, app.js, favicon.svg
│  ├─ vendor/leaflet/          Leaflet 1.9.4 (BSD-2-Clause)
│  └─ data/                    committed: index.json, <id>.json, <id>.bin.gz
├─ .github/workflows/          ci.yml (lint + data check), pages.yml (GitHub Pages)
├─ LICENSE                     MIT (source code only)
├─ NOTICE                      data licences, attribution and modifications
├─ pyproject.toml, uv.lock
└─ README.md
```

### Generated data format

- `web/data/index.json` — `[{id, name, title, mag}, …]` for the event tabs.
- `web/data/<id>.json` — metadata:
  `originMs`, `gridStartMs`, `stepMs` (= 1000), `nSamples`, `originIndex`
  (fractional sample index of origin), `focusStart`/`focusEnd`,
  `defaultSpeed`, `defaultLoop`, `epicenter`, `source`, `maxHoriz`, `maxVert`, `maxUp`,
  `maxDown`, `vertScale` (all cm; `vertScale` is the colour saturation),
  `bounds` (`[[south, west], [north, east]]`), and `stations`:
  `[{id, lat, lon, name?}, …]` in fixed order. Displacements are in **cm**.
- `web/data/<id>.bin` — little-endian Int16, station-major, `[E, N, U]`
  interleaved per second, in units of 0.1 cm; `-32768` = missing. Element
  offset for station `s`, sample `t`, component `c`:
  `(s * nSamples + t) * 3 + c`. Sizes: Tōhoku 19.8 MB, Noto 28.4 MB,
  Kumamoto 0.2 MB.
- `web/data/<id>.bin.gz` — the committed copy: deterministic gzip (level 6,
  `mtime=0`) of that same byte payload — Tōhoku 9.05 MB, Noto 10.41 MB,
  Kumamoto 0.09 MB, 19.6 MB total. The uncompressed `.bin` is written locally
  alongside it as a fallback and is git-ignored.
- Loading: `app.js` fetches `<id>.bin.gz`, checks for the gzip magic bytes
  (`1f 8b`) in case the host already sent `Content-Encoding: gzip`, inflates it
  with the browser's `DecompressionStream('gzip')`, and falls back to `<id>.bin`
  if the `.gz` is unavailable. `scripts/check_data.py` verifies decompressed
  sizes = `stations × nSamples × 3 × 2` bytes.

`window.japanInMotion` exposes `{state, loadEvent(id), seekTo(t), map}` in the
browser console for scripting or inspection.

## Adding another earthquake

1. Add an entry to `data/events.json` with the origin, epicentre, USGS URL,
   grid start (UTC), `rawClock` (`"UTC"`, `"JST"` or `"GPST"` + `gpsUtcOffset`),
   `rawStartLocal`, `nSamples`, `focus` window `[start, end]` relative to the
   origin (the loop window; the current events use 20 s before to 240 s after),
   `defaultSpeed`, `defaultLoop` (`false` = play the full recording once),
   `view` bounds and `source`. `data/events.json` is the single source of
   truth; it is read by `process.py`.
2. Add a loader in `scripts/process.py` under `LOADERS` that returns
   `(stations, series)` where `series` is `(n_stations, n_samples, 3)` in cm
   (East, North, Up) on the 1-second grid with NaN for missing epochs. Add the
   download details to `scripts/download.py`.
3. `uv run python scripts/process.py` — writes `web/data/<id>.json`, `<id>.bin`
   and `<id>.bin.gz`, and the new event appears in the tabs automatically via
   `web/data/index.json`.
4. Add the new source's licence, attribution and modification notes to
   `NOTICE`, and check it passes `uv run python scripts/check_data.py`.

## Tests

- `uv run python scripts/check_data.py` — committed data integrity (CI).
- `uv run ruff check scripts` and `ruff format --check scripts` (CI).
- Headless-Chrome browser tests live in `tests/` (`ui_test.mjs`, `quit_test.mjs`);
  see [tests/README.md](tests/README.md) for the two-terminal recipe. They need
  Node.js 22+ and a Chrome/Chromium install, and are not run in CI.

## Known limitations

- The map shows **1 Hz positions, lightly smoothed**, not raw 50 Hz GNSS; the
  shaking loops in the trails are close to, but not exactly, the true ground
  motion (PPP positioning noise is several millimetres to centimetres).
- Tōhoku's data are a third-party PPP reprocessing of GEONET; far-field noise
  is larger than in GSI's kinematic products, and some stations stop early.
- Noto covers all 1,313 GEONET stations, so most are far from the epicentre
  and display centimetre-scale motions; the view is zoomed to Hokuriku and the
  rest can be explored by zooming out.
- Kumamoto contains only the 31 stations within 60 km of the epicentre.
- Colour and arrow scaling are per event, so arrow lengths are not comparable
  between events (the legend gives each event's scale).
- No attempt is made to separate dynamic shaking from permanent displacement
  in the arrows; the arrow at any instant is simply the current offset from
  the pre-event position.
