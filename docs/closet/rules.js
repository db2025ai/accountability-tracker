/* Picks outfits without AI: plain rules over type, color, dressiness, warmth and what was worn lately.
   Runs in the page (window.ClosetRules) and in node for tests. CATEGORIES and DEFAULTS mirror
   convex/lib/closet.ts: change both together. */
(root => {
  const CATEGORIES = ['T-shirts', 'Shirts', 'Knitwear', 'Jackets', 'Blazers', 'Trousers', 'Jeans', 'Shorts', 'Shoes', 'Accessories'];
  const DEFAULTS = { 'T-shirts': [2, 1], Shirts: [3, 1], Knitwear: [3, 3], Jackets: [2, 3], Blazers: [4, 2], Trousers: [3, 2], Jeans: [2, 2], Shorts: [2, 1], Shoes: [2, 2], Accessories: [3, 2] };
  const ONE = { 'T-shirts': 'tee', Shirts: 'shirt', Knitwear: 'sweater', Jackets: 'jacket', Blazers: 'blazer', Trousers: 'trousers', Jeans: 'jeans', Shorts: 'shorts', Shoes: 'shoes', Accessories: 'accessory' };
  const TOPS = ['T-shirts', 'Shirts', 'Knitwear'], LAYERS = ['Knitwear', 'Jackets', 'Blazers'], PANTS = ['Trousers', 'Jeans', 'Shorts'];
  /* dress: how dressed up. tops/layers: what fits the day. inside: weather only matters a little. */
  const PRESETS = [
    { id: 'home', name: 'Work from home', dress: 2.8, tops: ['Shirts', 'Knitwear'], layers: ['Knitwear'], inside: true },
    { id: 'office', name: 'Office', dress: 3.5, tops: ['Shirts', 'Knitwear'], layers: ['Blazers', 'Knitwear', 'Jackets'] },
    { id: 'walk', name: 'Neighborhood walk', dress: 2.1, tops: TOPS, layers: ['Jackets', 'Knitwear'] },
    { id: 'out', name: 'Going out', dress: 3.4, tops: ['Shirts', 'Knitwear', 'T-shirts'], layers: ['Blazers', 'Jackets', 'Knitwear'] }
  ];

  /* ---- color ---- */
  const lab = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c > .04045 ? ((c + .055) / 1.055) ** 2.4 : c / 12.92);
    const f = t => t > .008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    const x = f((.4124 * r + .3576 * g + .1805 * b) / .95047), y = f(.2126 * r + .7152 * g + .0722 * b), z = f((.0193 * r + .1192 * g + .9505 * b) / 1.08883);
    const A = 500 * (x - y), B = 200 * (y - z);
    return { L: 116 * y - 16, a: A, b: B, C: Math.hypot(A, B), h: (Math.atan2(B, A) * 180 / Math.PI + 360) % 360 };
  };
  const apart = (p, q) => Math.hypot(p.L - q.L, p.a - q.a, p.b - q.b);
  const NAMES = [['White', '#f4f4f1'], ['Cream', '#ece3cd'], ['Light grey', '#c3c4c4'], ['Grey', '#8a8b8c'], ['Charcoal', '#4a4b4e'], ['Black', '#19191b'], ['Navy', '#20293f'], ['Dark blue', '#2d4468'], ['Blue', '#3f6aa6'], ['Blue', '#7890b2'], ['Light blue', '#a5bfda'], ['Teal', '#2f6b70'], ['Dark green', '#2a4434'], ['Green', '#4c7d51'], ['Sage', '#97a58c'], ['Grey green', '#586860'], ['Slate', '#5b6675'], ['Stone', '#9d9687'], ['Olive', '#66653f'], ['Khaki', '#b9a47c'], ['Tan', '#c39a6b'], ['Brown', '#6b4a33'], ['Dark brown', '#3d2b22'], ['Rust', '#9c4a2b'], ['Orange', '#d9782d'], ['Yellow', '#dfbd45'], ['Red', '#b02f33'], ['Burgundy', '#5d2230'], ['Pink', '#dba6ad'], ['Purple', '#62497c'], ['Lavender', '#b3a6cb']].map(([n, h]) => [n, lab(h)]);
  /* A muted color is still a color: grey names lose ground as soon as there's a hue to see */
  const colorName = hex => { const c = lab(hex); return NAMES.reduce((best, n) => { const d = Math.hypot((c.L - n[1].L) * .8, c.a - n[1].a, c.b - n[1].b) + (n[1].C < 4 ? Math.max(0, c.C - 5) * 2.5 : 0); return d < best[0] ? [d, n[0]] : best; }, [1e9, ''])[1]; };
  const isBlack = c => c.L < 22 && c.C < 9, isNavy = c => c.L < 34 && c.h > 235 && c.h < 305 && c.C >= 6, isBrown = c => c.L < 48 && c.C > 9 && c.h > 25 && c.h < 85;
  const isNeutral = c => c.C < 13 || (c.h > 235 && c.h < 300 && (c.L < 46 || c.C < 22)) || (c.h > 45 && c.h < 105 && c.C < 38);
  /* How well two pieces sit together by color, 0 to 1 */
  const pair = (x, y) => {
    if (!x.hex || !y.hex) return .6;
    const p = lab(x.hex), q = lab(y.hex), d = apart(p, q), dL = Math.abs(p.L - q.L), n = isNeutral(p) + isNeutral(q);
    if ((isBlack(p) && isNavy(q)) || (isBlack(q) && isNavy(p))) return .35;
    if ((isBlack(p) && isBrown(q)) || (isBlack(q) && isBrown(p))) return .4;
    if (d < 5) return .5;              /* the same color on purpose */
    if (d < 14) return .25;            /* close but not quite reads as a mistake */
    if (n === 2) return Math.min(1, .74 + dL / 220);
    if (n === 1) return Math.min(1, .72 + dL / 260);
    const h = Math.min(Math.abs(p.h - q.h), 360 - Math.abs(p.h - q.h)), loud = Math.max(0, (p.C + q.C) / 2 - 28) / 70;
    return Math.max(.05, (h < 28 ? .62 : h < 60 ? .5 : h < 130 ? .3 : .48) + dL / 400 - loud);
  };

  /* ---- what the day asks for ---- */
  const cold = w => !w ? null : w.high < 45 ? 3 : w.high < 60 ? 2.5 : w.high < 70 ? 1.8 : w.high < 80 ? 1.2 : 1;
  const history = wears => {
    const last = {}, fit = {}, combos = [];
    for (const w of wears) { for (const i of w.items) if (!last[i] || w.date > last[i]) last[i] = w.date; for (const f of w.fits || []) if (!fit[f.item] || w.date >= fit[f.item].date) fit[f.item] = { date: w.date, fit: f.fit }; combos.push({ date: w.date, feel: w.feel, items: new Set(w.items) }); }
    return { last, fit, combos };
  };
  const days = (a, b) => Math.round((new Date(b + 'T12:00') - new Date(a + 'T12:00')) / 864e5);

  /* ---- what he likes ----
     Every thumbs up, thumbs down and logged outfit votes on what the outfit was made of: the pieces, which
     pieces met, their colors, their types, and how dressed up it was for that kind of day. A thumbs down is
     spread thin across all of those, so it takes a few before anything is really held against a piece. */
  const FAMILY = { 'Dark blue': 'Navy', 'Dark brown': 'Brown', Tan: 'Khaki', Charcoal: 'Grey', 'Light grey': 'Grey', Slate: 'Grey', 'Dark green': 'Green', 'Grey green': 'Green', Cream: 'White', Stone: 'Khaki' };
  const family = i => { const n = i.hex ? colorName(i.hex) : ''; return FAMILY[n] || n; };
  const traits = (o, mode, dress) => {
    const t = [], both = (k, a, b, f) => { if (a && b && f(a) && f(b)) t.push(k + ':' + f(a) + '+' + f(b)); };
    for (const i of [o.layer, o.top, o.pants, o.shoes]) if (i) t.push('i:' + i.id);
    for (const [a, b] of [[o.layer, o.top], [o.top, o.pants], [o.pants, o.shoes]]) { both('p', a, b, i => i.id); both('t', a, b, i => i.category); both('c', a, b, family); }
    if (mode && dress) { const l = [o.layer, o.top, o.pants, o.shoes].filter(Boolean), d = l.reduce((s, i) => s + i.dress, 0) / l.length - dress; t.push('d:' + mode + ':' + (d > .35 ? 'up' : d < -.35 ? 'down' : 'on')); }
    return t;
  };
  const WEIGHT = { i: .3, p: .7, t: .4, c: .35, d: .35 };
  const asOutfit = l => { const up = l.filter(i => TOPS.includes(i.category) || LAYERS.includes(i.category)).sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category)), pants = l.find(i => PANTS.includes(i.category)); return up.length && pants ? { layer: up.length > 1 ? up[0] : null, top: up[up.length - 1], pants, shoes: l.find(i => i.category === 'Shoes') || null } : null; };
  const ORDER = ['Jackets', 'Blazers', 'Knitwear', 'Shirts', 'T-shirts'];
  const learn = (votes, wears, items) => {
    const by = new Map(items.map(i => [i.id, i])), got = {}, said = {};
    const add = (ids, w, mode) => { const o = asOutfit(ids.map(i => by.get(i)).filter(Boolean)); if (!o) return; const P = PRESETS.find(p => p.id === mode); for (const t of traits(o, mode, P && P.dress)) { const g = got[t] ||= [0, 0]; g[0] += w; g[1] += Math.abs(w); } return o; };
    for (const v of votes) { const o = add(v.items, v.up ? 1 : -1, v.mode); if (o) said[keyOf(o)] = v.up; }
    for (const w of wears) add(w.items, w.feel === 'Loved it' ? 1.2 : w.feel === 'Off' ? -1.2 : .3);
    return { got, said };
  };
  const taste = (o, c) => {
    let s = 0; for (const t of traits(o, c.preset.id, c.preset.dress)) { const g = c.taste.got[t]; if (g) s += WEIGHT[t[0]] * g[0] / (g[1] + 2.5); }
    const said = c.taste.said[keyOf(o)]; return Math.max(-1.4, Math.min(1.1, s)) - (said === false ? 2 : 0);
  };
  /* The same thing in words, once there's enough to go on: { like: [...], skip: [...] } */
  const MANY = { 'T-shirts': 'tees', Shirts: 'shirts', Knitwear: 'sweaters', Jackets: 'jackets', Blazers: 'blazers', Trousers: 'trousers', Jeans: 'jeans', Shorts: 'shorts', Shoes: 'shoes' };
  const patterns = (learned, items) => {
    const like = [], skip = [], cap = s => s.charAt(0).toUpperCase() + s.slice(1);
    for (const [t, [sum, n]] of Object.entries(learned.got)) {
      const v = sum / n; if (n < 3 || Math.abs(v) < .5 || 'pd'.includes(t[0])) continue; const [a, b] = t.slice(2).split('+');
      if (t[0] === 't' && b === 'Shoes') continue;
      const say = t[0] === 'i' ? (items.find(i => i.id === a) || {}).name : t[0] === 'c' ? (a === b ? `${a} with more ${a.toLowerCase()}` : `${a} with ${b.toLowerCase()}`) : cap(`${MANY[a]} ${PANTS.includes(b) ? 'with' : 'over'} ${MANY[b]}`);
      if (say) (v > 0 ? like : skip).push([Math.abs(v) * Math.log(1 + n), say]);
    }
    const top = l => l.sort((a, b) => b[0] - a[0]).slice(0, 5).map(x => x[1]); return { like: top(like), skip: top(skip) };
  };

  /* One outfit's score. o = { layer?, top, pants, shoes? } */
  const score = (o, c) => {
    const on = [o.layer, o.top, o.pants, o.shoes].filter(Boolean), P = c.preset, need = cold(c.weather);
    const color = .42 * pair(o.top, o.pants) + (o.layer ? .24 * pair(o.layer, o.top) + .14 * pair(o.layer, o.pants) : .38 * pair(o.top, o.pants)) + (o.shoes ? .2 * pair(o.shoes, o.pants) : .13);
    const d = on.map(i => i.dress), dress = 1 - on.reduce((s, i) => s + Math.min(1.5, Math.abs(i.dress - P.dress)), 0) / on.length / 1.5, spread = Math.max(...d) - Math.min(...d);
    let s = 1.15 * color + .8 * dress - (spread > 2 ? .5 : spread > 1 ? .12 : 0);
    if (need) {
      const inside = P.inside ? Math.min(need, 2.3) : need, up = o.layer ? Math.min(3, Math.max(o.layer.warmth, o.top.warmth) + .4) : o.top.warmth;
      s -= Math.abs(inside - up) * (P.inside ? .14 : .3);
      if (o.pants.category === 'Shorts') s -= c.weather.high < 70 ? 1.5 : 0; else if (c.weather.high > 84 && o.pants.warmth > 1) s -= .15;
      if (c.weather.wet && o.shoes && /suede|canvas/i.test((o.shoes.fabric || '') + ' ' + o.shoes.name)) s -= .35;
    } else if (o.pants.category === 'Shorts') s -= .3;
    if (o.pants.category === 'Shorts') { if (o.shoes && o.shoes.dress > 2) s -= .4; if (need && c.weather.high >= 78 && P.id === 'walk') s += .2; }
    if (on.filter(i => i.pattern && !/^solid$/i.test(i.pattern)).length > 1) s -= .35;
    if (P.id === 'home' && o.layer && o.top.category === 'T-shirts') s -= .1;
    /* he already falls back on a plain tee with jeans */
    if (o.top.category === 'T-shirts' && o.pants.category !== 'Trousers' && !o.layer) s -= .3;
    const h = c.history, ids = on.map(i => i.id);
    for (const i of on) {
      const since = h.last[i.id] ? days(h.last[i.id], c.date) : 99, top = i === o.top || i === o.layer;
      if (since >= 0) s -= since < 2 ? (top ? .5 : .12) : since < 6 ? (top ? .22 : .04) : since > 30 ? -.07 : 0;
      if (h.fit[i.id] && h.fit[i.id].fit !== 'Good') s -= .3;
      if (i.condition === 'Showing wear' && P.dress > 3) s -= .15;
    }
    for (const w of h.combos) {
      if (!ids.every(i => w.items.has(i))) continue;
      const since = days(w.date, c.date); if (since >= 0 && since < 14) s -= .5;
      s += w.feel === 'Loved it' ? .2 : w.feel === 'Off' ? -.6 : 0;
    }
    if (c.taste) s += taste(o, c);
    return s;
  };

  /* The pieces each row can show today, likeliest first. A null layer means going without one. */
  const rows = c => {
    const P = c.preset, need = cold(c.weather), ok = c.items.filter(i => !i.retired && i.condition !== 'Time to replace');
    const near = (a, b) => Math.abs(a.dress - P.dress) - Math.abs(b.dress - P.dress);
    const first = (list, order) => { const l = ok.filter(i => list.includes(i.category)).sort(near); return [...l.filter(i => order.includes(i.category)), ...l.filter(i => !order.includes(i.category))]; };
    const outside = !P.inside && need && need >= 2.5, layers = first(LAYERS, P.layers).filter(i => P.inside ? i.category === 'Knitwear' : true);
    const pants = ok.filter(i => PANTS.includes(i.category)).sort(near);
    return { layer: outside && layers.length ? [...layers, null] : [null, ...layers], top: first(TOPS, P.tops), pants, shoes: ok.filter(i => i.category === 'Shoes').sort(near) };
  };
  const works = o => !(o.layer && o.top && (o.layer.id === o.top.id || (o.layer.category === 'Knitwear' && o.top.category === 'Knitwear')));

  /* Every sensible outfit, best first. keep = { top: item, ... } holds pieces he has pinned. */
  const rank = (c, keep = {}) => {
    const R = rows(c), P = c.preset, N = 12;
    const from = (k, allowed) => k in keep ? [keep[k]] : (allowed ? R[k].filter(i => !i || allowed.includes(i.category)) : R[k]);
    const some = (k, allowed) => { const a = from(k, allowed); return a.some(Boolean) ? a : from(k); };
    /* Freshest first within the cut, so a big closet isn't stuck on its first dozen shirts */
    const cut = l => l.length <= N ? l : [...l].sort((a, b) => !a ? -1 : !b ? 1 : (c.history.last[a.id] || '').localeCompare(c.history.last[b.id] || '') || Math.abs(a.dress - P.dress) - Math.abs(b.dress - P.dress)).slice(0, N);
    const tops = cut(some('top', [...P.tops, ...(c.want || [])])), pants = cut(from('pants')), shoes = from('shoes').length ? cut(from('shoes')) : [null], layers = cut(k(keep, 'layer') ? [keep.layer] : R.layer.filter(i => !i || P.layers.includes(i.category) || (c.want || []).includes(i.category)));
    const out = [];
    for (const top of tops) for (const p of pants) for (const layer of layers.length ? layers : [null]) for (const s of shoes) { const o = { layer, top, pants: p, shoes: s }; if (top && p && works(o)) out.push({ o, s: score(o, c) }); }
    /* What he asked for by name is a must, as long as something fits it */
    const has = (x, cat) => Object.values(x.o).some(i => i && i.category === cat), must = (l, f) => { const m = l.filter(f); return m.length ? m : l; };
    let left = out; for (const cat of c.avoid || []) left = must(left, x => !has(x, cat)); for (const cat of c.want || []) left = must(left, x => has(x, cat));
    return left.sort((a, b) => b.s - a.s);
  };
  const k = (o, key) => Object.prototype.hasOwnProperty.call(o, key);
  const keyOf = o => [o.layer, o.top, o.pants, o.shoes].map(i => i ? i.id : '').join('|');
  /* The best one the first time, then a good one he hasn't just seen */
  const pick = (c, keep, seen = [], random = Math.random) => {
    const all = rank(c, keep); if (!all.length) return null;
    if (!seen.length) return all[0].o;
    const good = all.filter(x => x.s > all[0].s - .45 && !seen.includes(keyOf(x.o))), pool = good.length ? good : all.filter(x => !seen.slice(-1).includes(keyOf(x.o)));
    if (!pool.length) return all[0].o;
    /* Prefer a visible change: a different top than the last one, when there is one */
    const lastTop = (seen[seen.length - 1] || '').split('|')[1], other = pool.filter(x => x.o.top.id !== lastTop), from = (other.length && !k(keep || {}, 'top') ? other : pool).slice(0, 14);
    return from[Math.floor(random() ** 1.6 * from.length)].o;
  };
  /* n outfits that differ from each other, best first. seen = outfit keys already shown */
  const suggest = (c, n = 3, keep = {}, seen = []) => {
    const all = rank(c, keep), fresh = all.filter(x => !seen.includes(keyOf(x.o))), pool = (fresh.length ? fresh : all).slice(0, 400), out = [];
    while (out.length < n && pool.length) {
      let at = 0, best = -1e9;
      pool.forEach((x, k) => { const like = out.reduce((s, y) => s + (y.top === x.o.top ? .4 : 0) + (y.pants === x.o.pants ? .22 : 0) + (y.layer && y.layer === x.o.layer ? .22 : 0) + (y.shoes && y.shoes === x.o.shoes ? .06 : 0), 0); if (x.s - like > best) { best = x.s - like; at = k; } });
      out.push(pool.splice(at, 1)[0].o);
    }
    return out;
  };

  /* ---- his day, in his words ----
     Finds plans it knows in a sentence he typed or dictated. [what he might say, what to call it, the kind of day, how dressed up, more] */
  const PLANS = [
    [/\b(work(ing)? from home|wfh|home (all|most of the) day|stay(ing)? (at )?home|at home( all day)?)\b/, 'work from home', 'home', 2.8],
    [/\b(board (meeting|call|prep|session)|investors?|investor call|interview|pitch(ing)?|keynote|on stage|speaking at)\b/, 'big meeting', 'office', 4],
    [/\b(video|zoom|teams|facetime|phone|conference)? ?(calls?|zooms?|video meetings?)\b/, 'calls', 'home', 3],
    [/\b(office|on-?site|in person|co-?working)\b/, 'office', 'office', 3.5],
    [/\b(meetings?|client|customer|presentation|presenting|conference|offsite|networking)\b/, 'meetings', 'office', 3.6],
    [/\b(wedding|black tie|gala|funeral|memorial|baptism|christening|ceremony)\b/, 'formal event', 'out', 4.6],
    [/\b(anniversary|date night|(nice|fancy|good) (dinner|restaurant|place)|steakhouse|cocktails?|theater|theatre|opera|symphony|holiday party)\b/, 'dressy night out', 'out', 3.9, 'eve'],
    [/\b(dinner|supper|date|restaurant|going out|out later|night out)\b/, 'dinner', 'out', 3.4, 'eve'],
    [/\b(drinks|bar|brewery|happy hour|concert|show|party|comedy|birthday)\b/, 'night out', 'out', 3, 'eve'],
    [/\b(lunch|brunch|coffee|breakfast)\b/, 'lunch', 'out', 2.8],
    [/\b(museum|gallery|shopping|church|movies?)\b/, 'out and about', 'out', 2.8],
    [/\b(airport|flight|flying|train|travell?ing|road trip|long drive)\b/, 'travel', 'walk', 2.5],
    [/\b(playground|park|zoo|day-?care|school|pick(ing)?[ -]?up|drop(ping)?[ -]?off|kids?|toddler|errands?|grocer(y|ies)|store|market|walk(ing)?|stroll|dog|farm|hik(e|ing)|yard ?work|game|stadium)\b/, 'neighborhood', 'walk', 2.1, 'air']
  ];
  const KIND = [[/\b(jeans|denim)\b/, 'Jeans'], [/\bshorts\b/, 'Shorts'], [/\b(chinos|trousers|slacks|khakis)\b/, 'Trousers'], [/\b(blazer|sport ?coat|suit jacket)\b/, 'Blazers'], [/\b(sweaters?|knits?|cardigan|quarter[- ]zip)\b/, 'Knitwear'], [/\b(button[- ]?(down|up)s?|oxford|collared( shirt)?|dress shirts?)\b/, 'Shirts'], [/\b(t-?shirts?|tees?)\b/, 'T-shirts'], [/\b(jacket|coat)\b/, 'Jackets']];
  const CALL = { dog: 'dog walk', zoom: 'zoom calls', teams: 'calls', kids: 'the kids', kid: 'the kids', toddler: 'the kids', date: 'a date', walking: 'walk', bar: 'drinks' };
  const readPlan = (said, items = []) => {
    const t = ' ' + String(said).toLowerCase().replace(/[\u2019']/g, '').replace(/\s+/g, ' ') + ' ', found = [], used = [];
    const clause = at => { const a = Math.max(...[',', '.', ';', ' then ', ' but ', ' and '].map(m => t.lastIndexOf(m, at - 1))), ends = [',', '.', ';', ' then ', ' but ', ' and '].map(m => t.indexOf(m, at)).filter(n => n > 0); return [t.slice(Math.max(0, a), at), t.slice(at, ends.length ? Math.min(...ends) : t.length)]; };
    const off = before => /\b(no|not|nothing|without|skip(ping)?|cancell?ed|never|dont|wont|isnt|arent|instead of|avoid|sick of|tired of)\b[^,.;]{0,22}$/.test(before);
    const eve = s => /\b(tonight|evening|night|later|after work|(at )?([5-9]|10)( ?pm|:\d\d ?pm)|at [5-9]\b(?! ?(am|:\d\d ?am)))\b/.test(s) && !/\b(am|morning|lunch)\b/.test(s);
    const dressy = /\b(dress(ed)? up|dressy|dressier|fancy|sharp|polished|impress)\b/.test(t) ? .5 : /\b(casual|laid[- ]back|comfy|comfortable|relaxed|dress(ed)? down|low[- ]key)\b/.test(t) ? -.5 : 0;
    for (const [re, name, base, dress, more] of PLANS) for (const m of t.matchAll(new RegExp(re.source, 'g'))) {
      const at = m.index, end = at + m[0].length; if (used.some(([a, b]) => at < b && end > a)) continue; used.push([at, end]);
      const [before, after] = clause(at); if (off(before) || found.some(f => f.kind === name)) continue;
      const word = m[0].trim(); found.push({ at, kind: name, name: /^wfh$|^work(ing)? from|^at home|^stay|^home /.test(word) ? 'work from home' : /^pick/.test(word) ? 'pickup' : /^drop/.test(word) ? 'drop-off' : CALL[word] || word, base, dress: Math.max(1.5, Math.min(5, dress + dressy)), evening: base !== 'home' && (more === 'eve' ? !/\b(noon|lunch|afternoon|matinee|morning)\b/.test(before + after) : eve(before + after)), air: more === 'air' });
    }
    /* meetings on a day at home are on camera */
    if (found.some(f => f.kind === 'work from home') && !found.some(f => f.kind === 'office')) for (const f of found) if (f.kind === 'meetings') { f.base = 'home'; f.dress = 3.2 + dressy; }
    found.sort((a, b) => a.at - b.at);
    const want = [], avoid = []; for (const [re, cat] of KIND) { const m = t.match(re); if (m) (off(clause(m.index)[0]) ? avoid : want).push(cat); }
    const piece = items.filter(i => i.name.length > 5 && t.includes(' ' + i.name.toLowerCase().replace(/'/g, ''))).filter(i => !off(clause(t.indexOf(i.name.toLowerCase()))[0]))[0] || null;
    return { plans: found, want, avoid, piece, tomorrow: /\btomorrow\b/.test(t) };
  };
  /* The plans as one or two things to dress for, plus one that covers both when they're close enough */
  const occasions = plans => {
    const base = id => PRESETS.find(p => p.id === id);
    const one = (l, name) => { const top = l.reduce((a, b) => b.dress > a.dress ? b : a), P = base(top.base); return { ...P, name: name || (l.length === 1 ? l[0].name : l.map(x => x.name).slice(0, 2).join(' and ')), dress: l.length > 1 ? top.dress - .15 : top.dress, inside: l.every(x => x.base === 'home'), layers: l.every(x => x.base === 'home') ? P.layers : [...new Set([...P.layers, 'Jackets'])].filter(x => top.dress < 4 || x !== 'Jackets' || P.id === 'walk'), evening: l.every(x => x.evening) }; };
    /* A dog walk and a wedding on the same day are two outfits */
    const low = Math.min(...plans.map(p => p.dress)), high = Math.max(...plans.map(p => p.dress));
    if (plans.length > 1 && high - low > 1.7 && !plans.some(p => p.evening)) return [one(plans.filter(p => high - p.dress > 1)), one(plans.filter(p => high - p.dress <= 1))];
    const day = plans.filter(p => !p.evening), night = plans.filter(p => p.evening); if (!day.length || !night.length) return plans.length ? [one(plans)] : [];
    const d = one(day), n = one(night); if (n.dress - d.dress > 1.35) return [d, n];
    return [{ ...n, name: 'all day', dress: (d.dress + n.dress * 1.4) / 2.4, tops: d.tops.filter(x => n.tops.includes(x)), inside: false, evening: false }, d, n];
  };
  /* An evening is colder than the day's high */
  const weatherFor = (w, evening) => w && evening ? { ...w, high: Math.round((w.high + w.low) / 2) } : w;

  const autoName = (hex, category) => { const c = hex ? colorName(hex) : '', w = ONE[category] || 'piece'; return c ? `${c} ${w}` : w.charAt(0).toUpperCase() + w.slice(1); };

  const api = { CATEGORIES, DEFAULTS, PRESETS, TOPS, LAYERS, PANTS, lab, pair, colorName, autoName, history, rows, rank, pick, suggest, score, keyOf, works, asOutfit, learn, patterns, readPlan, occasions, weatherFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ClosetRules = api;
})(typeof window !== 'undefined' ? window : globalThis);
