// post_quote.js — CommonJS module
// Run with: node post_quote.js --once

const dotenv = require("dotenv");
const axios = require("axios");
const cron = require("node-cron");
const fs = require("fs/promises");
const path = require("path");

dotenv.config();

// ---------- Config & env ----------
const PAGE_ID = process.env.PAGE_ID;
const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN;
const TZ = process.env.TIMEZONE || "Africa/Lagos";
const LOG_DIR = process.env.LOG_DIR || "logs";
const STATE_FILE = process.env.STATE_FILE || "rotation_state.json";
const IMAGES_FILE = process.env.IMAGES_FILE || null; // optional external list

if (!PAGE_ID || !PAGE_ACCESS_TOKEN) {
  console.error("❌ PAGE_ID or PAGE_ACCESS_TOKEN missing in environment. Aborting.");
  process.exit(1);
}

// ---------- Content (edit as desired) ----------
const IMAGES = [
  "https://images.unsplash.com/photo-1501785888041-af3ef285b470?w=1200",
  "https://images.unsplash.com/photo-1502741126161-b048400d296d?w=1200",
  "https://images.unsplash.com/photo-1441974231531-c6227db76b6e?w=1200"
];

const QUOTES = [
  "This morning, may the angel of heaven watch over you. — Living Waters",
  "As you step out today, may heaven guide you and your family. — Living Waters",
  "Be still and know that I am God. (Psalm 46:10)",
  "May strength rise in you like the dawn. — Living Waters",
  "Walk in faith; let the waters of grace refresh your heart. — Living Waters",
  "Let hope anchor your soul today. — Living Waters",
  "Grace will meet you at every step. — Living Waters"
];

// ---------- CLI flags ----------
const ARGV = process.argv.slice(2);
const IMMEDIATE = ARGV.includes("--once");
const DRY_RUN = ARGV.includes("--test") || ARGV.includes("--dry");
const VERBOSE = ARGV.includes("--verbose") || ARGV.includes("-v");

// ---------- Utils ----------
const logPathForToday = async () => {
  await fs.mkdir(LOG_DIR, { recursive: true });
  const file = path.join(LOG_DIR, `${(new Date()).toISOString().slice(0,10)}.log`);
  return file;
};

async function logLine(level, msg, meta = null) {
  const ts = new Date().toISOString();
  const line = `${ts} [${level}] ${msg}${meta ? " " + JSON.stringify(meta) : ""}\n`;
  try {
    const logfile = await logPathForToday();
    await fs.appendFile(logfile, line);
  } catch (e) {
    // fallback to console if logging fails
    console.error("Failed to write log:", e);
  }
  if (VERBOSE || level === "ERROR") console.log(line.trim());
}

// rotation state helpers
async function loadState() {
  try {
    const raw = await fs.readFile(STATE_FILE, "utf8");
    return JSON.parse(raw);
  } catch (e) {
    return { usedQuotes: [], lastPostedAt: null };
  }
}
async function saveState(state) {
  await fs.writeFile(STATE_FILE, JSON.stringify(state, null, 2), "utf8");
}

// choose an unused quote (rotate until all used)
async function pickQuoteAndUpdateState() {
  const state = await loadState();
  const used = new Set(state.usedQuotes || []);
  const total = QUOTES.length;
  if (used.size >= total) {
    // reset rotation
    used.clear();
  }
  // pick random unused index
  const unusedIndexes = [];
  for (let i=0;i<total;i++) if (!used.has(i)) unusedIndexes.push(i);
  const idx = unusedIndexes[Math.floor(Math.random() * unusedIndexes.length)];
  used.add(idx);
  state.usedQuotes = Array.from(used);
  state.lastPostedAt = new Date().toISOString();
  await saveState(state);
  return QUOTES[idx];
}

// pick image (simple random) - you can extend to rotation similarly
function pickImage() {
  return IMAGES[Math.floor(Math.random() * IMAGES.length)];
}

// ---------- Posting logic ----------
async function postToFacebook(imageUrl, caption) {
  const url = `https://graph.facebook.com/v24.0/${PAGE_ID}/photos`;
  if (DRY_RUN) {
    await logLine("INFO", "DRY RUN - would post", { imageUrl, caption });
    return { dry: true };
  }

  try {
    await logLine("INFO", "Posting to Facebook", { imageUrl, caption: caption.slice(0,120) });
    const res = await axios.post(url, null, {
      params: {
        url: imageUrl,
        caption,
        access_token: PAGE_ACCESS_TOKEN
      },
      timeout: 30000
    });
    await logLine("INFO", "Post success", res.data);
    return res.data;
  } catch (err) {
    const data = err?.response?.data || { message: err.message };
    await logLine("ERROR", "Error posting", data);
    throw err;
  }
}

async function makePost({ dry=false } = {}) {
  try {
    const img = pickImage();
    const quote = await pickQuoteAndUpdateState();
    const caption = `${quote}\n\n— Living Waters`;
    await logLine("INFO", "Preparing post", { img, quote });
    const result = await postToFacebook(img, caption);
    return result;
  } catch (e) {
    // already logged inside postToFacebook
    return null;
  }
}

// ---------- Scheduler ----------
const TIMES = [
  "0 5 * * *",
  "0 11 * * *",
  "0 15 * * *",
  "0 19 * * *"
];

// start cron jobs
function startCron() {
  TIMES.forEach(t => {
    cron.schedule(t, async () => {
      await logLine("INFO", "Cron triggered", { schedule: t });
      try {
        await makePost();
      } catch (e) {
        // already logged
      }
    }, { timezone: TZ });
    console.log(`Scheduled: ${t} (${TZ})`);
  });
  logLine("INFO", "Scheduler started", { schedules: TIMES, timezone: TZ });
}

// ---------- Main ----------
async function main() {
  await fs.mkdir(LOG_DIR, { recursive: true });
  await logLine("INFO", "Script started", { env: { pageId: PAGE_ID ? "present" : "missing" } });

  if (IMMEDIATE) {
    await logLine("INFO", "Immediate run requested (--once)");
    try {
      const res = await makePost();
      if (res) console.log("Immediate post finished.");
    } catch (e) {
      // already logged
    } finally {
      process.exit(0);
    }
  }

  startCron();
  console.log("✨ Auto-Poster running. Use --once to post immediately, --test for dry-run.");
}

main().catch(async (err) => {
  await logLine("ERROR", "Fatal error in main", { message: err.message });
  console.error(err);
  process.exit(1);
});
