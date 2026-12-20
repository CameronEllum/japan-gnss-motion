"""Turn raw 1 Hz GNSS data into compact web-ready displacement series.

For every event in data/events.json this script:
  1. reads the raw station files (three different source formats),
  2. builds a regular 1-second grid (missing epochs -> NaN),
  3. expresses each station's position as local East/North/Up displacement
     relative to its median pre-event position,
  4. applies a light 5-second moving average to suppress positioning noise,
  5. writes web/data/<event>.json (metadata + stations) and
     web/data/<event>.bin + <event>.bin.gz (Int16 little-endian, station-major
     [E,N,U] in units of 0.1 cm; -32768 = missing). The committed web app loads
     the .bin.gz via the browser's DecompressionStream; the .bin copy is kept
     locally as a fallback and is git-ignored.
"""

from __future__ import annotations

import argparse
import gzip
import json
import warnings
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "web" / "data"
NAN = np.int16(-32768)
SCALE = 10.0  # stored integer units per cm (0.1 cm = 1 mm resolution)
SMOOTH_SECONDS = 5


# --------------------------------------------------------------------------
# geodetic helpers
# --------------------------------------------------------------------------
def geodetic_from_ecef(xyz: np.ndarray) -> tuple[float, float, float]:
    """ECEF (m) -> geodetic latitude (deg), longitude (deg), height (m)."""
    x, y, z = (float(v) for v in xyz)
    a = 6378137.0
    f = 1 / 298.257223563
    e2 = f * (2 - f)
    lon = np.arctan2(y, x)
    p = np.hypot(x, y)
    lat = np.arctan2(z, p * (1 - e2))
    h = 0.0
    for _ in range(8):
        n = a / np.sqrt(1 - e2 * np.sin(lat) ** 2)
        h = p / np.cos(lat) - n
        lat = np.arctan2(z, p * (1 - e2 * n / (n + h)))
    return float(np.degrees(lat)), float(np.degrees(lon)), float(h)


def ecef_to_enu(
    dxyz: np.ndarray, lat_deg: float, lon_deg: float
) -> np.ndarray:
    """Rotate ECEF difference vectors (.., 3) into local East/North/Up."""
    lat, lon = np.radians(lat_deg), np.radians(lon_deg)
    sl, cl, so, co = np.sin(lat), np.cos(lat), np.sin(lon), np.cos(lon)
    dx, dy, dz = dxyz[..., 0], dxyz[..., 1], dxyz[..., 2]
    e = -so * dx + co * dy
    n = -sl * co * dx - sl * so * dy + cl * dz
    u = cl * co * dx + cl * so * dy + sl * dz
    return np.stack([e, n, u], axis=-1)


def utc_ms(iso: str) -> int:
    dt = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(
        timezone.utc
    )
    return int(round(dt.timestamp() * 1000))


# --------------------------------------------------------------------------
# signal helpers
# --------------------------------------------------------------------------
def remove_baseline_and_smooth(
    enu: np.ndarray, origin_index: float, k: int = SMOOTH_SECONDS
) -> np.ndarray:
    """ENU (T, 3) in cm -> baseline removed, NaN-aware smoothed."""
    pre = np.arange(enu.shape[0]) < (int(np.floor(origin_index)) - 4)
    base = np.nanmedian(enu[pre], axis=0)
    out = enu - base

    valid = np.isfinite(out)
    x = np.where(valid, out, 0.0)
    kernel = np.ones(k)
    s = np.apply_along_axis(
        lambda v: np.convolve(v, kernel, mode="same"), 0, x
    )
    c = np.apply_along_axis(
        lambda v: np.convolve(v.astype(float), kernel, mode="same"),
        0,
        valid.astype(float),
    )
    with np.errstate(invalid="ignore", divide="ignore"):
        out = s / c
    out[c == 0] = np.nan
    # Do not let the moving average leak past the ends of a record: without
    # this, the two NaNs after a record stops would become averaged values.
    for j in range(out.shape[1]):
        idx = np.flatnonzero(valid[:, j])
        if idx.size == 0:
            out[:, j] = np.nan
        else:
            out[: idx[0], j] = np.nan
            out[idx[-1] + 1 :, j] = np.nan
    return out


def quantize(series: np.ndarray) -> np.ndarray:
    """(T, 3) cm -> Int16 (T, 3) in 0.1 cm units, NaN -> NAN."""
    q = np.full(series.shape, NAN, dtype=np.int16)
    finite = np.isfinite(series)
    scaled = np.rint(series[finite] * SCALE)
    if scaled.size and (scaled.min() < -32767 or scaled.max() > 32767):
        print("  WARNING: values clipped to Int16 range")
    q[finite] = np.clip(scaled, -32767, 32767).astype(np.int16)
    return q


