"""Build data/osm-fix-queue.json from LocalAI pass verdicts."""
from __future__ import annotations

import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path

VERDICTS = Path(r"C:\Users\jwitc\Documents\GitHub\LocalAI\claude_overnight\pass_verdicts")
OUT = Path(__file__).resolve().parents[1] / "data" / "osm-fix-queue.json"

BUCKETS = {
    "osm_retag_need_winter_sports_area": "retag",
    "needs_manual_osm_check": "unchecked",
    "osm_unverified": "overpass_failed",
}


def norm(s: str) -> str:
    s = (s or "").lower()
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = s.replace("read :", "").replace("read:", "")
    s = re.sub(r"[^a-z0-9]+", " ", s)
    s = re.sub(
        r"\b(ski|resort|mountain|area|centre|center|international|the|of|and|xc|nordic)\b",
        " ",
        s,
    )
    return re.sub(r"\s+", " ", s).strip()


ALIASES = {
    "heavenly": "heavenly",
    "heavenly mountain": "heavenly",
    "andermatt sedrun disentis": "andermatt sedrun",
    "andermatt": "andermatt sedrun",
    "andermatt disentis": "andermatt sedrun",
    "nakiska ski": "nakiska",
    "mt shasta": "mt shasta ski park",
    "mt shasta ski park": "mt shasta ski park",
    "belleayre": "belleayre",
    "belleayre mountain": "belleayre",
    "stranda ski": "stranda",
    "stranda norway stranda ski": "stranda",
    "noresund norway norefjell ski": "norefjell",
    "norefjell ski": "norefjell",
    "bear valley ca bear valley mountain": "bear valley alpine",
    "bear valley mountain": "bear valley alpine",
    "alpe cimbra": "alpe cimbra",
    "alpe cimbra folgaria lavarone": "alpe cimbra",
    "folgaria": "alpe cimbra",
    "lavarone": "alpe cimbra",
    "kitzski kitzbuhel kirchberg jochberg resterhohe": "kitzbuehel",
    "kitzbuhel": "kitzbuehel",
    "les contamines": "les contamines",
    "domaine skiable des contamines": "les contamines",
    "megeve": "megeve",
    "valle nevado": "valle nevado",
    "valle nevado chile": "valle nevado",
    "sugarloaf": "sugarloaf",
    "sunday river": "sunday river",
    "mountain high": "mountain high",
    "nordic valley": "nordic valley",
    "espace": "espace dent blanche",
    "innsbruck region": "innsbruck region product",
    "niseko tokyu grand hirafu": "niseko hirafu",
    "niseko hanazono": "niseko hanazono",
    "niseko annupuri": "niseko annupuri",
    "niseko village": "niseko village",
    "northstar california": "northstar",
}


def key_of(name: str) -> str:
    n = norm(name)
    return ALIASES.get(n, n)


def classify(k: str, names: list[str], evs: list[str]) -> str:
    ev = " | ".join(evs).lower()
    name = " ".join(names).lower()
    if "innsbruck region" in k or "multi-resort product" in ev:
        return "pass_product_not_hill"
    xc_needles = (
        "nordic",
        " xc",
        "xc ",
        "touring",
        "heli",
        "cross country",
        "interpretive",
        "community trails",
        "loppet",
        "ski club",
        "outdoor center",
        "winter sports club",
        "fatbike",
    )
    blob = k + " " + name
    if any(w in blob for w in xc_needles) and "downhill" not in name:
        return "xc_club_heli_not_downhill_page"
    if "landuse=winter_sports" in ev or "landuse:winter_sports" in ev:
        return "pipeline_miss_osm_has_winter_sports"
    if re.search(r"relation[: /]?\s*\d{5,}", ev) and "winter_sports" in ev:
        return "pipeline_miss_osm_has_winter_sports"
    if "winter_sports in osm" in ev or "winter_sports exists" in ev:
        return "pipeline_miss_osm_has_winter_sports"
    if "leisure=sports_centre" in ev or "leisure=resort" in ev:
        return "osm_retag_need_winter_sports_area"
    if "piste:type" in ev:
        return "osm_retag_need_winter_sports_area"
    if "osm_pending" in ev or ("overpass" in ev and ("down" in ev or "unreach" in ev)):
        return "osm_unverified"
    return "needs_manual_osm_check"


