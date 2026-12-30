// The Closet app in a real browser, against the real Convex functions (tests/closet-server.ts).
// Run after `python3 build_docs.py`:  node tests/closet.test.mjs [folder of clothing photos]
// Without a folder it draws simple garments, so nothing personal or licensed is in this repo.
// SHOTS=/some/folder saves screenshots.
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer } from 'vite';
const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require(process.env.PLAYWRIGHT_PATH || '/opt/node22/lib/node_modules/playwright'); }
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), DOCS = path.join(ROOT, 'docs');
const KEY = 'k'.repeat(32), SHOTS = process.env.SHOTS, dir = process.argv[2];
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
let failures = 0;
const check = (name, actual, expected = true) => { const ok = JSON.stringify(actual) === JSON.stringify(expected); if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      expected ${JSON.stringify(expected)}\n      got      ${JSON.stringify(actual)}`}`); };

const vite = await createServer({ root: ROOT, configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
const { closetServer } = await vite.ssrLoadModule('/tests/closet-server.ts');
const lib = await vite.ssrLoadModule('/convex/lib/closet.ts');
const R = require('../closet/rules.js');
check('the app and the server agree on types', R.CATEGORIES, lib.CATEGORIES);
check('and on their defaults', R.DEFAULTS, lib.DEFAULTS);

// ---- The rules on their own ----
{
  const I = (id, category, hex, o = {}) => ({ id, name: id, category, hex, dress: R.DEFAULTS[category][0], warmth: R.DEFAULTS[category][1], retired: false, ...o });
  const items = [I('oxford', 'Shirts', '#f2f2ee'), I('flannel', 'Shirts', '#7a2f30', { pattern: 'Plaid', dress: 2 }), I('knit', 'Knitwear', '#20293f'), I('tee', 'T-shirts', '#19191b'), I('chinos', 'Trousers', '#b9a47c'), I('plaid pants', 'Trousers', '#4c7d51', { pattern: 'Plaid' }), I('jeans', 'Jeans', '#2b3a57'), I('shorts', 'Shorts', '#b9a47c'), I('boots', 'Shoes', '#5a3a26', { dress: 3 }), I('coat', 'Jackets', '#5d5e45')];
  const c = (id, high, o = {}) => ({ items, preset: R.PRESETS.find(p => p.id === id), weather: high ? { high, low: high - 12 } : null, date: '2026-12-30', history: R.history(o.wears || []), nopes: o.nopes || [] });
  const ids = o => [o.layer, o.top, o.pants, o.shoes].filter(Boolean).map(i => i.id), best = x => ids(R.rank(x)[0].o);
  check('cold day at home: a sweater over an oxford', best(c('home', 37)), ['knit', 'oxford', 'chinos', 'boots']);
  check('no coat for working from home', R.rank(c('home', 20)).some(x => x.o.layer?.id === 'coat'), false);
  check('no shorts in winter', R.rank(c('walk', 35)).slice(0, 25).some(x => x.o.pants.id === 'shorts'), false);
  check('two patterns never win', R.rank(c('out', 60)).slice(0, 20).some(x => x.o.top.id === 'flannel' && x.o.pants.id === 'plaid pants'), false);
  const first = R.rank(c('home', 37))[0].o, turned = c('home', 37, { nopes: [[first.layer.id, first.top.id, first.pants.id]] });
  check('an outfit he turned down stops coming up', R.rank(turned).slice(0, 5).some(x => R.keyOf(x.o) === R.keyOf(first)), false);
  check('yesterday’s outfit isn’t today’s', R.keyOf(R.rank(c('home', 37, { wears: [{ date: '2026-12-29', items: ids(first), fits: [] }] }))[0].o) === R.keyOf(first), false);
  check('a kept piece stays', R.rank(c('home', 37), { pants: items.find(i => i.id === 'jeans') }).every(x => x.o.pants.id === 'jeans'));
  check('worn-out and retired pieces are left out', R.rank({ ...c('home', 37), items: items.map(i => i.id === 'oxford' ? { ...i, condition: 'Time to replace' } : i.id === 'knit' ? { ...i, retired: true } : i) }).some(x => ['oxford', 'knit'].some(k => ids(x.o).includes(k))), false);
  const seen = []; for (let n = 0; n < 6; n++) seen.push(R.keyOf(R.pick(c('out', 55), {}, seen)));
  check('shuffle doesn’t repeat itself', new Set(seen).size, 6);
  check('black and navy score low together', R.pair({ hex: '#19191b' }, { hex: '#20293f' }) < .4);
  check('colors get plain names', ['#23395d', '#f4f4f1', '#6b6b45', '#5a3420'].map(R.colorName), ['Dark blue', 'White', 'Olive', 'Brown']);
}

// ---- The app ----
const server = closetServer(KEY, 't'.repeat(32));
const browser = await playwright.chromium.launch();
const errors = [];
let offline = false;
const boot = async (o = {}) => {
  const ctx = await browser.newContext({ viewport: o.size || { width: 390, height: 844 }, colorScheme: o.theme || 'light', timezoneId: 'America/New_York', serviceWorkers: 'block', hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(new Date('2026-12-30T10:00:00-05:00'));
  page.on('pageerror', e => errors.push(String(e.stack || e))); page.on('console', m => m.type() === 'error' && !offline && errors.push(m.text()));
  await ctx.route('**/*', async route => {
    const r = route.request(), u = new URL(r.url()), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (offline && u.host !== 'closet.test') return route.abort();
    if (u.host === 'closet.test') { const f = path.join(DOCS, u.pathname.replace('/accountability-tracker/', '').replace(/\/$/, '/index.html')); return fs.existsSync(f) && fs.statSync(f).isFile() ? route.fulfill({ body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] || 'application/octet-stream' }) : route.fulfill({ status: 404 }); }
    if (u.host.endsWith('.convex.cloud')) {
      if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (u.pathname === '/api/storage/upload') return route.fulfill({ headers: cors, json: { storageId: await server.store(r.postDataBuffer(), r.headers()['content-type']) } });
      if (u.pathname.startsWith('/api/storage/')) { const b = server.file(decodeURIComponent(u.pathname.split('/').pop())); return b ? route.fulfill({ headers: cors, body: Buffer.from(await b.arrayBuffer()), contentType: b.type }) : route.fulfill({ status: 404 }); }
      const { path: p, args } = r.postDataJSON(); return route.fulfill({ headers: cors, json: await server.call(u.pathname.split('/').pop(), p, args) });
    }
    if (u.host === 'geocoding-api.open-meteo.com') return route.fulfill({ headers: cors, json: { results: [{ name: 'Boston', admin1: 'Lincolnshire', country: 'United Kingdom', country_code: 'GB', latitude: 52.9, longitude: 0 }, { name: 'Boston', admin1: 'Massachusetts', country: 'United States', country_code: 'US', latitude: 42.36, longitude: -71.06 }] } });
    if (u.host === 'api.open-meteo.com') return route.fulfill({ headers: cors, json: { daily: { time: ['2026-12-30', '2026-12-31', '2027-01-01'], temperature_2m_max: [36.8, 38.9, 41.7], temperature_2m_min: [27, 25.4, 25.1], precipitation_probability_max: [15, 60, 0] } } });
    return route.abort();
  });
  await page.goto('https://closet.test/accountability-tracker/closet/');
  return { ctx, page };
};
const { ctx, page } = await boot();
const shot = async (n, full) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: path.join(SHOTS, n + '.png'), fullPage: !!full }); } };
const wait = ms => page.waitForTimeout(ms), text = () => page.innerText('main'), quiet = () => page.evaluate(() => document.getElementById('toast').hidePopover());

