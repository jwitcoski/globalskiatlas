import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const driveTime = await readFile(new URL('../drive-time-map-ml.js', import.meta.url), 'utf8');
const mapCore = await readFile(new URL('../map-core.js', import.meta.url), 'utf8');

assert.match(driveTime, /text-font': \['Noto Sans Bold'\]/);
assert.doesNotMatch(driveTime, /Open Sans Bold/);
assert.ok(
  driveTime.indexOf('paintRings(lngLat[0], lngLat[1], fallbackRadiusByHour);') <
  driveTime.indexOf('fitToData(lngLat, null, fallbackRadiusByHour[MAX_HOURS]);') &&
  driveTime.indexOf('fitToData(lngLat, null, fallbackRadiusByHour[MAX_HOURS]);') <
  driveTime.indexOf('await loadMatrix(lngLat, allNear.slice(0, MATRIX_LIMIT), profile);')
);
assert.ok(
  driveTime.indexOf('paintIsochrones(zoneFc);') <
  driveTime.indexOf('zoneFc = await smoothZonePolygons(zoneFc);', driveTime.indexOf('paintIsochrones(zoneFc);'))
);
assert.match(mapCore, /styleimagemissing/);
assert.match(mapCore, /us-interstate_\\d\+/);

console.log('drive-time render check passed');
