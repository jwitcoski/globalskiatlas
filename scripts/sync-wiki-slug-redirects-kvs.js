#!/usr/bin/env node
/**
 * Create/update CloudFront KeyValueStore gsa-wiki-slug-redirects from wiki/slug-redirects.json
 * and associate it with the redirect-to-canonical CloudFront Function.
 *
 * Usage: node scripts/sync-wiki-slug-redirects-kvs.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
// CloudFront KeyValueStore data-plane signing requires SigV4a.
require('@aws-sdk/signature-v4a');
const {
  CloudFrontClient,
  CreateKeyValueStoreCommand,
  DescribeKeyValueStoreCommand,
  ListKeyValueStoresCommand,
  DescribeFunctionCommand,
  UpdateFunctionCommand,
  PublishFunctionCommand,
} = require('@aws-sdk/client-cloudfront');
const {
  CloudFrontKeyValueStoreClient,
  DescribeKeyValueStoreCommand: DescribeKvsDataCommand,
  UpdateKeysCommand,
} = require('@aws-sdk/client-cloudfront-keyvaluestore');

const ROOT = path.resolve(__dirname, '..');
const REDIRECTS_PATH = path.join(ROOT, 'wiki', 'slug-redirects.json');
const FUNCTION_NAME = 'redirect-to-canonical';
const KVS_NAME = 'gsa-wiki-slug-redirects';
const FUNCTION_CODE_PATH = path.join(ROOT, 'cloudfront-functions', 'redirect-to-canonical.js');

const cf = new CloudFrontClient({ region: 'us-east-1' });

async function findKvsArn() {
  let marker;
  do {
    const res = await cf.send(new ListKeyValueStoresCommand({ Marker: marker }));
    const items = (res.KeyValueStoreList && res.KeyValueStoreList.Items) || [];
    const hit = items.find((x) => x.Name === KVS_NAME);
    if (hit) return hit.ARN;
    marker = res.KeyValueStoreList && res.KeyValueStoreList.NextMarker;
  } while (marker);
  return null;
}

async function ensureKvs() {
  let arn = await findKvsArn();
  if (arn) {
    console.log('Using existing KVS', arn);
    return arn;
  }
  console.log('Creating KVS', KVS_NAME);
  const created = await cf.send(new CreateKeyValueStoreCommand({
    Name: KVS_NAME,
    Comment: 'Old wiki/r pageId slug → transliterated public slug',
  }));
  arn = created.KeyValueStore && created.KeyValueStore.ARN;
  if (!arn) throw new Error('CreateKeyValueStore returned no ARN');
  // Wait until ready
  for (let i = 0; i < 30; i++) {
    const d = await cf.send(new DescribeKeyValueStoreCommand({ Name: KVS_NAME }));
    const status = d.KeyValueStore && d.KeyValueStore.Status;
    console.log('KVS status', status);
    if (status === 'READY') return d.KeyValueStore.ARN;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return arn;
}

async function putRedirects(kvsArn, redirects) {
  const kvs = new CloudFrontKeyValueStoreClient({
    region: 'us-east-1',
  });
  // Endpoint must be the KVS data plane URL from describe
  const desc = await kvs.send(new DescribeKvsDataCommand({ KvsARN: kvsArn }));
  const etag = desc.ETag;
  const status = desc.Status;
  console.log('KVS data plane status', status, 'etag', etag);

  const puts = Object.entries(redirects).map(([from, to]) => ({
    Key: from,
    Value: to,
  }));
  const BATCH = 50;
  let currentEtag = etag;
  for (let i = 0; i < puts.length; i += BATCH) {
    const batch = puts.slice(i, i + BATCH);
    const res = await kvs.send(new UpdateKeysCommand({
      KvsARN: kvsArn,
      IfMatch: currentEtag,
      Puts: batch,
    }));
    currentEtag = res.ETag;
    console.log('Put', Math.min(i + batch.length, puts.length), '/', puts.length);
  }
}

async function associateAndPublish(kvsArn) {
  const code = fs.readFileSync(FUNCTION_CODE_PATH);
  const described = await cf.send(new DescribeFunctionCommand({ Name: FUNCTION_NAME, Stage: 'DEVELOPMENT' }));
  const etag = described.ETag;
  const cfg = described.FunctionSummary && described.FunctionSummary.FunctionConfig;
  const updated = await cf.send(new UpdateFunctionCommand({
    Name: FUNCTION_NAME,
    IfMatch: etag,
    FunctionConfig: {
      Comment: (cfg && cfg.Comment) || 'Canonical redirects for SEO',
      Runtime: 'cloudfront-js-2.0',
      KeyValueStoreAssociations: {
        Quantity: 1,
        Items: [{ KeyValueStoreARN: kvsArn }],
      },
    },
    FunctionCode: code,
  }));
  const newEtag = updated.ETag;
  await cf.send(new PublishFunctionCommand({ Name: FUNCTION_NAME, IfMatch: newEtag }));
  console.log('Published', FUNCTION_NAME, 'with KVS', kvsArn);
}

async function main() {
  if (!fs.existsSync(REDIRECTS_PATH)) {
    throw new Error('Missing ' + REDIRECTS_PATH + ' — run generate-wiki-pages.js --all first');
  }
  const payload = JSON.parse(fs.readFileSync(REDIRECTS_PATH, 'utf8'));
  const redirects = payload.redirects || {};
  console.log('Redirects to sync:', Object.keys(redirects).length);
  const arn = await ensureKvs();
  await putRedirects(arn, redirects);
  await associateAndPublish(arn);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