// Garments to photograph: his folder, or drawn ones on a plain floor
const kinds = [['Shirts', '#dfe6ee'], ['Shirts', '#7d9cc4'], ['Knitwear', '#8a8b8c'], ['Knitwear', '#5d2230'], ['Trousers', '#b9a47c'], ['Jeans', '#2b3a57'], ['Shoes', '#5a3a26'], ['Jackets', '#4b4f3c']];
let photos;
if (dir) photos = JSON.parse(fs.readFileSync(path.join(dir, 'list.json'))).map(([f, k]) => [path.join(dir, f), k]);
else photos = await Promise.all(kinds.map(async ([k, c], n) => {
  const f = path.join(fs.mkdtempSync('/tmp/closet-'), `${n}.jpg`), shape = { Trousers: 'M330 180h340l40 640H540L500 420 460 820H290z', Jeans: 'M330 180h340l40 640H540L500 420 460 820H290z', Shoes: 'M260 520q120-160 240 0v140H240zM540 520q120-160 240 0v140H520z' }[k] || 'M380 200q120 60 240 0l200 130-70 150-90-40v400H340V440l-90 40-70-150z';
  const p = await ctx.newPage(); await p.setViewportSize({ width: 1000, height: 1000 }); await p.setContent(`<body style="margin:0;background:#cfc6b8"><svg width="1000" height="1000"><path d="${shape}" fill="${c}" stroke="#0003" stroke-width="6"/></svg>`); await p.screenshot({ path: f, type: 'jpeg' }); await p.close(); return [f, k];
}));

