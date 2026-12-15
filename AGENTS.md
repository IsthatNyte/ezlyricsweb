# AGENTS.md

## CONTEXT
- Existing app: EZ Lyrics Player (Python + pywebview and native Rust + Tao/Wry WebView2, single-file HTML/CSS/JS frontend) at `C:\Users\dryde\ezlyrics_player`.
- Current features:
  - Synchronized karaoke lyrics (Spicy Lyrics Syllable/Line/Static/Letters, Boidu TTML, LRCLIB, duet opposite alignment, background vocals/adlibs, depth-of-field blur focus, progressive 3-dot musical interludes)
  - 8-band FFT audio visualizer and bass-reactive 3D hover album cover pulse
  - Standalone HTML5 audio playback, play/pause, skip, seek (waveform + click-to-seek lyric line), loop, shuffle, keyboard shortcuts
  - Search modal, Playlists modal, Theme Studio modal, customizable responsive layout modes
- Target: Installable static PWA, Vite + TypeScript, responsive auto-scaling viewport across desktop/tablet/mobile, no SSR, no server runtime except one Cloudflare Worker reverse proxy (`worker.js`).
- Deploy targets:
  - Primary: Cloudflare Pages with custom apex domain and Cloudflare proxy enabled (`worker.js` active at `/api/*`).
  - Fallback mirror: GitHub Pages at `isthatnyte.github.io/ezlyricsweb` (static-only; `/api/*` returns 404; exhaustive bundled snapshot + local OPFS library carry the app completely).

## THREAT MODEL
The app will be used on a school or managed network. The filter blocks by domain and category and inspects SNI. Consequences:
- Known CDN subdomains are frequently blocked as "file hosting": `pages.dev`, `netlify.app`, `vercel.app`, and often `github.io`. Do not assume any of them work.
- Exactly ONE allowed origin: the custom apex domain. The filter must never see a third-party hostname in the request path.
- Third-party fonts, analytics, icon CDNs, and script CDNs all count as extra hostnames. Self-host and bundle everything.
- The app must be fully functional with the network disabled after one warm load. Offline is a hard requirement.
- Assume `/api/*` will sometimes be blocked even on the allowed domain. Every network feature needs an exhaustive bundled fallback.
- Assume the domain may eventually get blocked anyway. Nothing may be hardcoded to it; all asset paths must remain relative (`base: "./"`).

## CONSTRAINTS (non-negotiable)
### Architecture
- Static PWA. Vite + TypeScript. No SSR, no server runtime.
- Sole server component: Cloudflare Worker at `worker.js`. Allowlisted reverse proxy with edge caching.
- Audio engine: `src/audio/`, Web Audio API only, one exported interface, no UI imports.
- Networking: `src/net/api.ts` is the only module allowed to call `fetch()`. Relative `/api/*` paths only.
- Storage: `src/store/opfs.ts` wrapper. `localStorage` is for settings strings only.
- Revised source resolution order: `local file -> bundled snapshot -> worker lrclib -> worker spicylyrics -> plain text`. A tier that fails silently downgrades; it never surfaces an error. If `spicylyrics.org` is available via worker, seamlessly upgrade/swap to its richer synced timings normalized into the unified internal lyric model.
- No audio hosting. Music is strictly bring-your-own via folder picker (File System Access API + fallback) persisted to OPFS. Stream with Range/Blob slicing; never decode a whole file into an `AudioBuffer`.
- iTunes search upstream is used only for fixing bad tags on local files and optional 30-second previews when a local file is missing.

### Hard Rules
- No absolute third-party URLs anywhere in `src/`. Grep before every commit.
- No external fonts, analytics, icon CDNs, or script CDNs. All assets bundled and self-hosted.
- No desktop-only APIs left un-shimmed. Delete impossible OS features (`yt-dlp`, Spotify scraping, Discord RPC, Win32 click-through).
- Keep `playlists.json` and local file paths out of the public repo (`.gitignore`). Commit only derived `data/tracks.json` (`artist`, `title`, `duration`).
- No `any`. No `@ts-ignore`.
- Do not refactor code outside the stage assigned.
- Do not invent APIs. Verify exact Web API signatures against MDN.
- No hardcoded origin; all asset paths relative so the build runs on any domain.

### Required Components
- `worker.js`: allowlist proxy on the app's own origin; routes `/api/*` only, falls through to `env.ASSETS.fetch`; approved upstreams: `lrclib.net/api` (primary lyrics), `itunes.apple.com` (tag fix / 30s preview), `api.spicylyrics.org` (runtime-only synced lyrics fallback/upgrade, cached aggressively, non-fatal on failure); forwards `Range` headers and streams body without buffering; sets descriptive `User-Agent` and `Accept: application/json`; edge cache `cf: { cacheTtl: 86400, cacheEverything: true }` and `Cache-Control: public, max-age=86400`; `access-control-allow-origin: *`; returns 404 on unknown upstreams.
- `scripts/snapshot-lyrics.mjs`: deterministic build-time prebuild script reading `data/tracks.json`, querying `lrclib.net/api/get` ONLY (never `spicylyrics.org` at build time) with 250ms delay and real User-Agent, writing `public/lyrics/<sha1(artist+title)>.json` plus manifest; exhaustive: treat a missing snapshot entry as a build failure.
- `public/sw.js`: precaches shell, JS, CSS, and full lyrics snapshot on install (never blocks install on failed precache); CacheFirst for `/api/*` and lyrics; CacheFirst with Range support for audio; versioned cache name deleting stale caches on activate.

### Verification
- Every stage passes `tsc --noEmit` and `vite build` before reporting done.
- Grep `src/` for `https://` and `http://` before every commit (zero matches).
- DevTools request log shows same-origin requests only.
- Offline mode after one warm load boots, lists the library, and plays local audio.
- With `/api/*` blocked, every screen renders from the bundled snapshot tier.
- Lighthouse PWA and offline audits pass.
