# Life OS - Accountability Tracker

## Project Overview
Single-page web app (PWA) for personal goal tracking, health monitoring, and daily accountability. No framework — vanilla HTML, CSS, and JavaScript. All data lives in browser **localStorage** (key: `lifeOSData`). Optional Convex backend for cloud sync. Deployed via **GitHub Pages** from the `/docs` folder.

**Live URL:** https://db2025ai.github.io/accountability-tracker/

## File Structure

### Core Source Files (edit these)
- `life-os.html` — HTML structure with 7 sections (Dashboard, Goals, Health, Today, Reflection, Meditate, Weekly Review)
- `life-os.js` — Single `LifeOS` class with all application logic (~4,100 lines)
- `life-os.css` — All styles including responsive design (~3,500 lines)
- `convex-client.js` — Optional Convex sync layer (HTTP-based, falls back silently)

### Generated Files (do NOT edit directly)
- `docs/index.html` — Auto-generated standalone HTML with CSS/JS inlined
- `life-os-standalone.html` — Same as docs/index.html (legacy copy)

### Build & Deploy
- `build_docs.py` — Python script that inlines CSS/JS into `docs/index.html`
- `docs/manifest.json` — PWA manifest
- `docs/sw.js` — Service worker for offline caching

### Optional Backend (Convex, deployment `energetic-fly-308`)
- `convex/schema.ts` — `userData` (the data blob), `pushSubscriptions`, `reminderSettings`, `pushSends`, `journalArchive`
- `convex/functions.ts` — getData, setData, getUpdatedAt. `setData` also mirrors `data.settings.reminders` into `reminderSettings`
- `convex/push.ts` — getVapidPublicKey, saveSubscription, removeSubscription + internal helpers for the cron
- `convex/pushNode.ts` — `"use node"` actions using `web-push`: `sendReminders` (cron) and `sendTest` (Settings button)
- `convex/crons.ts` — runs `sendReminders` every 15 minutes, and the Spotify `scan` (every 3 hours) and `checkNowPlaying` (every 10 minutes); both do nothing until Spotify is connected
- `convex/journal.ts` — importEntries (dedupes by date + text hash), listArchive, clearArchive for imported journal entries. **Keep large text out of the `userData` blob** — Convex documents max out at 1 MB and the blob is ~0.5 MB
- `convex/nutrition.ts` — meals, saved meals, daily targets and weigh-ins (tables `meals`, `savedMeals`, `nutritionSettings`, `weighIns`). Public: `getRange` (per-day totals for the app), `pendingWeighIns`, `markWeighInsApplied`. Everything that writes meals is `internal` and only reachable through the connector
- `convex/workouts.ts` — workout sessions (table `workouts`): exercises with sets, the key lifts (bench, squat, deadlift, ohp) and muscle groups. Public: `getRange` (session summaries for the app), `lastSets` (workout mode's Previous column), `finishSession` (workout mode's Finish). Everything else writes through the connector
- `convex/plans.ts` — workout mode: `workoutPlans` (sessions Claude plans) and `trainingProfile` (injuries, equipment, schedule, goals Claude should remember). Public: `forRange`. Writes are `internal`, through the connector
- `convex/http.ts` — **Claude connector**: a minimal MCP server (JSON-RPC over POST) at `https://energetic-fly-308.convex.site/mcp/<MCP_TOKEN>`. Tools: log_meal, update_meal, delete_meal, get_day, get_summary, list/save/delete saved meals, set_targets, log_weight, get_weights, log_workout, update_workout, delete_workout, get_workouts, get_lift_progress, get_sleep, get/set_training_profile, plan_workout, get_plans, delete_plan, add_task, list_tasks, and the read-only get_today, get_week, get_trends, get_goals, get_practice, get_journal (lifeos.ts), and get_listening (spotify.ts). The token in the path is the only key (404 without it). `POST /ingest/sleep` is the Apple Watch Shortcut's endpoint, with its own key; `GET /spotify/callback` is where Spotify sends him back after sign-in (the one-time state is its key)
- `convex/health.ts` + `convex/lib/sleep.ts` — Apple Watch sleep (table `sleepLogs`): the Shortcut's samples become one night (see Apple Watch sleep). Public: `pendingSleep`, `markSleepApplied`
- `convex/lifeos.ts` + `convex/lib/lifeos.ts` — **the rest of Life OS for Claude, read-only**: connector tools `get_today` (today's checklist: open / done / struck / missed, N×/week ticks, limits, monthly, the Monday goal, this week's practice, tonight's skincare), `get_week` (life score, strikes, categories, each goal's 7-day marks, strike weeks running and misses by weekday, as the weekly pulse counts them), `get_trends` (last N weeks, most strikes / most consistent), `get_goals`, `get_practice` (curriculum week, `outline: true` for the term) and `get_journal` (reflections, meditations, energy check-ins, weekly reviews, streak; ≤31 days; `includeImported` adds `journalArchive` text). All computed from the `userData` blob; nothing writes it. **lib/lifeos.ts mirrors the app's schedule and scoring rules** (classifyFrequency, getGoalDays, isExpected, scoringKind, scoreEntry, isMonthlyDone, practiceWeek, reflectionKey, getJournalStreak): change both together. The "connector scoring matches the app" test runs life-os.js's own `scoreEntry` (loaded with `?raw`) on the same data and compares
- `convex/lib/practice.ts` — **generated by build_docs.py** from life-os.js (the block from `PRACTICE_LINKS` to `SKINCARE`), so the connector reads the same curriculum and skincare nights. Don't edit it; the test fails if it's out of date. The connector only sees a curriculum or skincare change after `npx convex deploy`
- `convex/tasks.ts` — ad-hoc to-dos from chat (table `taskInbox`). Connector `add_task` (trims, ≤200 chars, a duplicate still waiting is kept once) and `list_tasks` (open tasks from the app's saved data, last 4 weeks, plus inbox rows not picked up yet). Public: `pending`, `markApplied`. The app's `syncTasks` (after the first Convex load, when it comes back to the front, and on Today renders, at most once a minute) copies them into this week's `data.adhocTasks` (id `task_claude_<inbox id>`, `source: 'claude'`), saves, then marks them applied, like weigh-ins. The server never writes the blob
- `convex/spotify.ts` + `convex/lib/spotify.ts` — **Spotify listening** (tables `spotifyAuth`, `spotifyStates`, `listening`): podcast episodes and audiobook chapters he played and how far, for the daily synthesis and weekly quiz. Public: `status`, `connectUrl` (action), `disconnect`, `listening`. Connector `get_listening`. See Spotify listening
- `convex/lib/auth.ts` — `requireAppKey(appKey)`: every public function calls it first (see Security)
- `convex/lib/reminders.ts` — "what's left today" + message text. **Mirrors the schedule rules in life-os.js** (classifyFrequency, scoringKind, getGoalDays, isExpected) — change both together
- Env vars: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (site URL), `MCP_TOKEN` (connector key, 24+ chars), `APP_KEY` (the app's key, 24+ chars), `SHORTCUT_KEY` (the sleep Shortcut's key, 24+ chars), `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` (his Spotify developer app; optional `SPOTIFY_REDIRECT_URI` overrides `<CONVEX_SITE_URL>/spotify/callback`). Never print the private key or any of the keys
- Deploy: `npx convex deploy` (uses `CONVEX_DEPLOY_KEY`). **Normally automatic**: `.github/workflows/deploy-convex.yml` runs the Convex tests and deploys on every push to the default branch that touches `convex/**` or the package files, using the repo secret `CONVEX_DEPLOY_KEY`. Without that secret it skips with a note instead of failing, and the Actions tab can run it by hand (`workflow_dispatch`). The app itself is still published by GitHub Pages from `/docs`

## Security (app key)
- **This repo is public and names the deployment, so the URL is not a secret.** What protects the data is `APP_KEY`: every public Convex function (query, mutation, action) takes `appKey: v.optional(v.string())` and calls `requireAppKey(appKey)` before anything else. It throws `ConvexError("Unauthorized")` on a missing or wrong key, and refuses everything if `APP_KEY` is unset or shorter than 24 characters. **Any new public function must do the same and be added to the list in the "the app key locks every public function" test.** Internal functions (cron, connector) don't need it.
- The app keeps the key per device (`lifeOS_appKey`, Settings → Convex Backend, a password field). `ConvexDataLayer.call` adds it to every request. A refusal sets `convex.unauthorized`, which shows `#syncBanner` ("Cloud sync is paused") and a red status line in Settings; Connect with a wrong key never writes to Convex.
- The Apple Watch Shortcut has its own key (`SHORTCUT_KEY`, sent as `Authorization: Bearer …` to `/ingest/sleep`). It can only add sleep, because a shared Shortcut carries its headers with it.
- The Claude connector has its own key (`MCP_TOKEN`, in the URL path). Rotate either by setting a new value with `npx convex env set`, then re-entering the app key on each device or re-adding the connector in Claude.
- **Only this site's code runs.** A Content-Security-Policy `<meta>` in life-os.html allows scripts, styles and workers from the site itself (inline is allowed, since the build inlines everything), media and images from the site plus `data:`/`blob:`, and network requests only to the site and `https://*.convex.cloud`. Libraries live in `vendor/` (copied to `docs/vendor/` by build_docs.py; versions and checksums in vendor/README.md). Don't add a CDN `<script>`: vendor the file. A new outside connection needs a `connect-src` entry, or the browser blocks it.
- **Rollout order** when the server starts requiring something new from the app: set the env var, deploy Convex, then merge the app (GitHub Pages publishes on merge, and the service worker is network-first). A device without the key keeps working locally but doesn't sync until the key is entered, and the next sync takes the cloud copy, so enter the key before logging anything new.

## Build & Deploy Process

After making any changes to `life-os.html`, `life-os.css`, or `life-os.js`:

```bash
python3 build_docs.py
```

This inlines CSS and JS into `docs/index.html`, copies `sw.js` and `manifest.json` to `/docs/`, and fixes service worker paths for the GitHub Pages subpath. Copy `docs/index.html` to `life-os-standalone.html` too. Then commit and push — GitHub Pages auto-deploys from `/docs`.

Bump `CACHE_NAME` in `sw.js` when the service worker changes.

## UI Conventions

### Look & feel (paper + ink blue)
- Colors are CSS variables in `:root`: warm paper `--bg`, white cards with hairline `--shadow`, charcoal `--text`, ink blue `--primary`. **Blue = something you tap, finished or on track** (`--success` is the same blue), terracotta `--danger` = miss / over limit, ochre `--warning` = middling. No gradients, no purple, no per-category rainbow colors. Tints: `--primary-tint`, `--danger-tint`, `--warning-tint`, `--surface`.
- Titles (h1/h2, card/section names, big numbers) use `--font-serif` (`ui-serif` = New York on Apple devices, no web font); body text uses `--font-sans`.
- Icons are inline SVG line icons with `class="icon"` (stroke = currentColor). Don't use emoji/glyph icons for UI chrome.
- Charts can't read CSS variables, so JS uses `this.themeColor('primary')` etc.; `applyChartTheme()` sets Chart.js font/colour defaults.
- **Night mode**: dark tokens live in two identical blocks — `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) }` and `:root[data-theme="dark"]` — change both together. Never hard-code a colour: use tokens (`--on-primary` for text on blue/terracotta fills, `--header-bg`, `--nav-bg`, `--overlay`, `--orb`…). Settings → Appearance is Auto / Light / Dark (`lifeOS_theme`, per device); an inline script in `<head>` sets `data-theme` before first paint, and `applyTheme()` updates the `theme-color` metas and redraws charts (they read colours when drawn).

### Frequency-Based Grouping (Today Tab)
All goals are grouped by frequency in the Today tab, displayed in this order:

1. **Daily Essentials** — `daily`, `weekdays`, `weeknights` targets, and any goal with a custom `days` schedule
2. **A Few Times This Week** — `x2`, `x3` targets (shows progress bar like "2/3")
3. **Weekly Goals** — `weekly`, `x1` targets
4. **Limits & Boundaries** — `x1 max`, `x2 max`, and every Budgeting goal (red when exceeded)
5. **Monthly Goals** — `monthly` targets

Grouping follows `scoringKind(goal)` so the Today tab matches how a goal is scored.

**Shrinking list:** only what's left today is listed. Daily rows have ○ (done → `'X'`) and ✗ (missed → `'1'`); both fold the row into collapsed **Done** / **Missed** groups at the bottom (Missed rows offer Undo and "Doesn't apply" → `'-'`, which moves them to **Doesn't apply today**). Untouched items still become misses after midnight (scoring rule). N×/week and monthly rows have ○ only; Limits are a folded group where ○ logs a use today. Buttons carry `data-action` (`done` / `miss` / `skip` / `undo` / `toggle` / `meditate`), handled by one delegated listener in `bindHabits()`; open/closed folds are remembered in `this._todayFolds`. The Meditate goal row has a ▶ that opens the Meditate section.

Within each frequency group, items are sub-labeled by category (Morning Protocol, Midday Protocol, Evening Protocol first, then alphabetical).

### Goal Target Format
| Target | Meaning | Frequency Group |
|--------|---------|----------------|
| `daily` | Every day (7/week) | Daily Essentials |
| `weekdays` / `weeknights` | Mon-Fri (5/week) | Daily Essentials |
| `x2`, `x3`, etc. | N times per week | A Few Times This Week |
| `weekly` / `x1` | Once per week | Weekly Goals |
| `x1 max`, `x2 max` | Maximum allowed | Limits & Boundaries |
| `monthly` | Once per month | Monthly Goals |

### Weekly Tracking Data
Each week's `entries` array has one entry per goal with a 7-element `tracking` array:
- Index 0 = Sunday through 6 = Saturday
- Values: `'X'` (completed), `'1'`/`'2'`… (strikes), `'-'` (skipped — doesn't apply that day), `''` (not tracked yet)

Checking items in the Today tab writes to the same tracking data as the Goals grid — they are the same data, different views.

### Greyed-out Days (skips and schedules)
- **Per-cell skip**: `'-'` marks one goal on one day as "doesn't apply". Set via the Skip button on the Today tab or the grid tap cycle.
- **Per-goal schedule**: optional `goal.days` (array of 0–6) on `this.data.goals`, edited with the day chips in Manage Goals. It applies to every week (looked up by goal name). Without it, days derive from the target (`weekdays` = Mon–Fri, `weeknights` = Sun–Thu, otherwise all days).
- Skipped days, unscheduled days and vacation days are excluded from expected counts and never break streaks. Use `isTracked(v)` instead of `v !== ''` when counting tracked cells, and `isExpected(week, entry, day)` when a goal should only count on days it applies.

## Scoring Rule (one helper for everything)

**Every % and strike count goes through `scoreEntry(week, entry)` → `{ done, expected, misses }`** (or `scoreWeek` / `scoreByCategory` / `scorePct`, which sum it). That covers the life score, dashboard stats, category bars, weekly trend, problem areas, all-time stats, deep dive, goals-grid strike column and subtotals, strikes + category charts, health rings, weekly review scores and the strike summary. Don't count cells by hand in a view.

Weeks starting **on/after `data.settings.scoringCutover` (`'2026-10-11'`)**: the user only checks off what they did and misses are inferred.

| Kind (`scoringKind`) | Goals | done / expected | misses |
|---|---|---|---|
| `daily` | `daily`, `weekdays`, `weeknights`, or any goal with `days` | ✓ / scheduled days that are done, struck or have passed | each scheduled day that has passed and is still blank (today is never a miss until it's over) |
| `perWeek` | `x2`, `x3`, `weekly`, `x1` | only ✓ count, capped at the target. In the current week the goal is left out unless the target is already met | shortfall, once the week is over |
| `limit` | `x… max` and the whole Budgeting category | ✓ = used one; at/under the limit = 100% | each use over the limit |
| `monthly` | `monthly` | judged in the week holding the month's last day: done if ✓ on any day of that month; left out until the month is over | 1 if the month ended undone |

- Skipped `'-'`, unscheduled and vacation days are excluded. Vacation/skips shrink an N×/week target when fewer days are left than N.
- An explicit ✗ (`'1'`) still counts as a miss, never double-counted with the inferred one (per cell for daily goals, `max(explicit, inferred)` otherwise).
- Manual +/− on the grid (`entry.manual`, may go negative) adjusts `misses`; the total never drops below 0.
- Weeks before the cutover keep the old math: ✓ ÷ marked cells, explicit strikes only (+ manual).
- Grid cells that are inferred misses get the `inferred-miss` class (faint ✗).

### Dates
- A week's start is `weekStartOf(week)`: `startDate` + 12h, floored to Sunday, so weeks created in another timezone (e.g. `T04:00Z` from Eastern time, imports at local noon) still land on the right Sunday. Use `getWeekForDate(date)` (exact match, no fallback) and `weekDayDate(week, d)` for day dates, and `localDateKey(date)` — not `toISOString()` — for local `YYYY-MM-DD` keys. `getTodayStr()` is local too (it was UTC, which filed US-evening check-ins under tomorrow).

### Daily check-in (Health tab)
- Weight, sleep and energy share one **Save check-in** button (`saveCheckin`); tapping an energy number only selects it. Empty fields keep what's already saved for today. `renderCheckin` puts today's saved values back in the fields and shows "Saved for today: …".

## Yesterday Catch-up, Badge and Reminders
- **Catch-up**: on open (after the Convex load, if connected) `maybeShowCatchUp()` shows "Yesterday — did you do these?" for yesterday's still-blank scheduled daily items, cutover weeks only, at most once per day (localStorage `lifeOS_catchUpShown`). Never before `LATE_NIGHT_HOURS` (yesterday is still open for a late reflection or meditation); it's checked again whenever the app comes back to the front. Done writes `'X'` for checked items; unchecked stay misses.
- **Badge**: `updateAppBadge()` runs on every dashboard/goals/today render and sets the Home Screen badge to `todayRemainingCount()` (clears at 0).
- **Reminders** (`data.settings.reminders = { enabled, morning, evening, timezone }`, defaults 08:00 / 21:00 / device timezone): Settings → Enable reminders asks for notification permission from the tap, subscribes with the VAPID key from `push:getVapidPublicKey`, and saves the subscription to Convex. The cron sends a morning nudge and, at the evening time, "N items left today" only if N > 0; `pushSends` records each send so nothing goes out twice. The service worker always shows a notification on push, sets the badge from `payload.count`, and a tap opens `./?section=habits` (the Today tab).

## Reflection (journal)
- Evening reflection fields: went well, fell short, **3 highlights / things to remember** (`reflection.highlights[]`; older entries have `gratitude`, still displayed), values rating, intention. Reflections are dated with `reflectionDay()`: the local date, or the day before until `LATE_NIGHT_HOURS` (3 AM), so being up past midnight still counts for that night. `#lateNightNote` says so on the form; the streak and history apply the same rule to each reflection's timestamp.
- **Catching up** (`#reflectDay`, "Reflecting on", `fillReflectDays`): today ("Tonight" before 3 AM) or one of the 6 days before. An entry for an earlier day is saved with that `date` plus `backdated: true`, ticks that day's goal, counts toward the streak, and sits under its own day in the history with "written Oct 25". `reflectionKey(r)` is the day any saved reflection is for. A day picked on purpose survives re-renders and the draft; otherwise the picker follows the clock, and it resets to today after saving.
- Saving a reflection checks off today's cell for the goal whose name matches /evening reflection/i (`checkOffGoal(pattern, date)` — the same helper finished 3/5-minute meditations use for /meditat/i).
- **Typing on a phone** (`bindTyping`): `textarea.autogrow` boxes grow with their text (`autoGrow`; hidden sections can't be measured, so `navigateTo` sizes them when shown); while a field has focus `body.typing` hides the bottom tab bar and `keepFieldVisible` keeps the field above the keyboard. Return in a highlight moves to the next. Saving shows a quiet note (`#stoicSaveNote`, `setSaveNote`) — no `alert()`. A half-written reflection is kept per device in `lifeOS_reflectionDraft` (24h) and cleared on save.
- **Journal streak** (`getJournalStreak()`): consecutive local days with a saved reflection or an imported entry; today not done yet doesn't break it. Shows current, best, days journaled and the last 14 days.
- **Import** (Settings → Import Journal Entries): PDF (pdf.js from `vendor/pdfjs`, loaded only when needed) or .txt/.md. `parseJournalEntries(pages)` drops lines repeated on most pages (headers/footers) and page numbers, then starts a new entry at each line that is just a date (+ optional time) — see `parseDateHeading`. Preview, then import: text goes to Convex `journalArchive` (or localStorage `lifeOS_journalArchive` without Convex); only the dates go in `data.journalImportDates` (for the streak). Shown read-only and searchable under "Journal archive" on the Reflection tab.

## Practice curriculum (cooking + writing)
- **This week's practice** card at the top of the Today tab (`#practiceCard`, `renderPractice`, called from `renderHabits`). Folded to one line ("Week 3 of 12" + this week's cooking method and writing focus); opens to the full week. Open/closed is per device (`lifeOS_practiceOpen`).
- Content is data: `PRACTICE_TERM` (top of life-os.js) = `{ title, start (a Sunday), journalRule, prep, weeks[] }`. A week is `{ cook: { method, why, weekend, weeknight, doneWhen, study }, write: { focus, read, wed, sat, craft, check } }` or `{ pause: true, title, note }`. `practiceWeek(date)` picks the week from the date (`before` / `on` / `pause` / `done`), same on every device; weeks run Sunday to Saturday like the app's weeks. Before the start the card shows the gear and reading list (`prep`); a term list at the bottom marks this week.
- Design: cooking follows Le Cordon Bleu's Basic-tier order (knife work, butchery, stocks, the five mother sauces, core methods, a hosted dinner as the final); writing is deliberate practice (Kellogg & Whiteford): one targeted skill a week, two Pennebaker-style journal entries (facts, feelings, meaning) and a read-then-imitate craft session. Weeknight first (user's feedback, Nov 15): he cooks the weekend project on Saturday, so the weeknight rep is a standalone 30 to 45 minute dinner early in the week and is listed first on the card. It may use stock frozen in earlier weeks, never this week's weekend output. Term 1 runs Nov 8, 2026 to Feb 13, 2027 with two holiday weeks. No em dashes in the content (user preference; the test checks).
- **Sources** (user's choice): one bought book, *The Professional Chef* (CIA's textbook), is the main cooking reading in each week's `study`, with *Salt Fat Acid Heat* (owned) on the matching weeks. Everything else is free: public-domain or freely posted texts live in `PRACTICE_LINKS` (Escoffier on Project Gutenberg is the stocks and sauces reference, by numbered formula), and a week's `cook.links` / `write.links` (keys into it) show as a "Links" row. **Every link goes straight to the thing** (the video page, the read-online text, a Libby search for a library book), never a site's home page; the test checks that opens in a new tab; `prepLinks` shows on the pre-term card. Library loans otherwise. Even term weeks 2 to 10 have `write.feedback` (send Claude one piece; Week 11's craft session already does). `term.next` shows when the term is over. The test fails if a link key is unknown or a paid book (Peterson) comes back.
- **New term**: replace `PRACTICE_TERM` (new `title`, `start`, `prep`, `weeks`). Keep the goal names in `PRACTICE_GOALS` so streaks carry over.
- **Goals**: `PRACTICE_GOALS` (Cooking: weekend project, weeknight rep, study; Writing: journal x2, craft session). `migratePracticeGoals(data)` (in `normalizeData`, once per data set via `settings.practiceGoals = PRACTICE_GOALS_VERSION`) swaps them in for the whole Cooking category and the old written-journaling / open-writing goals, in the same place in the list, and adds the Writing category. Only `data.goals` changes: weeks already created keep their old rows, and a removed goal's `days` is copied onto those rows, because `getGoalDays` / `hasCustomDays` look schedules up by name and history would otherwise score differently. The swap is saved by `savePracticeGoalsMigration()` after the Convex load (never before it, so a stale local copy can't overwrite the cloud one), or in `init` without Convex.
- **Dec 8 feedback** (busy work weeks): the weeknight rep is flexible, labelled "use what you have, no store run", and study + the writing read happen on a fixed night, Thursday (card labels only; the goals stay weekly so history scores the same). Week 5 uses his frozen Thanksgiving turkey carcass for stock after the earlier batch spoiled.
- Tests: "Practice curriculum" scenario in `tests/app.test.mjs`.

