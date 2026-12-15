import {
  fetchBundledSnapshot,
  fetchWorkerLrclibGet,
  fetchWorkerLrclibSearch,
  fetchWorkerSpicyLyricsById,
  fetchWorkerSpicySearch,
} from "../net/api";
import type { LetterTiming, LyricDocument, LyricLine, SyllableTiming } from "./types";

async function sha1Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-1", bytes);
  const arr = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < arr.length; i++) {
    hex += (arr[i] ?? 0).toString(16).padStart(2, "0");
  }
  return hex;
}

function cleanQuery(s: string): string {
  return s.replace(/[\(\[\{].*?[\)\]\}]/g, "").replace(/#/g, "").trim();
}

function normMatch(s: string): string {
  return cleanQuery(s)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseLrc(lrcText: string): LyricLine[] {
  const re = /^\[(\d{2}):(\d{2})\.(\d{2,3})\](.*)$/;
  const rawLines: { time: number; text: string }[] = [];

  for (const raw of lrcText.split(/\r?\n/)) {
    const m = re.exec(raw.trim());
    if (!m) continue;
    const mins = Number(m[1] ?? "0");
    const secs = Number(m[2] ?? "0");
    const msStr = m[3] ?? "0";
    const ms = Number(msStr) * (msStr.length === 2 ? 10 : 1);
    const time = Math.round((mins * 60 + secs + ms / 1000) * 1000) / 1000;
    const text = (m[4] ?? "").trim();
    const low = text.toLowerCase();
    if (
      text &&
      !low.startsWith("prod.") &&
      !low.startsWith("lyrics by") &&
      !low.startsWith("作词") &&
      !low.startsWith("作曲")
    ) {
      rawLines.push({ time, text });
    }
  }

  rawLines.sort((a, b) => a.time - b.time);

  const lines: LyricLine[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const cur = rawLines[i];
    if (!cur) continue;
    const next = rawLines[i + 1];
    const endTime = next ? Math.max(cur.time + 0.4, next.time - 0.08) : cur.time + 3.5;
    lines.push({
      time: cur.time,
      endTime,
      text: cur.text,
      oppositeAligned: false,
      syllables: [],
      background: [],
    });
  }
  return lines;
}

function plainToStaticLines(plain: string): LyricLine[] {
  const rows = plain
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return rows.map((text, idx) => ({
    time: idx * 3,
    endTime: (idx + 1) * 3,
    text,
    oppositeAligned: false,
    syllables: [],
    background: [],
    isStatic: true,
  }));
}

function insertInterludes(lines: readonly LyricLine[], durSec: number): LyricLine[] {
  if (lines.length === 0 || lines[0]?.isStatic) {
    return [...lines];
  }
  const out: LyricLine[] = [];
  const first = lines[0];
  if (first && first.time > 3.2 && !first.isInterlude) {
    out.push({
      time: 0,
      endTime: Math.max(1, first.time - 0.15),
      text: "• • •",
      oppositeAligned: false,
      syllables: [],
      background: [],
      isInterlude: true,
    });
  }

  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i];
    if (!cur) continue;
    out.push(cur);
    const next = lines[i + 1];
    if (next && !cur.isInterlude && !next.isInterlude) {
      const gap = next.time - cur.endTime;
      if (gap > 3.5) {
        out.push({
          time: cur.endTime + 0.1,
          endTime: next.time - 0.15,
          text: "• • •",
          oppositeAligned: cur.oppositeAligned,
          syllables: [],
          background: [],
          isInterlude: true,
        });
      }
    }
  }

  const last = lines[lines.length - 1];
  if (last && !last.isInterlude && durSec > last.endTime + 3.5) {
    out.push({
      time: last.endTime + 0.1,
      endTime: durSec,
      text: "• • •",
      oppositeAligned: last.oppositeAligned,
      syllables: [],
      background: [],
      isInterlude: true,
    });
  }
  return out;
}

function parseSpicySyllables(raw: unknown): SyllableTiming[] {
  if (!Array.isArray(raw)) return [];
  const out: SyllableTiming[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    const text = typeof rec.Text === "string" ? rec.Text.trim() : "";
    if (!text) continue;
    const startTime = typeof rec.StartTime === "number" ? rec.StartTime : 0;
    const endTime = Math.max(startTime + 0.04, typeof rec.EndTime === "number" ? rec.EndTime : startTime + 0.15);
    const isPartOfWord = Boolean(rec.IsPartOfWord);

    let letters: LetterTiming[] | undefined;
    if (Array.isArray(rec.Letters)) {
      const parsedLetters: LetterTiming[] = [];
      for (const l of rec.Letters) {
        if (typeof l !== "object" || l === null) continue;
        const lr = l as Record<string, unknown>;
        const lText = typeof lr.Text === "string" ? lr.Text : "";
        if (!lText) continue;
        const ls = typeof lr.StartTime === "number" ? lr.StartTime : startTime;
        const le = Math.max(ls + 0.03, typeof lr.EndTime === "number" ? lr.EndTime : endTime);
        parsedLetters.push({ text: lText, startTime: ls, endTime: le });
      }
      if (parsedLetters.length > 0) letters = parsedLetters;
    }

    out.push(
      letters
        ? { text, startTime, endTime, isPartOfWord, letters }
        : { text, startTime, endTime, isPartOfWord }
    );
  }
  return out;
}

