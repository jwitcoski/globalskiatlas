import boto3
from pathlib import Path
p = Path("/tmp/status.html")
boto3.client("s3", region_name="us-east-1").put_object(
    Bucket="globalskiatlas.com",
    Key="status.html",
    Body=p.read_bytes(),
    ContentType="text/html",
    CacheControl="public, max-age=60",
)
print("uploaded status.html")
