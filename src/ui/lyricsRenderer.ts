import type { LyricLine, SyllableTiming } from "../lyrics/types";

interface CharMeta {
  readonly el: HTMLSpanElement;
  readonly tStart: number;
  readonly tEnd: number;
  readonly isLong: boolean;
  readonly lIdx: number;
  state: number;
}

interface LineEntry {
  readonly el: HTMLDivElement;
  readonly line: LyricLine;
  readonly mainChars: CharMeta[];
  readonly adlibChars: CharMeta[];
  readonly adlibRow: HTMLDivElement | null;
  readonly adlibRevealTime: number;
  readonly interludeDots: HTMLSpanElement[];
  adlibRevealed: boolean;
}

export interface LyricsRenderer {
  setLyrics(lines: readonly LyricLine[], onSeek: (sec: number) => void): void;
  update(currentTime: number): void;
  setBlurFocus(enabled: boolean): void;
  jumpToCurrent(): void;
}

function appendSyllables(
  container: HTMLElement,
  syllables: readonly SyllableTiming[],
  fallbackText: string,
  startT: number,
  endT: number,
  extraClass: string,
  outChars: CharMeta[]
): void {
  const dur = Math.max(0.25, endT - startT);
  if (syllables.length > 0) {
    let wordSpan = document.createElement("span");
    wordSpan.className = "spicy-word";
    container.appendChild(wordSpan);

    for (let sIdx = 0; sIdx < syllables.length; sIdx++) {
      const syl = syllables[sIdx];
      if (!syl) continue;
      const sStart = syl.startTime;
      const sEnd = Math.max(sStart + 0.04, syl.endTime);
      const sDur = Math.max(0.04, sEnd - sStart);
      const isLong = sDur >= 0.72;

      if (syl.letters && syl.letters.length > 0) {
        for (let lIdx = 0; lIdx < syl.letters.length; lIdx++) {
          const lt = syl.letters[lIdx];
          if (!lt) continue;
          const sp = document.createElement("span");
          sp.className = `karaoke-char ${extraClass}${isLong ? " long-note" : ""}`;
          sp.textContent = lt.text;
          wordSpan.appendChild(sp);
          outChars.push({
            el: sp,
            tStart: lt.startTime,
            tEnd: Math.max(lt.startTime + 0.03, lt.endTime),
            isLong,
            lIdx,
            state: 0,
          });
        }
      } else {
        const chars = Array.from(syl.text);
        for (let cIdx = 0; cIdx < chars.length; cIdx++) {
          const ch = chars[cIdx] ?? "";
          const sp = document.createElement("span");
          sp.className = `karaoke-char ${extraClass}${isLong ? " long-note" : ""}`;
          sp.textContent = ch;
          wordSpan.appendChild(sp);
          const tStart = sStart + (cIdx / Math.max(1, chars.length)) * sDur;
          const tEnd = sStart + ((cIdx + 1) / Math.max(1, chars.length)) * sDur;
          outChars.push({ el: sp, tStart, tEnd, isLong, lIdx: cIdx, state: 0 });
        }
      }

      if (!syl.isPartOfWord && sIdx < syllables.length - 1) {
        const space = document.createElement("span");
        space.className = `karaoke-char ${extraClass}`;
        space.textContent = "\u00A0";
        wordSpan.appendChild(space);
        outChars.push({ el: space, tStart: sEnd, tEnd: sEnd + 0.01, isLong: false, lIdx: 0, state: 0 });

        wordSpan = document.createElement("span");
        wordSpan.className = "spicy-word";
        container.appendChild(wordSpan);
      }
    }
    return;
  }

  if (fallbackText) {
    const words = fallbackText.split(/(\s+)/);
    const totalChars = Math.max(1, fallbackText.length);
    let curT = startT;
    for (const w of words) {
      if (!w) continue;
      const wSpan = document.createElement("span");
      wSpan.className = "spicy-word";
      const chars = Array.from(w);
      for (let cIdx = 0; cIdx < chars.length; cIdx++) {
        const ch = chars[cIdx] ?? "";
        const sp = document.createElement("span");
        sp.className = `karaoke-char ${extraClass}`;
        sp.textContent = ch === " " ? "\u00A0" : ch;
        const chDur = (1 / totalChars) * dur;
        const tStart = curT;
        const tEnd = curT + chDur;
        curT += chDur;
        wSpan.appendChild(sp);
        outChars.push({ el: sp, tStart, tEnd, isLong: false, lIdx: cIdx, state: 0 });
      }
      container.appendChild(wSpan);
    }
  }
}