function normalizeSpicyBody(payload: unknown): LyricLine[] {
  if (typeof payload !== "object" || payload === null) return [];
  const root = payload as Record<string, unknown>;
  const body = (typeof root.Body === "object" && root.Body !== null ? root.Body : root) as Record<string, unknown>;
  const ltype = typeof body.Type === "string" ? body.Type : "";
  const content = Array.isArray(body.Content) ? body.Content : [];
  if (content.length === 0) return [];

  const lines: LyricLine[] = [];
  if (ltype === "Syllable") {
    for (const rawItem of content) {
      if (typeof rawItem !== "object" || rawItem === null) continue;
      const item = rawItem as Record<string, unknown>;
      if (item.Type === "MusicalInterlude" || item.IsInterlude === true) {
        const st = typeof item.StartTime === "number" ? item.StartTime : 0;
        const et = Math.max(st + 1, typeof item.EndTime === "number" ? item.EndTime : st + 3.5);
        lines.push({
          time: st,
          endTime: et,
          text: "• • •",
          oppositeAligned: Boolean(item.OppositeAligned),
          syllables: [],
          background: [],
          isInterlude: true,
        });
        continue;
      }
      const lead = (typeof item.Lead === "object" && item.Lead !== null ? item.Lead : {}) as Record<string, unknown>;
      const syllables = parseSpicySyllables(lead.Syllables ?? item.Syllables);
      const bgGroups = Array.isArray(item.Background) ? item.Background : [];
      const background: SyllableTiming[] = [];
      for (const g of bgGroups) {
        if (typeof g === "object" && g !== null && "Syllables" in g) {
          background.push(...parseSpicySyllables((g as Record<string, unknown>).Syllables));
        }
      }
      const startTime =
        typeof lead.StartTime === "number"
          ? lead.StartTime
          : (syllables[0]?.startTime ?? background[0]?.startTime ?? 0);
      const endTime = Math.max(
        startTime + 0.4,
        typeof lead.EndTime === "number"
          ? lead.EndTime
          : (syllables[syllables.length - 1]?.endTime ?? startTime + 3.5)
      );
      const text = syllables.map((s) => s.text + (s.isPartOfWord ? "" : " ")).join("").trim();
      if (text || background.length > 0) {
        lines.push({
          time: startTime,
          endTime,
          text,
          oppositeAligned: Boolean(item.OppositeAligned),
          syllables,
          background,
        });
      }
    }
  } else if (ltype === "Line") {
    for (const rawItem of content) {
      if (typeof rawItem !== "object" || rawItem === null) continue;
      const item = rawItem as Record<string, unknown>;
      const text = typeof item.Text === "string" ? item.Text.trim() : "";
      if (!text) continue;
      const st = typeof item.StartTime === "number" ? item.StartTime : 0;
      const et = Math.max(st + 0.4, typeof item.EndTime === "number" ? item.EndTime : st + 3.5);
      lines.push({
        time: st,
        endTime: et,
        text,
        oppositeAligned: Boolean(item.OppositeAligned),
        syllables: [],
        background: [],
      });
    }
  } else if (ltype === "Static") {
    for (let i = 0; i < content.length; i++) {
      const rawItem = content[i];
      const text =
        typeof rawItem === "string"
          ? rawItem.trim()
          : typeof rawItem === "object" && rawItem !== null && typeof (rawItem as Record<string, unknown>).Text === "string"
            ? String((rawItem as Record<string, unknown>).Text).trim()
            : "";
      if (text) {
        lines.push({
          time: i * 3,
          endTime: (i + 1) * 3,
          text,
          oppositeAligned: false,
          syllables: [],
          background: [],
          isStatic: true,
        });
      }
    }
  }
  return lines;
}

async function tryWorkerSpicy(artist: string, title: string, durSec: number): Promise<LyricLine[]> {
  const searchPayload = await fetchWorkerSpicySearch(artist, title, durSec);
  if (typeof searchPayload !== "object" || searchPayload === null) return [];
  const body = (searchPayload as Record<string, unknown>).Body;
  if (typeof body !== "object" || body === null) return [];
  const results = (body as Record<string, unknown>).results;
  if (!Array.isArray(results) || results.length === 0) return [];
  const first = results[0] as Record<string, unknown>;
  const id = typeof first.id === "string" ? first.id : "";
  if (!id) return [];
  const lyricPayload = await fetchWorkerSpicyLyricsById(id);
  return normalizeSpicyBody(lyricPayload);
}

