// Browser checks for scoring, yesterday catch-up, badge, reminders settings and the service worker.
// Run after `python3 build_docs.py`:  node tests/app.test.mjs
// Uses Playwright (local install, or PLAYWRIGHT_PATH); Chart.js is stubbed and the clock is fixed.
import { createRequire } from 'module';
import http from 'http';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require(process.env.PLAYWRIGHT_PATH || '/opt/node22/lib/node_modules/playwright'); }
const { chromium } = playwright;

// Serve docs/ at /accountability-tracker/ like GitHub Pages
const DOCS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs');
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.json': 'application/json' };
const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/accountability-tracker\/?/, '') || 'index.html';
    const file = path.join(DOCS, rel);
    if (!file.startsWith(DOCS) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(fs.readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;
const BASE = `${ORIGIN}/accountability-tracker/`;
const TZ = 'America/New_York';
let failures = 0;
const check = (name, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      expected ${JSON.stringify(expected)}\n      got      ${JSON.stringify(actual)}`}`);
};

// ---- Seed data ----
const goal = (category, name, target, extra = {}) => ({ category, name, target, ...extra });
const goals = [
    goal('Morning Protocol', 'Skincare AM', 'daily'),
    goal('Morning Protocol', 'Up by 7:15AM', 'weekdays'),
    goal('Evening Protocol', 'In bed by 11:15PM', 'weeknights'),
    goal('Evening Protocol', 'Meditate (3-5 min, long exhales)', 'daily'),
    goal('Physical Health', '2 Strength Training', 'x2'),
    goal('Physical Health', '2 Cardio Training (1 swim)', 'x2'),
    goal('Midday Protocol', 'Cold shower finish 60s', 'x1'),
    goal('Physical Health', '1 Night of Drinking, 2 drinks max', 'x1 max'),
    goal('Budgeting', 'Buy lunch max x2/weekdays', 'x2'),
    goal('Budgeting', 'Sunday Money Date with Chelsey', 'weekly'),
    goal('Monthly', 'Review financial health (expenses, savings)', 'monthly'),
    goal('Mental Health', 'Written Journaling 10 min x2 (Wed & Sat)', 'x2', { days: [3, 6] }),
];
// Local-midnight Sunday in Chicago, like createNewWeek stores it
const sunday = (ymd) => new Date(`${ymd}T05:00:00Z`).toISOString(); // CDT (UTC-5)
const week = (ymd, rows, extra = {}) => ({
    startDate: sunday(ymd),
    entries: Object.fromEntries(goals.map((g, i) => [i, {
        goal: { category: g.category, name: g.name, target: g.target },
        tracking: rows[g.name] ? [...rows[g.name]] : ['', '', '', '', '', '', ''],
        ...(g.name === 'Meditate (3-5 min, long exhales)' && extra.manualMeditate ? { manual: extra.manualMeditate } : {})
    }])),
    ...(extra.vacationDays ? { vacationDays: extra.vacationDays } : {})
});

// Pre-cutover week (Oct 4): legacy math
const W0 = week('2026-10-04', {
    'Skincare AM': ['X', '', 'X', '1', '', '', ''],
    'In bed by 11:15PM': ['X', 'X', '', '', '', '', ''],
    '2 Strength Training': ['', '', '', '', '', '', ''],
    '1 Night of Drinking, 2 drinks max': ['X', '', '', '', '', '', ''],
    'Buy lunch max x2/weekdays': ['', 'X', '', '', '', '', ''],
});
// Cutover week (Oct 11) — "today" is Tue Oct 13 (dayIdx 2)
const W1 = week('2026-10-11', {
    'Skincare AM': ['X', '', '', '', '', '', ''],
    'Up by 7:15AM': ['', '', 'X', '', '', '', ''],
    'In bed by 11:15PM': ['X', '1', '', '', '', '', ''],
    'Meditate (3-5 min, long exhales)': ['-', 'X', '', '', '', '', ''],
    '2 Strength Training': ['', 'X', '', '', '', '', ''],
    '2 Cardio Training (1 swim)': ['X', 'X', '', '', '', '', ''],
    '1 Night of Drinking, 2 drinks max': ['X', 'X', '', '', '', '', ''],
    'Buy lunch max x2/weekdays': ['', 'X', '', '', '', '', ''],
}, { manualMeditate: 1 });

const seed = {
    goals,
    categories: ['Morning Protocol', 'Midday Protocol', 'Evening Protocol', 'Mental Health', 'Physical Health', 'Budgeting', 'Monthly'],
    weeks: [W0, W1],
    transactions: [], accounts: [], budgets: {}, habits: [], habitLog: {}, adhocTasks: [], healthLog: [],
    journalEntries: [], weeklyReviews: [], eveningReflections: [], activityLog: [],
    settings: { defaultBudgets: {} } // no scoringCutover on purpose: normalizeData should add it
};

const CHART_STUB = `window.Chart = class { constructor(canvas, cfg) { (window.__charts ||= {})[canvas.id] = cfg; } destroy() {} };`;

const browser = await chromium.launch({ channel: 'chromium' }); // new headless: supports notifications

async function newPage({ width = 1280, seedData = seed, time = '2026-10-13T15:00:00-05:00', notifications = false, init = null } = {}) {
    const context = await browser.newContext({ timezoneId: TZ, viewport: { width, height: 900 } });
    if (init) await context.addInitScript(init);
    if (notifications) await context.grantPermissions(['notifications'], { origin: ORIGIN });
    await context.route('**/vendor/chart.umd.js', r => r.fulfill({ contentType: 'application/javascript', body: CHART_STUB }));
    await context.addInitScript(([data]) => {
        if (!localStorage.getItem('__seeded')) {
            localStorage.setItem('lifeOSData', data);
            localStorage.setItem('__seeded', '1');
        }
        // Record badge calls
        window.__badge = [];
        navigator.setAppBadge = (n) => { window.__badge.push(n); return Promise.resolve(); };
        navigator.clearAppBadge = () => { window.__badge.push(0); return Promise.resolve(); };
    }, [JSON.stringify(seedData)]);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.clock.setFixedTime(new Date(time));
    await page.goto(BASE);
    await page.waitForFunction(() => window.lifeOS);
    return { context, page, errors };
}

const score = (page, weekIdx, name) => page.evaluate(([wi, n]) => {
    const w = lifeOS.data.weeks[wi];
    const e = Object.values(w.entries).find(x => x.goal.name === n);
    const s = lifeOS.scoreEntry(w, e);
    return { done: s.done, expected: s.expected, misses: s.misses };
}, [weekIdx, name]);

// ================= Scenario 1: Tue Oct 13, mid cutover week =================
{
    const { context, page, errors } = await newPage();
    console.log('\n— Tue Oct 13, 3pm (cutover week in progress) —');
    check('cutover stored in settings', await page.evaluate(() => lifeOS.data.settings.scoringCutover), '2026-10-11');
    check('W0 (Oct 4) is legacy, W1 (Oct 11) is cutover', await page.evaluate(() => lifeOS.data.weeks.map(w => lifeOS.isCutoverWeek(w))), [false, true]);

    // Legacy week: ✓ ÷ marked cells, explicit strikes only (blanks ignored)
    check('legacy daily: 2✓ of 3 marked, 1 explicit strike', await score(page, 0, 'Skincare AM'), { done: 2, expected: 3, misses: 1 });
    check('legacy blanks never count', await score(page, 0, '2 Strength Training'), { done: 0, expected: 0, misses: 0 });
    check('legacy limit ✓ counts as done', await score(page, 0, '1 Night of Drinking, 2 drinks max'), { done: 1, expected: 1, misses: 0 });

    // Cutover week
    check('daily: Mon blank = miss, today blank ≠ miss', await score(page, 1, 'Skincare AM'), { done: 1, expected: 2, misses: 1 });
    check('weekdays: Sun unscheduled, Mon blank miss, Tue ✓', await score(page, 1, 'Up by 7:15AM'), { done: 1, expected: 2, misses: 1 });
    check('weeknights: explicit ✗ counted once, not doubled', await score(page, 1, 'In bed by 11:15PM'), { done: 1, expected: 2, misses: 1 });
    check('daily: skipped day excluded, manual +1 applies', await score(page, 1, 'Meditate (3-5 min, long exhales)'), { done: 1, expected: 1, misses: 1 });
    check('x2 not yet met mid-week: left out', await score(page, 1, '2 Strength Training'), { done: 0, expected: 0, misses: 0 });
    check('x2 already met: 100%', await score(page, 1, '2 Cardio Training (1 swim)'), { done: 2, expected: 2, misses: 0 });
    check('x1 untouched mid-week: left out', await score(page, 1, 'Cold shower finish 60s'), { done: 0, expected: 0, misses: 0 });
    check('x1 max used twice: 1 over = 1 miss', await score(page, 1, '1 Night of Drinking, 2 drinks max'), { done: 0, expected: 1, misses: 1 });
    check('Budgeting x2 used once: under limit = 100%', await score(page, 1, 'Buy lunch max x2/weekdays'), { done: 2, expected: 2, misses: 0 });
    check('Budgeting weekly untouched: under limit = 100%', await score(page, 1, 'Sunday Money Date with Chelsey'), { done: 1, expected: 1, misses: 0 });
    check('monthly mid-month: not judged', await score(page, 1, 'Review financial health (expenses, savings)'), { done: 0, expected: 0, misses: 0 });
    check('x2 with days [Wed,Sat] is daily; both still ahead', await score(page, 1, 'Written Journaling 10 min x2 (Wed & Sat)'), { done: 0, expected: 0, misses: 0 });

    // Grid (desktop shows Goals grid for latest week)
    await page.evaluate(() => lifeOS.navigateTo('goals'));
    check('grid total strikes this week', await page.textContent('.grand-total-val'), '5');
    const skincareRow = await page.$$eval('#goalsGrid tr', rows => {
        const r = rows.find(tr => tr.querySelector('.goal-name-cell')?.textContent === 'Skincare AM');
        return [...r.querySelectorAll('.day-cell')].map(td => td.className.replace('day-cell', '').trim()).slice(0, 3);
    });
    check('grid marks Mon blank as inferred miss, today plain', skincareRow, ['completed', 'inferred-miss', 'today-col']);
    check('only today\'s column header is highlighted', await page.$$eval('#goalsGrid thead th.today-col', ths => ths.map(th => th.dataset.day)), ['2']);
    check('goal names stay pinned when the grid scrolls sideways', await page.$eval('#goalsGrid .goal-name-cell', td => getComputedStyle(td).position), 'sticky');
    check('category strike count sits in the category header row', await page.$$eval('.cat-row', rows => rows.find(r => r.textContent.includes('Morning Protocol')).querySelector('.subtotal-val').textContent), '2');
    await page.evaluate(() => [...document.querySelectorAll('#goalsGrid tr')].find(tr => tr.querySelector('.goal-name-cell')?.textContent === 'Skincare AM').querySelector('.strike-cell').click());
    check('tapping a strike count opens − / + for that row only', await page.$$eval('#goalsGrid .goal-row.adjusting .goal-name-cell', tds => tds.map(td => td.textContent)), ['Skincare AM']);
    await page.evaluate(() => [...document.querySelectorAll('#goalsGrid tr')].find(tr => tr.querySelector('.goal-name-cell')?.textContent === 'Skincare AM').querySelector('.strike-cell').click());
    check('tapping it again closes it', await page.$$eval('#goalsGrid .goal-row.adjusting', trs => trs.length), 0);
    check('Morning Protocol subtotal', await page.$$eval('.subtotal-row', rows => rows.find(r => r.textContent.includes('Morning Protocol')).querySelector('.subtotal-val').textContent), '2');

    // − on an inferred miss lowers the count (manual goes negative), never below 0
    await page.evaluate(() => {
        const btn = [...document.querySelectorAll('#goalsGrid tr')].find(tr => tr.querySelector('.goal-name-cell')?.textContent === 'Skincare AM').querySelector('.strike-dec');
        btn.click();
    });
    check('strike − cancels an inferred miss', await score(page, 1, 'Skincare AM'), { done: 1, expected: 2, misses: 0 });
    check('no − button once at 0', await page.evaluate(() => !![...document.querySelectorAll('#goalsGrid tr')].find(tr => tr.querySelector('.goal-name-cell')?.textContent === 'Skincare AM').querySelector('.strike-dec')), false);
    await page.evaluate(() => {
        const e = Object.values(lifeOS.data.weeks[1].entries).find(x => x.goal.name === 'Skincare AM');
        delete e.manual; lifeOS.saveData(); lifeOS.renderAll();
    });

    // Strikes chart uses the same misses
    check('strikes chart: legacy week 1, cutover week 5', await page.evaluate(() => window.__charts.goalStrikesChart.data.datasets[0].data), [1, 5]);

    // Dashboard numbers (same helper)
    const dash = await page.evaluate(() => {
        const w = lifeOS.data.weeks[1];
        const s = lifeOS.scoreWeek(w);
        return { s, bars: [...document.querySelectorAll('.category-bar-item')].map(el => el.textContent.replace(/\s+/g, ' ').trim()) };
    });
    check('week totals', dash.s, { done: 9, expected: 13, misses: 5 });
    check('category bars', dash.bars, ['Morning Protocol 50%', 'Evening Protocol 67%', 'Physical Health 67%', 'Midday Protocol 0%', 'Budgeting 100%', 'Monthly 0%', 'Mental Health 0%']);
    check('life score uses done/expected', await page.textContent('#lifeScoreValue'), String(Math.min(100, Math.round((9 / 13) * 100 * 0.6 + 15))));
    // Home pulse: Skincare Mon blank, Up by Mon blank, In bed Mon ✗, Drinking 2 uses on a max of 1
    check('home pulse: strikes through yesterday by the cell rule', await page.evaluate(() => lifeOS.homePulse().soFar), 4);
    check('home pulse: no pace against a legacy week', (await page.textContent('#homePulse')).includes('Nothing comparable from last week yet.'), true);

    // Health rings
    await page.evaluate(() => lifeOS.navigateTo('health'));
    check('health rings', await page.evaluate(() => ['workoutCount', 'sleepScore', 'mindfulCount', 'substanceScore'].map(id => document.getElementById(id).textContent)),
        ['3/4', '1/2', '1/1', '0%']);

    // Weekly review: scores + strike summary (used to throw on any strike)
    await page.evaluate(() => lifeOS.navigateTo('review'));
    const review = await page.evaluate(() => ({
        scores: [...document.querySelectorAll('.review-score-card')].map(c => c.textContent.replace(/\s+/g, ' ').trim()),
        summary: document.getElementById('strikeSummaryText').textContent
    }));
    check('review scores', review.scores, ['50% Morning Protocol', '67% Evening Protocol', '67% Physical Health', '0% Midday Protocol', '100% Budgeting', '0% Monthly', '0% Mental Health']);
    check('strike summary counts 5 strikes', review.summary.startsWith('5 strikes · '), true);

    // Today tab grouping follows the scoring rule
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('habits'); });
    const groups = await page.$$eval('.freq-group', gs => gs.map(g => [g.querySelector('.freq-label').textContent, [...g.querySelectorAll('.habit-name')].map(n => n.textContent)]));
    const limits = groups.find(([t]) => t === 'Limits & Boundaries')[1];
    check('Budgeting shows under Limits & Boundaries', limits.includes('Buy lunch max x2/weekdays') && limits.includes('Sunday Money Date with Chelsey'), true);

    check('no page errors', errors, []);
    await context.close();
}

