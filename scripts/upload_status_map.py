import boto3
from pathlib import Path

s3 = boto3.client("s3", region_name="us-east-1")
root = Path("/tmp/gsa-status")
s3.put_object(
    Bucket="globalskiatlas.com",
    Key="status.html",
    Body=(root / "status.html").read_bytes(),
    ContentType="text/html",
    CacheControl="public, max-age=60",
)
s3.put_object(
    Bucket="globalskiatlas.com",
    Key="data/pipeline-regions.geojson",
    Body=(root / "pipeline-regions.geojson").read_bytes(),
    ContentType="application/geo+json",
    CacheControl="public, max-age=86400",
)
print("uploaded status map assets")