# --------------------------------------------------------------------------
# event parsers: each returns (stations, stack)
#   stations: list of dicts {id, lat, lon, name?}
#   stack:    float array (n_stations, n_samples, 3) in cm, ENU, final
# --------------------------------------------------------------------------
def load_tohoku(ev: dict) -> tuple[list[dict], np.ndarray]:
    folder = RAW / "tohoku" / "zip" / "datasets"
    files = sorted(folder.glob("GNET*_PPP_displacements.tab"))
    if not files:
        raise FileNotFoundError(f"No Tohoku files in {folder}")

    t0 = np.datetime64(ev["rawStartLocal"])
    n = ev["nSamples"]
    stations, series = [], []

    for path in files:
        with open(path, encoding="utf-8", errors="replace") as fh:
            lines = fh.read().splitlines()
        hdr = next(
            i for i, ln in enumerate(lines) if ln.startswith("Date/Time")
        )
        cols = lines[hdr].split("\t")
        ie, inn, iu = (
            cols.index("East [cm]"),
            cols.index("North [cm]"),
            cols.index("Up [cm]"),
        )
        ilat, ilon = cols.index("Latitude"), cols.index("Longitude")

        rows = [ln.split("\t") for ln in lines[hdr + 1 :] if ln.strip()]
        if not rows:
            continue
        times = np.array([r[0][:19] for r in rows], dtype="datetime64[s]")
        idx = ((times - t0) / np.timedelta64(1, "s")).astype(int)
        vals = np.array(
            [[float(r[ie]), float(r[inn]), float(r[iu])] for r in rows]
        )
        keep = (idx >= 0) & (idx < n)
        grid = np.full((n, 3), np.nan)
        grid[idx[keep]] = vals[keep]

        stations.append(
            {
                "id": path.name[4:8],
                "lat": round(float(rows[0][ilat]), 6),
                "lon": round(float(rows[0][ilon]), 6),
            }
        )
        series.append(grid)

    return stations, np.stack(series)


def load_noto(ev: dict) -> tuple[list[dict], np.ndarray]:
    folder = RAW / "noto" / "x" / "pride_reformatted"
    files = sorted(folder.glob("kin_*"))
    if not files:
        raise FileNotFoundError(f"No Noto files in {folder}")

    t0 = np.datetime64(ev["rawStartLocal"])
    n = ev["nSamples"]
    stations, series = [], []

    for path in files:
        with open(path, encoding="utf-8", errors="replace") as fh:
            lines = fh.read().splitlines()
        stamps = np.array(
            [ln[:19].replace("/", "-") for ln in lines if ln.strip()],
            dtype="datetime64[s]",
        )
        idx = ((stamps - t0) / np.timedelta64(1, "s")).astype(int)
        vals = np.loadtxt(path, usecols=(2, 3, 4), ndmin=2)
        keep = (idx >= 0) & (idx < n)
        grid = np.full((n, 3), np.nan)
        grid[idx[keep]] = vals[keep]

        mean = np.nanmean(grid, axis=0)
        lat, lon, _ = geodetic_from_ecef(mean)
        enu = ecef_to_enu(grid - mean, lat, lon) * 100.0  # m -> cm
        stations.append(
            {
                "id": path.name.rsplit("_", 1)[-1],
                "lat": round(lat, 6),
                "lon": round(lon, 6),
            }
        )
        series.append(enu)

    return stations, np.stack(series)