// ================= Scenario 2: catch-up prompt + badge =================
{
    const { context, page, errors } = await newPage({ width: 390 });
    console.log('\n— Catch-up prompt + badge (mobile) —');
    // Mon Oct 12 unchecked + scheduled: Skincare AM, Up by 7:15AM (In bed has ✗, Meditate ✓, Journaling not on Mon)
    check('catch-up modal open', await page.isVisible('#catchUpModal.active'), true);
    check('catch-up title', await page.textContent('#catchUpModal h2'), 'Yesterday — did you do these?');
    check('catch-up items', await page.$$eval('#catchUpList .habit-name', els => els.map(e => e.textContent)), ['Skincare AM', 'Up by 7:15AM']);
    check('badge = today remaining (Skincare, In bed, Meditate)', await page.evaluate(() => window.__badge.at(-1)), 3);
    await page.click('#catchUpList .catchup-item:first-child');
    await page.click('#catchUpDoneBtn');
    check('modal closed after Done', await page.isVisible('#catchUpModal.active'), false);
    check('checked item written as ✓ yesterday; unchecked stays blank', await page.evaluate(() => {
        const w = lifeOS.data.weeks[1];
        const t = n => Object.values(w.entries).find(e => e.goal.name === n).tracking[1];
        return [t('Skincare AM'), t('Up by 7:15AM')];
    }), ['X', '']);
    check('unchecked one is still a miss', await score(page, 1, 'Up by 7:15AM'), { done: 1, expected: 2, misses: 1 });
    check('Skincare now 2/2', await score(page, 1, 'Skincare AM'), { done: 2, expected: 2, misses: 0 });
    check('mobile lands on Today tab', await page.isVisible('#section-habits.active'), true);

    await page.reload();
    await page.waitForFunction(() => window.lifeOS);
    check('not shown again the same day', await page.isVisible('#catchUpModal.active'), false);

    // Check off the rest of today → badge clears
    await page.evaluate(() => {
        const w = lifeOS.data.weeks[1];
        ['Skincare AM', 'In bed by 11:15PM', 'Meditate (3-5 min, long exhales)'].forEach(n => {
            Object.values(w.entries).find(e => e.goal.name === n).tracking[2] = 'X';
        });
        lifeOS.saveData(); lifeOS.renderHabits();
    });
    check('badge cleared at 0', await page.evaluate(() => window.__badge.at(-1)), 0);

    // Next day (Wed) after midnight, app resumes → prompt for Tue
    await page.evaluate(() => {
        const w = lifeOS.data.weeks[1];
        Object.values(w.entries).find(e => e.goal.name === 'Up by 7:15AM').tracking[2] = 'X';
        lifeOS.saveData();
    });
    await page.clock.setFixedTime(new Date('2026-10-14T07:30:00-05:00'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    check('new day: no prompt when yesterday is all done', await page.isVisible('#catchUpModal.active'), false);
    check('new day: badge = Wed items (Skincare, Up by, In bed, Meditate, Journaling)', await page.evaluate(() => window.__badge.at(-1)), 5);

    // ?section=habits (notification tap) opens Today
    check('no page errors', errors, []);
    await context.close();
}

// ================= Scenario 3: weeks that are over, monthly, vacation =================
{
    const W2 = week('2026-10-18', {}, {});
    const W3 = week('2026-10-25', { 'Review financial health (expenses, savings)': ['', '', '', '', '', '', ''] }, { vacationDays: [0, 1, 2, 3, 4, 5, 6] });
    const data = { ...seed, weeks: [W0, W1, W2, W3] };
    const { context, page, errors } = await newPage({ seedData: data, time: '2026-11-02T12:00:00-06:00' });
    console.log('\n— Mon Nov 2 (cutover weeks finished) —');
    check('x2 week over: 1 short = 1 miss', await score(page, 1, '2 Strength Training'), { done: 1, expected: 2, misses: 1 });
    check('x1 week over, none = 1 miss', await score(page, 1, 'Cold shower finish 60s'), { done: 0, expected: 1, misses: 1 });
    check('weeknights week over: Tue–Thu blanks are misses', await score(page, 1, 'In bed by 11:15PM'), { done: 1, expected: 5, misses: 4 });
    check('x2 with days: Wed & Sat blank = 2 misses', await score(page, 1, 'Written Journaling 10 min x2 (Wed & Sat)'), { done: 0, expected: 2, misses: 2 });
    check('full vacation week: daily excluded', await score(page, 3, 'Skincare AM'), { done: 0, expected: 0, misses: 0 });
    check('full vacation week: x2 excluded', await score(page, 3, '2 Strength Training'), { done: 0, expected: 0, misses: 0 });
    check('full vacation week: limit excluded', await score(page, 3, 'Buy lunch max x2/weekdays'), { done: 0, expected: 0, misses: 0 });
    check('monthly: Oct over, not done = 1 miss in the week holding Oct 31', await score(page, 3, 'Review financial health (expenses, savings)'), { done: 0, expected: 1, misses: 1 });
    check('monthly: other weeks of the month not judged', await score(page, 2, 'Review financial health (expenses, savings)'), { done: 0, expected: 0, misses: 0 });
    await page.evaluate(() => {
        // Done on Mon Oct 5 (in the pre-cutover week) still counts for October
        Object.values(lifeOS.data.weeks[0].entries).find(e => e.goal.name.startsWith('Review financial')).tracking[1] = 'X';
    });
    check('monthly: done any day of the month = 100%', await score(page, 3, 'Review financial health (expenses, savings)'), { done: 1, expected: 1, misses: 0 });
    check('legacy week unchanged by the new rule', await score(page, 0, 'Skincare AM'), { done: 2, expected: 3, misses: 1 });
    check('weekly trend renders', await page.evaluate(() => document.getElementById('weeklyTrend').textContent.length > 0), true);
    check('no page errors', errors, []);
    await context.close();
}

// ================= Scenario 4: reminders settings + service worker =================
{
    const { context, page, errors } = await newPage({ notifications: true });
    console.log('\n— Reminders settings + service worker —');
    await page.evaluate(() => lifeOS.closeModal('catchUpModal'));
    await page.click('#settingsBtn');
    check('default times', [await page.inputValue('#reminderMorning'), await page.inputValue('#reminderEvening')], ['08:00', '21:00']);
    check('default timezone = device timezone', await page.inputValue('#reminderTimezone'), TZ);
    await page.fill('#reminderEvening', '21:30');
    await page.dispatchEvent('#reminderEvening', 'change');
    check('settings stored in data.settings.reminders', await page.evaluate(() => lifeOS.data.settings.reminders),
        { enabled: false, morning: '08:00', evening: '21:30', timezone: TZ });
    await page.click('#enableRemindersBtn');
    check('enable without Convex explains what to do', /Connect Convex/.test(await page.textContent('#reminderStatus')), true);

    // Service worker: push shows a notification + sets badge; tap opens Today
    await page.evaluate(() => navigator.serviceWorker.ready);
    const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    check('cache bumped', await sw.evaluate(() => caches.keys()), ['life-os-v5']);
    const pushed = await sw.evaluate(async () => {
        const badge = [];
        self.navigator.setAppBadge = (n) => { badge.push(n); return Promise.resolve(); };
        self.navigator.clearAppBadge = () => { badge.push(0); return Promise.resolve(); };
        const ev = new PushEvent('push', { data: JSON.stringify({ title: '3 items left today', body: 'Skincare PM · Read before bed · Meditate', count: 3, url: './?section=habits', tag: 'life-os-evening' }) });
        self.dispatchEvent(ev);
        await new Promise(r => setTimeout(r, 300));
        const shown = await self.registration.getNotifications();
        return { badge, notes: shown.map(n => ({ title: n.title, body: n.body, url: n.data.url })) };
    });
    check('push → notification shown', pushed.notes, [{ title: '3 items left today', body: 'Skincare PM · Read before bed · Meditate', url: './?section=habits' }]);
    check('push → badge set', pushed.badge, [3]);
    const blank = await sw.evaluate(async () => {
        (await self.registration.getNotifications()).forEach(n => n.close());
        self.dispatchEvent(new PushEvent('push', {}));
        await new Promise(r => setTimeout(r, 300));
        return (await self.registration.getNotifications()).map(n => n.title);
    });
    check('push with no payload still shows a notification', blank, ['Life OS']);

    await page.evaluate(() => { lifeOS.closeModal('settingsModal'); lifeOS.navigateTo('dashboard'); });
    await sw.evaluate(async () => {
        self.dispatchEvent(new PushEvent('push', { data: JSON.stringify({ title: 't', count: 1 }) }));
        await new Promise(r => setTimeout(r, 300));
        const [n] = await self.registration.getNotifications({ tag: 'life-os' });
        self.dispatchEvent(new NotificationEvent('notificationclick', { notification: n }));
    });
    await page.waitForTimeout(500);
    check('notification tap → open window shows Today', await page.isVisible('#section-habits.active'), true);

    // Cold start from a notification: ?section=habits
    await page.goto(BASE + '?section=habits');
    await page.waitForFunction(() => window.lifeOS);
    check('?section=habits opens Today and cleans the URL', [await page.isVisible('#section-habits.active'), new URL(page.url()).search], [true, '']);
    check('no page errors', errors, []);
    await context.close();
}

// ================= Scenario 5: small screens =================
// iPhone Display Zoom ("Larger Text") or page zoom leaves ~320 CSS px of width
{
    const { context, page, errors } = await newPage({ width: 320 });
    console.log('\n— 320px wide (iPhone with Display Zoom) —');
    check('catch-up Done reachable without scrolling', await page.evaluate(() => document.getElementById('catchUpDoneBtn').getBoundingClientRect().bottom <= innerHeight), true);
    await page.click('#catchUpDoneBtn');
    const wide = [];
    for (const s of ['dashboard', 'goals', 'health', 'habits', 'journal', 'review']) {
        await page.evaluate(x => lifeOS.navigateTo(x), s);
        if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) wide.push(s);
    }
    check('no screen scrolls sideways', wide, []);
    await page.evaluate(() => lifeOS.openModal('settingsModal'));
    check('settings fit the width', await page.evaluate(() => {
        const b = document.querySelector('#settingsModal .modal-content');
        return b.scrollWidth <= b.clientWidth;
    }), true);
    check('fields are 16px (iOS zooms in on smaller ones)', await page.evaluate(() =>
        [...new Set([...document.querySelectorAll('input:not([type=file]), select, textarea')].map(e => getComputedStyle(e).fontSize))]), ['16px']);
    check('no page errors', errors, []);
    await context.close();
}

// ================= Scenario 6: journal — highlights, streak, import, archive =================
{
    // A journal export like the Journal app's PDF: a header on every page, page numbers,
    // mixed date headings, two entries on one day, and prose that starts with a date.
    const pdfPage = await browser.newPage();
    const entry = (heading, ...paras) => `<section><h2>${heading}</h2>${paras.map(p => `<p>${p}</p>`).join('')}</section>`;
    await pdfPage.setContent(`<style>section { page-break-after: always; font: 14px Georgia; } h2 { font-size: 18px; }</style>
        ${entry('Wednesday, September 30, 2026', 'Long day at work.', 'Ended with a good walk.')}
        ${entry('Thursday, October 8, 2026', 'Felt strong this morning.', 'October 1, 2026 was when I started running again.')}
        ${entry('Oct 9, 2026 at 9:41 PM', 'Dinner with friends.')}
        ${entry('2026-10-10', 'Quiet Saturday morning.')}
        ${entry('Saturday, October 10, 2026', 'Evening: finished the book.')}`);
    const pdfPath = path.join(os.tmpdir(), `journal-export-${process.pid}.pdf`);
    await pdfPage.pdf({
        path: pdfPath, format: 'Letter', displayHeaderFooter: true,
        headerTemplate: '<div style="font-size:10px;width:100%;text-align:center;">My Journal</div>',
        footerTemplate: '<div style="font-size:10px;width:100%;text-align:center;"><span class="pageNumber"></span></div>',
        margin: { top: '60px', bottom: '60px' }
    });
    await pdfPage.close();

    const reflection = (ts) => ({ date: ts.slice(0, 10), timestamp: new Date(ts).toISOString(), wentWell: 'ok' });
    const journalSeed = { ...seed, eveningReflections: [reflection('2026-10-12T21:30:00-04:00'), reflection('2026-10-11T22:00:00-04:00')] };
    const { context, page, errors } = await newPage({ seedData: journalSeed, time: '2026-10-13T21:00:00-04:00' });
    page.on('dialog', d => d.accept());
    console.log('\n— Journal: highlights, streak, import —');
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('journal'); });

    check('streak before import (Oct 11–12, today pending)', await page.evaluate(() => {
        const s = lifeOS.getJournalStreak();
        return [s.current, s.best, s.total, document.querySelector('.journal-streak-count').textContent];
    }), [2, 2, 2, '2']);
    check('three highlight fields replace gratitude', await page.evaluate(() =>
        [!!document.getElementById('stoicGratitude'), document.querySelectorAll('.highlight-input').length]), [false, 3]);
    check('archive hidden until something is imported', await page.isHidden('#journalArchive'), true);

    // Import (no Convex here, so the archive text goes to localStorage)
    await page.setInputFiles('#journalImportInput', pdfPath);
    await page.waitForSelector('#journalImportModal.active', { timeout: 20000 });
    check('import preview summary', await page.textContent('#journalImportSummary'), 'Found 5 entries from Sep 30, 2026 to Oct 10, 2026.');
    await page.click('#journalImportConfirm');
    await page.waitForFunction(() => !document.querySelector('#journalImportModal.active'));
    const archived = await page.evaluate(() => JSON.parse(localStorage.getItem('lifeOS_journalArchive')));
    check('entries split at each date heading', archived.map(e => e.date).sort(), ['2026-09-30', '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-10']);
    const oct8 = archived.find(e => e.date === '2026-10-08').text;
    check('prose starting with a date stays in its entry', oct8.includes('October 1, 2026 was when I started running again.'), true);
    check('page headers and numbers stripped', archived.some(e => /My Journal|^\d+$/m.test(e.text)), false);
    check('imported dates stored for the streak', await page.evaluate(() => lifeOS.data.journalImportDates), ['2026-09-30', '2026-10-08', '2026-10-09', '2026-10-10']);
    check('streak now includes imported days (Oct 8–12)', await page.evaluate(() => {
        const s = lifeOS.getJournalStreak();
        return [s.current, s.best, s.total];
    }), [5, 5, 6]);

    // Archive on the Reflection tab
    await page.click('#journalArchive summary');
    await page.waitForSelector('#archiveList .archive-entry');
    check('archive lists newest first', await page.$$eval('#archiveList .archive-date', els => els.map(e => e.textContent)),
        ['Sat, Oct 10, 2026', 'Sat, Oct 10, 2026', 'Fri, Oct 9, 2026', 'Thu, Oct 8, 2026', 'Wed, Sep 30, 2026']);
    await page.fill('#archiveSearch', 'running');
    check('archive search', await page.$$eval('#archiveList .archive-date', els => els.map(e => e.textContent)), ['Thu, Oct 8, 2026']);

    // Importing the same file again adds nothing
    await page.setInputFiles('#journalImportInput', pdfPath);
    await page.waitForSelector('#journalImportModal.active', { timeout: 20000 });
    await page.click('#journalImportConfirm');
    await page.waitForFunction(() => !document.querySelector('#journalImportModal.active'));
    check('re-import skips duplicates', await page.textContent('#journalImportStatus'), "Imported 0 entries (5 already there). They're under Journal archive on the Reflection tab.");

    // Tonight's reflection with highlights (and a goal it checks off)
    await page.evaluate(() => {
        const week = lifeOS.getWeekForDate(new Date());
        week.entries[Object.keys(week.entries).length] = {
            goal: { category: 'Evening Protocol', name: 'Evening reflection (3 highlights)', target: 'daily' },
            tracking: ['', '', '', '', '', '', '']
        };
    });
    await page.fill('#stoicWentWell', 'Good focus block');
    await page.fill('#stoicHighlight1', 'Long walk with Chelsey');
    await page.fill('#stoicHighlight3', 'Remember: book the dentist');
    await page.click('#saveEveningReflectionBtn');
    check('highlights saved (blanks dropped)', await page.evaluate(() => lifeOS.data.eveningReflections[0].highlights), ['Long walk with Chelsey', 'Remember: book the dentist']);
    check('saved under the local date', await page.evaluate(() => lifeOS.data.eveningReflections[0].date), '2026-10-13');
    check('saving checks off the Evening reflection goal for today', [await page.evaluate(() =>
        Object.values(lifeOS.getWeekForDate(new Date()).entries).find(e => /Evening reflection/.test(e.goal.name)).tracking[2]),
        await page.textContent('#stoicSaveNote')], ['X', 'Saved · 6 days in a row · checked off for today ✓']);
    check('past reflection shows highlights', await page.$$eval('#journalEntriesList .journal-entry-card:first-child .highlight-list li', els => els.map(e => e.textContent)),
        ['Long walk with Chelsey', 'Remember: book the dentist']);
    check('streak counts today', await page.evaluate(() => [lifeOS.getJournalStreak().current, document.querySelector('.journal-streak-note').textContent]), [6, 'Done for today.']);

    // Remove imported entries
    await page.click('#settingsBtn').catch(() => page.evaluate(() => lifeOS.openModal('settingsModal')));
    await page.evaluate(() => document.getElementById('journalClearBtn').click());
    await page.waitForFunction(() => lifeOS.data.journalImportDates.length === 0);
    check('removing imports clears archive + their streak days', await page.evaluate(() =>
        [localStorage.getItem('lifeOS_journalArchive'), document.getElementById('journalArchive').hidden, lifeOS.getJournalStreak().current]), [null, true, 3]);
    check('no page errors', errors, []);
    await context.close();
    fs.unlinkSync(pdfPath);
}

