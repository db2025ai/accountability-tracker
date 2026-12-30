'use strict';
/* Closet: his clothes, outfits for the day he describes, made with plain rules that learn from his thumbs (rules.js), and what he wore.
   Data lives in Convex (convex/closet.ts) with the same app key as Life OS. Nothing here needs
   Claude; when he asks Claude, its picks arrive through the same data. */
(() => {
const R = window.ClosetRules, API = 'https://energetic-fly-308.convex.cloud';
const $ = i => document.getElementById(i), esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const FITS = ['Slim', 'Regular', 'Relaxed', 'Oversized'], COND = ['Like new', 'Good', 'Showing wear', 'Time to replace'], DRESS = ['', 'Lounge', 'Casual', 'Smart casual', 'Business', 'Formal'], WARM = ['', 'Light', 'Medium', 'Warm'];
const TABS = [['today', 'Today'], ['closet', 'Closet'], ['outfits', 'Outfits'], ['style', 'Style']], LANES = ['layer', 'top', 'pants', 'shoes'], NEW = 'New piece';
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* full or private: carry on */ } } };

/* ---------- dates ---------- */
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const plus = n => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return iso(d); };
const day = (s, o = { weekday: 'short', month: 'short', day: 'numeric' }) => new Date(s + 'T12:00').toLocaleDateString(undefined, o);

/* ---------- state ---------- */
const EMPTY = { rev: -1, words: '', guide: null, votes: [], city: null, ai: { ready: false, on: false, size: 0 }, items: [], wears: [], outfits: [], trips: [], inspo: [] };
let key = store.get('closet_appKey') || store.get('lifeOS_appKey') || '', D = { ...EMPTY }, ready = false, history = R.history([]), learned = R.learn([], [], []);
const UI = { tab: 'today', when: new Date().getHours() >= 18 ? 1 : 0, mode: 'home', plan: null, picks: null, tune: -1, now: {}, keep: new Set(), seen: [], around: '', cat: 'All', sort: 'new', trip: '', open: {} };
let weather = null, adding = null;