def parse_osm(ev: str) -> dict | None:
    m = re.search(
        r"\b(relation|way|node)\s*[/:]?\s*(\d{5,})\b",
        ev,
        re.I,
    )
    if m:
        return {"type": m.group(1).lower(), "id": int(m.group(2))}
    m = re.search(r"\bR(\d{5,})\b", ev)
    if m:
        return {"type": "relation", "id": int(m.group(1))}
    return None


def parse_ll(ev: str) -> tuple[float, float] | None:
    m = re.search(r"~\s*(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)", ev)
    if not m:
        m = re.search(r"\((-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\)", ev)
    if not m:
        m = re.search(r"(-?\d{1,2}\.\d{2,})\s*,\s*(-?\d{1,3}\.\d{2,})", ev)
    if not m:
        return None
    lat, lon = float(m.group(1)), float(m.group(2))
    if abs(lat) > 90 or abs(lon) > 180:
        return None
    return lat, lon


def display_name(names: set[str]) -> str:
    cleaned = [re.sub(r"(?i)^read\s*:\s*", "", n).strip() for n in names]
    cleaned = [n for n in cleaned if n]
    return sorted(cleaned, key=len)[0]


def job_for(bucket: str) -> str:
    if bucket == "retag":
        return "Draw or retag a landuse=winter_sports area covering the pistes. Do not only keep leisure=sports_centre."
    if bucket == "unchecked":
        return "Open OSM. If a winter_sports area exists, note the id for pipeline ingest. If pistes exist without an area, add landuse=winter_sports. If nothing exists, this is a real OSM add."
    return "Overpass never returned JSON. Check OSM.org / iD at this place, then retag or add as needed."


def main() -> None:
    rows = []
    for p in sorted(VERDICTS.glob("pack_*.jsonl")):
        for line in p.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                j = json.loads(line)
            except json.JSONDecodeError:
                continue
            rows.append(j)

    hills: dict = defaultdict(lambda: {"names": set(), "passes": set(), "evs": []})
    for r in rows:
        if r.get("verdict") != "absent_from_atlas":
            continue
        k = key_of(r.get("listed_name") or "")
        hills[k]["names"].add(r.get("listed_name") or "")
        hills[k]["passes"].add(r.get("pass_key") or "")
        hills[k]["evs"].append(r.get("evidence") or "")

    items = []
    for k, d in hills.items():
        cat = classify(k, list(d["names"]), d["evs"])
        bucket = BUCKETS.get(cat)
        if not bucket:
            continue
        ev = " | ".join(d["evs"])
        osm = parse_osm(ev)
        ll = parse_ll(ev)
        name = display_name(d["names"])
        item = {
            "id": k.replace(" ", "-")[:80],
            "name": name,
            "bucket": bucket,
            "passes": sorted(p for p in d["passes"] if p),
            "job": job_for(bucket),
            "osm": osm,
            "lat": ll[0] if ll else None,
            "lon": ll[1] if ll else None,
            "search": name,
        }
        items.append(item)

    order = {"retag": 0, "unchecked": 1, "overpass_failed": 2}
    items.sort(key=lambda x: (order[x["bucket"]], x["name"].lower()))
    counts = {b: sum(1 for i in items if i["bucket"] == b) for b in order}
    payload = {
        "updated": "2026-12-11",
        "note": "Nightly OSM queue. Pipeline-miss hills (already tagged winter_sports) are omitted. Checkboxes save in this browser only.",
        "counts": counts,
        "items": items,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print("wrote", OUT, "n=", len(items), counts)


if __name__ == "__main__":
    main()