// ================= Scenario 7: Today — shrinking list =================
{
    const { context, page, errors } = await newPage({ width: 390 });
    console.log('\n— Today: shrinking list —');
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('habits'); });
    const cell = n => page.evaluate(name => Object.values(lifeOS.data.weeks[1].entries).find(e => e.goal.name === name).tracking[2], n);
    const pendingNames = () => page.$$eval('.freq-group:not(.limits-group) .pending-item .habit-name', els => els.map(e => e.textContent));
    const foldNames = key => page.$$eval(`[data-fold="${key}"] .habit-name`, els => els.map(e => e.textContent));
    const row = name => page.locator('.pending-item', { hasText: name });

    // Tue: Up by 7:15AM already ✓; Skincare AM, In bed, Meditate still to do; Journaling (Wed/Sat) not today
    check('daily list shows only what is left', (await pendingNames()).filter(n => !/Strength|Cardio|Cold|Review fin/.test(n)),
        ['Skincare AM', 'In bed by 11:15PM', 'Meditate (3-5 min, long exhales)']);
    check('header counts what is left', await page.textContent('.freq-group .freq-group-count'), '3 left');
    check('done today folded away', await foldNames('done'), ['Up by 7:15AM']);
    check('limits start folded, with a summary', await page.evaluate(() => {
        const d = document.querySelector('.limits-group');
        return [d.open, d.querySelector('.freq-group-count').textContent];
    }), [false, '1 over']);
    check('only daily items get ✗; Meditate gets ▶', await page.evaluate(() => [
        document.querySelectorAll('.freq-group:first-child .habit-miss-btn').length,
        [...document.querySelectorAll('.pending-item')].filter(r => r.querySelector('.habit-play-btn')).map(r => r.querySelector('.habit-name').textContent)
    ]), [3, ['Meditate (3-5 min, long exhales)']]);

    await row('Skincare AM').locator('.habit-miss-btn').click();
    await page.waitForFunction(() => document.querySelector('[data-fold="missed"]'));
    check('✗ marks a strike and moves it to Missed', [await cell('Skincare AM'), await foldNames('missed')], ['1', ['Skincare AM']]);
    check('missed items drop out of the badge', await page.evaluate(() => window.__badge.at(-1)), 2);
    await page.click('[data-fold="missed"] > summary');
    await page.click('[data-fold="missed"] [data-action="undo"]');
    check('Undo puts it back', [await cell('Skincare AM'), (await pendingNames()).includes('Skincare AM')], ['', true]);

    await row('Skincare AM').locator('.habit-miss-btn').click();
    await page.waitForFunction(() => document.querySelector('[data-fold="missed"] [data-action="skip"]'));
    check('Missed stays open across re-renders', await page.evaluate(() => document.querySelector('[data-fold="missed"]').open), true);
    await page.click('[data-fold="missed"] [data-action="skip"]');
    check("Doesn't apply → skipped, listed under Doesn't apply today", [await cell('Skincare AM'), (await foldNames('off')).includes('Skincare AM')], ['-', true]);

    await row('In bed by 11:15PM').locator('.habit-checkbox').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-fold="done"] .habit-name').length === 2);
    check('○ marks done and moves it to Done', [await cell('In bed by 11:15PM'), await page.textContent('.freq-group .freq-group-count')], ['X', '1 left']);
    await page.click('[data-fold="done"] > summary');
    await page.locator('[data-fold="done"] .habit-check-item', { hasText: 'In bed' }).locator('.habit-checkbox').click();
    check('tapping a check in Done undoes it', await cell('In bed by 11:15PM'), '');

    await row('In bed by 11:15PM').locator('.habit-checkbox').click();
    await row('Meditate').locator('.habit-checkbox').click();
    await page.waitForFunction(() => document.querySelector('.freq-group .freq-group-count').textContent.includes('All done'));
    check('all daily items handled', await page.textContent('.freq-group .today-all-done'), 'Nothing left for today. Nice work.');
    check('no page errors', errors, []);
    await context.close();
}

// ================= Scenario 8: Meditate =================
{
    // Stub the speech engine: record what's said, finish each utterance right away
    const speechStub = () => {
        window.__spoken = [];
        window.__speechCalls = [];   // 'speak' / 'cancel' in order
        window.__spokenInTap = [];   // was speak() called while a click was being handled?
        window.__mute = false;       // simulate a voice that never starts
        navigator.audioSession = { type: 'auto' };
        window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
        Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
            speaking: false, pending: false, paused: false,
            cancel() { window.__speechCalls.push('cancel'); }, addEventListener() {}, resume() {},
            getVoices: () => [
                { name: 'Fred', lang: 'en-US', voiceURI: 'fred' },
                { name: 'Amélie', lang: 'fr-CA', voiceURI: 'amelie' },
                { name: 'Ava (Premium)', lang: 'en-US', voiceURI: 'ava-premium' }
            ],
            speak(u) {
                window.__spoken.push(u.text);
                window.__speechCalls.push('speak');
                window.__spokenInTap.push(window.event?.type === 'click');
                setTimeout(() => { if (!window.__mute) u.onstart?.(); u.onend?.(); }, 5);
            }
        } });
    };
    const { context, page, errors } = await newPage({ width: 390, init: speechStub });
    console.log('\n— Meditate —');
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('habits'); });
    await page.locator('.pending-item .habit-play-btn').click();
    check('▶ on Meditate opens the Meditate page', await page.isVisible('#section-meditate.active'), true);
    check('four sessions, 3 min by default', await page.evaluate(() => [
        [...document.querySelectorAll('.med-card b')].map(b => b.textContent),
        document.querySelector('.med-length.active').textContent
    ]), [['Breathe', 'Reflect', 'Body', 'Sleep'], '3 min']);
    check('Michael first, then English device voices', await page.$$eval('#medVoice option', os => os.map(o => o.textContent)),
        ['Michael — calm recorded voice (recommended)', 'Ava (Premium) (en-US)', 'Fred (en-US)']);

    // Every line a session can say has a recording, and each one decodes
    const coverage = await page.evaluate(async () => {
        const lines = new Set([MED_TEST_LINE]);
        Object.values(MEDITATIONS).forEach(s => (s.themes || [undefined]).forEach(theme =>
            [1, 3, 5].forEach(min => s.build(min, theme).forEach(st => st.say && lines.add(st.say)))));
        Object.values(BREATH_PATTERNS).flat().forEach(p => p.cue && lines.add(p.cue));
        const buffers = await Promise.all([...lines].map(l => lifeOS.medClip(l)));
        return { count: lines.size, missing: [...lines].filter((l, i) => !buffers[i]) };
    });
    check('every line has a recording that loads', [coverage.count > 50, coverage.missing], [true, []]);

    await page.click('#medVoiceTest');
    await page.waitForFunction(() => document.getElementById('medVoiceStatus').textContent.startsWith('✓'), null, { timeout: 15000 });
    check('Test plays the recorded voice', (await page.textContent('#medVoiceStatus')).startsWith('✓ Voice played'), true);

    // A 3-minute Breathe session with Michael, 60x faster
    await page.evaluate(() => { lifeOS._medTimeScale = 60; });
    await page.click('[data-med="breathe"]');
    check('player opens full screen', await page.isVisible('#medPlayer'), true);
    check('audio session set to media playback', await page.evaluate(() => navigator.audioSession.type), 'playback');
    await page.waitForSelector('#medDone:not([hidden])', { timeout: 20000 });
    const run = await page.evaluate(() => ({ elapsed: lifeOS._med.endedAt, played: lifeOS._med.played, spoken: window.__spoken, log: lifeOS.data.meditationLog }));
    check('session lasts its length (180s)', run.elapsed >= 179 && run.elapsed < 186, true);
    check('Michael speaks the guidance and breath cues (no device speech)', [run.played[0], run.played.includes('Breathe in'), run.played.at(-1), run.spoken.length],
        ["Welcome. Let's take a moment to slow down.", true, 'Notice how you feel now, compared with a few minutes ago. Take that calm with you.', 0]);
    check('session logged', run.log.map(l => [l.kind, l.minutes, l.date]), [['breathe', 3, '2026-10-13']]);
    check('no "can\'t hear" hint when the voice plays', await page.isHidden('#medHint'), true);
    check('3-min session checks off Meditate for today', await page.evaluate(() =>
        Object.values(lifeOS.data.weeks[1].entries).find(e => /Meditate/.test(e.goal.name)).tracking[2]), 'X');
    check('completion note', await page.textContent('#medDoneDetail'), 'Breathe · 3 min. Meditate is checked off for today ✓');
    await page.click('#medDoneBtn');
    check('Done closes the player', await page.isHidden('#medPlayer'), true);
    check('audio handed back after the session', await page.evaluate(() => navigator.audioSession.type), 'auto');

    // Device voice (desktop browsers / Safari tabs): starts inside the tap, never cancel-then-speak.
    // Also: a 1-minute session is logged but doesn't check anything off.
    await page.selectOption('#medVoice', 'ava-premium');
    await page.evaluate(() => {
        window.__spoken = []; window.__speechCalls = []; window.__spokenInTap = [];
        Object.values(lifeOS.data.weeks[1].entries).find(e => /Meditate/.test(e.goal.name)).tracking[2] = '';
    });
    await page.click('.med-length[data-min="1"]');
    await page.click('[data-med="reflect"]');
    check('device voice: first line spoken inside the tap', await page.evaluate(() => [window.__spoken[0], window.__spokenInTap[0]]),
        [await page.evaluate(() => `Today's theme: ${lifeOS.themeOfDay(MEDITATIONS.reflect.themes).title}.`), true]);
    await page.waitForSelector('#medDone:not([hidden])', { timeout: 20000 });
    check('device voice is never cancelled and restarted back to back', await page.evaluate(() =>
        window.__speechCalls.some((c, i) => c === 'cancel' && window.__speechCalls[i + 1] === 'speak')), false);
    check('1-min session logged, Meditate not checked', await page.evaluate(() => [
        lifeOS.data.meditationLog.length,
        Object.values(lifeOS.data.weeks[1].entries).find(e => /Meditate/.test(e.goal.name)).tracking[2],
        document.getElementById('medDoneDetail').textContent.includes('Short sessions are logged')
    ]), [2, '', true]);
    await page.click('#medDoneBtn');

    // A device voice that never starts → the player shows the volume hint
    await page.evaluate(() => { window.__mute = true; });
    await page.click('[data-med="body"]');
    await page.waitForSelector('#medHint:not([hidden])', { timeout: 5000 });
    check('silent voice shows the volume hint', (await page.textContent('#medHint')).startsWith("Can't hear the voice?"), true);
    await page.click('#medEndBtn');
    await page.waitForSelector('#medPlayer', { state: 'hidden' });
    await page.evaluate(() => { window.__mute = false; });
    await page.selectOption('#medVoice', 'recorded');

    // Pause freezes the clock; End early closes without logging
    await page.click('.med-length[data-min="5"]');
    await page.click('[data-med="sleep"]');
    await page.waitForTimeout(400);
    await page.click('#medPauseBtn');
    const t1 = await page.textContent('#medRemaining');
    await page.waitForTimeout(600);
    check('pause stops the clock', [await page.textContent('#medRemaining'), await page.textContent('#medPauseBtn')], [t1, 'Resume']);
    await page.click('#medEndBtn');
    await page.waitForSelector('#medPlayer', { state: 'hidden' });
    check('ending early logs nothing', await page.evaluate(() => lifeOS.data.meditationLog.length), 2);

    // Why a session is silent while Test plays: the player names the reason
    const endSession = async () => { await page.click('#medEndBtn'); await page.waitForSelector('#medPlayer', { state: 'hidden' }); };
    await page.evaluate(() => { lifeOS._medTimeScale = 1; });
    await page.click('.med-length[data-min="1"]');
    // 1) "Speak the guidance" is off
    await page.uncheck('#medVoiceOn');
    await page.click('#medVoiceTest');
    await page.waitForFunction(() => document.getElementById('medVoiceStatus').textContent.startsWith('✓'), null, { timeout: 15000 });
    check('Test warns that sessions are silent when "Speak the guidance" is off',
        (await page.textContent('#medVoiceStatus')).includes('sessions are silent'), true);
    await page.click('[data-med="breathe"]');
    check('voice off: the player says so right away', [await page.isVisible('#medHint'), await page.textContent('#medHint')],
        [true, 'Voice is off. Turn on “Speak the guidance” on the Meditate page to hear Michael.']);
    await endSession();
    await page.check('#medVoiceOn');
    // 2) A recording can't be downloaded
    await page.evaluate(() => {
        // (the service worker fetches the files, so stub fetch in the page rather than page.route)
        window.__fetch = window.fetch;
        window.fetch = (url, ...rest) => String(url).endsWith('.mp3') ? Promise.resolve(new Response('', { status: 404 })) : window.__fetch(url, ...rest);
        lifeOS._medClips.clear(); lifeOS._medClipReady.clear();
    });
    await page.click('[data-med="reflect"]');
    await page.waitForSelector('#medHint:not([hidden])', { timeout: 5000 });
    check('failed download is named in the hint, captions continue', [await page.textContent('#medHint'), (await page.textContent('#medCaption')).length > 0],
        ["Couldn't load the voice (download failed, 404). The captions keep going — check your connection.", true]);
    await endSession();
    await page.evaluate(() => { window.fetch = window.__fetch; });
    // 3) The phone suspends the audio engine; Pause → Resume (a tap) wakes it
    await page.evaluate(async () => {
        const ctx = lifeOS.medAudioContext();
        await ctx.suspend();
        ctx.resume = () => Promise.resolve(); // stays suspended, like an interrupted iPhone
    });
    await page.click('[data-med="body"]');
    await page.waitForSelector('#medHint:not([hidden])', { timeout: 5000 });
    check('suspended audio is named in the hint', await page.textContent('#medHint'), 'The iPhone paused the sound (suspended). Tap Pause, then Resume, to wake it.');
    await page.evaluate(() => { delete lifeOS.medAudioContext().resume; });
    await page.click('#medPauseBtn');
    await page.click('#medPauseBtn');
    await page.waitForSelector('#medHint', { state: 'hidden', timeout: 3000 });
    check('Resume wakes the audio and clears the hint', await page.evaluate(() => [lifeOS.medAudioContext().state, lifeOS._med.voiceProblem]), ['running', null]);
    await endSession();
    check('still only the two finished sessions logged', await page.evaluate(() => lifeOS.data.meditationLog.length), 2);

    // Every session × length, voice off (captions only): each ends on time
    const timings = await page.evaluate(async () => {
        lifeOS._medTimeScale = 150;
        localStorage.setItem('lifeOS_medVoiceOn', '0');
        const out = [];
        for (const kind of Object.keys(MEDITATIONS)) {
            for (const min of [1, 3, 5]) {
                await lifeOS.startMeditation(kind, min);
                out.push(`${kind}/${min}:${Math.abs(lifeOS._med.endedAt - min * 60) <= 5 ? 'ok' : Math.round(lifeOS._med.endedAt)}`);
                lifeOS.closeMedPlayer();
            }
        }
        return out;
    });
    check('all 12 sessions end on time', timings.filter(t => !t.endsWith(':ok')), []);

    // Reflect: a talk on the day's theme. Every theme fits every length with nothing skipped
    const themes = await page.evaluate(() => {
        const T = MEDITATIONS.reflect.themes;
        const skipped = [];
        T.forEach(theme => [1, 3, 5].forEach(min => {
            const steps = MEDITATIONS.reflect.build(min, theme);
            const at = steps.findIndex(s => s.closing);
            const closing = steps.slice(at + 1).reduce((t, s) => t + lifeOS.medEstimate(s), 0);
            let t = 1.2; // opening chime
            steps.slice(0, at).forEach(s => {
                if (s.fill) return;
                const need = lifeOS.medEstimate(s);
                if (need > min * 60 - t - closing + 1) skipped.push(`${theme.id}/${min}: ${s.say || s.breathe}`);
                else t += need;
            });
        }));
        const day = d => lifeOS.themeOfDay(T, new Date(d)).id;
        return {
            count: T.length, skipped,
            card: document.querySelector('[data-med="reflect"] small').textContent,
            today: lifeOS.themeOfDay(T).title,
            next: T.indexOf(T.find(t => t.id === day('2026-10-14T12:00:00'))) - T.indexOf(T.find(t => t.id === day('2026-10-13T12:00:00'))),
            repeats: [day('2026-10-13T12:00:00') === day('2026-11-12T12:00:00'), day('2026-10-13T12:00:00') === day('2026-11-11T12:00:00')],
            lateNight: day('2026-10-14T00:30:00') === day('2026-10-13T12:00:00')
        };
    });
    check('30 themes; every talk line and prompt fits 1, 3 and 5 minutes', [themes.count, themes.skipped], [30, []]);
    check("the Reflect card shows today's theme", themes.card, `Today: ${themes.today}`);
    check('one theme a day, in turn; repeats after 30 days; before 3 AM still last night\'s',
        [((themes.next % 30) + 30) % 30, themes.repeats, themes.lateNight], [1, [true, false], true]);

    check('stats line', await page.textContent('#medStats'), 'This week: 14 sessions · 40 min. 3- and 5-minute sessions check off Meditate in Today.');
    const themed = await page.evaluate(async () => {
        lifeOS._medTimeScale = 150;
        await lifeOS.startMeditation('reflect', 3);
        lifeOS.closeMedPlayer();
        const theme = lifeOS.themeOfDay(MEDITATIONS.reflect.themes);
        const steps = MEDITATIONS.reflect.build(3, theme);
        const closing = steps.slice(steps.findIndex(st => st.closing) + 1).filter(st => st.say).map(st => st.say);
        return { log: lifeOS.data.meditationLog.at(-1), theme: theme.id, ended: Math.abs(lifeOS._med.endedAt - 180) <= 5,
            tones: (lifeOS._med.toneLog || []).length, closing, prompts: theme.prompts, carry: theme.carry };
    });
    check("a Reflect session logs the day's theme and ends on time", [themed.log.kind, themed.log.theme, themed.ended], ['reflect', themed.theme, true]);
    check('Reflect paces its quiet stretches with breath tones', themed.tones >= 8, true);
    check("Reflect closes on the theme's last prompt, then its carry line", [themed.closing[0], themed.closing.at(-1)], [themed.prompts[2], themed.carry]);
    // Quiet breathing left over in a 3-minute Reflect stays short (it was about a minute)
    const quiet = await page.evaluate(() => Math.max(...MEDITATIONS.reflect.themes.map(theme => {
        const steps = MEDITATIONS.reflect.build(3, theme);
        const at = steps.findIndex(s => s.closing);
        const closing = steps.slice(at + 1).reduce((t, s) => t + lifeOS.medEstimate(s), 0);
        return 180 - 1.2 - closing - steps.slice(0, at).filter(s => !s.fill).reduce((t, s) => t + lifeOS.medEstimate(s), 0);
    })));
    check('3-minute Reflect leaves at most ~40s of open breathing', quiet <= 40, true);
    check('no page errors', errors, []);
    await context.close();
}

