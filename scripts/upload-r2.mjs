#!/usr/bin/env node
/**
 * Batch-upload a local music folder to Cloudflare R2 bucket "ezlyrics-music".
 * Usage:
 *   node scripts/upload-r2.mjs "C:\path\to\your\music"
 *   node scripts/upload-r2.mjs "C:\path\to\your\music" my-bucket-name
 */

import { readdirSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { spawnSync } from "node:child_process";

const AUDIO_MIME = {
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".opus": "audio/ogg",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".wav": "audio/wav",
  ".webm": "audio/webm",
};

const folder = process.argv[2];
const bucket = process.argv[3] || "ezlyrics-music";

if (!folder) {
  console.error('Usage: node scripts/upload-r2.mjs "C:\\path\\to\\music" [bucket-name]');
  process.exit(1);
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      walk(full, out);
    } else if (AUDIO_MIME[extname(name).toLowerCase()]) {
      out.push(full);
    }
  }
  return out;
}

const files = walk(folder);
if (files.length === 0) {
  console.log("No audio files found in", folder);
  process.exit(0);
}

console.log(`Uploading ${files.length} audio files to R2 bucket "${bucket}"...`);
const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";

let ok = 0;
let failed = 0;
for (let i = 0; i < files.length; i++) {
  const filePath = files[i];
  const key = relative(folder, filePath).replace(/\\/g, "/");
  const mime = AUDIO_MIME[extname(filePath).toLowerCase()] || "audio/mpeg";
  process.stdout.write(`[${i + 1}/${files.length}] ${key} ... `);
  const res = spawnSync(
    npxCmd,
    [
      "wrangler",
      "r2",
      "object",
      "put",
      `${bucket}/${key}`,
      "--file",
      filePath,
      "--content-type",
      mime,
      "--remote",
    ],
    { stdio: "pipe", encoding: "utf-8" }
  );
  if (res.status === 0) {
    ok++;
    console.log("OK");
  } else {
    failed++;
    console.log("FAIL", (res.stderr || res.stdout || "").trim().split("\n")[0]);
  }
}

console.log(`Done: ${ok} uploaded, ${failed} failed.`);
if (failed > 0) process.exit(1);
