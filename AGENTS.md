# AGENTS.md

## CONTEXT
- Existing app: EZ Lyrics Player (Python + pywebview and native Rust + Tao/Wry WebView2, single-file HTML/CSS/JS frontend) at `C:\Users\dryde\ezlyrics_player`.
- Current features:
  - Synchronized karaoke lyrics (Spicy Lyrics Syllable/Line/Static/Letters, Boidu TTML, LRCLIB, duet opposite alignment, background vocals/adlibs, depth-of-field blur focus, progressive 3-dot musical interludes)
  - 8-band FFT audio visualizer and bass-reactive 3D hover album cover pulse
  - Standalone HTML5 audio playback, play/pause, skip, seek (waveform + click-to-seek lyric line), loop, shuffle, keyboard shortcuts
  - Search modal, Playlists modal, public Spotify playlist URL import, recommended-track autoplay on skip
  - Theme Studio modal (font family, font size, blur radius, visualizer color, sub-line translation/romanization toggle, blur focus toggle, layout preset export/import, Spicy Lyrics API key setting)
  - Customizable UI layout (edit mode, drag/scale/rotate parts, add/remove widgets, cover variations: default, disc, circle, vinyl3d, cdcase, mini/compact/expanded modes)
  - Desktop-only features: Win32 frameless window drag/resize, always-on-top, click-through ghost mode, WASAPI loopback audio capture, local yt-dlp audio resolution, Discord RPC toggle
- Target: Installable static PWA, Vite + TypeScript, responsive auto-scaling viewport across desktop/tablet/mobile, no SSR, no server runtime except one Cloudflare Worker reverse proxy (`worker.js`).
- Deploy target: Cloudflare Pages with custom apex domain and Cloudflare proxy enabled (with optional static mirror to GitHub Pages at `isthatnyte.github.io/ezlyricsweb`, noting GitHub Pages does not execute `worker.js` and runs in offline/snapshot + local OPFS mode).

## THREAT MODEL
The app will be used on a school or managed network. The filter blocks by domain and category and inspects SNI. Consequences:
- Known CDN subdomains are frequently blocked as "file hosting": `pages.dev`, `netlify.app`, `vercel.app`, and often `github.io`. Do not assume any of them work.
- Exactly ONE allowed origin: the custom domain. The filter must never see a third-party hostname in the request path.
- Third-party fonts, analytics, icon CDNs, and script CDNs all count as extra hostnames. Self-host and bundle everything.
- The app must be fully functional with the network disabled after one warm load. Offline is a hard requirement.
- Assume `/api/*` will sometimes be blocked even on the allowed domain. Every network feature needs a bundled fallback.
- Assume the domain may eventually get blocked anyway. Nothing may be hardcoded to it; all asset paths must remain relative.

## CONSTRAINTS (non-negotiable)
### Architecture
- Static PWA. Vite + TypeScript. No SSR, no server runtime.
- Sole server component: Cloudflare Worker at `worker.js`. Allowlisted reverse proxy with edge caching.
- Audio engine: `src/audio/`, Web Audio API only, one exported interface, no UI imports.
- Networking: `src/net/api.ts` is the only module allowed to call `fetch()`. Relative `/api/*` paths only.
- Storage: `src/store/opfs.ts` wrapper. `localStorage` is for settings strings only.
- Source resolution order: local files -> bundled snapshot -> worker. Never skip a tier silently.
- No audio hosting. Music is bring-your-own via a folder picker using the File System Access API, persisted to OPFS. Stream with Range requests; never decode a whole file into an `AudioBuffer`.

### Hard Rules
- No absolute third-party URLs anywhere in `src/`. Grep before every commit.
- No external fonts, analytics, icon CDNs, or script CDNs. All assets bundled and self-hosted.
- No desktop-only APIs left un-shimmed. If a replacement is impossible, delete the feature.
- No `any`. No `@ts-ignore`.
- Do not refactor code outside the stage assigned.
- Do not invent APIs. Verify exact Web API signatures against MDN.
- No hardcoded origin; all asset paths relative so the build runs on any domain.

### Required Components
- `worker.js`: allowlist proxy on the app's own origin; routes `/api/*` only, falls through to `env.ASSETS.fetch`; upstreams `lrclib.net/api` for lyrics and `itunes.apple.com` for search only; forwards `Range` headers and streams body without buffering; sets descriptive `User-Agent` and `Accept: application/json`; edge cache `cf: { cacheTtl: 86400, cacheEverything: true }` and `Cache-Control: public, max-age=86400`; `access-control-allow-origin: *`; returns 404 on unknown upstreams.
- `scripts/snapshot-lyrics.mjs`: build-time prebuild script reading `data/tracks.json`, querying LRCLIB `/api/get` with 250ms delay and real User-Agent, skipping non-200s, writing `public/lyrics/<sha1(artist+title)>.json`, failing build loudly if snapshot is missing.
- `public/sw.js`: precaches shell, JS, CSS, and full lyrics snapshot on install (never blocks install on failed precache); CacheFirst for `/api/*` and lyrics; CacheFirst with Range support for audio; versioned cache name deleting stale caches on activate.

### Verification
- Every stage passes `tsc --noEmit` and `vite build` before reporting done.
- DevTools request log shows same-origin requests only.
- Offline mode after one warm load boots, lists the library, and plays local audio.
- With `/api/*` blocked, every screen renders from the bundled snapshot tier.
- Lighthouse PWA and offline audits pass.