// ================= Late night: up past midnight still counts for the day before =================
{
    const { context, page, errors } = await newPage({ width: 390, time: '2026-10-18T00:05:00-04:00' });
    console.log('\n— Late night (12:05 AM Sunday) —');
    const satCell = src => page.evaluate(s => Object.values(lifeOS.getWeekForDate(new Date(2026, 9, 17, 12)).entries)
        .find(e => new RegExp(s, 'i').test(e.goal.name)).tracking[6], src);
    check('no catch-up prompt while Saturday is still open', await page.isVisible('#catchUpModal.active'), false);
    await page.evaluate(() => {
        const week = lifeOS.getWeekForDate(new Date(2026, 9, 17, 12));
        week.entries[Object.keys(week.entries).length] = {
            goal: { category: 'Evening Protocol', name: 'Evening reflection (3 highlights)', target: 'daily' },
            tracking: ['', '', '', '', '', '', '']
        };
        lifeOS.navigateTo('journal');
    });
    check('the form says it counts for Saturday', [await page.textContent('#lateNightNote'), await page.$eval('#reflectDay', s => s.selectedOptions[0].textContent)],
        ["It's past midnight, so tonight is still Saturday, Oct 17.", 'Tonight · Sat, Oct 17']);
    await page.fill('#stoicWentWell', 'Late dinner with friends');
    await page.click('#saveEveningReflectionBtn');
    check('reflection dated Saturday, ticks Saturday', [await page.evaluate(() => lifeOS.data.eveningReflections[0].date), await satCell('evening reflection'),
        (await page.textContent('#stoicSaveNote')).endsWith('checked off for Saturday ✓')], ['2026-10-17', 'X', true]);
    check('streak and history: Saturday is done', [await page.evaluate(() => lifeOS.getJournalStreak().doneToday),
        await page.textContent('#journalEntriesList .journal-entry-card:first-child .journal-entry-date')], [true, 'Sat, Oct 17, 2026']);

    await page.evaluate(() => lifeOS.navigateTo('meditate'));
    check('Meditate says sessions count for Saturday', (await page.textContent('#medStats')).endsWith('Until 3 AM, sessions count for Saturday.'), true);
    await page.evaluate(async () => {
        lifeOS._medTimeScale = 150;
        localStorage.setItem('lifeOS_medVoiceOn', '0');
        await lifeOS.startMeditation('breathe', 3);
    });
    check('meditation logged and ticked for Saturday', [await page.evaluate(() => lifeOS.data.meditationLog.at(-1).date), await satCell('meditat'),
        (await page.textContent('#medDoneDetail')).endsWith('Meditate is checked off for Saturday ✓')], ['2026-10-17', 'X', true]);
    await page.evaluate(() => lifeOS.closeMedPlayer());

    // 3:05 AM: Saturday is closed. The app comes back to the front: catch-up asks about what's left
    await page.clock.setFixedTime(new Date('2026-10-18T03:05:00-04:00'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const asked = await page.$$eval('#catchUpList .habit-name', els => els.map(e => e.textContent));
    check('catch-up opens after 3 AM, without the reflection or meditation', [await page.isVisible('#catchUpModal.active'), asked.length > 0,
        asked.some(n => /evening reflection|meditat/i.test(n))], [true, true, false]);
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('journal'); });
    check('after 3 AM the note is gone', await page.isHidden('#lateNightNote'), true);
    await page.fill('#stoicWentWell', 'Early start');
    await page.click('#saveEveningReflectionBtn');
    check('and a reflection counts for Sunday', await page.evaluate(() => lifeOS.data.eveningReflections[0].date), '2026-10-18');
    check('no page errors', errors, []);
    await context.close();
}

// ================= Catching up: reflections for earlier days =================
{
    const { context, page, errors } = await newPage({ width: 390, time: '2026-10-18T09:30:00-04:00' });
    console.log('\n— Journal catch-up (Sunday morning, writing Friday and Saturday) —');
    const cell = (d) => page.evaluate(d => Object.values(lifeOS.getWeekForDate(new Date(2026, 9, 17, 12)).entries)
        .find(e => /evening reflection/i.test(e.goal.name)).tracking[d], d);
    await page.evaluate(() => {
        lifeOS.closeModal('catchUpModal');
        const week = lifeOS.getWeekForDate(new Date(2026, 9, 17, 12));
        week.entries[Object.keys(week.entries).length] = {
            goal: { category: 'Evening Protocol', name: 'Evening reflection (3 highlights)', target: 'daily' },
            tracking: ['', '', '', '', '', '', '']
        };
        lifeOS.saveData();
        lifeOS.navigateTo('journal');
    });
    const options = await page.$$eval('#reflectDay option', os => os.map(o => o.textContent));
    check('picker: today, yesterday and the 5 days before', [options.length, options.slice(0, 3)], [7, ['Today · Sun, Oct 18', 'Yesterday · Sat, Oct 17', 'Fri, Oct 16']]);
    check('no late-night note in the morning', await page.isHidden('#lateNightNote'), true);

    // Friday, with a draft that survives a reload
    await page.fill('#stoicWentWell', 'Friday: shipped the deck');
    await page.selectOption('#reflectDay', '2026-10-16');
    await page.waitForTimeout(600);
    await page.reload();
    await page.waitForFunction(() => window.lifeOS);
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('journal'); });
    check('draft keeps the picked day', [await page.inputValue('#reflectDay'), await page.inputValue('#stoicWentWell')], ['2026-10-16', 'Friday: shipped the deck']);
    await page.click('#saveEveningReflectionBtn');
    check('Friday entry: dated Friday, marked as written later, ticks Friday', [await page.evaluate(() => {
        const r = lifeOS.data.eveningReflections[0];
        return [r.date, r.backdated];
    }), await cell(5), (await page.textContent('#stoicSaveNote')).endsWith('checked off for Friday ✓')], [['2026-10-16', true], 'X', true]);
    check('picker goes back to today', await page.inputValue('#reflectDay'), '2026-10-18');

    await page.selectOption('#reflectDay', '2026-10-17');
    await page.fill('#stoicWentWell', 'Saturday: long run');
    await page.click('#saveEveningReflectionBtn');
    check('Saturday entry ticks Saturday', [await cell(6), (await page.textContent('#stoicSaveNote')).endsWith('checked off for Saturday ✓')], ['X', true]);
    check('history lists each under its own day, newest day first', await page.$$eval('#journalEntriesList .journal-entry-date', els => els.map(e => e.textContent)),
        ['Sat, Oct 17, 2026written Oct 18', 'Fri, Oct 16, 2026written Oct 18']);
    check('both days count toward the streak (today not done yet)', await page.evaluate(() => {
        const s = lifeOS.getJournalStreak();
        return [s.current, s.doneToday, s.days.has('2026-10-16'), s.days.has('2026-10-17')];
    }), [2, false, true, true]);

    // A normal entry for today isn't marked as written later
    await page.fill('#stoicWentWell', 'Sunday reset');
    await page.click('#saveEveningReflectionBtn');
    check('today\'s entry: no backdated flag, streak now 3', await page.evaluate(() =>
        [lifeOS.data.eveningReflections[0].date, 'backdated' in lifeOS.data.eveningReflections[0], lifeOS.getJournalStreak().current]), ['2026-10-18', false, 3]);
    check('no page errors', errors, []);
    await context.close();
}

// ================= Scenario 9: night mode + typing in the journal (phone) =================
{
    const { context, page, errors } = await newPage({ width: 390, time: '2026-10-13T21:30:00-04:00' });
    console.log('\n— Night mode + journal typing —');
    await page.evaluate(() => lifeOS.closeModal('catchUpModal'));
    const look = () => page.evaluate(() => ({
        bg: getComputedStyle(document.body).backgroundColor,
        theme: document.documentElement.getAttribute('data-theme'),
        metas: [...document.querySelectorAll('meta[name="theme-color"]')].map(m => m.content),
        active: document.querySelector('#themeChoice .active')?.dataset.themeChoice
    }));
    const LIGHT = 'rgb(246, 244, 239)', DARK = 'rgb(21, 23, 27)';
    check('Auto: light when the phone is light', (await look()).bg, LIGHT);
    await page.emulateMedia({ colorScheme: 'dark' });
    check('Auto: dark when the phone switches to Dark Mode', await look(), { bg: DARK, theme: null, metas: ['#f6f4ef', '#15171b'], active: 'auto' });
    await page.evaluate(() => lifeOS.openModal('settingsModal'));
    await page.click('#themeChoice [data-theme-choice="light"]');
    check('Light pins light even in Dark Mode (status bar too)', await look(), { bg: LIGHT, theme: 'light', metas: ['#f6f4ef', '#f6f4ef'], active: 'light' });
    await page.reload();
    await page.waitForFunction(() => window.lifeOS);
    check('the choice survives a reload, before first paint', [(await look()).bg, await page.evaluate(() => localStorage.getItem('lifeOS_theme'))], [LIGHT, 'light']);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.openModal('settingsModal'); });
    await page.click('#themeChoice [data-theme-choice="dark"]');
    check('Dark pins dark in light mode', await look(), { bg: DARK, theme: 'dark', metas: ['#15171b', '#15171b'], active: 'dark' });
    check('buttons keep readable text on blue in the dark', await page.evaluate(() =>
        getComputedStyle(document.querySelector('#themeChoice .active')).color), 'rgb(18, 22, 27)');
    await page.click('#themeChoice [data-theme-choice="auto"]');
    check('Auto again follows the phone', await look(), { bg: LIGHT, theme: null, metas: ['#f6f4ef', '#15171b'], active: 'auto' });
    await page.evaluate(() => lifeOS.closeModal('settingsModal'));

    // Journal typing on a phone
    await page.click('.mobile-nav-btn[data-section="journal"]');
    const wentWell = page.locator('#stoicWentWell');
    const h0 = await wentWell.evaluate(el => el.offsetHeight);
    await wentWell.focus();
    check('typing hides the tab bar so the keyboard has room', await page.evaluate(() =>
        [document.body.classList.contains('typing'), getComputedStyle(document.querySelector('.mobile-bottom-nav')).display]), [true, 'none']);
    await page.keyboard.type('Long walk.\nGood focus block.\nCalled Mom.\nCooked a new meal.\nRead 20 pages.\nSlept on time.');
    const h1 = await wentWell.evaluate(el => [el.offsetHeight, el.scrollHeight, el.clientHeight]);
    check('the box grows with the text (no scrolling inside it)', [h1[0] > h0, h1[1] <= h1[2]], [true, true]);
    await page.click('#stoicHighlight1');
    await page.keyboard.type('Sunset run');
    await page.keyboard.press('Enter');
    check('Return moves to the next highlight', await page.evaluate(() => document.activeElement.id), 'stoicHighlight2');
    await page.click('#stoicHighlight3');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(120);
    check('Return on the last highlight closes the keyboard, tab bar returns', await page.evaluate(() =>
        [document.activeElement.id, document.body.classList.contains('typing')]), ['', false]);

    // Leave mid-entry: the draft comes back
    await page.click('#stoicValuesRating [data-rating="8"]');
    await page.waitForTimeout(500);
    await page.reload();
    await page.waitForFunction(() => window.lifeOS);
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('journal'); });
    check('a half-written reflection is still there after leaving', await page.evaluate(() => [
        document.getElementById('stoicWentWell').value.split('\n').length,
        document.getElementById('stoicHighlight1').value,
        document.querySelector('#stoicValuesRating .rating-btn.active')?.dataset.rating,
        document.getElementById('stoicSaveNote').textContent,
        document.getElementById('stoicWentWell').offsetHeight > 120
    ]), [6, 'Sunset run', '8', 'Picked up where you left off.', true]);

    // Save: quiet note instead of a pop-up; form and draft cleared
    const dialogs = [];
    page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
    await page.click('#saveEveningReflectionBtn');
    check('saving shows a quiet note, no pop-up', [await page.textContent('#stoicSaveNote'), dialogs], ['Saved', []]);
    check('form, draft and box size reset', await page.evaluate(() => [
        document.getElementById('stoicWentWell').value, localStorage.getItem('lifeOS_reflectionDraft'),
        document.getElementById('stoicWentWell').offsetHeight < 120
    ]), ['', '', true]);
    await page.click('#saveEveningReflectionBtn');
    check('saving an empty form says what to do', await page.evaluate(() => {
        const n = document.getElementById('stoicSaveNote');
        return [n.textContent, n.classList.contains('warn'), document.activeElement.id];
    }), ['Write at least one line first.', true, 'stoicWentWell']);
    check('no page errors', errors, []);
    await context.close();
}

