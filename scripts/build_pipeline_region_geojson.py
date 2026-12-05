#!/usr/bin/env python3
"""Download Geofabrik .poly outlines and write data/pipeline-regions.geojson."""
from __future__ import annotations

import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SWEEP = ROOT / "data" / "pipeline-sweep-regions.json"
OUT = ROOT / "data" / "pipeline-regions.geojson"
UA = {"User-Agent": "globalskiatlas-status-polys/1.0"}


def parse_poly(text: str) -> list[list[list[list[float]]]]:
    rings: list[list[list[float]]] = []
    ring: list[list[float]] = []
    for line in text.splitlines():
        s = line.strip()
        if not s or s == "END":
            if ring:
                if ring[0] != ring[-1]:
                    ring.append(ring[0])
                if len(ring) >= 4:
                    rings.append(ring)
                ring = []
            continue
        parts = s.split()
        if len(parts) >= 2:
            try:
                lon, lat = float(parts[0]), float(parts[1])
            except ValueError:
                continue
            ring.append([lon, lat])
    if not rings:
        return []
    return [rings]


def simplify(ring: list[list[float]], max_pts: int = 400) -> list[list[float]]:
    if len(ring) <= max_pts:
        return ring
    step = max(1, len(ring) // max_pts)
    out = ring[::step]
    if out[0] != out[-1]:
        out.append(out[0])
    return out


def centroid(rings: list[list[list[float]]]) -> list[float] | None:
    if not rings:
        return None
    pts = rings[0]
    if len(pts) < 2:
        return None
    xs = [p[0] for p in pts[:-1]]
    ys = [p[1] for p in pts[:-1]]
    return [sum(xs) / len(xs), sum(ys) / len(ys)]


def fetch_poly(region: str) -> str | None:
    url = "https://download.geofabrik.de/%s.poly" % region
    req = urllib.request.Request(url, headers=UA)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return resp.read().decode("utf-8", "replace")
    except Exception as exc:
        print("skip", region, exc)
        return None


def feature_for(region: str, raw: str) -> dict | None:
    polys = parse_poly(raw)
    if not polys:
        print("empty", region)
        return None
    rings = [simplify(r) for r in polys[0]]
    geom = {"type": "Polygon", "coordinates": [rings[0]]} if len(rings) == 1 else {
        "type": "MultiPolygon",
        "coordinates": [[r] for r in rings],
    }
    c = centroid(rings)
    print("ok", region, "pts", sum(len(r) for r in rings))
    return {
        "type": "Feature",
        "properties": {"slug": region, "label": region, "cx": c[0] if c else None, "cy": c[1] if c else None},
        "geometry": geom,
    }


def poly_sources(region: str) -> list[str]:
    """Geofabrik paths to try. Russia districts live under /russia, not /europe/russia."""
    sources = [region]
    if region.startswith("europe/russia/"):
        sources.append(region[len("europe/"):])
    return sources


def main() -> int:
    regions = json.loads(SWEEP.read_text(encoding="utf-8")).get("regions") or []
    features: dict[str, dict] = {}
    if OUT.is_file():
        for feat in json.loads(OUT.read_text(encoding="utf-8")).get("features") or []:
            slug = (feat.get("properties") or {}).get("slug")
            if slug:
                features[slug] = feat
    for region in regions:
        if region in features:
            continue
        raw = None
        for source in poly_sources(region):
            raw = fetch_poly(source)
            if raw:
                break
        feat = feature_for(region, raw) if raw else None
        if feat:
            features[region] = feat
            continue
        parts = region.split("/")
        if len(parts) < 3:
            continue
        parent = "/".join(parts[:2])
        if parent in features:
            continue
        raw = fetch_poly(parent)
        parent_feat = feature_for(parent, raw) if raw else None
        if parent_feat:
            features[parent] = parent_feat
    ordered = list(features.values())
    OUT.write_text(json.dumps({"type": "FeatureCollection", "features": ordered}, separators=(",", ":")), encoding="utf-8")
    print("wrote", OUT, "features", len(ordered), "bytes", OUT.stat().st_size)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