def load_kumamoto(ev: dict) -> tuple[list[dict], np.ndarray]:
    folder = RAW / "kumamoto" / "zip" / "pos_1sec"
    files = sorted(folder.glob("[0-9]*.csv"))
    if not files:
        raise FileNotFoundError(f"No Kumamoto files in {folder}")

    meta = {}
    for ln in (
        (folder / "station_metadata.csv")
        .read_text(encoding="utf-8")
        .splitlines()
    ):
        p = ln.lstrip("#").strip().split(",")
        if not p[0] or p[0] == "station_id_6" or not p[0].strip().isdigit():
            continue
        meta[p[1]] = {
            "name": p[2].strip(),
            "lat": float(p[5]),
            "lon": float(p[6]),
        }

    t0 = np.datetime64(ev["rawStartLocal"])
    n = ev["nSamples"]
    stations, series = [], []

    for path in files:
        code = path.name[:4]
        arr = np.genfromtxt(
            path, delimiter=",", names=True, dtype=None, encoding="utf-8"
        )
        arr = np.atleast_1d(arr)
        names = arr.dtype.names
        cols = {
            nm.upper().replace("(", "").replace(")", "").replace("-", ""): nm
            for nm in names
        }
        ix, iy, iz = cols["XECEFM"], cols["YECEFM"], cols["ZECEFM"]
        iq, it = cols["Q"], cols["GPST"]
        times = np.array([str(v)[:19] for v in arr[it]], dtype="datetime64[s]")
        idx = ((times - t0) / np.timedelta64(1, "s")).astype(int)
        xyz = np.column_stack([arr[ix], arr[iy], arr[iz]]).astype(float)
        xyz[arr[iq] != 1] = np.nan  # Fix (Q=1) only; Float epochs jump

        grid = np.full((n, 3), np.nan)
        keep = (idx >= 0) & (idx < n)
        grid[idx[keep]] = xyz[keep]

        m = meta.get(code, {})
        mean = np.nanmean(grid, axis=0)
        if "lat" in m:
            lat, lon = m["lat"], m["lon"]
        else:
            lat, lon, _ = geodetic_from_ecef(mean)
        enu = ecef_to_enu(grid - mean, lat, lon) * 100.0  # m -> cm
        st = {"id": code, "lat": round(lat, 6), "lon": round(lon, 6)}
        if m.get("name"):
            st["name"] = m["name"]
        stations.append(st)
        series.append(enu)

    return stations, np.stack(series)


LOADERS = {"tohoku": load_tohoku, "noto": load_noto, "kumamoto": load_kumamoto}


