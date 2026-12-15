export interface PopoutMiniState {
  readonly title: string;
  readonly artist: string;
  readonly coverUrl: string;
  readonly playing: boolean;
  readonly accentColor: string;
}

export interface PopoutMiniCallbacks {
  readonly onTogglePlay: () => void;
  readonly onPrev: () => void;
  readonly onNext: () => void;
}

interface DocumentPiPWindow extends Window {
  documentPictureInPicture?: {
    requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
  };
}

export interface PopoutMiniController {
  open(initial: PopoutMiniState): Promise<void>;
  update(state: PopoutMiniState): void;
  close(): void;
}

export function createPopoutMiniplayer(callbacks: PopoutMiniCallbacks): PopoutMiniController {
  let popWin: Window | null = null;

  function renderIntoWindow(win: Window, st: PopoutMiniState): void {
    const doc = win.document;
    doc.title = "EZ Lyrics Mini";
    doc.body.innerHTML = `
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
          background: #0d0e15;
          color: #fff;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          height: 100vh;
          display: flex;
          align-items: center;
          gap: 14px;
          padding: 14px;
          overflow: hidden;
          user-select: none;
        }
        .bg {
          position: fixed; inset: -20%; z-index: 0;
          background: radial-gradient(circle at 25% 50%, ${st.accentColor}55, #0c0d14 70%);
          filter: blur(28px);
        }
        .cover {
          position: relative; z-index: 2;
          width: 82px; height: 82px; min-width: 82px;
          border-radius: 12px; object-fit: cover;
          border: 1px solid rgba(255,255,255,0.22);
          background: #161823;
          box-shadow: 0 10px 26px rgba(0,0,0,0.6);
        }
        .info {
          position: relative; z-index: 2;
          flex: 1; min-width: 0;
          display: flex; flex-direction: column; gap: 8px;
        }
        .title {
          font-size: 15px; font-weight: 800;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        .artist {
          font-size: 12px; color: rgba(255,255,255,0.68);
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        .ctrls { display: flex; align-items: center; gap: 10px; margin-top: 2px; }
        button {
          border: none; cursor: pointer;
          display: inline-flex; align-items: center; justify-content: center;
          transition: transform 0.14s ease, background 0.14s ease;
        }
        .cbtn {
          width: 30px; height: 30px; border-radius: 50%;
          background: rgba(255,255,255,0.10); color: #fff;
        }
        .cbtn:hover { background: rgba(255,255,255,0.22); transform: scale(1.08); }
        .pbtn {
          width: 38px; height: 38px; border-radius: 50%;
          background: #fff; color: #0c0d14;
        }
        .pbtn:hover { transform: scale(1.08); }
      </style>
      <div class="bg" id="mBg"></div>
      <img class="cover" id="mCover" src="${st.coverUrl}" alt="Cover" />
      <div class="info">
        <div>
          <div class="title" id="mTitle"></div>
          <div class="artist" id="mArtist"></div>
        </div>
        <div class="ctrls">
          <button class="cbtn" id="mPrev" title="Previous">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="19 20 9 12 19 4 19 20"/><rect x="5" y="4" width="2.5" height="16" rx="1"/></svg>
          </button>
          <button class="pbtn" id="mPlay" title="Play / Pause"></button>
          <button class="cbtn" id="mNext" title="Next">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 4 15 12 5 20 5 4"/><rect x="16.5" y="4" width="2.5" height="16" rx="1"/></svg>
          </button>
        </div>
      </div>
    `;

    doc.getElementById("mPrev")?.addEventListener("click", callbacks.onPrev);
    doc.getElementById("mPlay")?.addEventListener("click", callbacks.onTogglePlay);
    doc.getElementById("mNext")?.addEventListener("click", callbacks.onNext);
    updateWindowDom(win, st);
  }

  function updateWindowDom(win: Window, st: PopoutMiniState): void {
    if (win.closed) return;
    const doc = win.document;
    const titleEl = doc.getElementById("mTitle");
    const artistEl = doc.getElementById("mArtist");
    const coverEl = doc.getElementById("mCover") as HTMLImageElement | null;
    const playEl = doc.getElementById("mPlay");
    const bgEl = doc.getElementById("mBg");

    if (titleEl) titleEl.textContent = st.title;
    if (artistEl) artistEl.textContent = st.artist;
    if (coverEl && coverEl.src !== st.coverUrl) coverEl.src = st.coverUrl;
    if (bgEl) bgEl.style.background = `radial-gradient(circle at 25% 50%, ${st.accentColor}55, #0c0d14 70%)`;
    if (playEl) {
      playEl.innerHTML = st.playing
        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
        : '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 3 20 12 6 21 6 3"/></svg>';
    }
  }

  return {
    async open(initial: PopoutMiniState): Promise<void> {
      if (popWin && !popWin.closed) {
        popWin.focus();
        updateWindowDom(popWin, initial);
        return;
      }

      const pipHost = window as DocumentPiPWindow;
      if (pipHost.documentPictureInPicture) {
        try {
          popWin = await pipHost.documentPictureInPicture.requestWindow({ width: 370, height: 136 });
          renderIntoWindow(popWin, initial);
          popWin.addEventListener("pagehide", () => {
            popWin = null;
          });
          return;
        } catch {
          // Fall back to popup window
        }
      }

      popWin = window.open("", "ezlyrics_mini", "popup=yes,width=380,height=148,resizable=yes");
      if (popWin) {
        renderIntoWindow(popWin, initial);
      }
    },

    update(state: PopoutMiniState): void {
      if (popWin && !popWin.closed) {
        updateWindowDom(popWin, state);
      }
    },

    close(): void {
      if (popWin && !popWin.closed) {
        popWin.close();
      }
      popWin = null;
    },
  };
}