// The key: nothing shows without it, a wrong one says so
check('asks for the key first', /app key/.test(await text())); await shot('1-key');
await page.fill('#k', 'wrong'); await page.click('#key .btn'); await page.waitForSelector('text=didn’t work');
await page.fill('#k', KEY); await page.click('#key .btn'); await page.waitForSelector('text=Start with ten'); await shot('2-empty');

// Photos: cut out on the device, sorted with one tap each
await page.setInputFiles('#f-add', photos.map(p => p[0]));
const seen = new Set();
for (let n = 0; n < photos.length; n++) {
  await page.waitForSelector('#sheet[data-kind=sort] .kinds button:not([disabled])', { timeout: 60000 });
  if (n === 1) await shot('3-sort');
  // Whatever order they arrive in, answer for the photo on screen
  const at = await page.evaluate(() => document.querySelector('#sheet .hero img').src); seen.add(at);
  const left = await server.call('query', 'closet:load', { appKey: KEY }), i = left.value.items.find(x => x.cutUrl === at || x.photoUrl === at), k = photos[left.value.items.sort((a, b) => a.createdAt < b.createdAt ? -1 : 1).indexOf(i)][1];
  await page.click(`#sheet [data-v="${k}"]`); await page.waitForFunction(u => document.querySelector('#sheet .hero img')?.src !== u, at, { timeout: 20000 }).catch(async e => { console.log('stuck on photo', n, k, await page.evaluate(() => [document.getElementById('sheet').dataset.kind, document.getElementById('toast').textContent, document.querySelectorAll('#sheet .kinds button:disabled').length, document.querySelector('main').innerText.slice(0, 200)]), errors, (await server.call('query', 'closet:load', { appKey: KEY })).value.items.map(i => [i.name, i.category])); throw e; });
}
await page.waitForFunction(() => !document.getElementById('sheet').open, null, { timeout: 60000 });
let data = (await server.call('query', 'closet:load', { appKey: KEY })).value;
check('every photo is in, sorted and named', [data.items.length, data.items.filter(i => i.name === 'New piece').length], [photos.length, 0]);
check('each was photographed once', seen.size, photos.length);
check('most backgrounds came off', data.items.filter(i => i.cut).length >= photos.length * .8);
console.log('      ' + data.items.map(i => i.name + ' ' + i.hex).join(', '));
await shot('4-closet');

