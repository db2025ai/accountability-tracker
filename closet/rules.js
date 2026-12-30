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
    /* told us not to put these together: the top and pants decide */
    for (const n of c.nopes || []) if (n.includes(o.top.id) && n.includes(o.pants.id) && (!o.layer || n.length < 4 || n.includes(o.layer.id))) s -= 1.2;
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
    const tops = cut(some('top', P.tops)), pants = cut(from('pants')), shoes = from('shoes').length ? cut(from('shoes')) : [null], layers = cut(k(keep, 'layer') ? [keep.layer] : R.layer.filter(i => !i || P.layers.includes(i.category)));
    const out = [];
    for (const top of tops) for (const p of pants) for (const layer of layers.length ? layers : [null]) for (const s of shoes) { const o = { layer, top, pants: p, shoes: s }; if (top && p && works(o)) out.push({ o, s: score(o, c) }); }
    return out.sort((a, b) => b.s - a.s);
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
  const autoName = (hex, category) => { const c = hex ? colorName(hex) : '', w = ONE[category] || 'piece'; return c ? `${c} ${w}` : w.charAt(0).toUpperCase() + w.slice(1); };

  const api = { CATEGORIES, DEFAULTS, PRESETS, TOPS, LAYERS, PANTS, lab, pair, colorName, autoName, history, rows, rank, pick, score, keyOf, works };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ClosetRules = api;
})(typeof window !== 'undefined' ? window : globalThis);