// ================= Nutrition card (meals logged from Claude via Convex) =================
{
    console.log('\n— Nutrition card —');
    // Without Convex the card says how to turn it on
    {
        const { context, page } = await newPage();
        await page.evaluate(() => lifeOS.navigateTo('health'));
        check('no Convex: card explains how to connect', /Connect Convex/.test(await page.textContent('#nutritionBody')), true);
        await context.close();
    }
    const nGoal = { category: 'Physical Health', name: 'Protein target (190g)', target: 'daily' };
    const nSeed = JSON.parse(JSON.stringify(seed));
    nSeed.goals.push(nGoal);
    nSeed.weeks[1].entries[goals.length] = { goal: { ...nGoal }, tracking: ['', '', '', '', '', '', ''] };
    // The week already has the tracking row (as a week created after the goal was added would)
    nSeed.weeks[1].entries[goals.length + 1] = { goal: { category: 'Physical Health', name: 'Track calories + macros (log 75% of target)', target: 'daily' }, tracking: ['', '', '', '', '', '', ''] };
    nSeed.healthLog = [{ date: '2026-10-10', weight: 207 }];
    const calls = [];
    let weighInsServed = false;
    const ok = value => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'success', value }) });
    const { context, page, errors } = await newPage({
        seedData: nSeed,
        init: () => localStorage.setItem('lifeOS_convexUrl', 'https://fake-test.convex.cloud'),
    });
    await context.route('https://fake-test.convex.cloud/**', r => {
        const { path, args } = JSON.parse(r.request().postData() || '{}');
        calls.push([path, args]);
        if (path === 'nutrition:getRange') return r.fulfill(ok({
            targets: { calories: 2400, protein: 190, carbs: 240, fat: 75 },
            days: [
                { date: '2026-10-12', meals: 4, calories: 2350, protein: 196, carbs: 220, fat: 70 },
                { date: '2026-10-13', meals: 2, calories: 1500, protein: 120, carbs: 100, fat: 50 },
            ],
        }));
        if (path === 'nutrition:pendingWeighIns') {
            const v = weighInsServed ? [] : [{ id: 'w1', date: '2026-10-13', lb: 205.4 }];
            weighInsServed = true;
            return r.fulfill(ok(v));
        }
        // A to-do Claude added from chat; served until it's marked applied
        if (path === 'tasks:pending') return r.fulfill(ok(tasksApplied ? [] : [{ id: 't1', text: 'Create Spotify developer app', createdAt: '2026-10-13T22:00:00.000Z' }]));
        if (path === 'tasks:markApplied') { tasksApplied = true; return r.fulfill(ok(null)); }
        return r.fulfill(ok(null));
    });
    let tasksApplied = false;
    await page.reload();
    await page.waitForFunction(() => window.lifeOS);
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('health'); });
    await page.waitForFunction(() => lifeOS._nutrition && !lifeOS._nutrition.error && !lifeOS._nutritionLoading);
    await page.waitForTimeout(200);
    const text = await page.textContent('#nutritionBody');
    check('today: calories and protein left', [/1,500/.test(text), /900 to go/.test(text), /70g to go/.test(text)], [true, true, true]);
    check('protein streak counts hit days', /hit 1 of the last 14 days/.test(text), true);
    check('protein goal ticked on the day it was hit, not today', await page.evaluate(() => {
        const e = Object.values(lifeOS.data.weeks[1].entries).find(x => /protein target/i.test(x.goal.name));
        return [e.tracking[1], e.tracking[2]];
    }), ['X', '']);
    check('tracking goal added once, right after the protein goal', await page.evaluate(() => {
        const names = lifeOS.data.goals.map(g => g.name);
        const i = names.indexOf('Protein target (190g)');
        return [names[i + 1], names.filter(n => /track calories/i.test(n)).length, lifeOS.data.settings.trackingGoal];
    }), ['Track calories + macros (log 75% of target)', 1, 1]);
    check('tracking goal ticked only on the day 75% of calories was logged', await page.evaluate(() => {
        const e = Object.values(lifeOS.data.weeks[1].entries).find(x => /track calories/i.test(x.goal.name));
        return [e.tracking[1], e.tracking[2]];
    }), ['X', '']);
    check('card counts fully tracked days', /fully tracked 1 of 14/.test(await page.textContent('#nutritionBody')), true);
    check('"High protein" breakfast goal is not mistaken for it', await page.evaluate(() =>
        Object.values(lifeOS.data.weeks[1].entries).filter(x => lifeOS.PROTEIN_GOAL.test(x.goal.name)).length), 1);
    check('weigh-in from Claude lands in the Health log', await page.evaluate(() =>
        lifeOS.data.healthLog.map(e => [e.date, e.weight])), [['2026-10-10', 207], ['2026-10-13', 205.4]]);
    check('weigh-in marked applied after saving', calls.filter(c => c[0] === 'nutrition:markWeighInsApplied').map(c => c[1]), [{ ids: ['w1'] }]);
    await page.evaluate(() => { lifeOS.navigateTo('habits'); return lifeOS.syncTasks(true); });
    check('to-do from Claude lands in this week\'s Ad-Hoc Tasks', await page.evaluate(() => [
        lifeOS.data.adhocTasks.filter(t => t.text === 'Create Spotify developer app').length,
        document.getElementById('adhocTasksList').textContent.includes('Create Spotify developer app'),
    ]), [1, true]);
    check('to-do marked applied after saving', calls.filter(c => c[0] === 'tasks:markApplied').map(c => c[1]), [{ ids: ['t1'] }]);
    check('day cells: hit, short, empty', await page.evaluate(() =>
        [...document.querySelectorAll('.nutrition-day')].slice(-3).map(d => d.className.replace('nutrition-day ', ''))), ['none', 'hit', 'short']);
    check('no page errors', errors, []);
    await context.close();
}

// ================= Content Security Policy (only this site's code; data only to Convex) =================
{
    console.log('\n— Content Security Policy —');
    const { context, page, errors } = await newPage();
    const result = await page.evaluate(async () => {
        const blocked = [];
        document.addEventListener('securitypolicyviolation', e => blocked.push(e.effectiveDirective));
        const script = await new Promise(res => {
            const s = document.createElement('script');
            s.src = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js';
            s.onload = () => res('loaded'); s.onerror = () => res('blocked');
            document.head.appendChild(s);
        });
        const send = await fetch('https://example.com/collect', { method: 'POST', body: 'x' }).then(() => 'sent', () => 'blocked');
        await new Promise(r => setTimeout(r, 100));
        return { script, send, blocked: [...new Set(blocked)].sort() };
    });
    check('an outside script is refused', result.script, 'blocked');
    check('sending data to an outside site is refused', result.send, 'blocked');
    check('both reported as policy violations', result.blocked, ['connect-src', 'script-src-elem']);
    check('the app itself still runs (Chart.js from vendor/)', await page.evaluate(() => typeof window.Chart), 'function');
    check('no page errors', errors, []);
    await context.close();
}

// ================= Daily check-in (one Save, local date) =================
{
    console.log('\n— Daily check-in —');
    // 10:30pm Eastern is already the next day in UTC: the check-in must still land on Oct 13
    const { context, page, errors } = await newPage({ width: 390, time: '2026-10-13T22:30:00-04:00' });
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('health'); });
    const log = () => page.evaluate(() => JSON.parse(JSON.stringify(lifeOS.data.healthLog)));
    check('nothing saved yet', await page.textContent('#checkinStatus'), 'Nothing saved yet today.');
    await page.click('.energy-btn[data-level="4"]');
    check('tapping energy only selects it', await log(), []);
    await page.click('#saveCheckinBtn');
    check('energy alone can be saved', await log(), [{ date: '2026-10-13', energy: 4 }]);
    await page.fill('#weightInput', '205.4');
    await page.fill('#sleepInput', '7.5');
    await page.click('#saveCheckinBtn');
    check('one Save logs all three on the local date', await log(), [{ date: '2026-10-13', energy: 4, weight: 205.4, sleep: 7.5 }]);
    check('status shows what was saved', await page.textContent('#checkinStatus'), 'Saved for today: 205.4 lb · 7.5 h sleep · energy 4/5');
    check('button becomes Update', await page.textContent('#saveCheckinBtn'), 'Update check-in');
    await page.evaluate(() => lifeOS.navigateTo('dashboard'));
    await page.evaluate(() => lifeOS.navigateTo('health'));
    check('fields come back filled in', [await page.inputValue('#weightInput'), await page.inputValue('#sleepInput'),
        await page.getAttribute('.energy-btn[data-level="4"]', 'aria-pressed')], ['205.4', '7.5', 'true']);
    await page.fill('#weightInput', '5');
    await page.click('#saveCheckinBtn');
    check('implausible weight is refused', [/Weight looks off/.test(await page.textContent('#checkinStatus')), (await log())[0].weight], [true, 205.4]);
    check('no page errors', errors, []);
    await context.close();
}

// ================= Training card (workouts logged from Claude via Convex) =================
{
    console.log('\n— Training card —');
    {
        const { context, page } = await newPage();
        await page.evaluate(() => lifeOS.navigateTo('health'));
        check('no Convex: card explains how to connect', /Connect Convex/.test(await page.textContent('#trainingBody')), true);
        await context.close();
    }
    const coreGoal = { category: 'Physical Health', name: 'Core Work Out x1 (can be cardio focused core)', target: 'x1' };
    const stretchGoal = { category: 'Physical Health', name: '10 Min Stretching/Mobility', target: 'x3' };
    const tSeed = JSON.parse(JSON.stringify(seed));
    tSeed.goals.push(coreGoal, stretchGoal);
    tSeed.weeks[1].entries[goals.length] = { goal: { ...coreGoal }, tracking: ['', '', '', '', '', '', ''] };
    tSeed.weeks[1].entries[goals.length + 1] = { goal: { ...stretchGoal }, tracking: ['', '', '', '', '', '', ''] };
    const entryOf = name => Object.values(tSeed.weeks[1].entries).find(e => e.goal.name === name);
    entryOf('2 Strength Training').tracking = ['', '', '', '', '', '', ''];
    entryOf('2 Cardio Training (1 swim)').tracking = ['X', '', '-', '', '', '', ''];
    // What workouts:getRange returns: summaries with muscle groups and key-lift bests
    const sessions = [
        { date: '2026-09-08', type: 'strength', name: 'Heavy day', minutes: 60, muscles: ['chest', 'legs'],
          lifts: { bench: { e1rm: 255, weight: 225, reps: 4 }, squat: { e1rm: 300, weight: 260, reps: 5 } } },
        { date: '2026-10-11', type: 'core', name: 'Core circuit', minutes: 20, muscles: ['core'], lifts: {} },
        { date: '2026-10-12', type: 'strength', name: 'Push <day>', minutes: 55, muscles: ['chest', 'shoulders', 'arms', 'core'],
          lifts: { bench: { e1rm: 263, weight: 225, reps: 5 }, ohp: { e1rm: 149, weight: 135, reps: 3 } } },
        { date: '2026-10-12', type: 'cardio', name: 'Easy run', minutes: 28, distance: 3.1, distanceUnit: 'mi', muscles: [], lifts: {} },
        { date: '2026-10-13', type: 'swim', name: 'Pool swim', minutes: 40, distance: 1500, distanceUnit: 'yd', muscles: [], lifts: {} },
    ];
    const ok = value => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'success', value }) });
    const { context, page, errors } = await newPage({
        seedData: tSeed,
        init: () => localStorage.setItem('lifeOS_convexUrl', 'https://fake-test.convex.cloud'),
    });
    await context.route('https://fake-test.convex.cloud/**', r => {
        const { path } = JSON.parse(r.request().postData() || '{}');
        if (path === 'workouts:getRange') return r.fulfill(ok({ sessions }));
        if (path === 'nutrition:getRange') return r.fulfill(ok({ targets: { calories: 2400, protein: 190, carbs: 240, fat: 75 }, days: [] }));
        if (path === 'nutrition:pendingWeighIns') return r.fulfill(ok([]));
        return r.fulfill(ok(null));
    });
    await page.reload();
    await page.waitForFunction(() => window.lifeOS);
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('health'); });
    await page.waitForFunction(() => lifeOS._training && !lifeOS._training.error && !lifeOS._trainingLoading);
    await page.waitForTimeout(200);
    const text = (await page.textContent('#trainingBody')).replace(/\s+/g, ' ');
    check('this week: sessions, minutes and types', [/4 sessions · 143 min/.test(text), /1 strength · 1 cardio · 1 swim · 1 core/.test(text)], [true, true]);
    check('muscle groups hit this week', await page.$$eval('.training-muscle.hit', els => els.map(e => e.textContent)), ['Chest', 'Shoulders', 'Arms', 'Core']);
    check('untrained groups called out', /Not yet: back, legs/.test(text), true);
    const lift = key => page.textContent(`.training-lift[data-lift="${key}"]`).then(s => s.replace(/\s+/g, ' ').trim());
    check('bench: best of 4 weeks, change vs the 4 before', await lift('bench'), 'Bench press 263 lb Best set 225 × 5 on Oct 12 · +8 lb vs the 4 weeks before');
    check('squat: flagged when not trained in 4 weeks', await lift('squat'), 'Squat – Not trained in 4 weeks · last 260 × 5 on Sep 8');
    check('deadlift: never logged', await lift('deadlift'), 'Deadlift – Not logged in the last 12 weeks');
    check('overhead press: no earlier sessions, no change shown', await lift('ohp'), 'Overhead press 149 lb Best set 135 × 3 on Oct 12');
    check('recent sessions newest first, names escaped', await page.$$eval('.training-recent li', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim())),
        ['Tue, Oct 13 Pool swim · 40 min · 1,500 yd', 'Mon, Oct 12 Easy run · 28 min · 3.1 mi', 'Mon, Oct 12 Push <day> · 55 min', 'Sun, Oct 11 Core circuit · 20 min']);
    const cells = name => page.evaluate(n => Object.values(lifeOS.data.weeks[1].entries).find(e => e.goal.name === n).tracking.slice(0, 3), name);
    check('strength goal ticked on the lifting day', await cells('2 Strength Training'), ['', 'X', '']);
    check('cardio goal ticked for the run; the swim leaves a "doesn\'t apply" day alone', await cells('2 Cardio Training (1 swim)'), ['X', 'X', '-']);
    check('core goal ticked by the core session and by a lift with core work', await cells(coreGoal.name), ['X', 'X', '']);
    check('stretching/mobility ticked by the lift (its warm-up)', await cells(stretchGoal.name), ['', 'X', '']);
    check('Dec 8 goal tune: renames, retargets, removes, once; old rows keep their schedule', await page.evaluate(() => {
        const d = { settings: {}, goals: [
            { category: 'Evening Protocol', name: 'Phone parked before wind-down', target: 'daily', days: [0, 1, 2, 3, 4] },
            { category: 'Evening Protocol', name: 'Evening reflection (3 highlights)', target: 'daily' },
            { category: 'Evening Protocol', name: "Stoic Review + Tomorrow's To-Do", target: 'daily' },
            { category: 'Physical Health', name: '2 Strength Training', target: 'x2' },
            { category: 'Physical Health', name: '2 Cardio Training (1 swim)', target: 'x2' },
            { category: 'Evening Protocol', name: 'Read before bed', target: 'daily' }],
            weeks: [{ entries: { 0: { goal: { name: 'Phone parked before wind-down', target: 'daily' }, tracking: [] } } }] };
        const ran = lifeOS.tuneGoals(d), again = lifeOS.tuneGoals(d);
        return [ran, again, d.goals.map(g => `${g.name}|${g.target}`), d.weeks[0].entries[0].goal.days];
    }), [true, false, ['Phone in wind-down mode (journal + meditate only)|daily', 'Evening reflection + Stoic review (3 highlights)|daily',
        '3 Strength Training|x3', '1 Cardio Training (zone 2, HIIT or a class)|x1', 'Read before bed|daily'], [0, 1, 2, 3, 4]]);
    check('ticks saved', await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('lifeOSData')).weeks[1].entries)
        .find(e => e.goal.name === '2 Strength Training').tracking[1]), 'X');
    check('workouts ring counts the ticks', await page.textContent('#workoutCount'), '3/4');
    check('no page errors', errors, []);
    await context.close();
}