/* ---------- server ---------- */
class Refused extends Error {}
const call = async (kind, path, args = {}) => {
  const r = await fetch(`${API}/api/${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: 'closet:' + path, args: { ...args, appKey: key }, format: 'json' }) });
  const j = await r.json().catch(() => null);
  if (r.ok && j?.status === 'success') return j.value;
  const why = String(j?.errorData ?? j?.errorMessage ?? 'HTTP ' + r.status);
  if (/Unauthorized/.test(why)) throw new Refused();
  throw new Error(why);
};
const take = d => { D = { ...EMPTY, ...d }; history = R.history(D.wears); learned = R.learn(D.votes, D.wears, D.items); store.set('closet_data', JSON.stringify(D)); };
let loading = 0;
/* Reads can overlap (a photo uploading while he sorts another), so an older answer never replaces a newer one */
const load = async () => { loading++; try { const d = await call('query', 'load'); if (!ready || d.rev >= D.rev) { take(d); ready = true; draw(); } } finally { loading--; } };
const check = async () => { if (!key || !ready || document.hidden || loading || busyWrites) return; try { if (await call('query', 'rev') !== D.rev) await load(); } catch (e) { if (e instanceof Refused) ask(true); } };
/* Every change: send it, then read back what the server has. Packing ticks come in bursts, so only the last one reads back */
let busyWrites = 0;
const change = async (path, args, quiet) => {
  busyWrites++;
  try { const v = await call('mutation', path, args); if (path !== 'pack' || busyWrites === 1) await load().catch(() => {}); /* saved either way */ return v ?? true; }
  catch (e) { if (e instanceof Refused) ask(true); else if (!quiet) toast(navigator.onLine === false ? 'You’re offline. That didn’t save.' : 'That didn’t save. Try again.'); return null; }
  finally { busyWrites--; }
};
const upload = async blob => { const r = await fetch(await call('mutation', 'uploadUrl'), { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob }); if (!r.ok) throw new Error('upload'); return (await r.json()).storageId; };
let undo = null;
const toast = (t, ms = 4000, back) => { const e = $('toast'); undo = back || null; e.innerHTML = `<span>${esc(t)}</span>${back ? '<button data-a="undo">Undo</button>' : ''}`; try { e.hidePopover(); e.showPopover(); } catch { /* old browser */ } clearTimeout(toast.t); toast.t = setTimeout(() => { try { e.hidePopover(); } catch { /* gone */ } }, ms); };

/* ---------- lookups ---------- */
const byId = id => D.items.find(i => i.id === id), kept = ids => (ids || []).map(byId).filter(Boolean), live = () => D.items.filter(i => !i.retired);
const wears = id => D.wears.reduce((n, w) => n + w.items.includes(id), 0), worn = n => n ? `Worn ${n === 1 ? 'once' : n === 2 ? 'twice' : n + ' times'}` : 'Not worn yet';
const canDress = () => { const l = live(); return l.some(i => R.TOPS.includes(i.category)) && l.some(i => R.PANTS.includes(i.category)); };
const names = ids => kept(ids).map((i, n) => n ? i.name.charAt(0).toLowerCase() + i.name.slice(1) : i.name).join(', ');
const askClaude = (text, label, cls = 'lk') => `<a class="${cls}" href="https://claude.ai/new?q=${encodeURIComponent(text)}" target="_blank" rel="noopener">${label}</a>`;

/* ---------- weather (Open-Meteo, no key) ---------- */
const getWeather = async () => {
  const c = D.city; if (!c) { weather = null; return; }
  try { const w = JSON.parse(store.get('closet_weather') || 'null'); if (w && w.city === c.name && w.days[plus(0)]) { weather = w.days; if (Date.now() - w.at < 108e5) return; } } catch { /* refetch */ }
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lon}&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&temperature_unit=fahrenheit&timezone=auto&forecast_days=3`), j = await r.json(), d = j.daily;
    const days = Object.fromEntries(d.time.map((t, i) => [t, { high: Math.round(d.temperature_2m_max[i]), low: Math.round(d.temperature_2m_min[i]), wet: d.precipitation_probability_max[i] >= 50 }]));
    const was = JSON.stringify(weather); weather = days; store.set('closet_weather', JSON.stringify({ city: c.name, at: Date.now(), days }));
    if (was !== JSON.stringify(days) && UI.tab === 'today' && !$('sheet').open) { if (!UI.touched && UI.tune < 0) UI.picks = null; draw(); }
  } catch { /* the rules work without it */ }
};
const setCity = async name => {
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=5&language=en&format=json&name=${encodeURIComponent(name.split(',')[0].trim())}`), list = (await r.json()).results || [];
  const hint = name.split(',').slice(1).join(' ').trim().toLowerCase(), hit = (hint && list.find(x => [x.admin1, x.country, x.country_code, STATES[hint.toUpperCase()]].some(v => v && (String(v).toLowerCase() === hint || String(v) === x.admin1 && STATES[hint.toUpperCase()] === x.admin1)))) || list[0];
  return hit ? { name: [hit.name, hit.admin1 || hit.country].filter(Boolean).join(', '), lat: hit.latitude, lon: hit.longitude } : null;
};
const STATES = Object.fromEntries('AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming'.split(',').map(s => [s.slice(0, 2), s.slice(3)]));

/* ---------- choosing outfits ---------- */
const ORDER = ['Jackets', 'Blazers', 'Knitwear', 'Shirts', 'T-shirts'];
const split = ids => { const l = kept(ids), up = l.filter(i => ORDER.includes(i.category)).sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category)); return { layer: up.length > 1 ? up[0] : null, top: up[up.length - 1] || null, pants: l.find(i => R.PANTS.includes(i.category)) || null, shoes: l.find(i => i.category === 'Shoes') || null }; };
const idsOf = o => LANES.map(k => o[k]?.id).filter(Boolean), same = (a, b) => a.length === b.length && a.every(x => b.includes(x));
const voteOf = ids => D.votes.find(v => same(v.items, ids));
const sent = () => D.outfits.filter(o => o.kind === 'sent' && o.date === plus(UI.when) && kept(o.items).length > 1);
const preset = id => R.PRESETS.find(p => p.id === id) || R.PRESETS[0];
const context = P => ({ items: live().filter(i => i.name !== NEW), preset: P, weather: R.weatherFor(weather?.[plus(UI.when)] || null, P.evening), date: plus(UI.when), history, taste: learned, want: UI.plan?.want, avoid: UI.plan?.avoid });
const slotOf = i => R.PANTS.includes(i.category) ? 'pants' : i.category === 'Shoes' ? 'shoes' : R.TOPS.includes(i.category) ? 'top' : R.LAYERS.includes(i.category) ? 'layer' : '';
/* Fresh outfits for one kind of day, as cards. Never repeats one already shown. */
const make = (P, n, label) => {
  const i = byId(UI.around || UI.plan?.piece?.id || ''), k = i && slotOf(i), keep = k ? { [k]: i } : {};
  return R.suggest(context(P), n, keep, UI.seen).map(o => { UI.seen.push(R.keyOf(o)); return { ids: idsOf(o), P, label }; });
};
const fill = () => {
  UI.seen = []; UI.tune = -1; UI.touched = false;
  if (UI.mode === 'claude') { UI.picks = sent().map(o => ({ ids: kept(o.items).map(i => i.id), P: preset('out'), label: o.name, tip: o.tip })); return; }
  const o = UI.mode === 'plan' ? R.occasions(UI.plan.plans) : [];
  UI.picks = o.length > 1 ? o.flatMap((P, n) => make(P, o.length === 2 ? 2 : n ? 1 : 2, P.name)) : make(o[0] || preset(UI.mode), 3);
};
const more = () => { const o = UI.mode === 'plan' ? R.occasions(UI.plan.plans) : [], P = o[0] || preset(UI.mode === 'claude' ? 'home' : UI.mode); UI.picks.push(...make(P, 3, o.length > 1 ? P.name : '')); };
/* What he said (typed, or dictated): remembered for the day, so reopening the app keeps it */
const hear = text => {
  const p = R.readPlan(text, live()); UI.plan = { ...p, text }; UI.around = ''; if (p.tomorrow) UI.when = 1;
  UI.mode = p.plans.length || p.want.length || p.avoid.length || p.piece ? 'plan' : UI.mode === 'plan' || UI.mode === 'claude' ? 'home' : UI.mode;
  store.set('closet_plan', JSON.stringify({ date: plus(UI.when), text })); UI.missed = UI.mode !== 'plan'; fill(); draw(); scrollCards(0);
};
const scrollCards = n => { const e = document.querySelector('.cards'); e?.children[n]?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); };
const wearing = () => LANES.map(k => UI.now[k]).filter(Boolean);
const setNow = o => { UI.now = Object.fromEntries(LANES.map(k => [k, o?.[k]?.id || ''])); };

/* ---------- the microphone ----------
   Speech recognition is unreliable in iPhone Home Screen apps (it can start and never answer), so it gets a few
   seconds. If nothing comes back, this device switches to the keyboard, whose own mic always works. */
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition; let ear = null;
const listen = () => {
  const box = $('i-plan'); if (ear) { ear.stop(); return; }
  if (!Speech || store.get('closet_mic') === 'keyboard') { box.focus(); toast('Tap the microphone on your keyboard'); return; }
  let got = '', timer = 0; const done = why => { clearTimeout(timer); const e = ear; ear = null; $('mic')?.classList.remove('on'); if (!e) return; try { e.abort(); } catch { /* ended */ } if (got) { hear(got); return; } if (why === 'quiet') { toast('Didn’t catch that. Try again.'); return; } store.set('closet_mic', 'keyboard'); toast('This phone won’t listen here. Tap the box, then the microphone on your keyboard.', 6000); };
  try {
    ear = new Speech(); ear.lang = navigator.language || 'en-US'; ear.interimResults = true; ear.continuous = false;
    ear.onresult = e => { got = [...e.results].map(x => x[0].transcript).join(' ').trim(); if ($('i-plan')) $('i-plan').value = got; clearTimeout(timer); timer = setTimeout(() => done(), 2500); };
    ear.onerror = e => done(e.error === 'no-speech' ? 'quiet' : 'blocked'); ear.onend = () => { if (ear) done(got ? '' : 'quiet'); };
    timer = setTimeout(() => done('blocked'), 9000); ear.start(); $('mic').classList.add('on');
  } catch { done('blocked'); if (!store.get('closet_mic')) store.set('closet_mic', 'keyboard'); }
};

/* ---------- photos ---------- */
const picture = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('image')); i.src = src; });
const open = async f => { const u = URL.createObjectURL(f); try { return await picture(u); } finally { setTimeout(() => URL.revokeObjectURL(u), 2000); } };
const jpeg = (img, max = 900) => { const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k)); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height); return new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('blob')), 'image/jpeg', .82)); };
/* If the phone runs out of memory mid-cutout the whole app restarts, so note the try first. After two of those, keep
   the photo as it is; one that finishes clears the count. A photo that's already cut out never needs the model. */
const safeCut = async img => {
  const tries = Number(store.get('closet_cut_tries') || 0); if (tries >= 2) { safeCut.off = true; return null; }
  store.set('closet_cut_tries', String(tries + 1)); try { return await window.cutout(img); } finally { store.set('closet_cut_tries', null); }
};
/* Redo photos with AI, one at a time in the background. The server makes the picture, this phone cuts it out. */
const redo = { list: [], busy: '' }, fresh = new Set();
/* What the AI gets to see: the piece on plain white, filling the frame, as small as the service needs */
const sendable = async i => {
  const raw = i.useOriginal || !i.cutUrl, img = await open(new Blob([await fileBytes(raw ? i.photoUrl : i.cutUrl, raw ? i.photo : i.cut)])), w = img.naturalWidth, h = img.naturalHeight, pad = raw ? 0 : Math.max(w, h) * .05, k = Math.min(1, D.ai.size / (Math.max(w, h) + 2 * pad));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.floor((w + 2 * pad) * k)); c.height = Math.max(1, Math.floor((h + 2 * pad) * k)); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high'; x.drawImage(img, pad * k, pad * k, w * k, h * k);
  return { photo: c.toDataURL('image/jpeg', .92).split(',')[1], ratio: c.width / c.height };
};
const WHY = { limit: 'That’s all of today’s AI photos. Redo the rest tomorrow.', month: 'That’s this month’s AI photos, so nothing gets charged. More next month.', key: 'The AI service didn’t accept the key. Check it in Convex.', busy: 'The AI is busy. Try again in a minute.', refused: 'The AI couldn’t redo that one, so it keeps your photo.', failed: 'That one didn’t work, so it keeps your photo.', off: 'AI photos aren’t set up yet.' };
const redoNext = async () => {
  if (redo.busy || !redo.list.length) return; const id = redo.busy = redo.list.shift(); let why = ''; mark2();
  try {
    if (byId(id)) {
      const r = await call('action', 'retouch', { id, ...await sendable(byId(id)) }); why = r.why || '';
      if (!why) {
        const img = await open(new Blob([await fileBytes(r.url, r.file)])), c = await safeCut(img), cut = c ? await upload(c.blob) : null;
        if (!c) why = 'failed'; if (await change('saveRetouch', { id, ...(cut ? { cut, ratio: c.ratio } : {}) }, true) === null) why = 'failed';
      }
    }
  } catch (e) { if (e instanceof Refused) ask(true); else why = 'failed'; }
  redo.busy = ''; if (why) toast(WHY[why] || WHY.failed, 5000); if (['limit', 'month', 'key', 'off', 'busy'].includes(why)) redo.list = [];
  mark2(); redoNext();
};
const redoAll = ids => { redo.list.push(...ids.filter(i => i !== redo.busy && !redo.list.includes(i))); mark2(); redoNext(); };
const mark2 = () => { if (cur?.id && $('sheet').dataset.kind === 'item') { const b = document.querySelector('#sheet [data-a=redo]'), i = byId(cur.id), on = redo.busy === cur.id || redo.list.includes(cur.id); if (b) { b.disabled = on; b.textContent = on ? 'Redoing…' : i?.aiCutUrl ? 'Redo again' : 'Redo with AI'; } const o = document.querySelector('#sheet [data-a=own]'), t = document.querySelector('#sheet [data-a=raw]'); if (o && i?.aiCutUrl) { o.hidden = false; o.textContent = i.useOwn ? 'Use the AI photo' : 'Use my own photo'; if (t) t.hidden = isAi(i); } const m = document.querySelector('#sheet .hero img'); if (m && i && src(i) && m.getAttribute('src') !== src(i)) { m.src = src(i); m.parentElement.classList.toggle('raw', isRaw(i)); } } if (UI.tab === 'closet') draw(); };
const addPhotos = async files => {
  if (adding) { toast('Still working through the last batch.'); return; }
  adding = { n: 0, of: files.length }; let bad = 0; UI.cat = 'All'; UI.sort = 'new'; go('closet');
  for (const f of files) {
    try {
      const img = await open(f), photo = await upload(await jpeg(img)); let c = null; try { c = await safeCut(img); } catch (e) { console.error('[Closet] cutout', e); }
      const cut = c ? await upload(c.blob) : null;
      const id = await change('addItem', { photo, ...(cut ? { cut } : {}), fields: { name: NEW, ...(c ? { ratio: c.ratio, hex: c.hex } : {}) } }, true);
      if (id === null) bad++;
      else if ($('sheet').dataset.kind === 'waiting' || (!$('sheet').open && adding.n === bad)) sortNext();
      if (typeof id === 'string') fresh.add(id);
    } catch (e) { bad++; if (e instanceof Refused) { ask(true); break; } }
    adding.n++; draw();
  }
  adding = null; draw(); if ($('sheet').dataset.kind === 'waiting') sortNext();
  if (safeCut.off) { safeCut.off = false; store.set('closet_cut_tries', null); toast('This phone ran out of memory removing backgrounds, so these kept theirs. In Photos, hold your finger on the piece, copy or save it, and add that instead.', 12000); }
  if (bad) toast(bad === 1 ? 'One photo couldn’t be added. Try it again.' : `${bad} photos couldn’t be added. Try them again.`);
};

/* ---------- pieces of the page ---------- */
/* What a piece looks like: the AI picture if there is one, else his cutout, else the photo as taken */
const isAi = i => !!i.aiCutUrl && !i.useOwn, isRaw = i => !isAi(i) && (i.useOriginal || !i.cutUrl), src = i => isAi(i) ? i.aiCutUrl : isRaw(i) ? i.photoUrl : i.cutUrl, shape = i => Number(isAi(i) ? i.aiRatio : i.ratio) || .8;
const im = (u, alt = '', cls = '', lazy = true) => u ? `<img src="${esc(u)}" alt="${esc(alt)}"${cls ? ` class="${cls}"` : ''}${lazy ? ' loading="lazy"' : ''} draggable="false">` : '';
const AREA = { up: .215, lo: .2, short: .15, sh: .075, ac: .035 };
/* A flat lay. Every piece gets an area that suits its role, so a wide sweater and a narrow shirt read at the same scale. */
const board = (ids, tag = 'span', H = 1.12) => {
  const grow = Math.min(1.3, Math.sqrt(H / 1.12) * 1.06 ** (H > 1.12)), Y = H / 1.12; /* taller frame, bigger pieces, same arrangement */
  const l = kept(ids), up = l.filter(i => ORDER.includes(i.category)).sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category)).slice(0, 3), lo = l.find(i => R.PANTS.includes(i.category)), sh = l.find(i => i.category === 'Shoes'), ac = l.filter(i => i.category === 'Accessories').slice(0, 2), B = [], U = up.length;
  const add = (i, area, cx, cy, mw = .62, mh = .72) => { const k = isRaw(i) ? .8 : Math.min(2.6, Math.max(.25, shape(i))); cy *= Y; let w = Math.sqrt(area * grow * k), h = w / k; const f = Math.min(1, mw / w, mh / h), m = .035; w *= f; h *= f; cx = Math.max(w / 2 + m, Math.min(1 - w / 2 - m, cx)); cy = Math.max(h / 2 + m, Math.min(H - h / 2 - m, cy)); B.push([i, (cx - w / 2) * 100, (cy - h / 2) / H * 100, w * 100, h / H * 100]); };
  if (lo) add(lo, lo.category === 'Shorts' ? AREA.short : AREA.lo, U ? .76 : .5, sh ? .4 : .54, .42, sh ? .7 : .9); if (sh) add(sh, AREA.sh, .77, .93, .36, .3);
  const ys = { 1: [.42], 2: [.3, .79], 3: [.24, .6, .92] }[U] || [], k = { 1: 1.15, 2: 1, 3: .72 }[U] || 1;
  [...up].reverse().forEach((i, n) => add(i, AREA.up * k, U === 1 ? .32 : .31, ys[U - 1 - n], lo ? .6 : .8, U === 1 ? .8 : .56));
  ac.forEach((i, n) => add(i, AREA.ac, U === 1 ? .2 + n * .26 : .52, U === 1 ? .95 : 1.02 - n * .24, .24, .22));
  return `<${tag} class="board">${B.map(([i, x, y, w, h]) => `<span${isRaw(i) ? ' class="raw"' : ''} style="left:${x.toFixed(1)}%;top:${y.toFixed(1)}%;width:${w.toFixed(1)}%;height:${h.toFixed(1)}%">${im(src(i), i.name)}</span>`).join('')}</${tag}>`;
};
const mat = (i, cls = '') => `<span class="mat ${cls}${isRaw(i) ? ' raw' : ''}">${im(src(i), i.name)}</span>`;
const piece = (i, o = {}) => `<button class="it" data-a="${o.a || 'item'}" data-id="${esc(i.id)}"${o.on !== undefined ? ` aria-pressed="${o.on}"` : ''}><span class="mat${isRaw(i) ? ' raw' : ''}">${im(src(i))}${o.b ? `<em>${esc(o.b)}</em>` : ''}</span><span class="t">${esc(i.name)}</span>${o.s ? `<span class="s">${esc(o.s)}</span>` : ''}</button>`;
const opts = (l, v, a, x = '') => `<div class="opts">${l.map(t => `<button data-a="${a}" data-v="${esc(t)}"${x} aria-pressed="${t === v}">${esc(t)}</button>`).join('')}</div>`;
const fold = (k, t, h) => `<details class="fold" data-k="${k}"${UI.open[k] ? ' open' : ''}><summary>${t}</summary><div class="stack">${h}</div></details>`;
const starter = () => `<div class="stack" style="gap:20px"><div class="board" style="max-width:460px">${[[4, 6, 46, 42, 'A button-down'], [4, 52, 46, 42, 'A nice sweater'], [54, 6, 42, 60, 'Pants you like'], [54, 71, 42, 23, 'Shoes']].map(([x, y, w, h, t]) => `<button data-a="add" class="slot" style="left:${x}%;top:${y}%;width:${w}%;height:${h}%">${t}</button>`).join('')}</div><h2>${live().length ? 'Add a top and pants to begin' : 'Start with ten pieces you like'}</h2><button class="btn" data-a="add">Add photos</button><p class="soft">One piece per photo, flat on a plain surface, in daylight.</p></div>`;

const svg = d => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const THUMB = '<path d="M7 11v9H4v-9zM7 11l4-8c1.6 0 2.6 1.1 2.4 2.7L12.8 9H18a2 2 0 0 1 2 2.3l-1.1 7A2 2 0 0 1 17 20H7"/>';
const ICON = { up: svg(THUMB), down: svg(`<g transform="rotate(180 12 12)">${THUMB}</g>`), mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>') };
const V = {
  today() {
    const w = weather?.[plus(UI.when)], top = `<div class="head">${opts(['Today', 'Tomorrow'], UI.when ? 'Tomorrow' : 'Today', 'when')}<button class="temp" data-a="settings" aria-label="Weather and settings">${w ? `${w.high}° / ${w.low}°` : D.city ? '' : 'Set city'}</button></div>`;
    if (!canDress()) return `${top}${starter()}`;
    if (UI.tune >= 0) return this.tune(top);
    const lost = UI.missed && UI.mode !== 'claude' && UI.mode !== 'plan', a = byId(UI.around), heard = UI.plan ? UI.plan.plans.map(p => p.name).join(', ') : '', shown = heard ? heard.charAt(0).toUpperCase() + heard.slice(1) : '';
    const claude = askClaude(`What should I wear ${UI.when ? 'tomorrow' : 'today'}?${UI.plan ? ` My plans: ${UI.plan.text}.` : ''} Check my closet, the weather and my calendar, then send your picks to my Closet app.`, 'Ask Claude', '');
    return `${top}<form id="plan" class="say-it"><input id="i-plan" class="line" enterkeyhint="go" autocomplete="off" maxlength="300" placeholder="What’s the plan ${UI.when ? 'tomorrow' : 'today'}?" aria-label="Your plans" value="${esc(UI.plan?.text || '')}"><button type="button" id="mic" data-a="mic" aria-label="Speak">${ICON.mic}</button></form>
    <div class="cats" id="modes">${sent().length ? `<button data-a="mode" data-v="claude" aria-pressed="${UI.mode === 'claude'}">From Claude</button>` : ''}${UI.plan && (shown || UI.mode === 'plan') ? `<button data-a="mode" data-v="plan" aria-pressed="${UI.mode === 'plan'}">${esc(shown || 'Your plan')}</button>` : ''}${R.PRESETS.map(p => `<button data-a="mode" data-v="${p.id}" aria-pressed="${UI.mode === p.id && !a}">${p.name}</button>`).join('')}${claude}</div>
    ${a || lost ? `<p class="soft small note">${a ? `Built around your ${esc(a.name.charAt(0).toLowerCase() + a.name.slice(1))}` : 'I didn’t recognize those plans. Pick a day above, or ask Claude.'}</p>` : ''}
    <div class="cards">${UI.picks.map((p, n) => { const v = voteOf(p.ids); return `<article class="card-o" data-n="${n}">${board(p.ids, 'span', Math.max(.95, Math.min(1.65, (innerHeight - 330) / (Math.min(innerWidth, 560) - 66))))}<div class="under"><p>${p.label ? `<b>${esc(p.label.charAt(0).toUpperCase() + p.label.slice(1))}</b> ` : ''}<span class="soft">${esc(p.tip || '')}</span></p><div class="acts"><button class="thumb" data-a="thumb" data-n="${n}" data-v="down" aria-label="Not for me" aria-pressed="${v?.up === false}">${ICON.down}</button><button class="thumb" data-a="thumb" data-n="${n}" data-v="up" aria-label="I like this" aria-pressed="${v?.up === true}">${ICON.up}</button><button class="lk" data-a="tune" data-n="${n}">Fine-tune</button><button class="btn" data-a="wear" data-n="${n}">Wear</button></div></div></article>`; }).join('')}<button class="card-o more" data-a="more">More outfits</button></div>`;
  },
  tune(top) {
    const p = UI.picks[UI.tune], rows = R.rows(context(p.P));
    for (const k of LANES) { const i = byId(UI.now[k]); if (i && !rows[k].some(x => x?.id === i.id)) rows[k] = [i, ...rows[k]]; if (k === 'layer' && !UI.now.layer && !rows.layer.includes(null)) rows.layer.push(null); }
    return `<div class="head"><span class="soft">Swipe a row to change it</span><button class="lk" data-a="tuned">Done</button></div>
    <div class="lanes">${LANES.filter(k => rows[k].some(Boolean)).map(k => `<div class="lane" data-k="${k}" aria-label="${k}">${rows[k].map(i => i ? `<button data-a="lane" data-id="${esc(i.id)}" class="${UI.now[k] === i.id ? 'on' : ''}${UI.keep.has(k) && UI.now[k] === i.id ? ' keep' : ''}" aria-label="${esc(i.name)}">${im(src(i), '', isRaw(i) ? 'raw' : '', false)}</button>` : `<button data-a="lane" data-id="" class="none${UI.now[k] ? '' : ' on'}${UI.keep.has(k) && !UI.now[k] ? ' keep' : ''}">No layer</button>`).join('')}</div>`).join('')}</div>
    <div class="acts"><button class="lk" data-a="shuffle">Shuffle</button><button class="btn" data-a="tuned">Use this</button></div>`;
  },
  closet() {
    const l = live(), old = D.items.filter(i => i.retired), un = l.filter(i => i.name === NEW), plain = l.filter(i => !i.detailed && i.name !== NEW).length, cats = ['All', ...R.CATEGORIES.filter(c => l.some(i => i.category === c)), ...(old.length ? ['Retired'] : [])];
    if (!cats.includes(UI.cat)) UI.cat = 'All';
    const own = redo.busy ? [] : l.filter(i => i.photo && !i.aiCut && !i.useOwn && i.name !== NEW), n = Object.fromEntries(D.items.map(i => [i.id, wears(i.id)])), show = (UI.cat === 'Retired' ? old : l.filter(i => UI.cat === 'All' || i.category === UI.cat)).sort(UI.sort === 'least' ? (a, b) => n[a.id] - n[b.id] : UI.sort === 'most' ? (a, b) => n[b.id] - n[a.id] : (a, b) => a.createdAt < b.createdAt ? 1 : -1);
    const sorts = [['new', 'Newest'], ['least', 'Least worn'], ['most', 'Most worn']];
    return `<section><div class="head"><h1>Closet</h1><button class="lk" data-a="add">Add photos</button></div>${adding ? `<div class="stack tight"><p>${adding.n < adding.of ? `Photo ${adding.n + 1} of ${adding.of}` : 'Finishing up'}</p><div class="bar"><i style="width:${adding.n / adding.of * 100}%"></i></div></div>` : ''}
    ${redo.busy ? `<p class="soft">Redoing ${redo.list.length + 1} ${redo.list.length ? 'photos' : 'photo'} with AI</p>` : ''}
    ${l.length || old.length ? `${un.length || plain >= 5 || (D.ai.on && own.length) ? `<div class="lks">${un.length ? `<button class="lk" data-a="sort">Sort ${un.length} new</button>` : ''}${D.ai.on && own.length ? `<button class="lk" data-a="redoall">Redo ${own.length} ${own.length === 1 ? 'photo' : 'photos'} with AI</button>` : ''}${plain >= 5 ? askClaude('Look at the clothes in my closet that have no details yet and fill them in. Keep going until they’re all done.', 'Ask Claude to fill in details') : ''}</div>` : ''}
    <div class="stack tight"><div class="cats">${cats.map(c => `<button data-a="cat" data-v="${esc(c)}" aria-pressed="${UI.cat === c}">${esc(c)}</button>`).join('')}</div><div class="head"><span class="soft">${show.length} ${show.length === 1 ? 'piece' : 'pieces'}</span><span class="w">${sorts.find(s => s[0] === UI.sort)[1]}<select id="s-sort" aria-label="Sort">${sorts.map(([v, t]) => `<option value="${v}"${v === UI.sort ? ' selected' : ''}>${t}</option>`).join('')}</select></span></div></div>
    <div class="grid">${show.map(i => piece(i, { s: n[i.id] || UI.sort !== 'new' ? worn(n[i.id]) : '', b: i.name === NEW ? 'To sort' : '' })).join('')}</div>` : adding ? '' : starter()}</section>`;
  },
  outfits() {
    const liked = D.votes.filter(v => v.up && kept(v.items).length > 1), trips = [...D.trips].sort((a, b) => (a.from || a.createdAt) < (b.from || b.createdAt) ? 1 : -1);
    const top = live().map(i => [i, wears(i.id)]).filter(x => x[1]).sort((a, b) => b[1] - a[1]).slice(0, 5), idle = D.wears.length >= 10 ? live().filter(i => R.TOPS.concat(R.PANTS, R.LAYERS).includes(i.category) && (history.last[i.id] || i.createdAt.slice(0, 10)) < plus(-60)).slice(0, 6) : [];
    return `<h1>Outfits</h1><section><div class="head"><h2>Trips</h2>${askClaude('Help me pack for a trip from my closet. Ask me where, when and what I’m doing, then send the outfits to my Closet app.', 'Plan with Claude')}</div>${trips.map(t => {
      const outs = D.outfits.filter(o => o.trip === t.id), ids = [...new Set(outs.flatMap(o => o.items))].filter(byId), all = [...ids, ...t.extras], done = all.filter(x => t.packed.includes(x)).length, on = UI.trip === t.id;
      return `<article class="stack"><button data-a="trip" data-id="${esc(t.id)}" aria-expanded="${on}" class="head" style="width:100%;min-height:44px"><span style="font:400 24px/1.1 var(--serif)">${esc(t.name)}</span><span class="soft">${done} of ${all.length} packed</span></button>${on ? `${t.from ? `<p class="soft">${esc(day(t.from))}${t.to ? ' to ' + esc(day(t.to)) : ''}</p>` : ''}<div class="run">${outs.map(o => `<div class="stack tight">${board(o.items)}<h3>${esc(o.name)}</h3>${o.tip ? `<p class="soft">${esc(o.tip)}</p>` : ''}<div><button class="lk" data-a="wearit" data-id="${esc(o.id)}">Wear</button></div></div>`).join('')}</div><div class="rows">${all.map(x => `<button class="tick" data-a="pack" data-id="${esc(t.id)}" data-v="${esc(x)}" aria-pressed="${t.packed.includes(x)}">${esc(byId(x)?.name || x)}</button>`).join('')}</div><div><button class="lk" data-a="del" data-k="trip" data-id="${esc(t.id)}">Delete trip</button></div>` : ''}</article>`;
    }).join('')}</section>
    ${liked.length ? `<section><h2>Liked</h2><div class="grid">${liked.map(o => `<button class="it" data-a="outfit" data-id="${esc(o.id)}">${board(o.items)}</button>`).join('')}</div></section>` : ''}
    <section><div class="head"><h2>Worn</h2><button class="lk" data-a="log">Log an outfit</button></div>${D.wears.length ? `<div class="rows">${D.wears.slice(0, 60).map(w => `<button data-a="worn" data-id="${esc(w.id)}"><span style="flex:none;width:56px">${board(w.items)}</span><span class="g">${esc(day(w.date))}</span><span class="soft small">${esc(w.feel || '')}</span></button>`).join('')}</div>` : ''}</section>
    ${top.length ? `<section><h2>Most worn</h2><div class="rows">${top.map(([i, n]) => `<button data-a="item" data-id="${esc(i.id)}">${mat(i, 'th')}<span class="g">${esc(i.name)}</span><span style="font:400 28px/1 var(--serif)">${n}</span></button>`).join('')}</div></section>` : ''}${idle.length ? `<section><h2>Not worn in 60 days</h2><div class="grid">${idle.map(i => piece(i)).join('')}</div></section>` : ''}`;
  },
  style() {
    const g = D.guide, L = R.patterns(learned, live()), votes = D.votes.length, wall = [...D.inspo].sort((a, b) => a.createdAt < b.createdAt ? 1 : -1), fresh = wall.filter(i => !i.lessons.length).length;
    return `<h1>Style</h1><div class="two"><section style="gap:24px">${g?.summary ? `<p class="say">${esc(g.summary)}</p>` : ''}${g?.colors?.length ? `<div class="sw">${g.colors.map(c => `<i title="${esc(c.name)}" style="background:${/^#[0-9a-f]{6}$/i.test(c.hex) ? c.hex : '#ccc'}"></i>`).join('')}</div>` : ''}<div>${g ? fold('guide', 'Guide', [['Do', g.do], ['Avoid', g.avoid]].filter(x => x[1].length).map(([t, l]) => `<h3>${t}</h3><ul class="rule">${l.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`).join('')) : ''}${fold('learned', 'What it’s learned', L.like.length || L.skip.length ? [['You like', L.like], ['You skip', L.skip]].filter(x => x[1].length).map(([t, l]) => `<h3>${t}</h3><ul class="rule">${l.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`).join('') : `<p class="soft">${votes ? 'A few more thumbs up and down first.' : 'Give outfits a thumbs up or down, and patterns show up here.'}</p>`)}${fold('words', 'In your own words', `<textarea class="line" id="i-words" style="min-height:220px" maxlength="4000" aria-label="In your own words">${esc(UI.words ?? D.words)}</textarea><div><button class="lk" data-a="words">Save</button></div>`)}</div></section>
    <section><div class="head"><h2>Inspiration</h2><button class="lk" data-a="inspphoto">Add photos</button></div><div class="lks"><button class="lk" data-a="inspref">Add a link or idea</button>${fresh ? askClaude('Study the new inspiration in my closet, save what you learn, and update my style guide. Tell me what you changed.', `Ask Claude to study ${fresh} new`) : ''}</div>${wall.length ? `<div class="wall">${wall.map(i => `<button data-a="insp" data-id="${esc(i.id)}" aria-label="${esc(i.title || 'Inspiration')}">${i.photoUrl ? `<img src="${esc(i.photoUrl)}" alt=""${i.ratio ? ` style="aspect-ratio:${Number(i.ratio) || 1}"` : ''} loading="lazy">` : `<span class="card">${esc(short(i.text))}</span>`}${i.less ? '<span class="s">Less like this</span>' : ''}</button>`).join('')}</div>` : ''}</section></div><div><button class="lk" data-a="settings">Settings and backup</button></div>`;
  }
};
const short = t => { try { const u = new URL(t); return u.hostname.replace(/^www\./, ''); } catch { return t; } };

/* ---------- drawing ---------- */
let down = false, waiting = false;
const typing = () => { const f = document.activeElement; return f && $('main').contains(f) && /^(TEXTAREA|INPUT)$/.test(f.tagName); };
const draw = () => {
  if (!key) return; $('nav').hidden = false; $('nav').innerHTML = TABS.map(([k, t]) => `<button data-a="tab" data-v="${k}"${UI.tab === k ? ' aria-current="page"' : ''}>${t}</button>`).join('');
  if (!ready && !D.items.length && D.rev < 0) { $('main').className = ''; $('main').innerHTML = '<p class="soft">Opening your closet</p>'; return; }
  if (down || typing()) { waiting = true; return; } waiting = false;
  if (UI.tab === 'today' && canDress()) {
    const stale = UI.picks?.some(p => p.ids.some(i => !byId(i) || byId(i).retired)), s = sent(), sig = s.map(o => o.id).join();
    /* New picks from Claude come to the front; everything else he's looking at stays put */
    if (sig && sig !== UI.sentSeen && UI.tune < 0) { UI.sentSeen = sig; UI.mode = 'claude'; UI.picks = null; }
    if (UI.mode === 'claude' && !s.length) { UI.mode = 'home'; UI.picks = null; }
    if (!UI.picks || (stale && UI.tune < 0)) fill();
  }
  const m = $('main'), x = [...m.querySelectorAll('.cats,.run,.cards')].map(e => e.scrollLeft), same = draw.was === UI.tab;
  m.className = UI.tab === 'today' && canDress() ? 'today' : ''; m.innerHTML = V[UI.tab](); draw.was = UI.tab;
  if (same) [...m.querySelectorAll('.cats,.run,.cards')].forEach((e, n) => x[n] && (e.scrollLeft = x[n])); line(false);
};
const flush = () => { if (waiting) draw(); };
/* Put each row on the chosen piece. smooth = he pressed Shuffle and should see it move */
const line = smooth => { for (const e of document.querySelectorAll('.lane')) { const b = [...e.children].find(c => c.dataset.id === (UI.now[e.dataset.k] || '')); if (!b) continue; e.dataset.auto = Date.now() + (smooth ? 900 : 200); e.scrollTo({ left: b.offsetLeft - e.offsetLeft - (e.clientWidth - b.offsetWidth) / 2, behavior: smooth ? 'smooth' : 'instant' }); mark(e); } };
const mark = e => { for (const c of e.children) { const on = c.dataset.id === (UI.now[e.dataset.k] || ''); c.classList.toggle('on', on); c.classList.toggle('keep', on && UI.keep.has(e.dataset.k)); } };
const settle = e => { if (Date.now() < Number(e.dataset.auto || 0)) return; const mid = e.scrollLeft + e.clientWidth / 2, b = [...e.children].reduce((p, c) => Math.abs(c.offsetLeft - e.offsetLeft + c.offsetWidth / 2 - mid) < Math.abs(p.offsetLeft - e.offsetLeft + p.offsetWidth / 2 - mid) ? c : p); if ((UI.now[e.dataset.k] || '') === b.dataset.id) return; UI.now[e.dataset.k] = b.dataset.id; mark(e); };
document.addEventListener('scroll', e => { const t = e.target; if (t.classList?.contains('lane')) { clearTimeout(t._s); t._s = setTimeout(() => settle(t), 110); } }, true);
addEventListener('pointerdown', () => { down = true; }, true); for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => setTimeout(() => { down = false; flush(); }, 60), true);
$('main').addEventListener('focusout', () => setTimeout(flush, 120));
const go = t => { UI.tab = t; draw(); scrollTo(0, 0); };

/* ---------- sheets ---------- */
let cur = null;
const show = (h, kind = '') => { const s = $('sheet'); s.dataset.kind = kind; s.innerHTML = h; if (!s.open) s.showModal(); s.scrollTop = 0; };
const bar = (t = '') => `<div class="top"><span class="soft" tabindex="-1" autofocus style="outline:0">${t}</span><button class="lk" data-a="close">Close</button></div>`;
const row = (t, c) => `<label><span>${t}</span>${c}</label>`, sel = (id, l, v) => `<select id="${id}">${l.map(x => `<option${x === v ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>`;
/* New photos: one question each, what is it? Color, dressiness and warmth are worked out from that. */
const sortNext = () => { const l = live().filter(i => i.name === NEW), i = l[0]; if (!i) { if (adding) show(`${bar()}<div class="in"><h2>Next one’s on its way</h2></div>`, 'waiting'); else if ($('sheet').open) $('sheet').close(); return; } cur = { id: i.id };
  show(`${bar(l.length > 1 || adding ? `${l.length + (adding ? adding.of - adding.n - 1 : 0) || 1} to go` : '')}<div class="in"><div class="mat hero${isRaw(i) ? ' raw' : ''}">${im(src(i))}</div><div class="kinds">${R.CATEGORIES.map(c => `<button data-a="kind" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div><div class="lks">${i.cutUrl ? `<button class="lk" data-a="raw">${i.useOriginal ? 'Use the cutout' : 'Use the original photo'}</button>` : ''}<button class="lk" data-a="delitem">Delete</button></div></div>`, 'sort'); };
const itemSheet = (id, v0) => { const i = byId(id); if (!i) return; cur = { id }; const v = { ...i, colors: i.colors.join(', '), dress: DRESS[i.dress], warmth: WARM[i.warmth], ...v0 }, n = wears(id), last = history.last[id], fit = history.fit[id]?.fit;
  show(`${bar()}<div class="in"><div class="mat hero${isRaw(i) ? ' raw' : ''}">${im(src(i), i.name)}</div><div class="lks" style="margin-top:-12px">${D.ai.ready && i.photo ? `<button class="lk" data-a="redo"${redo.busy === id || redo.list.includes(id) ? ' disabled' : ''}>${redo.busy === id || redo.list.includes(id) ? 'Redoing…' : i.aiCutUrl ? 'Redo again' : 'Redo with AI'}</button>` : ''}<button class="lk" data-a="own"${i.aiCutUrl ? '' : ' hidden'}>${i.useOwn ? 'Use the AI photo' : 'Use my own photo'}</button>${i.cutUrl && !isAi(i) ? `<button class="lk" data-a="raw">${i.useOriginal ? 'Use the cutout' : 'Use the original photo'}</button>` : ''}</div><div class="stack tight"><textarea class="name" id="e-name" rows="1" maxlength="60" aria-label="Name">${esc(v.name)}</textarea><p class="soft">${worn(n)}${last ? `, last on ${esc(day(last))}` : ''}${fit ? `. Last felt ${fit === 'Good' ? 'right' : esc(fit.toLowerCase())}` : ''}</p></div>
  <div class="rows">${row('Type', sel('e-category', R.CATEGORIES, v.category))}${row('Dressiness', sel('e-dress', DRESS.slice(1), v.dress))}${row('Warmth', sel('e-warmth', WARM.slice(1), v.warmth))}${row('Colors', `<input id="e-colors" value="${esc(v.colors)}">`)}${row('Pattern', `<input id="e-pattern" value="${esc(v.pattern)}">`)}${row('Fabric', `<input id="e-fabric" value="${esc(v.fabric)}">`)}${row('Cut', sel('e-fit', ['', ...FITS], v.fit || ''))}${row('Condition', sel('e-condition', COND, v.condition || 'Good'))}${row('Brand', `<input id="e-brand" value="${esc(v.brand)}">`)}${row('Notes', `<input id="e-notes" value="${esc(v.notes)}">`)}</div>
  <div class="lks">${i.retired ? '' : '<button class="lk" data-a="around">Wear it today</button>'}<button class="lk" data-a="retire">${i.retired ? 'Bring it back' : 'Retire it'}</button><button class="lk" data-a="delitem">Delete</button></div></div><div class="foot"><button class="btn" data-a="saveitem">Save</button></div>`, 'item'); };
const form = () => Object.fromEntries(['name', 'category', 'dress', 'warmth', 'colors', 'pattern', 'fabric', 'fit', 'condition', 'brand', 'notes'].map(k => [k, $('e-' + k).value.trim()]));
const wearSheet = () => { const L = cur.log; const keep = $('sheet').open && $('sheet').dataset.kind === 'log' ? $('sheet').scrollTop : 0;
  show(`${bar()}<div class="in">${board(L.items, 'div')}<div class="lks"><button class="lk" data-a="logmore">Change pieces</button></div><div><h3>How did it feel?</h3>${opts(['Loved it', 'Fine', 'Off'], L.feel, 'feel')}</div><details${Object.keys(L.fits).length ? ' open' : ''}><summary class="lk">Note how something fit</summary><div class="rows">${kept(L.items).map(i => `<div style="flex-wrap:wrap;gap:0 16px"><span class="g" style="flex-basis:9em">${esc(i.name)}</span>${opts(['Tight', 'Good', 'Loose'], L.fits[i.id], 'fits', ` data-id="${esc(i.id)}"`)}</div>`).join('')}</div></details><label class="lab" style="max-width:220px">Date<input class="line" type="date" id="l-date" max="${plus(1)}" value="${esc(L.date)}"></label>${L.id ? `<div><button class="lk" data-a="del" data-k="wear" data-id="${esc(L.id)}">Delete</button></div>` : ''}</div><div class="foot"><button class="btn" data-a="savewear"${L.items.length ? '' : ' disabled'}>${L.id ? 'Save' : 'Wearing this'}</button></div>`, 'log'); $('sheet').scrollTop = keep; };
const logIt = (items, o = {}) => { cur = { log: { items: [...items], feel: '', fits: {}, date: plus(0), ...o } }; wearSheet(); };
const inspSheet = id => { const i = D.inspo.find(x => x.id === id); if (!i) return; cur = { insp: id, less: !!i.less }; const url = /^https:\/\//i.test(i.text || '') ? i.text : '';
  show(`${bar()}<div class="in">${i.photoUrl ? `<img src="${esc(i.photoUrl)}" alt="" style="width:calc(100% + 40px);margin-inline:-20px;max-height:60dvh;object-fit:contain;background:var(--mat)">` : ''}<h2>${esc(i.title || (i.text ? short(i.text) : 'Not studied yet'))}</h2>${url ? `<div><a class="lk" href="${esc(url)}" target="_blank" rel="noopener">Open the page</a></div>` : ''}${i.lessons.length ? `<ul class="rule">${i.lessons.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}<label class="lab">What do you like about it?<textarea class="line" id="p-note" maxlength="300">${esc(i.note)}</textarea></label>${opts(['More like this', 'Less like this'], i.less ? 'Less like this' : 'More like this', 'less')}<div class="lks">${i.less ? '' : askClaude(`Recreate the look "${i.title || i.text || 'in my newest inspiration photo'}" from my closet inspiration using my own clothes, and send it to my Closet app.`, 'Recreate with Claude')}<button class="lk" data-a="del" data-k="inspo" data-id="${esc(id)}">Delete</button></div></div><div class="foot"><button class="btn" data-a="saveinsp">Save</button></div>`, 'insp'); };
const settingsSheet = () => { cur = {}; show(`${bar()}<div class="in"><h2>Settings</h2><label class="lab">City for the weather<input class="line" id="c-city" maxlength="80" autocomplete="address-level2" value="${esc(D.city?.name || '')}" placeholder="Boston, MA"></label><div class="rows"><button data-a="download"><span class="g">Download everything</span><span class="soft">${D.items.length} pieces</span></button><a href="https://github.com/db2025ai/accountability-tracker/blob/HEAD/docs/closet/BACKUP.md" target="_blank" rel="noopener" style="text-decoration:none"><span class="g">Nightly backup to Google Drive</span><span class="soft">Set up</span></a><button data-a="rekey"><span class="g">Change app key</span></button>${D.ai.ready ? `<button data-a="aiswitch"><span class="g">Redo photos with AI</span><span class="soft">${D.ai.on ? 'On' : 'Off'}</span></button>` : '<a href="https://github.com/db2025ai/accountability-tracker/blob/HEAD/docs/closet/AI-PHOTOS.md" target="_blank" rel="noopener" style="text-decoration:none"><span class="g">Redo photos with AI</span><span class="soft">Set up</span></a>'}</div><p class="soft small">Weather by <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a></p></div><div class="foot"><button class="btn" data-a="savecity">Save</button></div>`, 'settings'); };
$('sheet').addEventListener('close', () => { $('sheet').innerHTML = ''; $('sheet').dataset.kind = ''; cur = null; draw(); });
$('pick').addEventListener('close', () => { $('pick').innerHTML = ''; });
for (const d of [$('sheet'), $('pick')]) d.addEventListener('click', e => { if (e.target === d) d.close(); });
let P = null;
const pickPieces = (on, done) => { P = { on: new Set(on), done }; const l = live(); $('pick').innerHTML = `<div class="top"><span tabindex="-1" autofocus style="outline:0">Choose pieces</span><button class="lk" data-a="closepick">Cancel</button></div><div class="in">${R.CATEGORIES.map(c => [c, l.filter(i => i.category === c)]).filter(x => x[1].length).map(([c, x]) => `<div class="stack"><h3>${esc(c)}</h3><div class="grid" style="grid-template-columns:repeat(3,1fr);gap:16px 8px">${x.map(i => piece(i, { a: 'toggle', on: P.on.has(i.id) })).join('')}</div></div>`).join('')}</div><div class="foot"><button class="btn" data-a="pickdone">Done</button></div>`; $('pick').showModal(); $('pick').scrollTop = 0; };
let sure = ''; const twice = (b, k) => { if (sure === k) { sure = ''; return true; } sure = k; const t = b.textContent; b.textContent = 'Tap again to delete'; setTimeout(() => { if (sure === k) { sure = ''; if (b.isConnected) b.textContent = t; } }, 4000); return false; };

/* ---------- take it with you ---------- */
const csv = rows => rows.map(r => r.map(c => { const s = String(c ?? ''), v = /^[=+\-@]/.test(s) ? "'" + s : s; return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }).join(',')).join('\r\n');
const fileBytes = async (url, id) => { try { const r = await fetch(url); if (r.ok) return new Uint8Array(await r.arrayBuffer()); } catch { /* ask the server instead */ } const b = atob((await call('action', 'file', { id })).data.$bytes); return Uint8Array.from(b, c => c.charCodeAt(0)); };
const download = async b => {
  b.disabled = true; const say = b.querySelector('.soft'), enc = t => new TextEncoder().encode(t), safe = s => s.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'piece', files = [], tag = i => `${safe(i.name)} ${i.id.slice(-6)}`;
  try {
    let n = 0; for (const i of D.items) { for (const [k, u, dir] of [['photo', i.photoUrl, 'photos'], ['cut', i.cutUrl, 'cutouts'], ['aiCut', i.aiCutUrl, 'ai photos']]) if (u) { const d = await fileBytes(u, i[k]); files.push({ name: `${dir}/${tag(i)}.${d[0] === 0xff ? 'jpg' : d[0] === 0x89 ? 'png' : 'webp'}`, data: d }); } say.textContent = `${++n} of ${D.items.length}`; }
    for (const i of D.inspo) if (i.photoUrl) files.push({ name: `inspiration/${safe(i.title || 'look')} ${i.id.slice(-6)}.jpg`, data: await fileBytes(i.photoUrl, i.photo) });
    files.push({ name: 'clothes.csv', data: enc('\ufeff' + csv([['Name', 'Type', 'Colors', 'Pattern', 'Fabric', 'Dressiness', 'Warmth', 'Cut', 'Brand', 'Condition', 'Notes', 'Times worn', 'Last worn', 'Retired', 'Photo'], ...D.items.map(i => [i.name, i.category, i.colors.join(', '), i.pattern, i.fabric, DRESS[i.dress], WARM[i.warmth], i.fit, i.brand, i.condition, i.notes, wears(i.id), history.last[i.id] || '', i.retired ? 'Yes' : '', tag(i)])])) });
    files.push({ name: 'outfits.csv', data: enc('\ufeff' + csv([['Kind', 'Date', 'Name', 'Pieces', 'Feel'], ...D.wears.map(w => ['Worn', w.date, '', names(w.items), w.feel]), ...D.votes.map(o => [o.up ? 'Liked' : 'Skipped', '', o.name || '', names(o.items), '']), ...D.outfits.filter(o => o.kind === 'trip').map(o => ['Trip', '', o.name, names(o.items), ''])])) });
    files.push({ name: 'closet.json', data: enc(JSON.stringify({ ...D, items: D.items.map(({ photoUrl, cutUrl, aiCutUrl, ...i }) => i), inspo: D.inspo.map(({ photoUrl, ...i }) => i) }, null, 2)) });
    const f = new File([window.makeZip(files)], `Closet ${plus(0)}.zip`, { type: 'application/zip' }), u = URL.createObjectURL(f), url = `<div class="in" style="padding-top:20px"><h2>Your closet is ready</h2><div class="lks">${navigator.canShare?.({ files: [f] }) ? '<button class="lk" id="z-share">Save or share</button>' : ''}<a class="lk" href="${u}" download="${esc(f.name)}">Download</a></div><p class="soft">${(f.size / 1048576).toFixed(1)} MB</p></div>`;
    show(bar() + url, 'zip'); $('z-share')?.addEventListener('click', () => navigator.share({ files: [f] }).catch(() => {})); setTimeout(() => URL.revokeObjectURL(u), 6e5);
  } catch (e) { if (e instanceof Refused) ask(true); else toast('That didn’t finish. Try again on a good connection.'); if (b.isConnected) { b.disabled = false; say.textContent = `${D.items.length} pieces`; } }
};

/* ---------- the key ---------- */
const ask = wrong => { $('nav').hidden = true; if ($('sheet').open) $('sheet').close(); $('main').className = ''; $('main').innerHTML = `<form id="key" class="stack" style="gap:24px;max-width:460px;padding-top:12vh"><h1>Closet</h1><p>${wrong ? 'That key didn’t work. ' : ''}Paste your Life OS app key. In Life OS, open Settings and tap Copy app key.</p><input type="text" name="username" value="closet" autocomplete="username" hidden><input class="line" id="k" type="password" autocomplete="current-password" aria-label="App key" required><button class="btn">Open my closet</button></form>`; key = ''; };
document.addEventListener('submit', async e => { e.preventDefault(); if (e.target.id === 'plan') { const t = $('i-plan').value.trim(); $('i-plan').blur(); down = false; if (t) hear(t); else { UI.plan = null; store.set('closet_plan', null); if (UI.mode === 'plan') UI.mode = 'home'; UI.picks = null; draw(); } return; } if (e.target.id !== 'key') return; key = $('k').value.trim(); if (!key) return; const b = e.target.querySelector('.btn'); b.disabled = true; try { take(await call('query', 'load')); ready = true; store.set('closet_appKey', key); draw(); getWeather(); } catch (x) { if (x instanceof Refused) ask(true); else { b.disabled = false; toast('Couldn’t reach your closet. Check your connection.'); } } });

/* ---------- actions ---------- */
const A = {
  tab: (b, d) => go(d.v), add: () => $('f-add').click(), inspphoto: () => $('f-insp').click(), settings: settingsSheet,
  when: (b, d) => { UI.when = d.v === 'Tomorrow' ? 1 : 0; UI.sentSeen = ''; if (UI.mode === 'claude') UI.mode = 'home'; UI.picks = null; UI.tune = -1; draw(); },
  mode: (b, d) => { UI.mode = d.v; UI.around = ''; UI.missed = false; UI.picks = null; UI.tune = -1; draw(); scrollCards(0); },
  mic: listen, more: () => { const n = UI.picks.length; more(); draw(); if (UI.picks.length > n) scrollCards(n); else toast('That’s every combination for this kind of day.'); },
  undo: () => { const f = undo; undo = null; try { $('toast').hidePopover(); } catch { /* gone */ } f?.(); },
  thumb: (b, d) => {
    const n = Number(d.n), p = UI.picks[n], old = voteOf(p.ids), up = d.v === 'up'; UI.touched = true;
    if (old && old.up === up) { D.votes = D.votes.filter(v => v !== old); draw(); if (old.id) change('remove', { kind: 'vote', id: old.id }); return; }
    D.votes = [{ id: '', items: p.ids, up, mode: p.P.id, name: p.label || '' }, ...D.votes.filter(v => v !== old)]; learned = R.learn(D.votes, D.wears, D.items);
    const said = change('vote', { items: p.ids, up, mode: p.P.id, ...(p.label ? { name: p.label } : {}) });
    if (up) { draw(); return; }
    const next = make(p.P, 1, p.label)[0]; if (next) UI.picks[n] = next; else UI.picks.splice(n, 1); draw();
    toast('Skipped', 5000, async () => { const id = await said; if (next) UI.picks[n] = p; else UI.picks.splice(n, 0, p); draw(); if (typeof id === 'string') change('remove', { kind: 'vote', id }); });
  },
  tune: (b, d) => { UI.tune = Number(d.n); UI.touched = true; UI.keep.clear(); UI.tuneSeen = []; setNow(split(UI.picks[UI.tune].ids)); UI.tuneSeen.push(LANES.map(k => UI.now[k]).join('|')); draw(); },
  tuned: () => { const n = UI.tune, p = UI.picks[n], extra = p.ids.filter(i => !LANES.some(k => split(p.ids)[k]?.id === i)), ids = [...wearing(), ...extra.filter(i => byId(i)?.category === 'Accessories')]; if (!same(ids, p.ids)) UI.picks[n] = { ...p, ids, tip: '' }; UI.tune = -1; draw(); const e = document.querySelector('.cards'); if (e?.children[n]) e.scrollLeft = e.children[n].offsetLeft - e.offsetLeft - (e.clientWidth - e.children[n].offsetWidth) / 2; },
  shuffle: () => { const c = context(UI.picks[UI.tune].P), keep = Object.fromEntries([...UI.keep].map(k => [k, byId(UI.now[k]) || null])), o = R.pick(c, keep, [...UI.tuneSeen, LANES.map(k => UI.now[k]).join('|')]); if (!o) return; UI.tuneSeen = [...UI.tuneSeen, R.keyOf(o)].slice(-24); setNow(o); const missing = [...document.querySelectorAll('.lane')].some(e => ![...e.children].some(c => c.dataset.id === (UI.now[e.dataset.k] || ''))); missing ? draw() : line(true); },
  lane: (b, d) => { const e = b.parentElement, k = e.dataset.k; if ((UI.now[k] || '') !== d.id) { UI.now[k] = d.id; line(true); return; } UI.keep.has(k) ? UI.keep.delete(k) : UI.keep.add(k); mark(e); },
  wear: (b, d) => logIt(UI.picks[Number(d.n)].ids, { date: plus(UI.when) }), log: () => { cur = { log: { items: [], feel: '', fits: {}, date: plus(0) } }; pickPieces([], s => s.size && logIt(s)); }, logmore: () => pickPieces(cur.log.items, s => { cur.log.items = [...s]; wearSheet(); }),
  wearit: (b, d) => logIt((D.outfits.find(o => o.id === d.id) || D.votes.find(o => o.id === d.id)).items), feel: (b, d) => { cur.log.feel = cur.log.feel === d.v ? '' : d.v; wearSheet(); }, fits: (b, d) => { const f = cur.log.fits; f[d.id] === d.v ? delete f[d.id] : f[d.id] = d.v; wearSheet(); },
  savewear: async b => { const L = cur.log; b.disabled = true; const ok = await change('saveWear', { ...(L.id ? { id: L.id } : {}), date: L.date, items: L.items, ...(L.feel ? { feel: L.feel } : {}), fits: Object.entries(L.fits).filter(([i]) => L.items.includes(i)).map(([item, fit]) => ({ item, fit })) }); if (ok) { $('sheet').close(); toast('Logged', 1800); } else b.disabled = false; },
  worn: (b, d) => { const w = D.wears.find(x => x.id === d.id); logIt(w.items, { id: w.id, date: w.date, feel: w.feel || '', fits: Object.fromEntries(w.fits.map(f => [f.item, f.fit])) }); },
  outfit: (b, d) => { const o = D.votes.find(x => x.id === d.id); cur = {}; show(`${bar()}<div class="in">${board(o.items, 'div')}<p class="soft">${esc(names(o.items))}</p><div><button class="lk" data-a="del" data-k="vote" data-id="${esc(o.id)}">Remove from liked</button></div></div><div class="foot"><button class="btn" data-a="wearit" data-id="${esc(o.id)}">Wear</button></div>`, 'outfit'); },
  cat: (b, d) => { UI.cat = d.v; draw(); }, item: (b, d) => byId(d.id)?.name === NEW ? sortNext() : itemSheet(d.id), sort: sortNext, close: () => $('sheet').close(), closepick: () => $('pick').close(),
  kind: async (b, d) => { const i = byId(cur.id), [dress, warmth] = R.DEFAULTS[d.v]; for (const x of $('sheet').querySelectorAll('button')) x.disabled = true; const color = i.hex && !i.useOriginal ? R.colorName(i.hex) : ''; const wait = fresh.delete(i.id) && D.ai.on; const ok = await change('saveItem', { id: i.id, fields: { name: R.autoName(color && i.hex, d.v), category: d.v, dress, warmth, ...(color ? { colors: [color] } : {}) } }); if (ok && wait) redoAll([i.id]); if (ok || $('sheet').open) sortNext(); },
  saveitem: async b => { const v = form(), i = byId(cur.id); b.disabled = true; const ok = await change('saveItem', { id: cur.id, fields: { ...v, name: v.name.replace(/\s+/g, ' ') || i.name, colors: v.colors.split(',').map(s => s.trim()).filter(Boolean), dress: DRESS.indexOf(v.dress), warmth: WARM.indexOf(v.warmth), detailed: i.detailed || !!(v.fabric || v.pattern || v.notes) } }); if (ok) $('sheet').close(); else b.disabled = false; },
  redo: () => redoAll([cur.id]), redoall: () => redoAll(live().filter(i => i.photo && !i.aiCut && !i.useOwn && i.name !== NEW).map(i => i.id)),
  own: async () => { const id = cur.id, i = byId(id), v = form(); if (await change('saveItem', { id, fields: { useOwn: !i.useOwn } })) itemSheet(id, v); },
  aiswitch: async b => { b.disabled = true; await change('saveSettings', { aiOff: D.ai.on }); settingsSheet(); },
  raw: async () => { const id = cur.id, i = byId(id), v = $('sheet').dataset.kind === 'item' ? form() : null; if (await change('saveItem', { id, fields: { useOriginal: !i.useOriginal } })) v ? itemSheet(id, v) : sortNext(); },
  retire: async () => { const i = byId(cur.id); if (await change('saveItem', { id: i.id, fields: { retired: !i.retired } })) { $('sheet').close(); toast(i.retired ? 'Back in your closet' : 'Retired. Its history stays.'); } },
  delitem: async b => { const id = cur.id, was = $('sheet').dataset.kind; if (!twice(b, 'i' + id)) return; if (await change('removeItem', { id })) was === 'sort' ? sortNext() : $('sheet').close(); },
  around: () => { const i = byId(cur.id); $('sheet').close(); if (!slotOf(i)) { toast('Outfits are built around tops, pants, layers and shoes.'); return; } UI.when = 0; UI.around = i.id; if (UI.mode === 'claude') UI.mode = 'home'; UI.picks = null; UI.tune = -1; go('today'); },
  trip: (b, d) => { UI.trip = UI.trip === d.id ? '' : d.id; draw(); }, pack: (b, d) => { const t = D.trips.find(x => x.id === d.id); t.packed = t.packed.includes(d.v) ? t.packed.filter(x => x !== d.v) : [...t.packed, d.v]; draw(); change('pack', { id: t.id, packed: t.packed }); },
  del: async (b, d) => { if (!twice(b, d.k + d.id)) return; if (await change('remove', { kind: d.k, id: d.id })) if ($('sheet').open) $('sheet').close(); },
  words: async () => { const w = $('i-words').value; if (await change('saveSettings', { words: w })) { delete UI.words; toast('Saved', 1800); draw(); } },
  inspref: () => { cur = {}; show(`${bar()}<div class="in"><h2>Add a link or idea</h2><label class="lab">A page, a brand, a film, an era<textarea class="line" id="p-ref" maxlength="600" placeholder="1960s Ivy League campus style"></textarea></label></div><div class="foot"><button class="btn" data-a="saveref">Add</button></div>`, 'ref'); }, saveref: async b => { const t = $('p-ref').value.trim(); if (!t) return; b.disabled = true; if (await change('addInspo', { text: t })) $('sheet').close(); else b.disabled = false; },
  insp: (b, d) => inspSheet(d.id), less: (b, d) => { cur.less = d.v === 'Less like this'; for (const x of b.parentElement.children) x.setAttribute('aria-pressed', x === b); }, saveinsp: async b => { b.disabled = true; if (await change('saveInspo', { id: cur.insp, note: $('p-note').value, less: cur.less })) $('sheet').close(); else b.disabled = false; },
  savecity: async b => { const n = $('c-city').value.trim(); if (!n || n === D.city?.name) { $('sheet').close(); return; } b.disabled = true; let c = null; try { c = await setCity(n); } catch { toast('Couldn’t look that up. Check your connection.'); b.disabled = false; return; } if (!c) { toast('No city by that name.'); b.disabled = false; return; } if (await change('saveSettings', { city: c })) { store.set('closet_weather', null); weather = null; $('sheet').close(); getWeather(); } else b.disabled = false; },
  download, rekey: () => { store.set('closet_appKey', null); ask(false); },
  toggle: (b, d) => { const on = !P.on.has(d.id); on ? P.on.add(d.id) : P.on.delete(d.id); b.setAttribute('aria-pressed', on); }, pickdone: () => { const { on, done } = P; $('pick').close(); done(on); }
};
document.addEventListener('click', e => { down = false; const b = e.target.closest('[data-a]'); if (!b || b.disabled) return; if (typing()) document.activeElement.blur(); A[b.dataset.a]?.(b, b.dataset); });
document.addEventListener('input', e => { if (e.target.id === 'i-words') UI.words = e.target.value; });
document.addEventListener('toggle', e => { const k = e.target.dataset?.k; if (k && e.target.classList.contains('fold')) UI.open[k] = e.target.open; }, true);
document.addEventListener('change', async e => { const t = e.target;
  if (t.type === 'file') { const f = [...t.files]; t.value = ''; if (!f.length) return; if (t.id === 'f-add') { addPhotos(f); return; } let bad = 0; for (const x of f) try { const img = await open(x); if (!await change('addInspo', { photo: await upload(await jpeg(img, 1100)), ratio: img.naturalWidth / img.naturalHeight })) bad++; } catch { bad++; } if (bad) toast('Some photos couldn’t be added. Try them again.'); return; }
  if (t.id === 'l-date' && cur?.log) cur.log.date = t.value || plus(0); if (t.id === 's-sort') { UI.sort = t.value; t.blur(); draw(); } });
addEventListener('resize', () => line(false));
addEventListener('keydown', e => { if (e.key === 'Escape' && UI.tune >= 0 && !$('sheet').open) A.tuned(); });

/* ---------- start: the saved copy at once, then the server's ---------- */
document.addEventListener('visibilitychange', () => { if (!document.hidden) { check(); getWeather(); } }); setInterval(check, 25000);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
if (!key) ask(false); else {
  try { const d = JSON.parse(store.get('closet_data') || 'null'); if (d) { D = { ...EMPTY, ...d }; history = R.history(D.wears); learned = R.learn(D.votes, D.wears, D.items); } } catch { /* start empty */ }
  try { const p = JSON.parse(store.get('closet_plan') || 'null'); if (p && [plus(0), plus(1)].includes(p.date)) { UI.when = p.date === plus(1) ? 1 : 0; const x = R.readPlan(p.text, live()); if (x.plans.length || x.want.length || x.avoid.length || x.piece) { UI.plan = { ...x, text: p.text }; UI.mode = 'plan'; } } } catch { /* no plan */ }
  draw(); load().then(() => { store.set('closet_appKey', key); return getWeather(); }).catch(e => { if (e instanceof Refused) ask(true); else { if (!D.items.length) $('main').innerHTML = '<p class="soft">Couldn’t reach your closet. Check your connection, then reopen it.</p>'; else toast('Offline. Showing your last saved copy.'); } }); getWeather();
}
})();
