import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const mealItem = v.object({
  name: v.string(),
  qty: v.optional(v.string()),
  calories: v.number(),
  protein: v.number(),
  carbs: v.number(),
  fat: v.number(),
});

const exercise = v.object({
  name: v.string(),
  lift: v.optional(v.string()), // bench | squat | deadlift | ohp (the key lifts tracked for progress)
  muscles: v.array(v.string()), // chest | back | shoulders | arms | legs | core
  sets: v.array(v.object({ reps: v.number(), weight: v.number() })), // weight in lb, 0 = bodyweight
  note: v.optional(v.string()), // e.g. "Felt discomfort", flagged in workout mode
});

// A set Claude plans: target reps (or a range up to repsMax) at a weight
const plannedExercise = v.object({
  name: v.string(),
  lift: v.optional(v.string()),
  muscles: v.array(v.string()),
  note: v.optional(v.string()), // coaching cue shown in workout mode
  restSec: v.optional(v.number()),
  sets: v.array(v.object({ reps: v.number(), repsMax: v.optional(v.number()), weight: v.number(), warmup: v.optional(v.boolean()) })),
});

export default defineSchema({
  // Single document stores the entire Life OS data blob.
  // userId is a static key so there's only ever one row per user.
  userData: defineTable({
    userId: v.string(),
    payload: v.any(), // string (JSON) or legacy object
    updatedAt: v.string(),
  }).index("by_userId", ["userId"]),

  // Web Push subscriptions, one per device that tapped "Enable reminders".
  pushSubscriptions: defineTable({
    userId: v.string(),
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
    userAgent: v.optional(v.string()),
    createdAt: v.string(),
  })
    .index("by_endpoint", ["endpoint"])
    .index("by_userId", ["userId"]),

  // Copy of data.settings.reminders, kept in sync by setData so the 15-minute
  // cron can check whether anything is due without reading the whole blob.
  reminderSettings: defineTable({
    userId: v.string(),
    enabled: v.boolean(),
    morning: v.string(), // "HH:MM"
    evening: v.string(), // "HH:MM"
    timezone: v.string(), // IANA, e.g. "America/Chicago"
  }).index("by_userId", ["userId"]),

  // One row per reminder per local day, claimed before sending so nothing goes out twice.
  pushSends: defineTable({
    userId: v.string(),
    date: v.string(), // local YYYY-MM-DD in the reminder timezone
    kind: v.string(), // "morning" | "evening"
    count: v.number(), // unchecked scheduled daily items at send time
    status: v.string(), // "sending" | "sent" | "failed" | "skipped"
    delivered: v.optional(v.number()),
    failed: v.optional(v.number()),
    createdAt: v.string(),
  }).index("by_user_date_kind", ["userId", "date", "kind"]),

  // Read-only archive of entries imported from another journal app. Kept out of the
  // userData blob, which has to stay under Convex's 1 MB document limit.
  journalArchive: defineTable({
    userId: v.string(),
    date: v.string(), // local YYYY-MM-DD
    text: v.string(),
    source: v.string(), // e.g. "Journal app"
    key: v.string(), // date + text hash, so re-importing the same file adds nothing
    importedAt: v.string(),
  })
    .index("by_user_date", ["userId", "date"])
    .index("by_user_key", ["userId", "key"]),

  // ---- Nutrition (written by Claude through the /mcp connector; see nutrition.ts) ----
  // One row per logged meal. Kept out of the userData blob for the same size reason as
  // journalArchive.
  meals: defineTable({
    userId: v.string(),
    date: v.string(), // local YYYY-MM-DD
    time: v.optional(v.string()), // "7:45 AM"
    label: v.string(), // Breakfast | Lunch | Pre-lift | Dinner | Snack
    name: v.string(),
    items: v.array(mealItem),
    calories: v.number(),
    protein: v.number(),
    carbs: v.number(),
    fat: v.number(),
    source: v.optional(v.string()), // photo | voice | text | saved
    confidence: v.optional(v.string()), // high | medium | low
    createdAt: v.string(),
  }).index("by_user_date", ["userId", "date"]),

  // Meals Claude can log by name ("had my smoothie")
  savedMeals: defineTable({
    userId: v.string(),
    key: v.string(), // slug of the name
    name: v.string(),
    items: v.array(mealItem),
    calories: v.number(),
    protein: v.number(),
    carbs: v.number(),
    fat: v.number(),
    updatedAt: v.string(),
  }).index("by_user_key", ["userId", "key"]),

  // Daily targets (one row)
  nutritionSettings: defineTable({
    userId: v.string(),
    calories: v.number(),
    protein: v.number(),
    carbs: v.number(),
    fat: v.number(),
    updatedAt: v.string(),
  }).index("by_userId", ["userId"]),

  // Weigh-ins sent from Claude. The app copies them into data.healthLog on load and marks
  // them applied, so the server never rewrites the userData blob the app also saves.
  weighIns: defineTable({
    userId: v.string(),
    date: v.string(), // local YYYY-MM-DD
    lb: v.number(),
    createdAt: v.string(),
    applied: v.boolean(),
  }).index("by_user_applied", ["userId", "applied"]),

  // ---- Workouts (written by Claude through the /mcp connector; see workouts.ts) ----
  // One row per session. Strength sessions list exercises and sets; cardio and swims use
  // minutes and distance.
  workouts: defineTable({
    userId: v.string(),
    date: v.string(), // local YYYY-MM-DD
    time: v.optional(v.string()), // "6:30 AM"
    type: v.string(), // strength | cardio | swim | core | mobility | other
    name: v.string(),
    minutes: v.optional(v.number()),
    exercises: v.array(exercise),
    distance: v.optional(v.number()),
    distanceUnit: v.optional(v.string()), // mi | km | m | yd
    calories: v.optional(v.number()),
    avgHr: v.optional(v.number()),
    source: v.optional(v.string()), // voice | text | photo | watch | app (workout mode)
    externalId: v.optional(v.string()), // e.g. the Apple Watch workout's start, so a resend isn't logged twice
    notes: v.optional(v.string()),
    createdAt: v.string(),
  }).index("by_user_date", ["userId", "date"]),

  // ---- Workout mode (see plans.ts) ----
  // Sessions Claude plans; the app runs them and Finish saves a `workouts` row
  workoutPlans: defineTable({
    userId: v.string(),
    date: v.string(), // local YYYY-MM-DD
    name: v.string(),
    note: v.optional(v.string()), // the coach's summary for the day
    exercises: v.array(plannedExercise),
    status: v.string(), // planned | done
    workoutId: v.optional(v.id("workouts")),
    createdAt: v.string(),
    updatedAt: v.string(),
  }).index("by_user_date", ["userId", "date"]),

  // Sleep from the Apple Watch Shortcut (see health.ts): one row per wake-up date. The app copies
  // it into data.healthLog and marks it applied, like weighIns.
  sleepLogs: defineTable({
    userId: v.string(),
    date: v.string(), // local YYYY-MM-DD the night ended
    nightOf: v.optional(v.string()), // the evening it began (the "In bed by" goal's day)
    hours: v.number(), // asleep, not in bed
    bedtime: v.optional(v.string()), // "HH:MM" 24-hour, local
    wake: v.optional(v.string()),
    source: v.string(), // watch | manual
    applied: v.boolean(),
    updatedAt: v.string(),
  })
    .index("by_user_date", ["userId", "date"])
    .index("by_user_applied", ["userId", "applied"]),

  // Ad-hoc tasks sent from Claude (tasks.ts). The app copies them into data.adhocTasks on load and
  // marks them applied, like weighIns.
  taskInbox: defineTable({
    userId: v.string(),
    text: v.string(),
    createdAt: v.string(),
    applied: v.boolean(),
  }).index("by_user_applied", ["userId", "applied"]),

  // What Claude should remember when planning: injuries, equipment, schedule, goals (one row)
  trainingProfile: defineTable({
    userId: v.string(),
    notes: v.string(),
    daysPerWeek: v.optional(v.number()),
    updatedAt: v.string(),
  }).index("by_userId", ["userId"]),

  // ---- Spotify listening (spotify.ts): podcast and audiobook progress for the weekly quiz ----
  // The Spotify sign-in (one row). Only internal functions read the tokens; the app sees status only.
  spotifyAuth: defineTable({
    userId: v.string(),
    accessToken: v.optional(v.string()),
    refreshToken: v.optional(v.string()),
    expiresAt: v.optional(v.number()), // ms since epoch
    scope: v.optional(v.string()),
    connectedAt: v.optional(v.string()),
    baselineDone: v.optional(v.boolean()), // the first scan records what was already played, as a baseline
    lastSyncAt: v.optional(v.string()),
    lastError: v.optional(v.string()),
  }).index("by_userId", ["userId"]),

  // A sign-in in progress: the one-time state sent to Spotify and checked on the way back
  spotifyStates: defineTable({
    state: v.string(),
    createdAt: v.number(),
  }).index("by_state", ["state"]),

  // One row per podcast episode or audiobook chapter with any progress. Titles and progress only.
  // `history` keeps progress snapshots (newest last, capped), so a date range can say which part was heard.
  listening: defineTable({
    userId: v.string(),
    spotifyId: v.string(),
    kind: v.string(), // episode | chapter
    title: v.string(),
    parentId: v.string(), // show or audiobook id
    parentName: v.string(), // show or book title
    authors: v.optional(v.string()),
    chapterNumber: v.optional(v.number()), // from 1
    parentTotal: v.optional(v.number()), // chapters in the book
    releaseDate: v.optional(v.string()),
    durationMs: v.number(),
    positionMs: v.number(),
    finished: v.boolean(),
    firstHeardAt: v.string(),
    lastHeardAt: v.string(), // when progress last moved
    history: v.array(v.object({ at: v.string(), positionMs: v.number(), finished: v.boolean(), baseline: v.optional(v.boolean()) })),
  })
    .index("by_user_spotify", ["userId", "spotifyId"])
    .index("by_user_last", ["userId", "lastHeardAt"]),

  // ---- Closet (its own Home Screen app at /closet/, see closet.ts) ----
  // Photos live in Convex file storage. `photo` is the picture he took, `cut` the same piece with
  // its background removed (done on his phone).
  closetItems: defineTable({
    userId: v.string(),
    name: v.string(),
    category: v.string(), // CATEGORIES in lib/closet.ts
    colors: v.array(v.string()), // plain names, main one first
    hex: v.optional(v.string()), // main color, measured from the cutout
    pattern: v.optional(v.string()), // "Solid" or the pattern
    fabric: v.optional(v.string()),
    warmth: v.number(), // 1 light, 2 medium, 3 warm
    dress: v.number(), // 1 lounge to 5 formal
    fit: v.optional(v.string()),
    brand: v.optional(v.string()),
    condition: v.optional(v.string()),
    notes: v.optional(v.string()),
    photo: v.optional(v.id("_storage")),
    cut: v.optional(v.id("_storage")),
    ratio: v.optional(v.number()), // width / height of the cutout
    useOriginal: v.optional(v.boolean()), // show the photo when the cutout came out badly
    aiCut: v.optional(v.id("_storage")), // cutout of the picture the image model made from his photo
    aiRatio: v.optional(v.number()),
    aiRaw: v.optional(v.id("_storage")), // that picture before the phone cuts it out; deleted right after
    useOwn: v.optional(v.boolean()), // he prefers his own photo to the AI one
    detailed: v.boolean(), // Claude (or he) has filled in the details
    retired: v.boolean(),
    createdAt: v.string(),
    updatedAt: v.string(),
  }).index("by_user", ["userId"]),

  // What he wore. Item ids are kept as strings: a piece deleted later just drops out of the picture.
  closetWears: defineTable({
    userId: v.string(),
    date: v.string(), // local YYYY-MM-DD
    items: v.array(v.string()),
    feel: v.optional(v.string()), // Loved it | Fine | Off
    fits: v.array(v.object({ item: v.string(), fit: v.string() })), // Tight | Good | Loose
    source: v.optional(v.string()), // app | claude
    createdAt: v.string(),
  }).index("by_user_date", ["userId", "date"]),

  // Outfits Claude sent. A trip is a group of outfits with a packing list.
  closetOutfits: defineTable({
    userId: v.string(),
    kind: v.string(), // sent | trip
    name: v.string(),
    tip: v.optional(v.string()),
    items: v.array(v.string()),
    date: v.optional(v.string()), // the day a sent outfit is for
    trip: v.optional(v.string()), // the trip's id in closetTrips
    createdAt: v.string(),
  }).index("by_user", ["userId"]),

  // Thumbs up and down on whole outfits. Up is also his saved list; the app learns from both.
  closetVotes: defineTable({
    userId: v.string(),
    items: v.array(v.string()),
    up: v.boolean(),
    mode: v.optional(v.string()), // the kind of day it was suggested for: home | office | walk | out
    name: v.optional(v.string()),
    createdAt: v.string(),
  }).index("by_user", ["userId"]),

  closetTrips: defineTable({
    userId: v.string(),
    name: v.string(), // "Lisbon"
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    extras: v.array(v.string()), // "5 pairs of underwear"
    packed: v.array(v.string()), // item ids and extras he has ticked
    createdAt: v.string(),
  }).index("by_user", ["userId"]),

  // Style inspiration: a photo, a link or a reference in words, and what Claude learned from it
  closetInspo: defineTable({
    userId: v.string(),
    photo: v.optional(v.id("_storage")),
    ratio: v.optional(v.number()),
    text: v.optional(v.string()), // link or reference
    note: v.optional(v.string()), // what he likes about it
    less: v.optional(v.boolean()), // "less like this"
    title: v.optional(v.string()),
    lessons: v.array(v.string()),
    createdAt: v.string(),
  }).index("by_user", ["userId"]),

  // One row: his own words, the style guide, his city, and `rev`,
  // which changes on every write so the app can check cheaply whether anything is new.
  closetSettings: defineTable({
    userId: v.string(),
    rev: v.number(),
    words: v.string(),
    aiOff: v.optional(v.boolean()), // don't redo new photos with AI
    aiDay: v.optional(v.string()), // pictures made on this UTC day, for the daily limit
    aiCount: v.optional(v.number()),
    aiMonth: v.optional(v.string()), // and in this UTC month
    aiMonthCount: v.optional(v.number()),
    guide: v.optional(v.object({ summary: v.string(), do: v.array(v.string()), avoid: v.array(v.string()), colors: v.array(v.object({ name: v.string(), hex: v.string() })) })),
    city: v.optional(v.object({ name: v.string(), lat: v.number(), lon: v.number() })),
  }).index("by_user", ["userId"]),
});