// ================= Listening card + Settings → Spotify (Convex spotify.ts) =================
{
    console.log('\n— Listening (Spotify) —');
    {
        const { context, page } = await newPage();
        await page.evaluate(() => lifeOS.navigateTo('health'));
        check('no Convex: card explains what to connect', /Connect Convex in Settings, then Spotify/.test(await page.textContent('#listeningBody')), true);
        await context.close();
    }
    const ok = value => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'success', value }) });
    const state = { configured: false, connected: false, lastSyncAt: null, lastError: null };
    const calls = [];
    const listening = {
        from: '2026-10-07', to: '2026-10-13',
        podcasts: [
            { show: 'Acquired', episode: 'Costco <Part 1>', heardFromMin: 10, heardToMin: 40, lengthMin: 180, percent: 22, finished: false, lastHeard: '2026-10-13' },
            { show: 'Lex Fridman Podcast', episode: '#450 Robotics', heardFromMin: 0, heardToMin: 120, lengthMin: 120, percent: 100, finished: true, lastHeard: '2026-10-12' },
        ],
        audiobooks: [{ book: 'Atomic Habits', authors: 'James Clear', totalChapters: 20, chapters: [{ number: 4, title: 'Chapter 4' }, { number: 5, title: 'Chapter 5' }], chaptersFinished: 1, upTo: 5, lastHeard: '2026-10-13' }],
        books: [{ book: 'Atomic Habits', totalChapters: 20, finished: 4, current: 5 }],
    };
    const { context, page, errors } = await newPage({ width: 390, init: () => localStorage.setItem('lifeOS_convexUrl', 'https://fake-test.convex.cloud') });
    await context.route('https://fake-test.convex.cloud/**', r => {
        const { path } = JSON.parse(r.request().postData() || '{}');
        calls.push(path);
        if (path === 'spotify:status') return r.fulfill(ok({ ...state, connectedAt: null, missing: state.configured ? [] : ['SPOTIFY_CLIENT_SECRET'], redirectUri: 'https://energetic-fly-308.convex.site/spotify/callback' }));
        if (path === 'spotify:listening') return r.fulfill(ok(state.connected ? { ...state, ...listening } : { ...state, from: '2026-10-07', to: '2026-10-13', podcasts: [], audiobooks: [], books: [] }));
        if (path === 'spotify:connectUrl') { state.links = (state.links || 0) + 1; return r.fulfill(ok(`https://accounts.spotify.com/authorize?client_id=x&state=s${state.links}`)); }
        if (path === 'spotify:disconnect') { state.connected = false; return r.fulfill(ok({})); }
        if (path === 'workouts:getRange') return r.fulfill(ok({ sessions: [] }));
        if (path === 'nutrition:getRange') return r.fulfill(ok({ targets: { calories: 2400, protein: 190, carbs: 240, fat: 75 }, days: [] }));
        return r.fulfill(ok(path.endsWith(':getData') ? null : []));
    });
    // Spotify's sign-in page, so tapping the real link can be followed
    await context.route('https://accounts.spotify.com/**', r => r.fulfill({ contentType: 'text/html', body: '<h1>Spotify sign-in</h1>' }));
    const ready = async () => {
        await page.waitForFunction(() => window.lifeOS);
        await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); window.__opened = []; lifeOS.openExternal = u => window.__opened.push(u); });
    };
    await page.reload();
    await ready();
    const openSettings = async () => {
        await page.evaluate(() => lifeOS.closeModal('settingsModal'));
        await page.click('#mobileSettingsBtn');
        await page.waitForFunction(() => document.getElementById('spotifyStatus').textContent !== '');
        await page.waitForTimeout(150);
    };
    const link = () => page.$eval('#connectSpotifyBtn', a => [a.getAttribute('aria-disabled'), a.getAttribute('href')]);
    const reloadCard = async () => {
        await page.evaluate(() => { lifeOS._listening = null; lifeOS.navigateTo('health'); });
        await page.waitForFunction(() => lifeOS._listening && !lifeOS._listeningLoading);
        await page.waitForTimeout(50);
        return (await page.textContent('#listeningBody')).replace(/\s+/g, ' ').trim();
    };

    // Not set up: the card points to Settings; Settings shows the steps with the redirect URI
    check('not set up: card points to Settings', /isn't set up yet. Settings → Spotify has the steps/.test(await reloadCard()), true);
    await openSettings();
    check('not set up: steps with the redirect URI', [await page.isVisible('#spotifySetup'), /https:\/\/energetic-fly-308\.convex\.site\/spotify\/callback/.test(await page.textContent('#spotifySetup'))], [true, true]);
    check('not set up: says which key Convex is missing', /Convex doesn't see SPOTIFY_CLIENT_SECRET/.test(await page.textContent('#spotifyStatus')), true);
    check('not set up: Connect looks and is disabled', [await link(), await page.$eval('#connectSpotifyBtn', a => getComputedStyle(a).opacity)], [['true', null], '0.45']);

    // Set up, not connected: the sign-in link is ready before the tap, and tapping it opens Spotify
    state.configured = true;
    await openSettings();
    check('set up: steps hidden, status says not connected', [await page.isVisible('#spotifySetup'), await page.textContent('#spotifyStatus')],
        [false, 'Not connected. Tap Connect Spotify to sign in.']);
    check('Connect is a ready link to Spotify sign-in', await link(), ['false', 'https://accounts.spotify.com/authorize?client_id=x&state=s1']);
    await Promise.all([page.waitForURL('https://accounts.spotify.com/**'), page.click('#connectSpotifyBtn')]);
    check('tapping it opens Spotify sign-in', page.url(), 'https://accounts.spotify.com/authorize?client_id=x&state=s1');
    await page.goBack();
    await ready();
    // A link older than 12 minutes is replaced by a fresh one at the tap
    await openSettings();
    await page.evaluate(() => { lifeOS._spotifyLink.at -= 13 * 60e3; });
    await page.click('#connectSpotifyBtn');
    await page.waitForFunction(() => window.__opened.length === 1);
    check('an old link gets a fresh state', await page.evaluate(() => window.__opened[0]), 'https://accounts.spotify.com/authorize?client_id=x&state=s3');
    await page.evaluate(() => lifeOS.closeModal('settingsModal'));
    check('card sends him to Settings', /Connect Spotify in Settings to track/.test(await reloadCard()), true);
    await page.click('#listeningBody [data-action="spotify-settings"]');
    await page.waitForFunction(() => document.getElementById('settingsModal').classList.contains('active') && document.getElementById('spotifyStatus').textContent.startsWith('Not connected'));
    check('Open Settings shows the Spotify section', true, true);
    await page.evaluate(() => lifeOS.closeModal('settingsModal'));

    // Connected: this week's episodes and the audiobook's progress
    Object.assign(state, { connected: true, lastSyncAt: new Date('2026-10-13T18:00:00Z').toISOString() });
    const text = await reloadCard();
    check('summary: episodes, finished, chapters', /2 episodes · 1 finished · 2 audiobook chapters/.test(text), true);
    check('podcast rows (titles escaped), newest first', await page.$$eval('#listeningBody .listen-row', els => els.map(e =>
        [...e.querySelectorAll('.listen-title, .listen-state, .training-meta')].map(x => x.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' '))), [
        'Costco <Part 1> 22% Acquired Minute 10 to 40 of 180 · Tue, Oct 13',
        '#450 Robotics Finished Lex Fridman Podcast All 120 min · Mon, Oct 12',
        'Atomic Habits 4/20 Chapter 5 of 20 · this week: 4, 5',
    ]);
    check('no markup from titles', await page.$$eval('#listeningBody b', els => els.length), 3);
    check('progress bars', await page.$$eval('#listeningBody .listen-bar i', els => els.map(e => e.style.width)), ['22%', '100%', '20%']);
    check('says where it comes from and when', /From Spotify · checked 2h ago/.test(text), true);
    check('fits a 390px phone', await page.evaluate(() => document.documentElement.scrollWidth <= 390), true);
    await openSettings();
    check('connected: status and Disconnect', [await page.textContent('#spotifyStatus'), await page.isVisible('#disconnectSpotifyBtn'), await page.textContent('#connectSpotifyBtn')],
        ['Connected. Last checked 2h ago.', true, 'Reconnect']);

    // A failed check is shown, in Settings and on the card
    state.lastError = 'Spotify refused (403). Developer apps only work while the app owner has Premium.';
    await openSettings();
    check('failed check shown in Settings', /^Connected, but the last check failed: Spotify refused/.test(await page.textContent('#spotifyStatus')), true);
    await page.evaluate(() => lifeOS.closeModal('settingsModal'));
    check('failed check shown on the card', /Last check failed: Spotify refused/.test(await reloadCard()), true);
    state.lastError = null;

    // Disconnect (after confirming)
    await openSettings();
    page.once('dialog', d => d.accept());
    await page.click('#disconnectSpotifyBtn');
    await page.waitForFunction(() => document.getElementById('spotifyStatus').textContent.startsWith('Not connected.'));
    check('disconnect calls Convex', calls.includes('spotify:disconnect'), true);
    check('every Spotify call goes through the app key layer', calls.filter(c => c.startsWith('spotify:')).every(c => /^spotify:(status|listening|connectUrl|disconnect)$/.test(c)), true);
    check('no page errors', errors, []);
    await context.close();
}

// ================= App key (Convex refuses requests without it) =================
{
    console.log('\n— App key —');
    const KEY = 'k'.repeat(32);
    const sent = [];
    const fakeConvex = async (context) => context.route('https://fake-test.convex.cloud/**', r => {
        const { path, args } = JSON.parse(r.request().postData() || '{}');
        sent.push([path, args.appKey]);
        if (args.appKey !== KEY) {
            return r.fulfill({ status: 400, contentType: 'application/json',
                body: JSON.stringify({ status: 'error', errorMessage: 'Uncaught ConvexError: Unauthorized', errorData: 'Unauthorized' }) });
        }
        const value = path === 'nutrition:getRange' ? { targets: { calories: 2400, protein: 190, carbs: 240, fat: 75 }, days: [] }
            : path === 'workouts:getRange' ? { sessions: [] } : path.endsWith(':getData') ? null : [];
        return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'success', value }) });
    });
    // Right key saved on the device: every request carries it, no banner
    {
        const { context, page, errors } = await newPage({ init: () => localStorage.setItem('lifeOS_convexUrl', 'https://fake-test.convex.cloud') });
        await context.addInitScript(k => localStorage.setItem('lifeOS_appKey', k), KEY);
        await fakeConvex(context);
        await page.reload();
        await page.waitForFunction(() => window.lifeOS);
        await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('health'); });
        await page.waitForFunction(() => lifeOS._training && !lifeOS._trainingLoading && lifeOS._nutrition && !lifeOS._nutritionLoading);
        check('every request carries the key', [sent.length > 2, sent.every(([, k]) => k === KEY)], [true, true]);
        check('no banner with the right key', await page.isVisible('#syncBanner'), false);
        check('no page errors', errors, []);
        await context.close();
    }
    // Wrong key: sync pauses visibly, nothing is written, and the right key resumes it
    sent.length = 0;
    {
        const { context, page, errors } = await newPage({ init: () => {
            localStorage.setItem('lifeOS_convexUrl', 'https://fake-test.convex.cloud');
            if (!localStorage.getItem('lifeOS_appKey')) localStorage.setItem('lifeOS_appKey', 'wrong-key');
        } });
        await fakeConvex(context);
        await page.reload();
        await page.waitForFunction(() => window.lifeOS && lifeOS.convex.unauthorized);
        await page.evaluate(() => lifeOS.closeModal('catchUpModal'));
        check('wrong key: banner says sync is paused', [await page.isVisible('#syncBanner'),
            (await page.textContent('#syncBanner')).replace(/\s+/g, ' ').trim()], [true, 'Cloud sync is paused: this device needs your app key. Add key']);
        await page.click('#syncBannerBtn');
        check('Add key opens Settings with the reason', /Sync paused: the app key is missing or wrong/.test(await page.textContent('#convexStatus')), true);
        await page.fill('#convexKeyInput', 'still-wrong');
        await page.click('#connectConvexBtn');
        await page.waitForFunction(() => lifeOS.convex.appKey === 'still-wrong' && lifeOS.convex.unauthorized);
        check('a wrong key never writes to the cloud', sent.filter(([p]) => p === 'functions:setData').length, 0);
        await page.fill('#convexKeyInput', KEY);
        await page.click('#connectConvexBtn');
        await page.waitForFunction(() => lifeOS.convex.appKey.length === 32 && !lifeOS.convex.unauthorized);
        check('right key: sync resumes, banner gone, key kept on the device', [await page.isVisible('#syncBanner'),
            await page.evaluate(() => localStorage.getItem('lifeOS_appKey')), /Sync paused/.test(await page.textContent('#convexStatus'))], [false, KEY, false]);
        check('no page errors', errors, []);
        await context.close();
    }
}

// ================= Apple Watch sleep (sent by an iPhone Shortcut, picked up from Convex) =================
{
    console.log('\n— Apple Watch sleep —');
    const sSeed = JSON.parse(JSON.stringify(seed));
    Object.values(sSeed.weeks[1].entries).find(e => e.goal.name === 'In bed by 11:15PM').tracking = ['', '', '', '', '', '', ''];
    let served = false, applied = null;
    const ok = value => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'success', value }) });
    const { context, page, errors } = await newPage({ seedData: sSeed, init: () => localStorage.setItem('lifeOS_convexUrl', 'https://fake-test.convex.cloud') });
    await context.route('https://fake-test.convex.cloud/**', r => {
        const { path, args } = JSON.parse(r.request().postData() || '{}');
        if (path === 'health:pendingSleep') {
            const v = served ? [] : [
                { id: 's1', date: '2026-10-12', hours: 7.6, bedtime: '22:50', nightOf: '2026-10-11' }, // Sunday night, before 11:15
                { id: 's2', date: '2026-10-13', hours: 6.1, bedtime: '00:40', nightOf: '2026-10-12' }, // Monday, after midnight
                { id: 's3', date: '2026-10-10', hours: 8, bedtime: '22:00', nightOf: '2026-10-09' },  // Friday: not a weeknight
            ];
            served = true;
            return r.fulfill(ok(v));
        }
        if (path === 'health:markSleepApplied') {
            applied = args.ids;
            return r.fulfill(ok(null));
        }
        return r.fulfill(ok(path === 'workouts:getRange' ? { sessions: [] } : path === 'nutrition:getRange' ? { targets: { calories: 2400, protein: 190, carbs: 240, fat: 75 }, days: [] } : []));
    });
    await page.reload();
    await page.waitForFunction(() => window.lifeOS && lifeOS.data.healthLog.length === 3);
    await page.waitForFunction(() => !lifeOS._sleepSyncing);
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('health'); });
    check('nights land in the Health log, marked as from the watch', await page.evaluate(() =>
        lifeOS.data.healthLog.map(e => [e.date, e.sleep, e.sleepSource, e.bedtime])),
        [['2026-10-10', 8, 'watch', '22:00'], ['2026-10-12', 7.6, 'watch', '22:50'], ['2026-10-13', 6.1, 'watch', '00:40']]);
    const bed = wi => page.evaluate(i => Object.values(lifeOS.data.weeks[i].entries).find(e => e.goal.name === 'In bed by 11:15PM').tracking, wi);
    check('early bedtime ticks the night; after midnight does not', (await bed(1)).slice(0, 2), ['X', '']);
    check('Friday is not a weeknight: left alone', (await bed(0))[5], '');
    check('saved on the phone', await page.evaluate(() =>
        JSON.parse(localStorage.getItem('lifeOSData')).healthLog.length), 3);
    check('marked applied', applied, ['s1', 's2', 's3']);
    check('check-in shows the watch\'s number', await page.textContent('#checkinStatus'), 'Saved for today: 6.1 h sleep (Apple Watch)');
    await page.fill('#weightInput', '205');
    await page.click('#saveCheckinBtn');
    check('saving weight keeps the watch label', await page.textContent('#checkinStatus'), 'Saved for today: 205 lb · 6.1 h sleep (Apple Watch)');
    await page.fill('#sleepInput', '6.5');
    await page.click('#saveCheckinBtn');
    check('typing a different number makes it yours', await page.textContent('#checkinStatus'), 'Saved for today: 205 lb · 6.5 h sleep');
    check('no page errors', errors, []);
    await context.close();
}

