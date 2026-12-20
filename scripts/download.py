"""Download and unpack the three 1 Hz GNSS datasets used by the web map.

Usage:
    uv run python scripts/download.py            # all events
    uv run python scripts/download.py noto       # just one

Everything is cached under data/raw/. Re-running is cheap: sources whose
extracted folder already exists are skipped. Archives are deleted after a
successful extraction (pass --keep-archives to keep them).

Sources (see data/events.json and README.md for citations):
  * tohoku    PANGAEA dataset 914110 (CC BY 4.0), ~129 MB ZIP
  * noto      GSI research open data 2025-017 (PRIDE-PPPAR 1 Hz), ~43 MB tar.gz
  * kumamoto  GSI one-second analysis for the 2026 Kumamoto earthquake, ~0.4 MB
"""

from __future__ import annotations

import argparse
import ssl
import sys
import tarfile
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"

SOURCES: dict[str, dict[str, str]] = {
    "tohoku": {
        "url": "https://doi.pangaea.de/10.1594/PANGAEA.914110?format=zip",
        "archive": (
            "data/raw/tohoku/"
            "GEONET_1-Hz_PPP_displacements_2011_Tohoku_earthquake.zip"
        ),
        "extract_to": "data/raw/tohoku/zip",
        "done": "data/raw/tohoku/zip/datasets",
        "kind": "zip",
    },
    "noto": {
        "url": "https://research-opendata.gsi.go.jp/tech_data/2025-017-C/data/Noto_1HzGNSS.tar.gz",
        "archive": "data/raw/noto/Noto_1HzGNSS.tar.gz",
        "extract_to": "data/raw/noto/x",
        "done": "data/raw/noto/x/pride_reformatted",
        "kind": "tar",
    },
    "kumamoto": {
        "url": "https://www.gsi.go.jp/common/000280146.zip",
        "archive": "data/raw/kumamoto/000280146.zip",
        "extract_to": "data/raw/kumamoto/zip",
        "done": "data/raw/kumamoto/zip/pos_1sec",
        "kind": "zip",
    },
}

USER_AGENT = (
    "Mozilla/5.0 (compatible; japan-in-motion/0.1; "
    "GNSS earthquake visualization; Python urllib)"
)


def ssl_context() -> ssl.SSLContext:
    """Default TLS context, but allow legacy renegotiation.

    gsi.go.jp still needs it, and OpenSSL 3 refuses by default
    (curl works because it enables it as well).
    """
    ctx = ssl.create_default_context()
    ctx.options |= getattr(ssl, "OP_LEGACY_SERVER_CONNECT", 0x4)
    return ctx


def fetch(url: str, dest: Path) -> None:
    """Stream url to dest with a small progress indicator."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    started = time.time()
    with (
        urllib.request.urlopen(
            req, timeout=120, context=ssl_context()
        ) as resp,
        open(tmp, "wb") as fh,
    ):
        total = int(resp.headers.get("Content-Length") or 0)
        got = 0
        next_report = 10 * 1024 * 1024
        while True:
            chunk = resp.read(1024 * 1024)
            if not chunk:
                break
            fh.write(chunk)
            got += len(chunk)
            if got >= next_report:
                mb = got / 1024 / 1024
                total_txt = f" / {total / 1024 / 1024:.0f} MB" if total else ""
                print(f"    {mb:6.1f}{total_txt}", flush=True)
                next_report += 10 * 1024 * 1024
    tmp.replace(dest)
    secs = max(0.001, time.time() - started)
    print(f"    downloaded {got / 1024 / 1024:.1f} MB in {secs:.1f} s")


def extract(archive: Path, target: Path, kind: str) -> None:
    target.mkdir(parents=True, exist_ok=True)
    if kind == "zip":
        with zipfile.ZipFile(archive) as zf:
            zf.extractall(target)
    elif kind == "tar":
        with tarfile.open(archive, "r:gz") as tf:
            tf.extractall(target, filter="data")
    else:  # pragma: no cover
        raise ValueError(f"unknown archive kind: {kind}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("ids", nargs="*", help="event ids (default: all)")
    ap.add_argument("--keep-archives", action="store_true")
    args = ap.parse_args()

    unknown = [i for i in args.ids if i not in SOURCES]
    if unknown:
        print(f"unknown event id(s): {', '.join(unknown)}")
        print(f"choose from: {', '.join(SOURCES)}")
        return 2
    todo = args.ids or list(SOURCES)

    for eid in todo:
        src = SOURCES[eid]
        done = ROOT / src["done"]
        archive = ROOT / src["archive"]
        target = ROOT / src["extract_to"]
        print(f"== {eid}")
        if done.exists():
            print(f"    already extracted: {done.relative_to(ROOT)}")
            continue
        if not archive.exists():
            print(f"    GET {src['url']}")
            fetch(src["url"], archive)
        else:
            print(f"    using cached archive {archive.relative_to(ROOT)}")
        print(f"    extracting to {target.relative_to(ROOT)} ...")
        extract(archive, target, src["kind"])
        if not args.keep_archives:
            archive.unlink(missing_ok=True)
        if not done.exists():
            print(f"    ERROR: {done.relative_to(ROOT)} not found afterwards")
            return 1
        print("    ok")

    print("\nAll raw data ready. Next: uv run python scripts/process.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
