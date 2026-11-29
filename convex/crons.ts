import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Morning nudge + evening "N items left today" — sends only when a reminder time has come
crons.interval("push reminders", { minutes: 15 }, internal.pushNode.sendReminders, {});

// Spotify listening (spotify.ts): resume points of followed shows, saved episodes and audiobooks every
// 3 hours, and the episode playing now every 10 minutes. Both do nothing until Spotify is connected.
crons.interval("spotify scan", { hours: 3 }, internal.spotify.scan, {});
crons.interval("spotify now playing", { minutes: 10 }, internal.spotify.checkNowPlaying, {});

export default crons;