// ================= Workout mode (a session Claude planned, set by set) =================
{
    console.log('\n— Workout mode —');
    const plan = { id: 'p1', date: '2026-10-13', name: 'Full body A', note: 'Bench focus, shoulder-friendly', status: 'planned',
        exercises: [
            { name: 'Bench press', lift: 'bench', muscles: ['chest'], restSec: 150, note: 'Stop if the shoulder goes past 3/10',
              sets: [{ reps: 10, weight: 95, warmup: true }, { reps: 8, repsMax: 10, weight: 190 }, { reps: 8, repsMax: 10, weight: 190 }] },
            { name: 'Romanian deadlift "RDL"', muscles: ['legs'], sets: [{ reps: 10, weight: 135 }] },
        ] };
    const ok = value => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'success', value }) });
    let saved = null;
    const { context, page, errors } = await newPage({
        width: 390,
        init: () => localStorage.setItem('lifeOS_convexUrl', 'https://fake-test.convex.cloud'),
    });
    await context.route('https://fake-test.convex.cloud/**', r => {
        const { path, args } = JSON.parse(r.request().postData() || '{}');
        if (path === 'plans:forRange') return r.fulfill(ok(saved ? [{ ...plan, status: 'done' }] : [plan]));
        if (path === 'workouts:getRange') return r.fulfill(ok({ sessions: [] }));
        if (path === 'workouts:lastSets') return r.fulfill(ok({ 'bench press': { date: '2026-10-09', sets: [{ reps: 8, weight: 185 }, { reps: 7, weight: 185 }] } }));
        if (path === 'workouts:finishSession') { saved = args; return r.fulfill(ok({ id: 'w1', newBests: [{ lift: 'bench', e1rm: 253, set: '190 × 10', previous: 234 }] })); }
        if (path === 'nutrition:getRange') return r.fulfill(ok({ targets: { calories: 2400, protein: 190, carbs: 240, fat: 75 }, days: [] }));
        return r.fulfill(ok([]));
    });
    await page.reload();
    await page.waitForFunction(() => window.lifeOS);
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('health'); });
    await page.waitForFunction(() => lifeOS._training && !lifeOS._trainingLoading && lifeOS._training.plans);
    const flat = s => s.replace(/\s+/g, ' ').trim();
    check('Training card offers today\'s plan', flat(await page.textContent('.wk-today')), 'Today’s workout Full body A · 2 exercises Bench focus, shoulder-friendly Start');

    await page.click('.wk-today [data-wk="start"]');
    check('workout screen opens over the app', [await page.isVisible('#workoutScreen'), await page.evaluate(() => document.body.classList.contains('workout-open'))], [true, true]);
    await page.waitForFunction(() => lifeOS._workout.exercises[0].prev);
    const bench = '.wk-ex[data-ex="0"]';
    check('rows: warm-up, then Previous from last time', await page.$$eval(`${bench} .wk-row:not(.wk-head)`, rows => rows.map(r =>
        [r.querySelector('.wk-set-n').textContent, r.querySelector('.wk-prev').textContent])), [['W', '–'], ['1', '185×8'], ['2', '185×7']]);
    check('planned weight and reps filled in, range as placeholder', await page.$eval(`${bench} [data-set="1"]`, r =>
        [...r.querySelectorAll('input')].map(i => [i.value, i.placeholder])), [['190', ''], ['8', '8–10']]);
    check('coach note and targets shown', flat(await page.textContent(`${bench} .wk-ex-meta`)) + ' | ' + await page.textContent(`${bench} .wk-ex-note`),
        '2 sets × 8–10 · rest 2:30 | Stop if the shoulder goes past 3/10');
    check('a quote in a name stays inside its label', await page.getAttribute('.wk-ex[data-ex="1"] [data-set="0"] .wk-check', 'aria-label'), 'Romanian deadlift "RDL" set 1 done');

    await page.fill(`${bench} [data-set="1"] [data-field="reps"]`, '10');
    await page.click(`${bench} [data-set="1"] .wk-check`);
    check('ticked set turns blue and starts the rest timer', [await page.getAttribute(`${bench} [data-set="1"]`, 'class'), await page.isVisible('#workoutRest'),
        await page.textContent('#workoutRestTime')], ['wk-row done', true, '2:30']);
    await page.click('[data-wk="rest-plus"]');
    check('+15 adds to the rest', await page.textContent('#workoutRestTime'), '2:45');
    await page.click('[data-wk="rest-skip"]');
    check('Skip ends the rest', await page.isVisible('#workoutRest'), false);
    await page.fill(`${bench} [data-set="2"] [data-field="reps"]`, '');
    await page.click(`${bench} [data-set="2"] .wk-check`);
    check('an empty reps box takes the target', await page.inputValue(`${bench} [data-set="2"] [data-field="reps"]`), '8');
    await page.click(`${bench} [data-wk="flag"]`);
    await page.click('.wk-ex[data-ex="1"] [data-wk="skip"]');
    check('flag and skip', [await page.getAttribute(`${bench} [data-wk="flag"]`, 'aria-pressed'), await page.getAttribute('.wk-ex[data-ex="1"]', 'class')], ['true', 'wk-ex skipped']);

    // A reload mid-workout loses nothing
    await page.reload();
    await page.waitForFunction(() => window.lifeOS);
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('health'); });
    await page.waitForFunction(() => lifeOS._training && !lifeOS._trainingLoading);
    check('card offers Resume', flat(await page.textContent('.wk-today')), 'Workout in progress Full body A · 0 min Resume');
    await page.click('.wk-today [data-wk="resume"]');
    check('sets come back as they were', [await page.inputValue(`${bench} [data-set="1"] [data-field="reps"]`),
        await page.getAttribute(`${bench} [data-set="2"]`, 'class')], ['10', 'wk-row done']);

    await page.click('#workoutFinishBtn');
    check('finish summary', flat(await page.textContent('.wk-finish-stats')), '1 min · 2 sets · 3,420 lb lifted');
    await page.fill('#wkNotes', 'Shoulder fine, 2/10');
    await page.click('[data-wk="save"]');
    await page.waitForFunction(() => lifeOS._workoutView === 'saved');
    check('Finish sends only the ticked working sets', [saved.externalId.startsWith('app-'), saved.planId, saved.date, saved.name, saved.minutes],
        [true, 'p1', '2026-10-13', 'Full body A', 1]);
    check('…with the flag and the skipped exercise', [saved.exercises, saved.notes], [[{ name: 'Bench press', muscles: ['chest'],
        sets: [{ reps: 10, weight: 190 }, { reps: 8, weight: 190 }], lift: 'bench', note: 'Felt discomfort' }], 'Shoulder fine, 2/10\nSkipped: Romanian deadlift "RDL"']);
    check('new best shown', /Bench press: 253 lb estimated 1-rep max \(190 × 10\)/.test(await page.textContent('.wk-bests')), true);
    check('session cleared from the phone', await page.evaluate(() => localStorage.getItem('lifeOS_activeWorkout')), null);
    await page.click('[data-wk="close"]');
    await page.waitForFunction(() => lifeOS._training && !lifeOS._trainingLoading);
    check('screen closes; card shows it done', [await page.isVisible('#workoutScreen'), flat(await page.textContent('.wk-today'))], [false, 'Done today Full body A']);
    check('no page errors', errors, []);
    await context.close();
}

// ================= Practice curriculum: goal swap + This week's practice card =================
{
    const practiceSeed = JSON.parse(JSON.stringify(seed));
    practiceSeed.goals.push(goal('Mental Health', 'Open Writing Session (life stories, personal voice)', 'weekly'),
        goal('Cooking', 'Cook 1 new meal/week', 'weekly'), goal('Cooking', 'Read 10 pages of cookbook/week', 'weekly'));
    const { context, page, errors } = await newPage({ width: 390, seedData: practiceSeed });
    console.log('\n— Practice curriculum —');
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('habits'); });

    // Goal swap: old cooking + writing goals out, curriculum goals in, once
    const names = () => page.evaluate(() => lifeOS.data.goals.map(g => g.name));
    check('old cooking and writing goals replaced, in place', (await names()).filter(n => /cook|writ|journal|method|technique/i.test(n)), [
        "Weekend cooking project (this week's method)", 'Weeknight technique rep', "Study this week's method (15 min)",
        "Journal 15 min x2 (this week's prompts)", 'Writing craft session (read + imitate)']);
    check('other goals untouched', (await names()).filter(n => !/cook|writ|journal|method|technique/i.test(n)).length, goals.length); // minus the old journaling goal, plus the tracking goal
    check('Writing category added; swap saved once', await page.evaluate(() => {
        const stored = JSON.parse(localStorage.getItem('lifeOSData'));
        return [lifeOS.data.categories.includes('Writing'), stored.settings.practiceGoals, stored.activityLog.filter(a => /practice curriculum/.test(a.text)).length];
    }), [true, 1, 1]);
    // Weeks already tracked keep the old row and its Wed/Sat schedule, so history scores the same
    check('old week keeps the journaling row and its schedule', await page.evaluate(() => {
        const e = Object.values(lifeOS.data.weeks[1].entries).find(x => /Written Journaling/.test(x.goal.name));
        return [e.goal.days, lifeOS.scoringKind(e.goal), lifeOS.getGoalDays(e.goal)];
    }), [[3, 6], 'daily', [3, 6]]);
    // A goal added back by hand after the swap stays (the swap doesn't run again)
    await page.evaluate(() => { lifeOS.data.goals.push({ category: 'Cooking', name: 'Cook 1 new meal/week', target: 'weekly' }); lifeOS.saveData(); });
    await page.reload();
    await page.waitForFunction(() => window.lifeOS);
    check('swap runs once', (await names()).includes('Cook 1 new meal/week'), true);

    // Card before the term: folded, counts down, opens to the shopping list and remembers it
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('habits'); });
    const summary = () => page.textContent('#practiceCard > summary').then(t => t.replace(/\s+/g, ' ').trim());
    check('before Nov 8: countdown, folded', [await summary(), await page.evaluate(() => document.getElementById('practiceCard').open)],
        ["This week's practice Term 1 starts Sun, Nov 8 26 days to get set up", false]);
    await page.click('#practiceCard > summary');
    await page.waitForFunction(() => localStorage.getItem('lifeOS_practiceOpen') === '1');
    check('opens to the kitchen and reading list', /fine-mesh strainer/.test(await page.textContent('#practiceCard')) && /The Triggering Town/.test(await page.textContent('#practiceCard')), true);
    await page.evaluate(() => lifeOS.renderHabits());
    check('stays open across renders', await page.evaluate(() => document.getElementById('practiceCard').open), true);

    // Which week it is, by date (weeks run Sunday to Saturday, two holiday weeks, 12 assignments)
    const at = d => page.evaluate(t => { const p = lifeOS.practiceWeek(new Date(t)); return [p.state, p.num ?? null]; }, d);
    check('weeks by date', [await at('2026-11-08T08:00:00-05:00'), await at('2026-11-14T23:30:00-05:00'), await at('2026-11-26T12:00:00-05:00'),
        await at('2026-12-22T12:00:00-05:00'), await at('2027-01-03T09:00:00-05:00'), await at('2027-02-13T22:00:00-05:00'), await at('2027-02-14T09:00:00-05:00')],
        [['on', 1], ['on', 1], ['on', 3], ['pause', 6], ['on', 7], ['on', 12], ['done', null]]);

    // Thanksgiving week: roasting + images, with the whole term listed and this week marked
    await page.evaluate(() => lifeOS.renderPractice(new Date('2026-11-24T19:00:00-05:00')));
    const text = (await page.textContent('#practiceCard')).replace(/\s+/g, ' ');
    check('week 3 card', [await summary(), /Weekend project ?Thanksgiving side/.test(text), /Wednesday journal ?A family moment/.test(text)],
        ["This week's practice Week 3 of 12 Roasting, resting and carryover heat · Images carry the feeling", true, true]);
    check('term list marks this week', await page.$$eval('.practice-term li', els => [els.length, els.findIndex(e => e.classList.contains('current')), els.filter(e => e.classList.contains('paused')).length]), [14, 2, 2]);
    await page.evaluate(() => lifeOS.renderPractice(new Date('2026-12-22T19:00:00-05:00')));
    check('holiday week points to week 7', await summary(), "This week's practice Holiday break Week 7 starts Sun, Jan 3");
    await page.evaluate(() => lifeOS.renderPractice(new Date('2027-02-20T19:00:00-05:00')));
    check('after the term', await summary(), "This week's practice Term 1 complete Plan the next term with Claude");

    // Every assignment is filled in, and none uses an em dash
    check('every week complete', await page.evaluate(() => PRACTICE_TERM.weeks.every(w => w.pause ? !!w.note
        : ['method', 'why', 'weekend', 'weeknight', 'doneWhen', 'study'].every(k => w.cook[k]) && ['focus', 'read', 'wed', 'sat', 'craft', 'check'].every(k => w.write[k]))), true);
    check('no em dashes in the curriculum', await page.evaluate(() => JSON.stringify(PRACTICE_TERM).includes('—')), false);
    // Everything is free: links resolve to PRACTICE_LINKS, nothing points at a book to buy
    check('free sources only', await page.evaluate(() => {
        const keys = [...PRACTICE_TERM.prepLinks, ...PRACTICE_TERM.weeks.flatMap(w => w.pause ? [] : [...(w.cook.links || []), ...(w.write.links || [])])];
        return [keys.every(k => PRACTICE_LINKS[k]?.url.startsWith('https://')), /Peterson/.test(JSON.stringify(PRACTICE_TERM))];
    }), [true, false]);
    await page.evaluate(() => lifeOS.renderPractice(new Date('2026-11-17T19:00:00-05:00')));
    check('feedback every other week, Professional Chef is the main reading', await page.evaluate(() => {
        const weeks = PRACTICE_TERM.weeks.filter(w => !w.pause);
        return [weeks.map((w, i) => w.write.feedback ? i + 1 : 0).filter(Boolean), weeks.filter(w => /Professional Chef/.test(w.cook.study)).length];
    }), [[2, 4, 6, 8, 10], 10]);
    check('week 2 shows the feedback row', /Feedback ?Send me \(Claude\) one piece/.test(await page.textContent('#practiceCard')), true);
    check('week 2 links Escoffier and its backup, opening a new tab', await page.$$eval('#practiceCard .practice-list a', as => as.map(a => [a.textContent, a.target, a.rel])),
        [['Escoffier, A Guide to Modern Cookery (read online)', '_blank', 'noopener'], ['Escoffier backup copy, if Gutenberg is down (Internet Archive)', '_blank', 'noopener'], ['Didion, Slouching Towards Bethlehem (borrow in Libby)', '_blank', 'noopener']]);
    // Weeknight rep comes first and never needs this week's weekend cook
    check('week 2: weeknight rep listed before the weekend project', await page.$$eval('#practiceCard .practice-block:first-child dt', d => d.slice(0, 2).map(x => x.textContent)),
        ['Weeknight rep (flexible: use what you have, no store run)', 'Weekend project']);
    check('week 2 weeknight is a boxed-stock baseline', /Weeknight rep[^]*?Baseline, 30 min/.test(await page.textContent('#practiceCard')), true);
    check('no link goes to a site home page', await page.evaluate(() => Object.values(PRACTICE_LINKS).every(l => new URL(l.url).pathname.length > 1)), true);
    check('fits a 390px phone', await page.evaluate(() => document.documentElement.scrollWidth <= 390), true);
    check('no page errors', errors, []);
    await context.close();
}

// ================= This week's goal: set Monday, closed out at the weekend =================
{
    const wgSeed = JSON.parse(JSON.stringify(seed));
    const setRow = { category: 'Mental Health', name: 'Set week specific goals on Monday', target: 'weekly' };
    wgSeed.goals.push(setRow);
    for (const w of wgSeed.weeks) w.entries[999] = { goal: { ...setRow }, tracking: ['', '', '', '', '', '', ''] };
    const { context, page, errors } = await newPage({ width: 390, seedData: wgSeed });
    console.log("\n— This week's goal —");
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('habits'); });
    const card = () => page.$eval('#weekGoalCard', c => [c.hidden, c.textContent.replace(/\s+/g, ' ').trim()]);
    // Today is Tue Oct 13: nothing set yet, so it asks now
    check('Tuesday, unset: asks for a goal', (await card())[1].startsWith("This week's goal Not set yet"), true);
    await page.fill('#weekGoalText', 'Ship the board deck draft <b>');
    await page.fill('#weekGoalStep', 'Outline Monday 9am');
    await page.click('#weekGoalCard button[data-wg="save"]');
    check('saved and shown, escaped', await card(), [false, "This week's goal Edit Ship the board deck draft <b>First step: Outline Monday 9am"]);
    check('mid-week it folds to one line; the first step opens from it', await page.$eval('#weekGoalCard', c => [c.classList.contains('compact'), c.querySelector('details.week-goal-fold').open]), [true, false]);
    check('ticks "Set week specific goals" on the day it was set; stored under the Sunday', await page.evaluate(() => [
        Object.values(lifeOS.getTodayWeek().entries).find(e => /Set week specific/.test(e.goal.name)).tracking,
        Object.keys(JSON.parse(localStorage.getItem('lifeOSData')).weekGoals)]),
        [['', '', 'X', '', '', '', ''], ['2026-10-11']]);
    // Edit keeps it and doesn't tick again
    await page.click('#weekGoalCard button[data-wg="edit"]');
    await page.fill('#weekGoalText', 'Ship the board deck draft');
    await page.press('#weekGoalStep', 'Enter');
    check('edit saves', (await card())[1].includes('Ship the board deck draftFirst step'), true);
    const at = t => page.evaluate(d => { lifeOS.renderWeekGoal(new Date(d)); const c = document.getElementById('weekGoalCard'); return [c.hidden, c.textContent.replace(/\s+/g, ' ').trim()]; }, t);
    check('next Monday: Monday-morning prompt', (await at('2026-10-19T08:00:00-04:00'))[1].startsWith("This week's goal Monday morning, with intention"), true);
    check('Friday: how did it go', (await at('2026-10-16T18:00:00-04:00'))[1].endsWith('How did it go?Hit itPartlyMissed'), true);
    await page.click('#weekGoalCard button[data-result="partly"]');
    check('result saved', await page.evaluate(() => lifeOS.data.weekGoals['2026-10-11'].result), 'partly');
    // Sunday: no new prompt; last week's close-out only if still open
    check('Sunday after a closed-out week: hidden', (await at('2026-10-18T10:00:00-04:00'))[0], true);
    await page.evaluate(() => { delete lifeOS.data.weekGoals['2026-10-11'].result; });
    check('Sunday with last week open: close-out only', (await at('2026-10-18T10:00:00-04:00'))[1], "Last week's goal Ship the board deck draft How did it go? New goal tomorrow morning. Hit itPartlyMissed");
    await page.evaluate(() => { lifeOS.data.weekGoals['2026-10-11'].result = 'hit'; lifeOS.navigateTo('review'); });
    check('Weekly Review shows the goal and result', await page.$eval('#reviewWeekGoal', e => [e.hidden, e.textContent.replace(/\s+/g, ' ').trim()]), [false, 'Goal Ship the board deck draft · Hit it']);
    check('fits a 390px phone', await page.evaluate(() => { lifeOS.navigateTo('habits'); return document.documentElement.scrollWidth <= 390; }), true);
    check('no page errors', errors, []);
    await context.close();
}

