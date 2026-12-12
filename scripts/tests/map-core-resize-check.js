/**
 * Assert createMapLibre uses OpenFreeMap and wires resize handlers.
 * Run: node scripts/tests/map-core-resize-check.js
 */
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '../map-core.js'), 'utf8');
const need = [
  'OPENFREEMAP_STYLES.liberty',
  'new sdk.NavigationControl()',
  "window.addEventListener('resize', onResize)",
  'visualViewport?.addEventListener',
  'map.resize()'
];
for (const fragment of need) {
  if (!src.includes(fragment)) {
    console.error('missing resize wiring:', fragment);
    process.exit(1);
  }
}
if (src.includes('MAP' + 'TILER_KEY') || src.includes('Map' + 'Style')) {
  console.error('map-core still uses a MapTiler setting');
  process.exit(1);
}
console.log('map-core resize wiring ok');