// City, weather, and an outfit without any AI
await page.click('nav >> text=Today'); await page.click('text=Set city'); await page.fill('#c-city', 'Boston, MA'); await page.click('[data-a=savecity]'); await page.waitForSelector('text=37° / 27°');
check('the right Boston', (await server.call('query', 'closet:load', { appKey: KEY })).value.city.name, 'Boston, Massachusetts');
const now = () => page.evaluate(() => [...document.querySelectorAll('.lane')].map(e => [e.dataset.k, e.querySelector('.on')?.dataset.id || '', Math.abs((e.querySelector('.on')?.getBoundingClientRect().left || 0) + (e.querySelector('.on')?.offsetWidth || 0) / 2 - innerWidth / 2) < 3]));
await page.click('text=Work from home'); await wait(200); let a = await now(); await shot('5-today');
check('a full outfit, each piece centered', a.every(x => x[2]) && a.some(x => x[0] === 'top' && x[1]) && a.some(x => x[0] === 'pants' && x[1]));
await page.click('[data-a=shuffle]'); await wait(1200); let b = await now(); check('Shuffle changes it', JSON.stringify(a) !== JSON.stringify(b)); check('and lands on the pieces', b.every(x => x[2])); await shot('6-shuffled');
const pants = b.find(x => x[0] === 'pants')[1]; await page.click('.lane[data-k=pants] .on'); check('a tap keeps a piece', await page.locator('.lane[data-k=pants] .on.keep').count(), 1);
for (let n = 0; n < 4; n++) { await page.click('[data-a=shuffle]'); await wait(60); } await wait(1100); check('kept through shuffles', (await now()).find(x => x[0] === 'pants')[1], pants); await page.click('.lane[data-k=pants] .on');
// Swiping one row
const tops = await page.evaluate(() => { const e = document.querySelector('.lane[data-k=top]'); const i = [...e.children].findIndex(c => c.classList.contains('on')), t = e.children[i ? i - 1 : 1]; e.dataset.auto = 0; e.scrollTo({ left: t.offsetLeft - e.offsetLeft - (e.clientWidth - t.offsetWidth) / 2, behavior: 'instant' }); return t.dataset.id; });
await wait(300); check('a swipe picks the next piece', (await now()).find(x => x[0] === 'top')[1], tops);
await page.click('[data-a=save]'); await page.waitForSelector('text=Saved'); await quiet();
await page.click('[data-a=nope]'); await wait(300); check('Not this is remembered', (await server.call('query', 'closet:load', { appKey: KEY })).value.nopes.length, 1);
await page.click('[data-a=wear]'); await page.waitForSelector('text=How did it feel?'); await shot('7-wear'); await page.click('text=Loved it'); await page.click('#sheet summary'); await page.click('[data-a=fits][data-v=Tight] >> nth=0'); await page.click('[data-a=savewear]'); await page.waitForFunction(() => !document.getElementById('sheet').open);
data = (await server.call('query', 'closet:load', { appKey: KEY })).value; check('logged with how it felt', [data.wears.length, data.wears[0].feel, data.wears[0].fits.length, data.wears[0].date], [1, 'Loved it', 1, '2026-12-30']); await quiet();

// Claude, through the connector: its pick shows up on Today; a trip gets a packing list
const id = c => data.items.filter(i => i.category === c).map(i => i.id), shirt = id('Shirts')[0], knit = id('Knitwear')[0], pant = id('Trousers')[0], jean = id('Jeans')[0], shoe = id('Shoes')[0];
await server.claude('send_outfit', { date: '2026-12-30', outfits: [{ name: 'Dinner tonight', tip: 'Leave the collar <b>out</b>', items: [knit, shirt, pant, shoe] }, { name: 'Simpler', items: [shirt, jean, shoe] }] });
await server.claude('send_outfit', { trip: { name: 'Lisbon', from: '2027-02-10', to: '2027-02-16', extras: ['5 pairs of underwear'] }, outfits: [{ name: 'Travel day', tip: 'Wear the boots on the plane', items: [knit, jean, shoe] }, { name: 'Nice dinner', items: [shirt, pant, shoe] }] });
await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await page.waitForSelector('text=Dinner tonight'); await page.click('text=Dinner tonight'); await wait(250);
check('Claude’s pick, laid out', (await now()).map(x => x[1]), [knit, shirt, pant, shoe]); check('with its tip, as text', /Leave the collar <b>out<\/b>/.test(await text())); await shot('8-claude');
await page.click('[data-a=shuffle]'); await wait(1100); check('Shuffle goes back to the rules', await page.locator('.cap').count(), 0);
await page.click('nav >> text=Outfits'); await page.click('text=Lisbon'); await page.click('.tick >> nth=0'); await wait(200); check('packing list', /1 of 6 packed/.test(await text())); await shot('9-outfits', true);
await page.reload(); await page.waitForSelector('.lanes'); await page.click('nav >> text=Outfits'); check('ticks are saved', /1 of 6 packed/.test(await text()));