# --------------------------------------------------------------------------
# main
# --------------------------------------------------------------------------
def process_event(ev: dict) -> None:
    eid = ev["id"]
    print(f"\n=== {eid} ===")
    stations, series = LOADERS[eid](ev)
    exclude = set(ev.get("exclude", []))
    if exclude:
        keep = [i for i, s in enumerate(stations) if s["id"] not in exclude]
        excluded = sorted(exclude)
        print(f"excluding {len(stations) - len(keep)} station(s): {excluded}")
        stations = [stations[i] for i in keep]
        series = series[keep]
    n = ev["nSamples"]
    origin_index = (
        utc_ms(ev["originUtc"]) - utc_ms(ev["gridStartUtc"])
    ) / 1000.0
    print(
        f"stations: {len(stations)}  samples: {n}  "
        f"origin index: {origin_index:.3f}"
    )

    final = np.empty_like(series)
    for s in range(series.shape[0]):
        final[s] = remove_baseline_and_smooth(series[s], origin_index)
    del series

    # ---- statistics & map bounds (from stations that moved meaningfully)
    peak_h = np.nanmax(np.hypot(final[..., 0], final[..., 1]), axis=1)
    max_h = float(np.nanmax(peak_h))
    max_u = float(np.nanmax(np.abs(final[..., 2])))
    print(f"max horizontal: {max_h:.1f} cm  max |U|: {max_u:.1f} cm")
    print(
        "percentiles peak_h [50,90,99,100]:",
        np.round(np.nanpercentile(peak_h, [50, 90, 99, 100]), 2),
    )

    # static (final) displacement per station; falls back to the peak when
    # a station's recording ends before the end of the window
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        fin_enu = np.nanmean(final[:, -30:, :], axis=1)
    fin_h = np.hypot(fin_enu[:, 0], fin_enu[:, 1])
    fin_h = np.where(np.isfinite(fin_h), fin_h, peak_h)

    # view bounds: stations with noticeable permanent motion
    thr = max(3.0, 0.05 * float(np.nanmax(fin_h)))
    sel = fin_h >= thr
    lats = np.array([s["lat"] for s in stations])
    lons = np.array([s["lon"] for s in stations])
    south, north = float(lats[sel].min()) - 0.5, float(lats[sel].max()) + 0.5
    west, east = float(lons[sel].min()) - 0.5, float(lons[sel].max()) + 0.5
    epi = ev["epicenter"]
    south, north = min(south, epi["lat"] - 0.25), max(north, epi["lat"] + 0.25)
    west, east = min(west, epi["lon"] - 0.25), max(east, epi["lon"] + 0.25)
    if ev.get("view"):
        (south, west), (north, east) = ev["view"]
    print(
        f"view bounds: SW({south:.2f},{west:.2f}) NE({north:.2f},{east:.2f})  "
        f"({int(sel.sum())} stations with final horiz >= {thr:.1f} cm)"
    )

    # vertical colour scale: 98th percentile of per-station peak |U|, but
    # never below 30 % of the maximum so colour contrast survives when only
    # a handful of stations move a lot (e.g. Noto)
    peak_u = np.nanmax(np.abs(final[..., 2]), axis=1)
    vert_scale = float(max(np.nanpercentile(peak_u, 98), 0.30 * max_u))
    max_up = float(np.nanmax(final[..., 2]))
    max_down = float(np.nanmin(final[..., 2]))
    print(
        f"vertical: max |U| {max_u:.1f} cm "
        f"(up {max_up:.1f}, down {max_down:.1f}), "
        f"colour scale +/-{vert_scale:.1f} cm"
    )

    # ---- quantize and write binary (station-major [E,N,U])
    stack = np.empty((len(stations), n, 3), dtype=np.int16)
    for s in range(len(stations)):
        stack[s] = quantize(final[s])
    OUT.mkdir(parents=True, exist_ok=True)
    payload = stack.astype("<i2").tobytes()
    bin_path = OUT / f"{eid}.bin"
    bin_path.write_bytes(payload)
    gz_path = OUT / f"{eid}.bin.gz"
    # mtime=0 keeps the archive byte-identical between runs
    gz_path.write_bytes(gzip.compress(payload, compresslevel=6, mtime=0))
    print(
        f"wrote {bin_path.relative_to(ROOT)} ({len(payload) / 1e6:.2f} MB) "
        f"+ .gz ({gz_path.stat().st_size / 1e6:.2f} MB)"
    )

    # ---- metadata JSON
    origin_ms = utc_ms(ev["originUtc"])
    grid_ms = utc_ms(ev["gridStartUtc"])
    focus = [origin_index + ev["focus"][0], origin_index + ev["focus"][1]]
    focus = [
        max(0.0, min(n - 1.0, focus[0])),
        max(0.0, min(n - 1.0, focus[1])),
    ]
    meta = {
        "id": eid,
        "name": ev["name"],
        "title": ev["title"],
        "mag": ev["mag"],
        "place": ev["place"],
        "originMs": origin_ms,
        "gridStartMs": grid_ms,
        "stepMs": 1000,
        "nSamples": n,
        "originIndex": round(origin_index, 3),
        "focusStart": round(focus[0], 3),
        "focusEnd": round(focus[1], 3),
        "defaultSpeed": ev["defaultSpeed"],
        "defaultLoop": bool(ev.get("defaultLoop", False)),
        "epicenter": ev["epicenter"],
        "usgsUrl": ev["usgsUrl"],
        "source": ev["source"],
        "unit": "cm",
        "valueScale": round(1 / SCALE, 3),
        "bin": f"{eid}.bin",
        "maxHoriz": round(max_h, 2),
        "maxVert": round(max_u, 2),
        "maxUp": round(max_up, 2),
        "maxDown": round(max_down, 2),
        "vertScale": round(vert_scale, 2),
        "bounds": [
            [round(south, 4), round(west, 4)],
            [round(north, 4), round(east, 4)],
        ],
        "stations": stations,
    }
    json_path = OUT / f"{eid}.json"
    json_path.write_text(
        json.dumps(meta, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    size_kb = json_path.stat().st_size / 1e3
    print(
        f"wrote {json_path.relative_to(ROOT)}  "
        f"({size_kb:.0f} kB, {len(stations)} stations)"
    )

    # quick sanity numbers for the top station(s)
    order = np.argsort(-peak_h)[:3]
    for s in order:
        st = stations[s]
        fin = fin_enu[s]
        u_lo = np.nanmin(final[s, :, 2])
        u_hi = np.nanmax(final[s, :, 2])
        print(
            f"  top {st['id']}: peak_h={peak_h[s]:.1f} cm  final E/N/U = "
            f"{fin[0]:.1f} / {fin[1]:.1f} / {fin[2]:.1f} cm  "
            f"U range [{u_lo:.1f}, {u_hi:.1f}]"
        )


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", nargs="*", help="process only these event ids")
    args = ap.parse_args()
    events = json.loads(
        (ROOT / "data" / "events.json").read_text(encoding="utf-8")
    )
    for ev in events:
        if args.only and ev["id"] not in args.only:
            continue
        process_event(ev)
    # manifest for the web app
    manifest = [
        {
            "id": ev["id"],
            "name": ev["name"],
            "title": ev["title"],
            "mag": ev["mag"],
        }
        for ev in events
        if not args.only or ev["id"] in args.only
    ]
    if manifest:
        (OUT / "index.json").write_text(
            json.dumps(manifest, ensure_ascii=False), encoding="utf-8"
        )


if __name__ == "__main__":
    main()