export function createLyricsRenderer(
  scroller: HTMLElement,
  jumpBtn?: HTMLElement | null
): LyricsRenderer {
  let entries: LineEntry[] = [];
  let activeIndex = -1;
  let userScrolling = false;
  let scrollTimer: number | null = null;

  function setJumpVisible(show: boolean): void {
    if (jumpBtn) jumpBtn.classList.toggle("visible", show);
  }

  scroller.addEventListener("wheel", () => {
    userScrolling = true;
    setJumpVisible(entries.length > 0 && activeIndex >= 0);
    if (scrollTimer !== null) window.clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(() => {
      userScrolling = false;
      setJumpVisible(false);
    }, 3500);
  }, { passive: true });

  scroller.addEventListener("touchmove", () => {
    userScrolling = true;
    setJumpVisible(entries.length > 0 && activeIndex >= 0);
    if (scrollTimer !== null) window.clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(() => {
      userScrolling = false;
      setJumpVisible(false);
    }, 3500);
  }, { passive: true });

  function animateCharList(chars: readonly CharMeta[], nowSec: number): void {
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      if (!c) continue;
      const nextState = nowSec >= c.tEnd ? 2 : nowSec >= c.tStart ? 1 : 0;
      if (c.state !== nextState) {
        c.state = nextState;
        if (nextState === 2) {
          c.el.classList.remove("singing");
          c.el.classList.add("lit");
          c.el.style.setProperty("--char-y", "0px");
          c.el.style.setProperty("--char-scale", "1");
          c.el.style.setProperty("--char-glow", "0.2");
        } else if (nextState === 1) {
          c.el.classList.remove("lit");
          c.el.classList.add("singing");
        } else {
          c.el.classList.remove("singing", "lit");
          c.el.style.setProperty("--char-y", "0px");
          c.el.style.setProperty("--char-scale", "1");
          c.el.style.setProperty("--char-glow", "0");
        }
      }
      if (nextState === 1) {
        const cDur = Math.max(0.03, c.tEnd - c.tStart);
        const p = Math.max(0, Math.min(1, (nowSec - c.tStart) / cDur));
        const arc = Math.sin(p * Math.PI);
        if (c.isLong) {
          const shimmer = Math.sin(nowSec * 7.5 + c.lIdx * 0.55) * 1.4;
          c.el.style.setProperty("--char-y", `${(-(3.2 + arc * 3.8 + shimmer)).toFixed(2)}px`);
          c.el.style.setProperty("--char-scale", (1.04 + arc * 0.14).toFixed(3));
          c.el.style.setProperty("--char-glow", (0.55 + arc * 0.45).toFixed(2));
        } else {
          c.el.style.setProperty("--char-y", `${(-(1.5 + arc * 4.2)).toFixed(2)}px`);
          c.el.style.setProperty("--char-scale", (1.03 + arc * 0.15).toFixed(3));
          c.el.style.setProperty("--char-glow", (0.4 + arc * 0.6).toFixed(2));
        }
      }
    }
  }

  return {
    setLyrics(lines: readonly LyricLine[], onSeek: (sec: number) => void): void {
      scroller.innerHTML = "";
      entries = [];
      activeIndex = -1;

      if (lines.length === 0) {
        const empty = document.createElement("div");
        empty.className = "lyrics-empty";
        empty.textContent = "No synchronized lyrics found for this track.";
        scroller.appendChild(empty);
        return;
      }

      const frag = document.createDocumentFragment();
      for (const line of lines) {
        const lineDiv = document.createElement("div");
        const oppCls = line.oppositeAligned ? " opposite" : "";

        if (line.isInterlude) {
          lineDiv.className = `lyric-line interlude-line${oppCls}`;
          const dotsWrap = document.createElement("div");
          dotsWrap.className = "interlude-dots";
          const dots: HTMLSpanElement[] = [];
          for (let d = 0; d < 3; d++) {
            const dot = document.createElement("span");
            dot.className = "interlude-dot";
            dot.textContent = "•";
            dotsWrap.appendChild(dot);
            dots.push(dot);
          }
          lineDiv.appendChild(dotsWrap);
          lineDiv.addEventListener("click", () => onSeek(line.time));
          frag.appendChild(lineDiv);
          entries.push({
            el: lineDiv,
            line,
            mainChars: [],
            adlibChars: [],
            adlibRow: null,
            adlibRevealTime: line.time,
            interludeDots: dots,
            adlibRevealed: false,
          });
          continue;
        }

        lineDiv.className = `lyric-line${oppCls}${line.isStatic ? " static-line" : ""}`;
        const mainChars: CharMeta[] = [];
        const adlibChars: CharMeta[] = [];

        const mainRow = document.createElement("div");
        mainRow.className = "main-lyric-row";
        appendSyllables(mainRow, line.syllables, line.text, line.time, line.endTime, "main-char", mainChars);
        lineDiv.appendChild(mainRow);

        let adlibRow: HTMLDivElement | null = null;
        let adlibRevealTime = line.time;
        if (line.background.length > 0) {
          adlibRow = document.createElement("div");
          adlibRow.className = "adlib-lyric-row";
          const bgStart = line.background[0]?.startTime ?? line.time;
          const bgEnd = line.background[line.background.length - 1]?.endTime ?? line.endTime;
          adlibRevealTime = Math.max(line.time, bgStart - 0.22);
          appendSyllables(adlibRow, line.background, "", bgStart, bgEnd, "adlib-char", adlibChars);
          lineDiv.appendChild(adlibRow);
        }

        if (!line.isStatic) {
          lineDiv.addEventListener("click", () => onSeek(line.time));
        }

        frag.appendChild(lineDiv);
        entries.push({
          el: lineDiv,
          line,
          mainChars,
          adlibChars,
          adlibRow,
          adlibRevealTime,
          interludeDots: [],
          adlibRevealed: false,
        });
      }
      scroller.appendChild(frag);
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (!entry) continue;
        entry.el.dataset.dist = i === 0 ? "0" : i === 1 ? "1" : i === 2 ? "2" : "far";
        if (i === 0) entry.el.classList.add("active");
      }
    },

    update(currentTime: number): void {
      if (entries.length === 0 || entries[0]?.line.isStatic) return;

      let nextIdx = -1;
      for (let i = 0; i < entries.length; i++) {
        const cur = entries[i]?.line;
        if (!cur) continue;
        const next = entries[i + 1]?.line;
        if (currentTime >= cur.time && currentTime <= cur.endTime) {
          nextIdx = i;
          break;
        }
        if (currentTime > cur.endTime && (!next || currentTime < next.time)) {
          nextIdx = i;
          break;
        }
      }

      if (nextIdx !== activeIndex) {
        activeIndex = nextIdx;
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i];
          if (!entry) continue;
          const dist = Math.abs(i - activeIndex);
          entry.el.dataset.dist = dist === 0 ? "0" : dist === 1 ? "1" : dist === 2 ? "2" : "far";
          entry.el.classList.toggle("active", i === activeIndex);
          entry.el.classList.toggle("sung", activeIndex >= 0 && i < activeIndex);

          if (activeIndex >= 0 && i < activeIndex) {
            for (const c of entry.mainChars) {
              if (c.state !== 2) {
                c.state = 2;
                c.el.classList.remove("singing");
                c.el.classList.add("lit");
                c.el.style.setProperty("--char-y", "0px");
                c.el.style.setProperty("--char-scale", "1");
              }
            }
          } else if (i !== activeIndex) {
            for (const c of entry.mainChars) {
              if (c.state !== 0) {
                c.state = 0;
                c.el.classList.remove("singing", "lit");
                c.el.style.setProperty("--char-y", "0px");
                c.el.style.setProperty("--char-scale", "1");
              }
            }
            if (entry.adlibRow && entry.adlibRevealed) {
              entry.adlibRevealed = false;
              entry.adlibRow.classList.remove("revealed");
            }
          }
        }

        const activeEntry = activeIndex >= 0 ? entries[activeIndex] : undefined;
        if (activeEntry && !userScrolling) {
          const targetTop =
            activeEntry.el.offsetTop - scroller.clientHeight / 2 + activeEntry.el.clientHeight / 2;
          scroller.scrollTo({ top: targetTop, behavior: "smooth" });
        }
      }

      const active = activeIndex >= 0 ? entries[activeIndex] : undefined;
      if (!active) return;

      if (active.line.isInterlude && active.interludeDots.length > 0) {
        const dur = Math.max(0.5, active.line.endTime - active.line.time);
        const prog = Math.max(0, Math.min(1, (currentTime - active.line.time) / dur));
        for (let d = 0; d < active.interludeDots.length; d++) {
          const dot = active.interludeDots[d];
          if (!dot) continue;
          const seg = Math.max(0, Math.min(1, (prog - d / 3) * 3));
          const pulse = seg > 0 ? Math.sin(currentTime * 4.2 - d * 0.9) * 0.14 : 0;
          const sc = 0.82 + seg * 0.46 + pulse;
          const lift = -(seg * 4.5 + Math.max(0, pulse) * 8);
          dot.style.color = `rgba(255, 255, 255, ${(0.25 + seg * 0.75).toFixed(2)})`;
          dot.style.transform = `translate3d(0, ${lift.toFixed(1)}px, 0) scale(${sc.toFixed(3)})`;
          dot.style.textShadow =
            seg > 0.15
              ? `0 0 ${(10 + seg * 14).toFixed(0)}px rgba(255,255,255,0.85), 0 0 20px var(--ui-accent)`
              : "none";
        }
        return;
      }

      animateCharList(active.mainChars, currentTime);

      if (active.adlibRow && active.adlibChars.length > 0) {
        if (currentTime >= active.adlibRevealTime) {
          if (!active.adlibRevealed) {
            active.adlibRevealed = true;
            active.adlibRow.classList.add("revealed");
          }
          animateCharList(active.adlibChars, currentTime);
        } else if (active.adlibRevealed) {
          active.adlibRevealed = false;
          active.adlibRow.classList.remove("revealed");
        }
      }
    },

    setBlurFocus(enabled: boolean): void {
      document.body.classList.toggle("spicy-blur-on", enabled);
    },

    jumpToCurrent(): void {
      userScrolling = false;
      setJumpVisible(false);
      const target = entries[activeIndex];
      if (target) {
        target.el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    },
  };
}