// A piece: edit, original photo, retire, build around it, delete
await page.click('nav >> text=Closet'); await page.click('.grid .it >> nth=0'); await shot('10-item'); await page.fill('#e-name', 'Field jacket <img src=x onerror=alert(1)>'); await page.fill('#e-notes', 'Runs short'); await page.click('[data-a=raw]'); await page.waitForSelector('text=Use the cutout'); check('typing survives switching photos', await page.inputValue('#e-notes'), 'Runs short'); await page.click('[data-a=raw]'); await page.waitForSelector('text=Use the original'); await page.click('[data-a=saveitem]'); await page.waitForFunction(() => !document.getElementById('sheet').open); check('names are text, never markup', await page.locator('img[src=x]').count(), 0);
await page.click('.grid .it >> nth=0'); await page.click('[data-a=retire]'); await page.waitForSelector('[data-v=Retired]'); await page.click('[data-v=Retired]'); await page.click('.grid .it >> nth=0'); await page.click('[data-a=retire]'); await page.waitForFunction(() => !document.querySelector('[data-v=Retired]')); await quiet();
await page.click('[data-v=Jeans]'); await page.click('.grid .it >> nth=0'); await page.click('[data-a=around]'); await wait(300); check('build around a piece', (await now()).find(x => x[0] === 'pants')[1], jean); check('and keep it', await page.locator('.lane[data-k=pants] .on.keep').count(), 1);

// Style: his words, inspiration, what Claude learned
await page.click('nav >> text=Style'); await page.setInputFiles('#f-insp', photos[0][0]); await page.waitForSelector('.wall img'); await page.click('[data-a=inspref]'); await page.fill('#p-ref', '1960s Ivy League campus style'); await page.click('[data-a=saveref]'); await page.waitForSelector('.card');
await page.click('summary >> text=In your own words'); await page.fill('#i-words', 'American classics'); await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await page.click('[data-a=words]'); await wait(200); check('his words are saved', (await server.call('query', 'closet:load', { appKey: KEY })).value.words, 'American classics');
await server.claude('teach_style', { guide: { summary: 'American classics, worn soft: good knits, easy trousers, nothing that shouts.', do: ['Put a collar under a sweater on video days.'], avoid: ['Logos across the chest.'], colors: [{ name: 'Oatmeal', hex: '#d9cdb8' }, { name: 'Navy', hex: '#23304a' }, { name: 'Olive', hex: '#6a6a45' }] } });
await page.evaluate(() => { document.activeElement.blur(); document.dispatchEvent(new Event('visibilitychange')); }); await page.waitForSelector('text=worn soft'); await quiet(); await shot('11-style', true);

// Take it with you: a real zip with photos and spreadsheets
await page.click('text=Settings and backup'); await shot('12-settings'); await page.click('[data-a=download]'); await page.waitForSelector('text=Your closet is ready', { timeout: 30000 });
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#sheet a[download]')]); const zip = path.join(fs.mkdtempSync('/tmp/closet-'), 'c.zip'); await dl.saveAs(zip);
const { execSync } = await import('child_process'); const listed = execSync(`python3 -c "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip());print('\\n'.join(z.namelist()));print(z.read('clothes.csv').decode('utf-8-sig').count(chr(13)))" ${zip}`).toString().split('\n');
check('the zip opens and is whole', listed[0], 'None'); check('with every photo and the lists', [listed.filter(f => f.startsWith('photos/')).length, listed.includes('clothes.csv') && listed.includes('outfits.csv') && listed.includes('closet.json')], [photos.length, true]); await page.click('[data-a=close]');

// Offline: the saved copy still opens, and a change says it didn't save
offline = true; await page.click('nav >> text=Today'); await page.click('[data-a=save]'); await page.waitForSelector('text=didn’t save'); await page.reload(); await page.waitForSelector('.lanes'); check('opens offline', await page.locator('.lane').count() >= 3); offline = false;
// Any width, both themes, nothing sideways
for (const width of [320, 390, 430, 768, 1280]) { await page.setViewportSize({ width, height: width < 500 ? 667 : 900 }); for (const t of ['Today', 'Closet', 'Outfits', 'Style']) { await page.click(`nav >> text=${t}`); await wait(40); if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) check(`${t} fits ${width}px`, false); if (t === 'Today' && width === 320) await shot('13-small'); if (t === 'Today' && width === 1280) await shot('14-desktop'); } }
const src = fs.readFileSync(path.join(ROOT, 'closet/app.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'closet/index.html'), 'utf8'); check('no em dashes', src.includes('\u2014'), false);
check('no errors in the console', errors, []);
if (SHOTS) { const dark = await boot({ theme: 'dark' }); await dark.page.fill('#k', KEY); await dark.page.click('#key .btn'); await dark.page.waitForSelector('.lanes'); await dark.page.waitForTimeout(700); await dark.page.screenshot({ path: path.join(SHOTS, '15-dark.png') }); }
await browser.close(); await vite.close();
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED'); process.exit(failures ? 1 : 0);
