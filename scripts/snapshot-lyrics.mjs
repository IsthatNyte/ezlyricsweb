import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = process.cwd();
const TRACKS_PATH = path.join(ROOT, "data", "tracks.json");
const OUT_DIR = path.join(ROOT, "public", "lyrics");
const MANIFEST_PATH = path.join(OUT_DIR, "manifest.json");
const USER_AGENT = "EZLyricsWeb-Snapshot/1.0 (https://github.com/IsthatNyte/ezlyricsweb)";
const DELAY_MS = 250;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function trackHash(artist, title) {
  const normalized = `${String(artist).trim().toLowerCase()}::${String(title).trim().toLowerCase()}`;
  return crypto.createHash("sha1").update(normalized).digest("hex");
}

function cleanQuery(s) {
  return String(s || "")
    .replace(/[\(\[\{].*?[\)\]\}]/g, "")
    .replace(/#/g, "")
    .trim();
}

async function queryLrclib(artist, title, duration) {
  const mainArtist = artist.split(",")[0].trim();
  const cleanTitle = cleanQuery(title);

  // 1. Primary: /api/get with artist_name, track_name, and duration when known
  const params = new URLSearchParams({
    artist_name: mainArtist,
    track_name: cleanTitle,
  });
  if (typeof duration === "number" && duration > 10) {
    params.set("duration", String(Math.round(duration)));
  }

  try {
    const res = await fetch(`https://lrclib.net/api/get?${params.toString()}`, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
    });
    if (res.status === 200) {
      const data = await res.json();
      if (data && (data.syncedLyrics || data.plainLyrics)) {
        return {
          found: true,
          artist,
          title,
          duration: typeof data.duration === "number" ? data.duration : duration || 0,
          syncedLyrics: typeof data.syncedLyrics === "string" ? data.syncedLyrics : "",
          plainLyrics: typeof data.plainLyrics === "string" ? data.plainLyrics : "",
        };
      }
    }
  } catch {
    // Non-200 or network error: skip cleanly
  }

  return null;
}

async function main() {
  if (!fs.existsSync(TRACKS_PATH)) {
    console.error("FATAL: Missing data/tracks.json. Cannot build snapshot.");
    process.exit(1);
  }

  const tracks = JSON.parse(fs.readFileSync(TRACKS_PATH, "utf8"));
  if (!Array.isArray(tracks) || tracks.length === 0) {
    console.error("FATAL: data/tracks.json is empty.");
    process.exit(1);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  const verifyOnly = process.argv.includes("--verify-only");
  const manifest = [];
  let fetchedNow = 0;
  let hits = 0;

  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    const hash = trackHash(t.artist, t.title);
    const outFile = path.join(OUT_DIR, `${hash}.json`);

    if (!fs.existsSync(outFile)) {
      if (verifyOnly) {
        console.error(`FATAL: Missing snapshot entry for "${t.artist} - ${t.title}" (${hash}.json)`);
        process.exit(1);
      }
      const res = await queryLrclib(t.artist, t.title, t.duration);
      const record = res ?? {
        found: false,
        artist: t.artist,
        title: t.title,
        duration: t.duration || 0,
        syncedLyrics: "",
        plainLyrics: "",
      };
      fs.writeFileSync(outFile, JSON.stringify(record));
      fetchedNow++;
      if (record.found) hits++;
      if (fetchedNow % 25 === 0) {
        console.log(`Snapshot progress: ${i + 1}/${tracks.length} (synced/plain hits so far: ${hits})`);
      }
      await sleep(DELAY_MS);
    } else {
      try {
        const existing = JSON.parse(fs.readFileSync(outFile, "utf8"));
        if (existing && existing.found) hits++;
      } catch {
        console.error(`FATAL: Corrupt snapshot file ${outFile}`);
        process.exit(1);
      }
    }

    manifest.push({
      hash,
      artist: t.artist,
      title: t.title,
      duration: t.duration || 0,
      path: `./lyrics/${hash}.json`,
    });
  }

  // Exhaustive verification: every track in data/tracks.json must have a snapshot file on disk
  for (const entry of manifest) {
    const full = path.join(OUT_DIR, `${entry.hash}.json`);
    if (!fs.existsSync(full)) {
      console.error(`FATAL: Snapshot verification failed, missing ${full}`);
      process.exit(1);
    }
  }

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest));
  console.log(`Snapshot complete: ${manifest.length} tracks verified (${hits} with lyrics, ${fetchedNow} newly fetched).`);
}

main().catch((err) => {
  console.error("FATAL: Snapshot script crashed:", err);
  process.exit(1);
});