/**
 * 5-tier resolution order:
 * 1. local file (.lrc in OPFS)
 * 2. bundled snapshot (./lyrics/<sha1>.json)
 * 3. worker lrclib (/api/lyrics/lrclib/*)
 * 4. worker spicylyrics (/api/lyrics/spicy/*)
 * 5. plain text
 *
 * Also supports seamless runtime upgrade from lrclib/snapshot to spicylyrics when available via worker.
 */
export async function resolveLyrics(
  artist: string,
  title: string,
  durationSec: number,
  localLrcText: string | null,
  onSpicyUpgrade?: (doc: LyricDocument) => void
): Promise<LyricDocument> {
  // Tier 1: Local OPFS .lrc file
  if (localLrcText && localLrcText.trim().length > 0) {
    const parsed = parseLrc(localLrcText);
    if (parsed.length > 0) {
      return { lines: insertInterludes(parsed, durationSec), plainText: localLrcText, tier: "local" };
    }
    return { lines: plainToStaticLines(localLrcText), plainText: localLrcText, tier: "plain" };
  }

  // Tier 2: Bundled snapshot
  const key = `${artist.trim().toLowerCase()}::${title.trim().toLowerCase()}`;
  const hash = await sha1Hex(key);
  const snap = await fetchBundledSnapshot(hash);
  let fallbackPlain = "";

  if (snap && snap.found) {
    if (snap.syncedLyrics) {
      const parsed = parseLrc(snap.syncedLyrics);
      if (parsed.length > 0) {
        // Opportunistically upgrade to Spicy Lyrics via worker if online & available
        if (onSpicyUpgrade) {
          void tryWorkerSpicy(artist, title, durationSec).then((spicyLines) => {
            if (spicyLines.length > 0) {
              onSpicyUpgrade({
                lines: insertInterludes(spicyLines, durationSec),
                plainText: snap.plainLyrics,
                tier: "spicylyrics",
              });
            }
          });
        }
        return { lines: insertInterludes(parsed, durationSec), plainText: snap.plainLyrics, tier: "snapshot" };
      }
    }
    if (snap.plainLyrics) {
      fallbackPlain = snap.plainLyrics;
    }
  }

  // Tier 3: Worker LRCLIB
  const mainArtist = artist.split(",")[0]?.trim() ?? artist.trim();
  const cleanTitle = cleanQuery(title);
  const direct = await fetchWorkerLrclibGet(mainArtist, cleanTitle, durationSec);
  if (direct?.syncedLyrics) {
    const parsed = parseLrc(direct.syncedLyrics);
    if (parsed.length > 0) {
      if (onSpicyUpgrade) {
        void tryWorkerSpicy(artist, title, durationSec).then((spicyLines) => {
          if (spicyLines.length > 0) {
            onSpicyUpgrade({
              lines: insertInterludes(spicyLines, durationSec),
              plainText: direct.plainLyrics ?? "",
              tier: "spicylyrics",
            });
          }
        });
      }
      return { lines: insertInterludes(parsed, durationSec), plainText: direct.plainLyrics ?? "", tier: "lrclib" };
    }
  }
  if (direct?.plainLyrics && !fallbackPlain) {
    fallbackPlain = direct.plainLyrics;
  }

  const normT = normMatch(cleanTitle);
  const normA = normMatch(mainArtist);
  const searchList = await fetchWorkerLrclibSearch(`${cleanTitle} ${mainArtist}`.trim());
  for (const item of searchList) {
    const itT = normMatch(item.trackName ?? "");
    const itA = normMatch(item.artistName ?? "");
    const itDur = item.duration ?? 0;
    const titleOk = normT.length > 0 && (itT.includes(normT) || normT.includes(itT));
    const artistOk = normA.length === 0 || itA.includes(normA) || normA.includes(itA);
    const durOk = durationSec <= 10 || itDur <= 10 || Math.abs(itDur - durationSec) <= 15;
    if (titleOk && artistOk && durOk) {
      if (item.syncedLyrics) {
        const parsed = parseLrc(item.syncedLyrics);
        if (parsed.length > 0) {
          return { lines: insertInterludes(parsed, durationSec), plainText: item.plainLyrics ?? "", tier: "lrclib" };
        }
      }
      if (item.plainLyrics && !fallbackPlain) {
        fallbackPlain = item.plainLyrics;
      }
    }
  }

  // Tier 4: Worker Spicy Lyrics runtime fallback
  const spicyFallback = await tryWorkerSpicy(artist, title, durationSec);
  if (spicyFallback.length > 0) {
    return { lines: insertInterludes(spicyFallback, durationSec), plainText: fallbackPlain, tier: "spicylyrics" };
  }

  // Tier 5: Plain text fallback (never surfaces an error)
  if (fallbackPlain) {
    return { lines: plainToStaticLines(fallbackPlain), plainText: fallbackPlain, tier: "plain" };
  }

  return { lines: [], plainText: "", tier: "none" };
}
