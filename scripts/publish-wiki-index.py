#!/usr/bin/env python3
"""Scan atlas-WikiPages once and write the public wiki index JSON.

The live site reads /wiki-index.json from CloudFront. Rebuild this file after
wiki DynamoDB writes:

  python scripts/publish-wiki-index.py --upload
"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import sys
import time
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUT = ROOT / "wiki-index.json"
ALIASES_PATH = ROOT / "lambda" / "wiki-api" / "slug-aliases.json"
INDEX_FIELDS = (
    "pageId",
    "title",
    "englishName",
    "winterSportsId",
    "country",
    "state",
    "region",
    "resortType",
    "skiableTerrainAcres",
    "totalLifts",
    "downhillTrails",
    "book",
    "resortSizeCategory",
    "pageType",
)


def _json_value(value):
    if isinstance(value, Decimal):
        if value == value.to_integral_value():
            return int(value)
        return float(value)
    return value


def _url_slugs_by_page_id() -> dict[str, str]:
    try:
        aliases = json.loads(ALIASES_PATH.read_text(encoding="utf-8"))
    except OSError:
        aliases = {}
    return {str(page_id): str(url_slug) for url_slug, page_id in aliases.items()}


def scan_pages(table_name: str, region: str) -> list[dict]:
    import boto3

    table = boto3.resource("dynamodb", region_name=region).Table(table_name)
    slugs = _url_slugs_by_page_id()
    pages = []
    kwargs = {
        "ProjectionExpression": (
            "pageId, title, englishName, winterSportsId, country, #st, #rg, "
            "resortType, skiableTerrainAcres, totalLifts, downhillTrails, book, "
            "resortSizeCategory, pageType, #h"
        ),
        "ExpressionAttributeNames": {"#st": "state", "#rg": "region", "#h": "hidden"},
        "FilterExpression": "attribute_not_exists(#h) OR #h <> :true",
        "ExpressionAttributeValues": {":true": True},
    }
    while True:
        res = table.scan(**kwargs)
        for item in res.get("Items") or []:
            if item.get("hidden") is True:
                continue
            page = {field: _json_value(item.get(field)) for field in INDEX_FIELDS}
            page_id = str(page.get("pageId") or "")
            page["urlSlug"] = slugs.get(page_id, page_id)
            pages.append(page)
        last = res.get("LastEvaluatedKey")
        if not last:
            break
        kwargs["ExclusiveStartKey"] = last
    pages.sort(key=lambda page: str(page.get("title") or ""))
    return pages


def write_index(path: Path, pages: list[dict]) -> bytes:
    body = json.dumps({"pages": pages}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    path.write_bytes(body)
    return body


def upload_index(body: bytes, bucket: str, key: str, region: str, dist_id: str) -> None:
    import boto3

    gz = gzip.compress(body, compresslevel=9)
    boto3.client("s3", region_name=region).put_object(
        Bucket=bucket,
        Key=key,
        Body=gz,
        ContentType="application/json; charset=utf-8",
        ContentEncoding="gzip",
        CacheControl="public, max-age=86400",
    )
    print(f"uploaded s3://{bucket}/{key} {len(body)} -> {len(gz)} gzip", flush=True)
    if dist_id:
        boto3.client("cloudfront", region_name=region).create_invalidation(
            DistributionId=dist_id,
            InvalidationBatch={
                "Paths": {"Quantity": 1, "Items": [f"/{key}"]},
                "CallerReference": f"wiki-index-{int(time.time())}",
            },
        )
        print(f"invalidated /{key} on {dist_id}", flush=True)


def main() -> int:
    parser = argparse.ArgumentParser(description="Publish the static wiki index JSON")
    parser.add_argument("--out", default=str(DEFAULT_OUT))
    parser.add_argument("--upload", action="store_true")
    parser.add_argument("--bucket", default=os.environ.get("SITE_BUCKET", "globalskiatlas.com"))
    parser.add_argument("--key", default="wiki-index.json")
    parser.add_argument("--table", default=os.environ.get("WIKI_TABLE", "atlas-WikiPages"))
    parser.add_argument("--region", default=os.environ.get("AWS_DEFAULT_REGION", "us-east-1"))
    parser.add_argument(
        "--distribution",
        default=os.environ.get("CLOUDFRONT_DISTRIBUTION_ID", "E3BDMTLYF8G4VB"),
    )
    args = parser.parse_args()
    pages = scan_pages(args.table, args.region)
    out = Path(args.out)
    body = write_index(out, pages)
    print(f"wrote {out} pages={len(pages)} bytes={len(body)}", flush=True)
    if args.upload:
        upload_index(body, args.bucket, args.key, args.region, args.distribution)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