// ================= Last week's summary: Weekly Review card + Sunday/Monday line on Today =================
{
    const lwSeed = JSON.parse(JSON.stringify(seed));
    // Oct 18 week (finished by Mon Oct 26): known misses, see the comments
    lwSeed.weeks.push(week('2026-10-18', {
        'Skincare AM': ['X', 'X', 'X', 'X', 'X', '', ''],              // Fri, Sat → 2
        'Up by 7:15AM': ['', 'X', 'X', 'X', 'X', '', ''],              // Fri → 1 (weekdays)
        'In bed by 11:15PM': ['X', '', '', 'X', 'X', '', ''],          // Mon, Tue → 2 (weeknights)
        'Meditate (3-5 min, long exhales)': ['X', 'X', 'X', 'X', 'X', 'X', ''], // Sat → 1
        '2 Strength Training': ['', 'X', '', '', 'X', '', ''],         // 0
        '2 Cardio Training (1 swim)': ['', '', 'X', '', '', '', ''],   // short 1
        '1 Night of Drinking, 2 drinks max': ['', '', '', '', '', 'X', 'X'], // 1 over
        'Written Journaling 10 min x2 (Wed & Sat)': ['', '', '', 'X', '', '', ''], // Sat → 1 (Wed/Sat schedule)
    }));
    lwSeed.weeks.push(week('2026-10-25', {}));
    lwSeed.weekGoals = { '2026-10-18': { text: 'Board deck <draft>', step: '', setAt: '2026-10-19', result: 'hit' } };
    lwSeed.healthLog = [{ date: '2026-10-17', sleep: 9 }, { date: '2026-10-19', sleep: 6.5 }, { date: '2026-10-20', sleep: 7 }];
    const { context, page, errors } = await newPage({ width: 390, seedData: lwSeed, time: '2026-10-26T10:00:00-04:00' });
    console.log("\n— Last week's summary —");
    await page.evaluate(() => lifeOS.closeModal('catchUpModal'));
    const s = await page.evaluate(() => {
        const r = lifeOS.lastWeekSummary();
        return { from: r.from, to: r.to, misses: r.score.misses, scoreWeek: lifeOS.scoreWeek(r.week).misses, prev: r.prev && r.prev.misses,
            prevScore: lifeOS.scoreWeek(lifeOS.data.weeks[1]).misses, avg: r.avg, byDay: r.byDay,
            top: r.topGoals.map(g => [g.name, g.misses, g.run]), focus: r.focus, sleep: r.sleep, clean: [r.clean, r.scoredGoals] };
    });
    check('last week is Sun Oct 18 to Sat Oct 24', [s.from, s.to], ['2026-10-18', '2026-10-24']);
    check('strikes follow the scoring rule (10)', [s.misses, s.scoreWeek], [10, 10]);
    check('compared with the week before', s.prev, s.prevScore);
    check('no average from a single earlier week on the same rule (Oct 4 is legacy)', s.avg, null);
    check('daily misses by weekday', s.byDay, [0, 1, 1, 0, 0, 2, 3]);
    // Skincare AM also had a strike on Oct 4 (legacy week): still a strike, so 3 weeks running
    check('most strikes, ties by name, with weeks running', s.top.slice(0, 2), [['In bed by 11:15PM', 2, 2], ['Skincare AM', 2, 3]]);
    check('focus: the longest-running repeat and the day misses pile up on', s.focus, [{ kind: 'repeat', name: 'Skincare AM', run: 3 }, { kind: 'day', days: [6], misses: 3 }]);
    check('sleep: only nights in the week', s.sleep, { nights: 2, hours: 6.8 });
    check('clean goals counted against scored ones', s.clean[0] < s.clean[1] && s.clean[0] >= 3, true);

    // Health numbers from the Health tab's caches (no Convex here, so stub them)
    await page.evaluate(() => {
        lifeOS._nutrition = { today: '2026-10-26', loadedAt: Date.now(), targets: { calories: 2400, protein: 190, carbs: 240, fat: 75 }, days: [
            { date: '2026-10-17', calories: 4000, protein: 300, carbs: 0, fat: 200, meals: 3 },
            { date: '2026-10-18', calories: 2500, protein: 195, carbs: 200, fat: 100, meals: 4 },
            { date: '2026-10-20', calories: 500, protein: 40, carbs: 50, fat: 10, meals: 1 },
            { date: '2026-10-21', calories: 2300, protein: 170, carbs: 220, fat: 90, meals: 3 }] };
        lifeOS._training = { today: '2026-10-26', loadedAt: Date.now(), plans: [], sessions: [
            { date: '2026-10-17', type: 'strength', minutes: 50, name: 'x' },
            { date: '2026-10-19', type: 'strength', minutes: 60, name: 'Upper' },
            { date: '2026-10-22', type: 'swim', minutes: 30, name: 'Swim' }] };
        lifeOS.navigateTo('review');
    });
    const card = () => page.$eval('#lastWeekCard', c => [c.hidden, c.textContent.replace(/\s+/g, ' ').trim()]);
    const [hidden, text] = await card();
    check('card shows on Weekly Review', hidden, false);
    check('card: dates and stats', text.startsWith('Last week Oct 18 to 24 10 strikes'), true);
    check('card: goal escaped, with result', text.includes('Goal Board deck <draft> · Hit it'), true);
    check('card: focus line', text.includes('Focus Skincare AM has a strike 3 weeks running. Daily misses piled up on Saturday (3).'), true);
    check('card: workouts in the week only', text.includes('Workouts 2 sessions · 90 min (1 strength, 1 cardio)'), true);
    check('card: nutrition averages fully tracked days only', text.includes('Nutrition fully tracked 2 of 7 days · protein avg 183g of 190g, hit 1 day · calories avg 2,400 of 2,400 · fat avg 95g of 75g'), true);
    check('card: fat over target is flagged', await page.$$eval('#lastWeekCard .lw-over', e => e.map(x => x.textContent)), ['95g']);
    check('card: sleep with a thin-data note', text.includes('Sleep 6.8 h average over 2 nights (too few nights to read much into)'), true);
    check('card: seven day bars', await page.$$eval('#lastWeekCard .lw-day', d => d.length), 7);
    check('nutrition before the loaded range is left out', await page.evaluate(() => { lifeOS._nutrition.today = '2026-11-05'; const r = lifeOS.lastWeekSummary(); lifeOS._nutrition.today = '2026-10-26'; return r.nutrition; }), null);

    // Today: the line shows Sunday and Monday only, and opens the review
    const line = t => page.evaluate(d => { lifeOS.renderLastWeekLine(new Date(d)); const l = document.getElementById('lastWeekLine'); return [l.hidden, l.textContent.replace(/\s+/g, ' ').trim()]; }, t);
    await page.evaluate(() => lifeOS.navigateTo('habits'));
    const mon = await line('2026-10-26T10:00:00-04:00');
    check('Monday: line shows strikes and a link', [mon[0], mon[1].startsWith('Last week 10 strikes, '), mon[1].endsWith('See summary ›')], [false, true, true]);
    check('Sunday: shows too', (await line('2026-10-25T10:00:00-04:00'))[0], false);
    check('Tuesday: hidden', (await line('2026-10-27T10:00:00-04:00'))[0], true);
    await line('2026-10-26T10:00:00-04:00');
    await page.click('#lastWeekLine');
    check('tapping it opens Weekly Review', await page.evaluate(() => document.getElementById('section-review').classList.contains('active')), true);
    check('no em dashes in the card', (await card())[1].includes('—'), false);
    check('fits a 390px phone', await page.evaluate(() => document.documentElement.scrollWidth <= 390), true);
    check('no page errors', errors, []);
    await context.close();
}

// ================= Home: opens on Today; Home is the weekly pulse; older weeks kept as reference =================
{
    const hSeed = JSON.parse(JSON.stringify(seed));
    hSeed.weeks.push(week('2026-10-18', {
        'Skincare AM': ['X', 'X', '', 'X', 'X', '', ''],          // by Tue: Tue missed
        'In bed by 11:15PM': ['X', '', '', 'X', 'X', '', ''],     // by Tue: Mon, Tue
        '2 Strength Training': ['', 'X', '', '', 'X', '', ''],
    }));
    hSeed.weeks.push(week('2026-10-25', {
        'Skincare AM': ['X', 'X', 'X', '', '', '', ''],           // all done through Tue
        'In bed by 11:15PM': ['X', '', 'X', '', '', '', ''],      // Mon missed (also last week)
        '2 Strength Training': ['', '', '', '', '', '', ''],      // 0 of 2 with Thu..Sat left
    }));
    hSeed.healthLog = [{ date: '2026-10-26', sleep: 6.5 }];
    const { context, page, errors } = await newPage({ width: 390, seedData: hSeed, time: '2026-10-29T10:00:00-04:00' });
    console.log('\n— Home pulse —');
    check('opens on Today, at any width', await page.isVisible('#section-habits.active'), true);
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('dashboard'); });
    const p = await page.evaluate(() => { const r = lifeOS.homePulse(); return { soFar: r.soFar, then: r.then, struck: r.struck, risk: r.risk.map(g => [g.name, g.done, g.target, g.daysLeft]) }; });
    // Thu Oct 29: through Wed. This week: In bed Mon + Wed blank, Skincare Wed, Up by Mon-Wed (3), Meditate Sun-Wed (4)
    check('strikes so far vs the same point last week', [p.soFar, p.then],
        await page.evaluate(() => [lifeOS.strikesThrough(lifeOS.data.weeks[3], 3), lifeOS.strikesThrough(lifeOS.data.weeks[2], 3)]));
    check('most strikes so far flags a repeat from last week', p.struck.find(g => g.name === 'In bed by 11:15PM')?.lastWeek, true);
    check('x2 goal running out of days', p.risk.find(g => g[0] === '2 Strength Training'), ['2 Strength Training', 0, 2, 3]);
    check('quick actions and activity feed are gone', await page.evaluate(() => [!!document.querySelector('.quick-actions'), !!document.getElementById('activityFeed')]), [false, false]);
    check('streaks and the heatmap live on Home now', await page.evaluate(() => [
        !!document.querySelector('#section-dashboard #streaksGrid'), !!document.querySelector('#section-dashboard #habitHeatmap'),
        !!document.querySelector('#section-habits #streaksGrid')]), [true, true, false]);
    check('heatmap filled on Home', await page.$$eval('#habitHeatmap .heatmap-row', r => r.length > 0), true);
    check('last week line always on Home', await page.$eval('#homeLastWeek', b => [b.hidden, b.textContent.includes('Last week')]), [false, true]);
    await page.click('#homeLastWeek');
    check('it opens Weekly Review', await page.isVisible('#section-review.active'), true);
    await page.evaluate(() => lifeOS.navigateTo('dashboard'));
    check('health strip: sleep this week', await page.$eval('#homeHealth', e => e.textContent.replace(/\s+/g, ' ').includes('Sleep 6.5 h 1 night logged')), true);
    await page.evaluate(() => {
        lifeOS._nutrition = { today: '2026-10-29', loadedAt: Date.now(), targets: { calories: 2400, protein: 190, carbs: 240, fat: 75 }, days: [
            { date: '2026-10-24', calories: 2400, protein: 250, carbs: 0, fat: 0, meals: 3 },
            { date: '2026-10-26', calories: 2500, protein: 180, carbs: 0, fat: 0, meals: 3 },
            { date: '2026-10-27', calories: 400, protein: 30, carbs: 0, fat: 0, meals: 1 }] };
        lifeOS._training = { today: '2026-10-29', loadedAt: Date.now(), plans: [], sessions: [{ date: '2026-10-27', type: 'strength', minutes: 62, name: 'Upper' }] };
        lifeOS.renderHomeHealth();
    });
    check('health strip: workouts, protein on fully tracked days, days tracked', await page.$eval('#homeHealth', e => e.textContent.replace(/\s+/g, ' ').trim()),
        'Health this week Workouts 1 62 min Protein 180g avg, goal 190g Tracked 1/5 days fully logged Sleep 6.5 h 1 night logged');
    check('trends and history folded by default', await page.$eval('#homeTrends', d => [d.open, d.querySelector('summary').textContent.replace(/\s+/g, ' ').trim()]),
        [false, 'Trends and history Recent since Oct 11, older weeks as reference']);
    // Older history stays: Recent is the default, All still reaches back and marks the old weeks
    const periods = await page.evaluate(() => [lifeOS.weeksInPeriod('recent').length, lifeOS.weeksInPeriod('all').length, lifeOS.allStatsPeriod, lifeOS.deepDivePeriod]);
    check('Recent = weeks since the cutover by default; All keeps every week', periods, [3, 4, 'recent', 'recent']);
    await page.evaluate(() => { lifeOS.renderDeepDive('all'); document.getElementById('deepDiveBody').style.display = 'block'; });
    check('All: older weeks kept, with a reference note', await page.$eval('#deepDive .reference-note', e => e.textContent.startsWith('Includes 1 week from before Oct 11, kept for reference')), true);
    check('All: the pre-cutover month is not faded when it also has reliable weeks', await page.$$eval('#deepDive .trend-bar-col.reference', c => c.length), 0);
    check('Recent: no reference note', await page.evaluate(() => { lifeOS.renderDeepDive('recent'); return !!document.querySelector('#deepDive .reference-note'); }), false);
    check('fits a 390px phone', await page.evaluate(() => document.documentElement.scrollWidth <= 390), true);
    check('no page errors', errors, []);
    await context.close();
}

// ================= Skincare steps under the Skincare AM / PM rows =================
{
    const { context, page, errors } = await newPage({ width: 390 });
    console.log('\n— Skincare steps —');
    await page.evaluate(() => { lifeOS.closeModal('catchUpModal'); lifeOS.navigateTo('habits'); });
    const night = d => page.evaluate(day => { const r = lifeOS.skincareFor('Skincare PM', day); return [r.kind, r.steps.length]; }, d);
    check('PM by weekday: Thu tretinoin, Sun mask, else regular', [await night(4), await night(0), await night(1), await night(5), await night(6)],
        [['tret', 6], ['mask', 3], ['regular', 2], ['regular', 2], ['regular', 2]]);
    check('only skincare goals get steps', await page.evaluate(() => [lifeOS.skincareFor('Skincare AM', 2)?.steps.length, lifeOS.skincareFor('Up by 7:15AM', 2)]), [3, null]);
    check('tretinoin and mask never share a night', await page.evaluate(() => SKINCARE.tretDays.some(d => SKINCARE.maskDays.includes(d))), false);
    check('no em dashes in the steps', await page.evaluate(() => JSON.stringify(SKINCARE).includes('—')), false);
    // Today (Tue) the AM row shows a folded list; opening it survives a re-render
    const row = () => page.$eval('.routine-steps', d => [d.querySelector('summary').textContent, d.querySelectorAll('li').length, d.open]);
    check('AM row folded with 3 steps', await row(), ['Morning · 3 steps', 3, false]);
    await page.click('.routine-steps > summary');
    await page.evaluate(() => lifeOS.renderHabits());
    check('stays open across renders', (await row())[2], true);
    check('opening it does not check the goal', await page.evaluate(() => Object.values(lifeOS.getTodayWeek().entries).find(e => e.goal.name === 'Skincare AM').tracking[2]), '');
    check('fits a 390px phone', await page.evaluate(() => document.documentElement.scrollWidth <= 390), true);
    check('no page errors', errors, []);
    await context.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
