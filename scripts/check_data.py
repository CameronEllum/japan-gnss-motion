"""Validate the committed web/data files (run locally or in CI).

Checks that every event in web/data/index.json has a metadata JSON and a
gzip-compressed Int16 displacement file whose decompressed length matches
nStations x nSamples x 3 components, and that station arrays are consistent.
"""

from __future__ import annotations

import gzip
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "web" / "data"


def main() -> int:
    errors: list[str] = []
    index = json.loads((DATA / "index.json").read_text(encoding="utf-8"))
    print(f"events in manifest: {', '.join(e['id'] for e in index)}")
    for item in index:
        eid = item["id"]
        meta_path = DATA / f"{eid}.json"
        gz_path = DATA / f"{eid}.bin.gz"
        if not meta_path.exists():
            errors.append(f"{eid}: missing {meta_path.name}")
            continue
        if not gz_path.exists():
            errors.append(f"{eid}: missing {gz_path.name}")
            continue
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        n = int(meta["nSamples"])
        stations = meta["stations"]
        s = len(stations)
        if s == 0 or n <= 0:
            errors.append(f"{eid}: empty stations or samples")
            continue
        raw = gzip.decompress(gz_path.read_bytes())
        expected = s * n * 3 * 2
        if len(raw) != expected:
            errors.append(
                f"{eid}: {len(raw)} decompressed bytes, expected {expected}"
            )
            continue
        # spot-check coordinates and metadata ranges
        for k in ("originIndex", "focusStart", "focusEnd"):
            v = float(meta[k])
            if not 0 <= v <= n - 1 + 1e-6:
                errors.append(f"{eid}: {k}={v} outside [0, {n - 1}]")
        if not (-90 <= min(st["lat"] for st in stations) <= 90):
            errors.append(f"{eid}: invalid latitudes")
        print(
            f"{eid}: {s} stations x {n} samples, {len(raw) / 1e6:.2f} MB raw, "
            f"{gz_path.stat().st_size / 1e6:.2f} MB gz, OK"
        )
    if errors:
        print("\n".join(f"ERROR: {e}" for e in errors), file=sys.stderr)
        return 1
    print("data integrity OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
