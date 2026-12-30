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
const R = require('../docs/closet/rules.js');
check('the app and the server agree on types', R.CATEGORIES, lib.CATEGORIES);
check('and on their defaults', R.DEFAULTS, lib.DEFAULTS);

// ---- The rules on their own ----
{
  const I = (id, category, hex, o = {}) => ({ id, name: id, category, hex, dress: R.DEFAULTS[category][0], warmth: R.DEFAULTS[category][1], retired: false, ...o });
  const items = [I('oxford', 'Shirts', '#f2f2ee'), I('flannel', 'Shirts', '#7a2f30', { pattern: 'Plaid', dress: 2 }), I('knit', 'Knitwear', '#20293f'), I('tee', 'T-shirts', '#19191b'), I('chinos', 'Trousers', '#b9a47c'), I('plaid pants', 'Trousers', '#4c7d51', { pattern: 'Plaid' }), I('jeans', 'Jeans', '#2b3a57'), I('shorts', 'Shorts', '#b9a47c'), I('boots', 'Shoes', '#5a3a26', { dress: 3 }), I('coat', 'Jackets', '#5d5e45')];
  const c = (id, high, o = {}) => ({ items, preset: R.PRESETS.find(p => p.id === id), weather: high ? { high, low: high - 12 } : null, date: '2026-12-30', history: R.history(o.wears || []), taste: R.learn(o.votes || [], o.wears || [], items) });
  const ids = o => [o.layer, o.top, o.pants, o.shoes].filter(Boolean).map(i => i.id), best = x => ids(R.rank(x)[0].o);
  check('cold day at home: a sweater over an oxford', best(c('home', 37)), ['knit', 'oxford', 'chinos', 'boots']);
  check('no coat for working from home', R.rank(c('home', 20)).some(x => x.o.layer?.id === 'coat'), false);
  check('no shorts in winter', R.rank(c('walk', 35)).slice(0, 25).some(x => x.o.pants.id === 'shorts'), false);
  check('two patterns never win', R.rank(c('out', 60)).slice(0, 20).some(x => x.o.top.id === 'flannel' && x.o.pants.id === 'plaid pants'), false);
  const first = R.rank(c('home', 37))[0].o, turned = c('home', 37, { votes: [{ items: ids(first), up: false, mode: 'home' }] });
  check('an outfit he turned down stops coming up', R.rank(turned).slice(0, 5).some(x => R.keyOf(x.o) === R.keyOf(first)), false);
  check('yesterday’s outfit isn’t today’s', R.keyOf(R.rank(c('home', 37, { wears: [{ date: '2026-12-29', items: ids(first), fits: [] }] }))[0].o) === R.keyOf(first), false);
  check('a kept piece stays', R.rank(c('home', 37), { pants: items.find(i => i.id === 'jeans') }).every(x => x.o.pants.id === 'jeans'));
  check('worn-out and retired pieces are left out', R.rank({ ...c('home', 37), items: items.map(i => i.id === 'oxford' ? { ...i, condition: 'Time to replace' } : i.id === 'knit' ? { ...i, retired: true } : i) }).some(x => ['oxford', 'knit'].some(k => ids(x.o).includes(k))), false);
  // Learning: a few thumbs move the pieces, the pairings and the colors, and it can say what it learned
  const down = [['oxford', 'jeans', 'boots'], ['flannel', 'jeans', 'boots'], ['tee', 'jeans', 'boots'], ['knit', 'jeans', 'boots']].map(i => ({ items: i, up: false, mode: 'out' })), up = [['knit', 'oxford', 'chinos', 'boots'], ['knit', 'flannel', 'chinos', 'boots'], ['knit', 'tee', 'chinos', 'boots']].map(i => ({ items: i, up: true, mode: 'out' }));
  const share = (x, k) => R.suggest(x, 5).filter(o => ids(o).includes(k)).length;
  check('thumbs down on jeans means fewer jeans', share(c('out', 58, { votes: down }), 'jeans') < share(c('out', 58), 'jeans') || share(c('out', 58, { votes: down }), 'jeans') === 0);
  check('one thumbs down doesn’t write off a piece', R.rank(c('home', 37, { votes: [{ items: ids(first), up: false, mode: 'home' }] })).slice(0, 12).some(x => ids(x.o).includes('oxford')));
  const P = R.patterns(R.learn([...down, ...up], [], items), items);
  check('it can say what it learned', [P.like.includes('Sweaters with trousers') || P.like.includes('knit'), P.skip.includes('jeans')], [true, true]);
  check('three suggestions, three different outfits', new Set(R.suggest(c('home', 37), 3).map(o => R.keyOf(o))).size, 3);
  // Plans in his own words
  const said = t => { const p = R.readPlan(t, items); return [p.plans.map(x => x.name + (x.evening ? ' (eve)' : '')).join(', '), R.occasions(p.plans).map(o => o.name).join(' / ')]; };
  check('a day with an evening', said('Working from home with a couple of zoom calls, then picking up my son from daycare and dinner in the South End tonight'), ['work from home, zoom calls, pickup, dinner (eve)', 'all day / work from home and zoom calls / dinner']);
  check('a walk and a wedding are two outfits', said('taking the dog out and then a wedding at 4'), ['dog walk, wedding', 'dog walk / wedding']);
  check('what he isn’t doing doesn’t count', said('Not going to the office today, no meetings, just errands'), ['errands', 'errands']);
  check('a board meeting outranks the office', R.occasions(R.readPlan('in the office, board meeting at 2').plans)[0].dress > 3.7);
  check('pieces he asks for', (({ want, avoid, tomorrow }) => [want, avoid, tomorrow])(R.readPlan('wfh tomorrow, I want to wear jeans, no sweaters')), [['Jeans'], ['Knitwear'], true]);
  check('and gets', R.suggest({ ...c('home', 50), want: ['Jeans'], avoid: ['Knitwear'] }, 3).every(o => o.pants.id === 'jeans' && !ids(o).includes('knit')));
  check('nonsense finds nothing', said('purple monkey dishwasher'), ['', '']);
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
  // A stand-in for speech recognition: hears window.__say, or fails the way iPhones do
  await page.addInitScript(() => { window.SpeechRecognition = window.webkitSpeechRecognition = class { start() { setTimeout(() => window.__say === 'BLOCKED' ? this.onerror({ error: 'service-not-allowed' }) : (this.onresult({ results: [[{ transcript: window.__say }]] }), this.onend()), 150); } stop() {} abort() {} }; });
  await page.clock.setFixedTime(new Date('2026-12-30T10:00:00-05:00'));
  page.on('pageerror', e => errors.push(String(e.stack || e))); page.on('console', m => m.type() === 'error' && !offline && errors.push(m.text()));
  await ctx.route('**/*', async route => {
    const r = route.request(), u = new URL(r.url()), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    if (offline && u.host !== 'closet.test') return route.abort();
    if (u.host === 'closet.test') { const f = path.join(DOCS, u.pathname.replace('/accountability-tracker/', '').replace(/\/$/, '/index.html')); return fs.existsSync(f) && fs.statSync(f).isFile() ? route.fulfill({ body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] || 'application/octet-stream' }) : route.fulfill({ status: 404 }); }
    if (u.host.endsWith('.convex.cloud')) {
      if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (u.pathname === '/api/storage/upload') return route.fulfill({ headers: cors, json: { storageId: await server.store(r.postDataBuffer(), r.headers()['content-type']) } });
      if (u.pathname.startsWith('/api/storage/')) { const b = await server.file(decodeURIComponent(u.pathname.split('/').pop())); return b ? route.fulfill({ headers: cors, body: Buffer.from(await b.arrayBuffer()), contentType: b.type }) : route.fulfill({ status: 404 }); }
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
// Clean cutouts: the gap between trouser legs is see-through, and a photo that's already cut out is used as it is
if (!dir) {
  const legs = data.items.find(i => i.category === 'Trousers');
  check('nothing left between the trouser legs', await page.evaluate(async u => { const b = await (await fetch(u)).blob(), i = await createImageBitmap(b), c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); const a = (px, py) => x.getImageData(i.width * px | 0, i.height * py | 0, 1, 1).data[3]; return [a(.5, .9), a(.2, .9), a(.8, .9)]; }, legs.cutUrl), [0, 255, 255]);
  check('a cut-out photo skips the model', await page.evaluate(async () => { const c = document.createElement('canvas'); c.width = c.height = 400; const x = c.getContext('2d'); x.fillStyle = '#23395d'; x.fillRect(100, 50, 200, 300); const i = new Image(); i.src = c.toDataURL(); await i.decode(); const t = performance.now(), r = await window.cutout(i); return [performance.now() - t < 1500, Math.abs(r.ratio - 2 / 3) < .02, r.hex]; }), [true, true, '#23395d']);
}
await shot('4-closet');

// City, weather, and an outfit without any AI
await page.click('nav >> text=Today'); await page.click('text=Set city'); await page.fill('#c-city', 'Boston, MA'); await page.click('[data-a=savecity]'); await page.waitForSelector('text=37° / 27°');
check('the right Boston', (await server.call('query', 'closet:load', { appKey: KEY })).value.city.name, 'Boston, Massachusetts');
const now = () => page.evaluate(() => [...document.querySelectorAll('.lane')].map(e => [e.dataset.k, e.querySelector('.on')?.dataset.id || '', Math.abs((e.querySelector('.on')?.getBoundingClientRect().left || 0) + (e.querySelector('.on')?.offsetWidth || 0) / 2 - innerWidth / 2) < 3]));
const cards = () => page.evaluate(() => [...document.querySelectorAll('article.card-o')].map(c => [...c.querySelectorAll('.board img')].map(i => i.src).sort().join())), mode = t => page.click(`#modes >> text=${t}`), votes = async () => (await server.call('query', 'closet:load', { appKey: KEY })).value.votes;
await mode('Work from home'); await wait(300); let a = await cards(); await shot('5-today');
check('three whole outfits, all different', [a.length, new Set(a).size], [3, 3]);
// Say the plan
await page.fill('#i-plan', 'Working from home, a couple of zoom calls, then dinner in the South End tonight'); await page.press('#i-plan', 'Enter'); await page.waitForSelector('#modes >> text=zoom calls'); await wait(500); await shot('6-plan');
check('dressed for the day, the evening, and both', await page.evaluate(() => [...document.querySelectorAll('article.card-o b')].map(b => b.textContent)), ['All day', 'All day', 'Work from home and zoom calls', 'Dinner']);
// Thumbs
a = await cards(); await page.click('article.card-o >> nth=0 >> [data-v=up]'); await wait(250); check('thumbs up is saved and stays', [(await votes()).map(v => v.up), (await cards())[0] === a[0], await page.locator('.thumb[aria-pressed=true]').count()], [[true], true, 1]);
await page.click('article.card-o >> nth=1 >> [data-v=down]'); await wait(250); let b = await cards(); check('thumbs down brings another in its place', [b.length, b[1] !== a[1], new Set(b).size], [4, true, 4]); check('and both are remembered', (await votes()).map(v => v.up).sort(), [false, true]);
await page.click('#toast [data-a=undo]'); await wait(300); check('Undo brings it back', [(await cards())[1] === a[1], (await votes()).length], [true, 1]);
await page.click('article.card-o >> nth=1 >> [data-v=down]'); await wait(200); await quiet();
// Fine-tune: swipe rows, keep a piece, shuffle the rest
await page.evaluate(() => document.querySelector('.cards').scrollTo({ left: 0, behavior: 'instant' })); await page.click('article.card-o >> nth=0 >> text=Fine-tune'); await wait(350); a = await now(); check('every row sits on its piece', a.every(x => x[2])); await shot('7-tune');
await page.click('.lane[data-k=pants] .on'); check('a tap keeps a piece', await page.locator('.lane[data-k=pants] .on.keep').count(), 1); const pants = a.find(x => x[0] === 'pants')[1];
let moved = true, was = JSON.stringify(a); for (let n = 0; n < 4; n++) { await page.click('[data-a=shuffle]'); await wait(1100); b = await now(); if (JSON.stringify(b) === was) moved = false; was = JSON.stringify(b); } check('every shuffle changes the rest and lands', [moved, b.every(x => x[2]), b.find(x => x[0] === 'pants')[1] === pants], [true, true, true]);
const tops = await page.evaluate(() => { const e = document.querySelector('.lane[data-k=top]'); const i = [...e.children].findIndex(c => c.classList.contains('on')), t = e.children[i ? i - 1 : 1]; e.dataset.auto = 0; e.scrollTo({ left: t.offsetLeft - e.offsetLeft - (e.clientWidth - t.offsetWidth) / 2, behavior: 'instant' }); return t.dataset.id; });
await wait(300); check('a swipe picks the next piece', (await now()).find(x => x[0] === 'top')[1], tops); await page.click('text=Use this'); await wait(200);
await page.click('article.card-o >> nth=0 >> text=Wear'); await page.waitForSelector('text=How did it feel?'); await shot('8-wear'); await page.click('text=Loved it'); await page.click('#sheet summary'); await page.click('[data-a=fits][data-v=Tight] >> nth=0'); await page.click('[data-a=savewear]'); await page.waitForFunction(() => !document.getElementById('sheet').open);
data = (await server.call('query', 'closet:load', { appKey: KEY })).value; check('the fine-tuned outfit is what’s logged', [data.wears.length, data.wears[0].feel, data.wears[0].fits.length, data.wears[0].date, data.wears[0].items.includes(tops) && data.wears[0].items.includes(pants)], [1, 'Loved it', 1, '2026-12-30', true]); await quiet();
const had = await page.locator('article.card-o').count(); await page.evaluate(() => { const e = document.querySelector('.cards'); e.scrollTo({ left: e.scrollWidth, behavior: 'instant' }); }); await page.click('text=More outfits'); await wait(300); check('More outfits adds new ones', await page.locator('article.card-o').count() > had);
// Words it doesn't know: says so, and hands them to Claude
await page.fill('#i-plan', 'purple monkey dishwasher'); await page.press('#i-plan', 'Enter'); await page.waitForSelector('text=didn’t recognize'); check('Claude gets his words', decodeURIComponent(await page.getAttribute('#modes a', 'href')).includes('purple monkey dishwasher'));
// The microphone: works where the browser can hear, gives up cleanly where it can't
await page.evaluate(() => { window.__say = 'office then drinks after work'; });
await page.evaluate(() => { document.getElementById('i-plan').value = ''; }); await page.click('#mic'); await page.waitForSelector('#modes >> text=Office, drinks', { timeout: 6000 }); check('speaking works', true);
await page.evaluate(() => { window.__say = 'BLOCKED'; }); await page.click('#mic'); await page.waitForSelector('text=microphone on your keyboard'); await quiet(); await page.click('#mic'); check('then the mic button opens the keyboard', await page.evaluate(() => document.activeElement.id), 'i-plan'); await page.evaluate(() => document.activeElement.blur()); await quiet();
await page.reload(); await page.waitForSelector('#modes >> text=Office, drinks'); check('the plan survives reopening', await page.inputValue('#i-plan'), 'office then drinks after work');

// Claude, through the connector: its picks come to the front; a trip gets a packing list
const id = c => data.items.filter(i => i.category === c).map(i => i.id), shirt = id('Shirts')[0], knit = id('Knitwear')[0], pant = id('Trousers')[0], jean = id('Jeans')[0], shoe = id('Shoes')[0];
const seenByClaude = await server.claude('get_closet', {}); check('Claude sees the thumbs', [seenByClaude.thumbsUp.length, seenByClaude.thumbsDown.length], [1, 1]);
await server.claude('send_outfit', { date: '2026-12-30', outfits: [{ name: 'Dinner tonight', tip: 'Leave the collar <b>out</b>', items: [knit, shirt, pant, shoe] }, { name: 'Simpler', items: [shirt, jean, shoe] }] });
await server.claude('send_outfit', { trip: { name: 'Lisbon', from: '2027-02-10', to: '2027-02-16', extras: ['5 pairs of underwear'] }, outfits: [{ name: 'Travel day', tip: 'Wear the boots on the plane', items: [knit, jean, shoe] }, { name: 'Nice dinner', items: [shirt, pant, shoe] }] });
await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await page.waitForSelector('text=Dinner tonight'); await wait(250);
check('Claude’s picks come first, with the tip as text', [await page.locator('article.card-o').count(), /Leave the collar <b>out<\/b>/.test(await text())], [2, true]); await shot('9-claude');
await page.click('nav >> text=Outfits'); check('liked outfits are kept', /Liked/.test(await text())); await page.click('text=Lisbon'); await page.click('.tick >> nth=0'); await wait(200); check('packing list', /1 of 6 packed/.test(await text())); await shot('9-outfits', true);
await page.reload(); await page.waitForSelector('.cards'); await page.click('nav >> text=Outfits'); check('ticks are saved', /1 of 6 packed/.test(await text()));

// A piece: edit, original photo, retire, build around it, delete
await page.click('nav >> text=Closet'); await page.click('.grid .it >> nth=0'); await shot('10-item'); await page.fill('#e-name', 'Field jacket <img src=x onerror=alert(1)>'); await page.fill('#e-notes', 'Runs short'); await page.click('[data-a=raw]'); await page.waitForSelector('text=Use the cutout'); check('typing survives switching photos', await page.inputValue('#e-notes'), 'Runs short'); await page.click('[data-a=raw]'); await page.waitForSelector('text=Use the original'); await page.click('[data-a=saveitem]'); await page.waitForFunction(() => !document.getElementById('sheet').open); check('names are text, never markup', await page.locator('img[src=x]').count(), 0);
await page.click('.grid .it >> nth=0'); await page.click('[data-a=retire]'); await page.waitForSelector('[data-v=Retired]'); await page.click('[data-v=Retired]'); await page.click('.grid .it >> nth=0'); await page.click('[data-a=retire]'); await page.waitForFunction(() => !document.querySelector('[data-v=Retired]')); await quiet();
await page.click('[data-v=Jeans]'); await page.click('.grid .it >> nth=0'); await page.click('[data-a=around]'); await page.waitForSelector('text=Built around your'); const jeanUrl = (await server.call('query', 'closet:load', { appKey: KEY })).value.items.find(i => i.id === jean); check('build around a piece', (await cards()).every(c => c.includes(jeanUrl.cutUrl) || c.includes(jeanUrl.photoUrl)));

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

// A phone that ran out of memory twice keeps the photo and says why, then tries again next time
await page.click('nav >> text=Closet'); await page.evaluate(() => localStorage.setItem('closet_cut_tries', '2')); await page.setInputFiles('#f-add', photos[0][0]); await page.waitForSelector('text=ran out of memory', { timeout: 20000 });
const newest = (await server.call('query', 'closet:load', { appKey: KEY })).value.items.sort((a, b) => a.createdAt < b.createdAt ? 1 : -1)[0]; check('no photo is lost when the phone can’t cut it out', [!!newest.photo, !!newest.cut, await page.evaluate(() => localStorage.getItem('closet_cut_tries'))], [true, false, null]);
await quiet(); if (await page.evaluate(() => document.getElementById('sheet').open)) await page.click('#sheet >> text=Close');

// AI photos: off until there's a key, then redone in the background, with his own photo one tap away
Object.assign(process.env, { CLOUDFLARE_ACCOUNT_ID: 'acc', CLOUDFLARE_AI_TOKEN: 'c'.repeat(40) });
await server.call('mutation', 'closet:removeItem', { appKey: KEY, id: newest.id });
{
  const p = await ctx.newPage(); await p.setContent('<canvas id="c" width="900" height="1000">'); // what the AI sends back: a pressed shirt on white
  server.ai.picture = await p.evaluate(() => { const c = document.getElementById('c'), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 900, 1000); x.fillStyle = '#7d9cc4'; x.beginPath(); for (const [a, b] of [[340, 150], [560, 150], [760, 260], [820, 640], [720, 660], [660, 420], [660, 860], [240, 860], [240, 420], [180, 660], [80, 640], [140, 260]]) x.lineTo(a, b); x.fill(); return c.toDataURL('image/png').split(',')[1]; }); await p.close();
}
await page.reload(); await page.waitForSelector('nav >> text=Closet'); await wait(600); await page.click('nav >> text=Closet'); await page.click('[data-v=Shirts]'); await page.click('.grid .it >> nth=0'); await page.waitForSelector('[data-a=redo]');
const before = await page.getAttribute('#sheet .hero img', 'src'); await page.fill('#e-notes', 'My favorite'); await page.click('[data-a=redo]'); await page.waitForFunction(u => document.querySelector('#sheet .hero img').getAttribute('src') !== u, before, { timeout: 60000 }); await page.waitForSelector('text=Redo again');
let shirtNow = (await server.call('query', 'closet:load', { appKey: KEY })).value.items.find(i => i.aiCut); const asked = server.ai.asked[0];
check('the AI picture is cut out and shown, the raw one is gone', [!!shirtNow.aiCutUrl, shirtNow.aiRaw === undefined, Math.abs(shirtNow.aiRatio - 740 / 710) < .06], [true, true, true]); check('what he was typing is still there', await page.inputValue('#e-notes'), 'My favorite');
const jpg = asked.photo; let q = 2; while (q < jpg.length && !(jpg[q] === 0xff && jpg[q + 1] >= 0xc0 && jpg[q + 1] <= 0xc2)) q += 2 + jpg.readUInt16BE(q + 2);
check('the free AI gets a small photo and the instruction, with the key in a header only', [asked.url.includes('ccc'), asked.auth === 'Bearer ' + 'c'.repeat(40), Math.max(jpg.readUInt16BE(q + 5), jpg.readUInt16BE(q + 7)) < 512, /exactly this item/.test(asked.prompt)], [false, true, true, true]); await shot('16-ai');
await page.click('text=Use my own photo'); await page.waitForSelector('text=Use the AI photo'); check('his own photo is one tap away', await page.getAttribute('#sheet .hero img', 'src'), before); await page.click('text=Use the AI photo'); await page.waitForSelector('text=Use my own photo'); await page.click('#sheet >> text=Close');
await page.click('[data-v=All]'); const others = Number((await page.innerText('[data-a=redoall]')).match(/\d+/)[0]); server.ai.status = 429; await page.click('[data-a=redoall]'); await page.waitForSelector('text=The AI is busy'); await page.waitForFunction(() => !document.querySelector('main').innerText.includes('Redoing'), null, { timeout: 60000 }); check('a busy AI leaves his photos alone', (await server.call('query', 'closet:load', { appKey: KEY })).value.items.filter(i => i.aiCut).length, 1);
server.ai.status = 403; const n0 = server.ai.asked.length; await page.click('[data-a=redoall]'); await page.waitForSelector('text=didn’t accept the key'); await wait(400); check('a bad key stops after one try', [server.ai.asked.length - n0, others > 1], [1, true]); server.ai.status = 200; await quiet();
await page.click('nav >> text=Style'); await page.click('text=Settings and backup'); await page.click('text=Redo photos with AI'); await page.waitForSelector('#sheet >> text=Off'); check('it can be turned off', (await server.call('query', 'closet:load', { appKey: KEY })).value.ai, { on: false, ready: true, size: 511 }); await page.click('text=Redo photos with AI'); await page.waitForSelector('#sheet >> text=On'); await page.click('#sheet >> text=Close');
// A new photo is redone by itself once it's sorted
{ const was = server.ai.asked.length; await page.click('nav >> text=Closet'); await page.setInputFiles('#f-add', photos[1][0]); await page.click('#sheet[data-kind=sort] [data-v=Shirts]:not([disabled])', { timeout: 60000 }); for (let i = 0; i < 120 && (await server.call('query', 'closet:load', { appKey: KEY })).value.items.filter(x => x.aiCut).length < 2; i++) await wait(250); check('new photos are redone on their own', [(await server.call('query', 'closet:load', { appKey: KEY })).value.items.filter(x => x.aiCut).length, server.ai.asked.length - was], [2, 1]); if (await page.evaluate(() => document.getElementById('sheet').open)) await page.click('#sheet >> text=Close'); await quiet(); }

// Offline: the saved copy still opens, and a change says it didn't save
offline = true; await page.click('nav >> text=Today'); await page.click('article.card-o >> nth=0 >> [data-v=up]'); await page.waitForSelector('text=didn’t save'); await page.reload(); await page.waitForSelector('.cards'); check('opens offline', await page.locator('article.card-o').count() >= 2); offline = false;
// Any width, both themes, nothing sideways
for (const width of [320, 390, 430, 768, 1280]) { await page.setViewportSize({ width, height: width < 500 ? 667 : 900 }); for (const t of ['Today', 'Closet', 'Outfits', 'Style']) { await page.click(`nav >> text=${t}`); await wait(40); if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) check(`${t} fits ${width}px`, false); if (t === 'Today' && width === 320) await shot('13-small'); if (t === 'Today' && width === 1280) await shot('14-desktop'); } }
const src = fs.readFileSync(path.join(ROOT, 'docs/closet/app.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'docs/closet/index.html'), 'utf8'); check('no em dashes', src.includes('\u2014'), false);
check('no errors in the console', errors, []);
if (SHOTS) { const dark = await boot({ theme: 'dark' }); await dark.page.fill('#k', KEY); await dark.page.click('#key .btn'); await dark.page.waitForSelector('.cards'); await dark.page.waitForTimeout(700); await dark.page.screenshot({ path: path.join(SHOTS, '15-dark.png') }); }
await browser.close(); await vite.close();
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED'); process.exit(failures ? 1 : 0);