## Goal tune (Dec 8 review)
- `GOAL_TUNES` + `tuneGoals(data)` (in `normalizeData`, once per data set via `settings.goalTune = GOAL_TUNE_VERSION`, saved by `savePracticeGoalsMigration()` after the Convex load): "Phone parked before wind-down" → "Phone in wind-down mode (journal + meditate only)" (he journals and meditates on his phone), "Stoic Review + Tomorrow's To-Do" removed and folded into "Evening reflection + Stoic review (3 highlights)" (the form's last field asks for tomorrow's intention and top 3 to-dos), "2 Strength Training" → "3 Strength Training" (x3), "2 Cardio Training (1 swim)" → "1 Cardio Training (zone 2, HIIT or a class)" (x1; little pool access). Same rule as the curriculum swap: only `data.goals` changes, a changed goal's `days` is copied onto old week rows, and the new names start with the next new week. Ticks still match by pattern (/evening reflection/i, /strength training/i, /cardio training/i).
- Tests: in the Training card scenario of `tests/app.test.mjs`.

## This week's goal (Monday intention)
- `#weekGoalCard` above the practice card on the Today tab (`renderWeekGoal`, called from `renderHabits`). Stored in `data.weekGoals['YYYY-MM-DD' of the week's Sunday] = { text, step, setAt, result? }` (result: hit | partly | missed, `WEEK_GOAL_RESULTS`).
- Mon to Sat with no goal: the set form (Monday: "Monday morning, with intention"; later: "Not set yet"). Set: the goal, first step and Edit; Fri and Sat add "How did it go?". **Sunday is free** (user's choice): no prompt, only last week's close-out if it's still open, otherwise the card is hidden.
- The first save in a week ticks the existing "Set week specific goals on Monday" goal (`WEEK_GOAL_PATTERN`) on the day it was set, so setting it late still leaves Monday short. The Weekly Review shows the goal and result (`#reviewWeekGoal`).
- Tests: "This week's goal" scenario in `tests/app.test.mjs`.

## Last week's summary (Weekly Review)
- `#lastWeekCard` at the top of Weekly Review (`renderLastWeek`, from `renderReview`, and again after the nutrition/training caches load). Always the finished week before today's (`lastWeekSummary(now)`), whatever week the rest of the review is showing. User's ask (Nov 24): see last week's performance in one place to find what keeps getting missed.
- Everything goes through `scoreEntry`: strikes, % done, goals clean, the change from the week before and an average of up to 4 earlier weeks. Comparisons only use weeks on the same scoring rule (`isCutoverWeek`), so legacy weeks don't make the new rule look worse; the average needs 2+ such weeks.
- Most strikes (top 5) with "N weeks running" (consecutive weeks with a strike, any rule, up to 4), strikes by category with the change, and daily goals' misses by weekday (explicit ✗ or an inferred miss).
- Focus line: the struck goal with the longest run (2+ weeks), else the most struck (2+), plus the weekday misses pile up on (4+ daily misses, worst day 2+ and at least twice the daily average).
- Health: workouts from `this._training`, nutrition from `this._nutrition` (averages over fully tracked days only, `TRACKING_SHARE`; left out when the cache doesn't reach back to the week's Sunday), sleep from `data.healthLog` (flags fewer than 5 nights). Plus that week's goal and result from `data.weekGoals`.
- Today tab: `#lastWeekLine` (`renderLastWeekLine`, from `renderHabits`) on Sunday and Monday only, "Last week 10 strikes, 3 fewer than the week before · See summary", tapping opens Weekly Review. Pairs with setting the week's goal Monday morning.
- Tests: "Last week's summary" scenario in `tests/app.test.mjs`.

## Home vs Today (redesign, Nov 24)
- **The app opens on Today** at every width (user's choice): `init` calls `navigateTo('habits')`, and Today's section and tab carry `active` in the HTML so the first paint matches. Today is for doing; Home is for checking how the week is tracking, a few times a week.
- **Today** keeps only what's actionable: the Sun/Mon last-week line, the week goal (folds to one line once set mid-week, `.week-goal-card.compact`, the first step opens from it; Fri/Sat close-out shows the full card), the practice card, the checklist and ad-hoc tasks. Streaks and the heatmap moved to Home.
- **Home** (`renderDashboard`): life score + trend, **This week so far** (`homePulse` / `renderHomePulse`: strikes through yesterday vs the same point last week via `strikesThrough(week, lastDay)` (explicit ✗, passed daily blanks, uses over a limit; per-week shortfalls left out of both sides; only compared on the same scoring rule), % done, left today, most strikes so far with "also last week", and x/week goals running out of days (behind with at most one spare day)), the always-on last-week line (`#homeLastWeek`), **Health this week** (`renderHomeHealth`: workouts, protein avg on fully tracked days, days fully logged, sleep nights), this week by category, streaks, the heatmap, and **Trends and history** folded (`#homeTrends`, open state in `lifeOS_trendsOpen`). The stat tiles, quick actions, problem areas and activity feed were removed (the activity log is still recorded).
- **Older history is kept as reference, not dropped** (user's ask): By Category and Deep Dive default to **Recent** (`STATS_PERIODS`, `weeksInPeriod('recent')` = cutover weeks, from `reliableSince()` = `settings.scoringCutover`); 1M/3M/YTD/All still reach back. When a period includes pre-cutover weeks, `referenceNote(weeks)` says so, and months with no reliable week are faded (`.trend-bar-col.reference`). The earlier web version's data was less accurate, so it frames rather than drives.
- `renderCacheCards()` redraws the cards that read the nutrition/training caches (last-week card, Home health) when a load finishes.
- Tests: "Home pulse" scenario in `tests/app.test.mjs`.

## Meditate (guided sessions)
- Four sessions × 1 / 3 / 5 minutes: **Breathe** (sigh, long exhales, box), **Reflect** (the day's theme, below), **Body** (scan + seated stretches), **Sleep** (4-7-8, letting the day go). Scripts are data in `MEDITATIONS` (top of life-os.js); breathing patterns in `BREATH_PATTERNS`.
- **Reflect = a daily theme** (Headspace-style talk, then practice). `REFLECT_THEMES` holds 30 themes, Stoic and therapy-style (ACT, CBT, DBT, self-compassion) in turn; each has a `title`, 3 `talk` lines, 3 `prompts` and a `carry` line. `themeOfDay(themes)` picks one a day in order from the date (same on every device; before 3 AM it's still the night before's). Reflect breathes the `settle` pattern: **in 4, hold 2, out 6** (user's ask, Nov 17; 4/6 tones felt rushed), a 12 s breath. 3 and 5 min: arrive (1 / 2 breaths), the talk, the first 2 prompts each held for whole breaths (`breatheAfter`, 2 / 4 breaths), breathing to fill with one voiced cue, then the closing: the 3rd prompt as a closing reflection (1 / 2 breaths), "Come back to your breath…" and the carry line. 1 min: the title, the first talk line, one prompt, the carry line. **Fewer lulls** (user's feedback, Nov 16: the silent gaps made him drowsy; he mostly does 3 min and doesn't want more talking): Reflect has `tones: true`, so `medBreathe` plays `medBreathTone` (a soft sine, higher on the in-breath, lower on the out) on the in- and out-breath (not the short hold) when there's no voiced cue, and the orb paces every quiet stretch. Open breathing left in a 3-minute Reflect is ~10-35 s; the test caps it at 40. The card shows "Today: …" and the log stores `theme`. Quotes are paraphrased (no copyrighted translations). The test checks every theme fits every length with nothing skipped.
- Script steps: `{ say, pause }`, `{ breathe, cycles, cues }`, `{ breathe, fill: true }` (breathes until the closing), `{ closing: true }`. Steps that don't fit are skipped and the closing is always played, so a session ends on its length whatever the voice speed.
- **Voice = recordings.** iPhone Home Screen apps can't use `speechSynthesis` (it's silent there), so every line is pre-recorded in a warm, calm voice ("Michael", Kokoro-82M v1.0 `am_michael` at 0.9 speed, Apache-2.0, run with kokoro-onnx) and played with Web Audio like the chimes. Files: `docs/audio/med/*.mp3` + `manifest.json` (text → file; the file name hashes voice + text, so a new voice gets new files and phones can't replay a cached old one). `medClip(text)` fetches/decodes and caches; `medSpeak` plays and waits on the session clock, so Pause/Resume continue mid-line. A line without a recording falls back to captions only.
- **After editing any script text or cue, re-record:** `python3 -m venv .venv-tts && .venv-tts/bin/pip install --only-binary=:all: kokoro-onnx==0.6.1` (once), then `.venv-tts/bin/python tools/meditation_audio.py` (needs node + ffmpeg; `tools/meditation-lines.mjs` lists every line). The model comes from the kokoro-onnx GitHub release (no Hugging Face needed) and is checked against the SHA-256 sums in the script. Recording takes a few minutes for everything. Unchanged lines are kept, removed ones deleted. The test fails if any line lacks a recording.
- Device voices (`speechSynthesis`, rate 0.88) are still offered in the Voice picker for desktop browsers / Safari tabs. Captions always show. Voice choice (`lifeOS_medVoiceChoice`, default `recorded`), voice on/off and last length are per-device localStorage. Locking the phone pauses; a screen wake lock is requested while playing. Recordings only exist under `docs/` (the built site), so opening `life-os.html` from the repo root falls back to device voices.
- **iPhone audio rules** (break these and it's silent on iOS while every desktop test passes):
  - Device speech only starts from a tap: `startMeditation` speaks a device voice's first line synchronously, before any `await` (recordings don't need this — the AudioContext is resumed in the tap).
  - Never `cancel()` then immediately `speak()` — WebKit drops the new utterance. Cues are skipped if speech is still playing.
  - Web Audio follows the silent switch: `medPrimeAudio()` (from the tap) sets `navigator.audioSession.type = 'playback'` and loops a generated silent WAV so chimes and voice play like media; `medReleaseAudio()` undoes it.
  - Recordings in a session: lines load one at a time in spoken order and decode one at a time (`medDecode`, callback form) — decoding a whole session at once can fail on iPhone. Before each line `medAudioReady()` resumes the AudioContext (iOS can leave it `suspended`/`interrupted`); a line that can't load within 8s falls back to captions.
  - Never `await` the screen wake lock before the first line (it can hang in Home Screen apps).
  - Test button (`medSoundCheck`) and the in-player hint (`medVoiceProblem`) say *why* there's no voice: "Speak the guidance" off (the Test button plays regardless, so it warns), a download/decode error, or the iPhone pausing the sound (Pause → Resume wakes it). The generic volume hint shows only when there's no specific reason.
- Finished sessions go in `data.meditationLog` (`{ date, ts, kind, minutes, theme? }`); 3- and 5-minute sessions also check off the goal whose name matches /meditat/i. Both use `reflectionDay()`, so a session before 3 AM counts for the day before (the Meditate page says so then). Ending early (<90%) logs nothing.
- The session clock is pause-aware (`medElapsed`, `medSleepUntil`); tests speed it up with `lifeOS._medTimeScale`.

## Nutrition (meals logged from Claude)
- **Claude does the work, the app keeps score.** The user tells Claude what they ate (photo, dictation, text); Claude logs it through the connector. The app never writes meals and has no meal forms: keep it that way, it's what keeps this feature small.
- The Health tab **Nutrition card** (`renderNutrition` / `loadNutrition`) reads `nutrition:getRange` for the last 14 days: today's calories and protein against target, carbs/fat line, and a 14-day protein strip. Data is cached in `this._nutrition` and refetched when older than 60s or the day changed.
- **Protein goal**: a goal whose name matches `PROTEIN_GOAL` (/protein target/i, e.g. "Protein target (190g)") is ticked `'X'` on each loaded day protein reached the target (`applyProteinCheckoffs`). "Doesn't apply" `'-'` days are left alone. Don't widen the pattern: "High protein/fat breakfast" must not match.
- **Tracking goal**: `TRACKING_GOAL` (Physical Health, daily, "Track calories + macros (log 75% of target)") is ticked by `applyProteinCheckoffs` on each loaded day whose logged calories reach `TRACKING_SHARE` (0.75) of the calorie target, so a fully logged day counts and a lone snack doesn't (matched by /track calories/i). The card shows "fully tracked N of 14". `addTrackingGoal(data)` adds it once to existing data (`settings.trackingGoal`), right after the protein goal or at the end of Physical Health; only `data.goals` changes, so it starts with the next new week. Logging stays in Claude (user's choice): no meal forms in the app.
- **Weigh-ins** from Claude land in `weighIns`; on load `applyWeighIns` copies them into `data.healthLog`, saves, then calls `markWeighInsApplied`. The server never rewrites the `userData` blob, so it can't race the app's own saves.
- Tests: `tests/app.test.mjs` (Nutrition card scenario, Convex stubbed with `context.route`) and `npm run test:convex` (connector end to end in memory with convex-test).
- `autoTickGoal(pattern, dateKey)` is the shared tick for synced data (protein, workouts): it never overrides a done cell or a `'-'`. `checkOffGoal` is for taps (meditation, reflection) and does.

## Training (workouts logged from Claude)
- Claude logs sessions through the connector (`log_workout`, or `update_workout` to add lifts to an Apple Watch session), or the user runs one in **workout mode** (below). The card reads `workouts:getRange` for the last 12 weeks and `plans:forRange` for the next 7 days.
- A session: `type` (strength | cardio | swim | core | mobility | other), `minutes`, optional `distance` + `distanceUnit`, and for lifting `exercises[]` = `{ name, lift?, muscles[], sets[{ reps, weight }] }` (lb, 0 = bodyweight). `lift` is set only on the key lifts (bench, squat, deadlift, ohp); muscles are chest | back | shoulders | arms | legs | core. `externalId` (e.g. the watch workout's start) makes a resend a no-op.
- **Estimated 1-rep max** = Epley, `weight × (1 + reps/30)`, from sets of 12 reps or fewer (`e1rm` in workouts.ts). `log_workout` / `update_workout` return `newBests` when a key lift beats every other logged session.
- The Health tab **Training card** (`renderTraining` / `loadTraining`, cached in `this._training`, refetched after 60s or a new day): sessions + minutes this week (Sun–Sat), muscle-group chips with "Not yet", each key lift's best e1RM of the last 4 weeks vs the 4 before (ochre "Not trained in 4 weeks" when it's slipping), and the last 2 weeks of sessions. Names come from chat: always `escapeHtml`.
- **Goal ticks** (`WORKOUT_GOALS`, `applyWorkoutCheckoffs`): strength → /strength training/i, cardio or swim → /cardio training/i, type core or a lift whose muscles include core → /core work ?out/i, mobility or any lift → /stretching|mobility/i (he does his stretching as the lift's warm-up), on the session's date. Core and mobility woven into lifts count since Dec 8 (user's ask). The Workouts ring reads those ticks, so it fills on its own. Deleting a workout doesn't untick.
- Tests: Training card scenario in `tests/app.test.mjs`; "workouts end to end" in `tests/convex.test.ts`.

## Workout mode (Strong/Hevy-style, Claude as coach)
- **Claude coaches, the app runs the session.** In chat, Claude reads `get_training_profile`, recent `get_workouts` (including exercise notes like "Felt discomfort") and `get_lift_progress`, then `plan_workout` writes the session: exercises with target sets (`reps`, optional `repsMax`, `weight`, `warmup`), `restSec` and a coaching `note`. One plan per date; re-planning replaces an unstarted one. Progression rules live in the `plan_workout` description in http.ts.
- The Training card's top block (`workoutTodayHtml`) offers Resume, today's plan (or the next one) with Start, or an Empty workout. `startWorkout` builds the session; `loadPreviousSets` fills the Previous column (and empty weights) from `workouts:lastSets`.
- The **workout screen** (`#workoutScreen`, full screen like the Meditate player): per exercise a Set / Previous / lb / Reps / ✓ table, + Add set, "Felt discomfort" (saved as the exercise's `note`), Skip, and Add exercise (`guessLift` tags the key lifts by name). Ticking a set starts the rest timer (`restSec`; warm-ups 60s max). Hide leaves it running; Finish → notes for the coach → `workouts:finishSession`, which saves only ticked working sets, appends "Skipped: …" to the notes, marks the plan done and returns new bests.
- The session in progress lives in localStorage `lifeOS_activeWorkout` (saved on every change), so a locked phone or reload loses nothing. Its `id` is the row's `externalId`, so a retried Finish never saves twice. Clock and rest timer are computed from timestamps. The end-of-rest chime is Web Audio unlocked by the ✓ tap (silent with the iPhone's silent switch on; the bar also turns blue).
- Names in plans come from chat: `escapeHtml` in text, `escapeAttr` in attributes.
- Tests: Workout mode scenario in `tests/app.test.mjs`; "workout mode: profile, plans, Previous and Finish" in `tests/convex.test.ts`.

## Apple Watch sleep
- An iPhone Shortcut (run each morning by a Personal Automation) finds the last day of Sleep Analysis samples in Apple Health and POSTs them to `https://energetic-fly-308.convex.site/ingest/sleep` as `{ "samples": "START|END|VALUE\n…" }`. Times are ISO 8601 with the phone's offset; VALUE is "In Bed", "Core", "Deep", "REM", "Awake", "Asleep (Unspecified)" or HealthKit's 0-5 codes. `{ date, hours, bedtime? }` also works. The reply is one plain-text line ("Logged 7.4 h of sleep for Tue, Oct 20 (in bed 10:55 PM, up 6:40 AM).") for the Shortcut to show.
- `summarizeNight` (lib/sleep.ts): asleep stages are merged across sources (no double counting) and split into sessions at gaps over 2 h. The latest session with 2+ h asleep is the night. Bedtime is the In Bed start if the phone recorded one, else when sleep began; `date` is the wake-up date and `nightOf` the evening it began. Times are wall clock from the strings, so no timezone table is needed. One `sleepLogs` row per date; re-sending replaces it.
- The app (`syncSleep`, after the first Convex load and on Health renders, at most once a minute) copies pending nights into `data.healthLog` (`sleep`, `sleepSource: 'watch'`, `bedtime`), saves, then `markSleepApplied`. The check-in labels it "(Apple Watch)"; typing a different number clears the label. `tickBedtime` ticks the goal matching /in bed by/i on `nightOf` when the bedtime beat the time in its name (after midnight is always late; `isExpected` days only).
- Claude reads nights with `get_sleep` (watch rows plus check-in sleep), and `plan_workout` tells it to go lighter after under 6 h.
- Tests: "Apple Watch sleep" in both test files.

## Spotify listening (podcasts and audiobooks for the quiz)
- **Why** (user's ask, Nov 29): the Information System's daily synthesis and Sunday quiz (his info-system skill, Readwise) should know what he listened to without him typing it. Claude reads `get_listening`, finds each episode's YouTube version, saves it to Reader (Reader keeps the transcript) and quizzes on the part he played; audiobook chapters are quizzed from Claude's knowledge of the book.
- **Spotify's limits shape the design**: the Web API's recently-played list has no podcasts, and now-playing has no audiobooks. So `scan` (every 3 hours, and right after connecting) reads **resume points** (`resume_point`, scope `user-read-playback-position`): the newest 10 episodes of up to 40 followed shows, saved episodes, every chapter of up to 10 audiobooks in his library, and recently heard unfinished episodes one by one. `checkNowPlaying` (every 10 minutes) records the episode playing now, which catches shows he doesn't follow. Development Mode (Feb 2026): the app owner needs Premium, 5 users per app, batch lookups (several episodes / chapters / audiobooks) are gone, so fetch one at a time. No numbers are published for the quota; keep calls modest.
- **Titles and progress only.** Spotify's Developer Policy restricts feeding Spotify content into AI models; he chose to have Spotify tell Claude anyway (Nov 29), so store and pass on the minimum: show, episode / book, chapter titles, length and position. Never add descriptions, images or links to the rows or to `get_listening`.
- **Rows** (`listening`, one per episode or chapter with progress): `history` holds progress snapshots (newest last, at most 40; a move under 30 s is noise). `heardBetween(row, from, to)` = the part played in a local date range: from where the snapshot before the range left off (0 if none) to the furthest point in the range; a finished snapshot counts to the end (Spotify resets the position of a fully played episode); going backwards counts from 0. The **first scan after connecting is a baseline**: what was already played is recorded with `baseline: true` snapshots and isn't new listening.
- **Sign-in**: Settings → Spotify (`renderSpotifySettings`) shows the setup steps, this deployment's redirect URI and which env var Convex doesn't see (`status.missing`, names only) until both are set, then Connect / Reconnect / Disconnect and the last check. `connectUrl` (an action, for real randomness) stores a one-time state (15 minutes) and returns Spotify's authorize URL. **Connect is a real link** (`#connectSpotifyBtn`, an `<a>`): `prepareSpotifyLink` fetches the URL when Settings opens and sets it as the `href`, so the tap itself navigates. iPhone Home Screen apps can ignore a page change made after an `await` (user's report, Nov 29: "tap does nothing"), and a disabled `<button>` there looked enabled. Not ready = `aria-disabled="true"`, faded. A link older than 12 minutes is swapped at the tap for a fresh one (`connectSpotify` → `openExternal`). The Listening card's button only opens Settings. `GET /spotify/callback` checks and consumes the state, swaps the code for tokens (Basic auth with the client secret), saves them and schedules the first scan. Tokens live only in `spotifyAuth` and are read only by internal functions; `status` / `listening` never return them. A 401 refreshes the token once; a 403 is saved as `lastError` (usually Premium lapsed). Disconnect deletes the tokens and keeps the log.
- **Listening card** (Health tab, `renderListening` / `loadListening`, cached in `this._listening`, refetched after 60s or a new day): last 7 days' episodes with the part heard, audiobook progress (chapters finished of the total, the chapter he's on, this week's chapters), the last check and any error. Names come from Spotify: always `escapeHtml`.
- Tests: "spotify: connect, baseline, a day of listening, the connector" and "spotify: progress rules" in `tests/convex.test.ts` (a fake Spotify via `vi.stubGlobal('fetch')`); "Listening (Spotify)" in `tests/app.test.mjs`.

## Closet (separate app, Dec 30)
- **Its own Home Screen app** at `/accountability-tracker/closet/`, sharing this repo, Convex deployment and app key. User's choice: no tab in Life OS, and nothing that only lives inside Claude. The only trace in Life OS is Settings → "Copy app key". It stays in this repo because one Convex deployment has one codebase; Life OS loads none of it.
- **`docs/closet/` is the source and the published copy** (no build step, build_docs.py doesn't touch it). User's concern (Dec 30): don't bloat the codebase, so never keep a second copy. `vendor/` there (58 MB: the background-removal model at 46, its runtime at 11, two fonts) is most of what Closet adds; checksums in its README.
- **Today: say the plan, get whole outfits, fine-tune** (user's ask, Dec 30). He types or dictates his plans; `readPlan` finds the ones it knows (`PLANS` in rules.js, plus pieces he asks for or doesn't want), `occasions` turns them into one to three things to dress for ("all day", the day, the evening), `suggest` returns outfits that differ from each other. Words it doesn't know: it says so and passes his sentence to the Ask Claude link. Presets do the same without talking. Fine-tune opens the swipeable rows.
- **Thumbs teach it** (`closetVotes`, one per outfit; up is also the Liked list). `learn` spreads each thumb and logged wear across the outfit's pieces, pairings, colors, types and dressiness for that kind of day; `taste` adds it to the score; `patterns` says it in words under Style → What it's learned. A thumbs down never brings that exact outfit back, but one alone doesn't write off a piece. Add plan words or traits in rules.js, with a test sentence.
- **Microphone**: speech recognition is unreliable in iPhone Home Screen apps (WebKit bugs 225298, 321436), so `listen` gives it 9 seconds, then switches that device to the keyboard's own dictation (`closet_mic`).
- **No AI and no API key** in the app. **Claude is optional**: he asks in a chat, `send_outfit` puts its picks at the front of Today, and `get_closet` shows it the thumbs.
- Server: `convex/closet.ts` (tables `closetItems`, `closetWears`, `closetVotes`, `closetOutfits`, `closetTrips`, `closetInspo`, `closetSettings`), `convex/lib/closet.ts` (types, defaults, cleaning), `convex/closetTools.ts` (connector tools get_closet, view_clothes, describe_clothes, send_outfit, log_outfit, teach_style). Never in the `userData` blob. Every change bumps `closetSettings.rev`; the app checks `closet:rev` every 25 s and reloads when it moved. `CATEGORIES` and `DEFAULTS` exist in both `rules.js` and `lib/closet.ts`: change both (the test compares them).
- **Cutouts must look clean** (user's feedback, Dec 30: the first ones looked bad, with floor between trouser legs). IS-Net at 768 px with 8-bit weights beat U2-Net small, Silueta, U2-Net and its own full-size version on the same 15 photos; rebuild it with `tools/closet_model.py`. It runs in `cutout-worker.js` (about 5 s a photo on a laptop, app stays responsive) and is dropped from memory 20 s after the last photo. `clean` recolors edge pixels from just inside the garment, which removes the rim of floor color. A photo that already has a transparent background (iPhone's Copy Subject) skips the model. Memory peaks near 720 MB, not yet confirmed on his iPhone: `safeCut` in app.js counts tries that never finished (`closet_cut_tries`), and after two keeps the original photo and says why.
- **Photos** go to Convex file storage: the original (max 900 px) and a cutout made on the phone. Deleting a piece deletes its files. Photo URLs are unguessable but not locked. **This repo is public: never commit his photos, style notes or key.**
- **Getting out**: "Download everything" (zip with photos, CSVs, JSON) and `docs/closet/backup.gs`, a Google Apps Script he runs in his own account for a nightly Drive copy.
- **Design** (user's feedback: an early version was "AI slop", the next had too much text): white, ink, Libre Caslon Condensed for titles, Hanken Grotesk for the rest. The clothes are the only color. No badges or helper copy. The only icons are the microphone and the thumbs; other controls are words. Keep it that way.
- Weather is Open-Meteo (no key, credited in the app's Settings), called from the phone with the city he typed.
- `sw.js` in either app may only delete its own caches (`life-os-…`, `closet-…`): they share an origin.
- Tests: `node tests/closet.test.mjs` (rules, then the real app in a browser against the real Convex functions through `tests/closet-server.ts`; pass a folder of photos with a `list.json` to try real ones, `SHOTS=dir` for screenshots) and "closet" in `tests/convex.test.ts`.

## Architecture Notes

- **Single LifeOS class** contains all logic — no separate modules
- **No test framework** — `tests/app.test.mjs` is a Playwright script (seeded data, stubbed Chart.js, fixed clock) covering scoring before/after the cutover, catch-up, badge, reminders settings and the service worker. Also covers highlights, journal streak, PDF import (generates a PDF, uses the vendored pdf.js), the Content Security Policy, the Today shrinking list, every meditation session (stubbed speech, sped-up clock), night mode (Auto / Light / Dark) and journal typing (growing boxes, tab bar, Return, draft, save note). Run `npm ci && python3 build_docs.py && node tests/app.test.mjs`
- **No build tools** beyond the Python inliner (no bundler, no transpiler)
- **Chart.js 4.4.0** for all charts, served from `vendor/` (no CDN; see Security)
- **CSS variables** in `:root` control theming (see Look & feel)
- **Responsive at 768px** — sidebar collapses, mobile bottom nav appears
- **Mobile chrome** — light header with menu + settings buttons and a 6-tab bottom bar — Home, Goals, Health, Today, Journal, Meditate (Weekly Review lives in the ☰ menu; the app opens on Today) — with 12px labels, ~26px icons, full-width tap targets. `viewport-fit=cover` + `env(safe-area-inset-*)` keep both clear of the notch and home indicator; status bar style is `default` (dark text on the paper background)
- **Goals grid look** — a quiet habit-tracker grid, not a spreadsheet: no cell boxes, hairlines between rows only, and each day is a round `.mark` inside the `td.day-cell` (the cell is the tap target, the mark shows the state: filled blue ✓ done, terracotta ✗ strike, dashed ✗ inferred miss, bare – skipped, small dot = unscheduled or vacation; today's blank marks have a blue ring). The header shows letter + date with today's date in a blue circle. Each category's strike count sits in its header row (`.cat-row.subtotal-row .subtotal-val`); there are no separate subtotal rows. − / + live in a floating `.strike-adj` pill, shown on hover with a mouse or after tapping the strike count (`this._strikeEdit` = that goal's index), so they never widen the grid
- **Goals grid rows are all the same height** (user's ask): names stay on one line (`white-space: nowrap`); `fitGoalNames()` (after each render and on resize) steps a name that doesn't fit down to `.fit-sm` then `.fit-xs`, and only then the CSS ellipsis shows; tapping a cut-off name toggles `.show-full` for that row. Desktop rows are 52px. On phones (≤768px) the container is `overflow-x: clip` (the page stays the scroller, so `thead` sticks under the app header) and rows are CSS grid: the name on its own line above its seven marks, 74px a row, nothing scrolls sideways. The name column is `position: sticky` on wider screens
- **Phones down to 320px** — iPhone Display Zoom ("Larger Text") or page zoom leaves ~320 CSS px. Flex/grid children that hold wide content need `min-width: 0` (so tables/charts scroll inside their box, not the page), and fields are 16px on phones so iOS doesn't zoom in when one is tapped. The iOS Text Size slider doesn't affect this app (it uses `-apple-system`, not `-apple-system-body`)

## Key Methods in life-os.js
- `renderHabits()` — Renders the Today tab with frequency grouping
- `renderGoals()` — Renders the weekly Goals grid
- `classifyFrequency(target)` — Maps target strings to frequency groups
- `createNewWeek()` — Creates a new week with entries for all goals
- `toggleGoalCell()` — Cycles tracking value: '' → 'X' → '1' → '-' → ''
- `getGoalDays(goal)` / `isExpected(week, entry, day)` / `isTracked(v)` — Schedule and skip helpers
- `scoreEntry(week, entry)` / `scoreWeek` / `scoreByCategory` / `scoringKind(goal)` — The scoring rule
- `maybeShowCatchUp()` / `updateAppBadge()` / `toggleReminders()` — Catch-up prompt, badge, push reminders
- `getJournalStreak()` / `previewJournalImport(file)` / `parseJournalEntries(pages)` / `renderArchive()` — Journal streak, import and archive
- `renderMeditation()` / `startMeditation(kind, minutes)` / `finishMeditation()` — Guided sessions
- `renderNutrition()` / `renderTraining()` / `autoTickGoal(pattern, dateKey)` — Health tab cards fed by the Claude connector, and their goal ticks
- `renderListening()` / `renderSpotifySettings()` / `connectSpotify()` — Listening card and Settings → Spotify
- `startWorkout(planId)` / `renderWorkout()` / `saveWorkout()` — Workout mode
- `renderPractice()` / `practiceWeek(date)` / `migratePracticeGoals(data)` — This week's practice card and the curriculum goal swap
- `saveData()` — Persists to localStorage (and Convex if connected)
