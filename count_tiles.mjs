import { chromium } from 'playwright';
const base = 'http://127.0.0.1:8765';
function summarize(reqs, label){
  const mt = reqs.filter(u=>u.includes('api.maptiler.com')||u.includes('cdn.maptiler.com'));
  const tiles = mt.filter(u=>/\/tiles\/|361|winter-v4\/|terrain-rgb|contours|landform|outdoor/.test(u) && !u.includes('tiles.json') && !u.includes('style.json') && !u.includes('fonts') && !u.includes('sprites'));
  // classify by source segment
  const bySrc={}, byZoom={};
  for(const u of tiles){
    const m=u.match(/maptiler\.com\/tiles\/([^/]+)\/(\d+)\//) || u.match(/maptiler\.com\/maps\/([^/]+)\/(\d+)\//);
    const src=m?m[1]:'other'; const z=m?m[2]:'?';
    bySrc[src]=(bySrc[src]||0)+1; byZoom[src+':z'+z]=(byZoom[src+':z'+z]||0)+1;
  }
  console.log(`\n== ${label} ==`);
  console.log('maptiler total requests:', mt.length);
  console.log('tile-ish requests:', tiles.length);
  console.log('by source:', bySrc);
  console.log('by source:zoom:', byZoom);
  const meta = mt.filter(u=>!tiles.includes(u));
  console.log('non-tile maptiler (style/tiles.json/fonts/sprite):', meta.length);
  for(const u of [...new Set(meta)]) console.log('  meta:', u.slice(0,160));
  return {total:mt.length, tiles:tiles.length, bySrc, byZoom};
}
const browser = await chromium.launch({args:['--use-gl=swiftshader','--enable-unsafe-swiftshader']});
const ctx = await browser.newContext({viewport:{width:1280,height:800}});
const page = await ctx.newPage();
let reqs=[];
page.on('request', r=>{ reqs.push(r.url()); });
page.on('pageerror', e=>console.log('PAGEERROR', String(e).slice(0,300)));
page.on('console', m=>{ if(m.type()==='error') console.log('CONSOLE-ERR', m.text().slice(0,300)); });

await page.goto(base+'/playable/index.html', {waitUntil:'load', timeout:60000});
await page.waitForTimeout(12000);
const s1=summarize(reqs,'index initial load (world fitBounds)');
console.log('list items:', await page.locator('#list li').count().catch(()=>-1));
console.log('count text:', await page.locator('#count').textContent().catch(()=>'')) ;

// click first resort button -> select() flyTo zoom>=9
reqs=[];
const firstBtn = page.locator('#list li button').first();
if(await firstBtn.count()){
  console.log('clicking first resort:', (await firstBtn.textContent()).slice(0,80));
  await firstBtn.click();
  await page.waitForTimeout(10000);
  summarize(reqs,'index after 1st resort select (flyTo z9+)');
  // click second resort
  reqs=[];
  const secondBtn = page.locator('#list li button').nth(1);
  if(await secondBtn.count()){
    console.log('clicking second resort:', (await secondBtn.textContent()).slice(0,80));
    await secondBtn.click();
    await page.waitForTimeout(10000);
    summarize(reqs,'index after 2nd resort select (resort change)');
  }
}
// play.html
reqs=[];
await page.goto(base+'/playable/play.html?world=hemu', {waitUntil:'load', timeout:60000}).catch(e=>console.log('play goto err',e.message));
await page.waitForTimeout(12000);
summarize(reqs,'play.html?world=hemu load');
console.log('play title/loading visible:', await page.locator('#loading').isVisible().catch(()=>null));
// click Begin if present, then restart via KeyR
const begin = page.locator('#begin');
if(await begin.count() && await begin.isVisible().catch(()=>false)){ await begin.click().catch(()=>{}); await page.waitForTimeout(3000); }
reqs=[];
await page.keyboard.press('KeyR');
await page.waitForTimeout(4000);
summarize(reqs,'play.html after KeyR restart');
// diorama
reqs=[];
await page.goto(base+'/playable/diorama.html?world=hemu', {waitUntil:'load', timeout:60000}).catch(e=>console.log('dio goto err',e.message));
await page.waitForTimeout(12000);
summarize(reqs,'diorama.html?world=hemu load');
await browser.close();
console.log('DONE');
