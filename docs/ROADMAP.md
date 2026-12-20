# Roadmap

> 🇬🇧 **English** · 🇻🇳 [Tiếng Việt](vi/ROADMAP.md)

Each stage has: **Build** · **Review** (where AI-written code tends to go wrong) · **Learn** · **Break it** (deliberate failure tests) · **Done when**.
Scope per version (MVP / V2 / Later): see [DESIGN.md §0](DESIGN.md).

## Progress

**MVP**
- [x] Stage 0: Measure before coding: upload 423–541 Mbps, viewer download ~64 Mbps
- [x] Stage D: High-level design ([DESIGN.md](DESIGN.md))
- [x] Stage 1: WebRTC between two tabs, no server (manual SDP copy/paste)
- [x] Stage 2: Spring Boot signaling server: all break-it tests passed
- [x] Stage 3: Over the internet: Cloudflare Tunnel, STUN, connection path display, WebSocket keepalive, optional TURN
- [x] Stage 4: 1440p60 backed by numbers: stats panel, resolution × fps × codec × mode, changeable while live

**V2**
- [x] Stage 5: Packaging and security: one-click `start.bat` (Job Object), server bound to 127.0.0.1, sharer password
- [x] Stage 6: Survive network failures: reconnect with backoff + jitter, ICE restart, room grace period, room re-created after server restart

**Voice channels** (design: [VOICE.md](VOICE.md), all stages coded on branch `feature/voice`; real-world tests pending)
- [ ] Stage V0: Spike: echo, noise suppression, system-audio echo while sharing, mouth-to-ear latency. **Page built** (`/spike/voice`); the 4 measurements need you (two machines, ears)
- [ ] Stage V1a: Login (accounts in config, signed cookie) + Discord-like UI shell, no audio yet. **Code done:** 60 server tests pass, login → shell checked in the browser on a test port. Still open: real accounts with `scripts/add-user.ps1`, a friend logging in through the tunnel
- [ ] Stage V1b: 1-to-1 voice in the shell: mute/deafen/disconnect, device selection, AEC/NS/AGC, mic test, speaking ring. **Code done, checked with 2 silent browser tabs** (fake mic, audio output blocked): P2P connected, audio both ways, speaking rings, mute badge, Disconnect stops the mic. Still open: a real call over the internet
- [ ] Stage V2: Up to 5 people: mesh, newcomer offers, live member lists, per-user volume, Voice Activity / Push to Talk. **Code done:** registry race test (6 joiners × 50 rounds, exactly one offerer per pair). Still open: 3–5 real people, PTT and Voice Activity by ear
- [ ] Stage V3: Self-healing voice: grace period, rejoin, ICE restart per pair, server restart. **Code done:** server restart mid-call kept the same peer connection and both rejoined on their own; reload within the grace period reconnected. Still open: cable unplug / Wi-Fi→4G
- Bugs found only by running it: VA never opened the mic (meter track cloned while disabled) · stale UI after every deploy (`index.html` answered 304 because all builds are dated 1980; also on `main`) · a reloaded tab was ignored by the others (server now forwards the client's `connected` flag)
- [ ] Stage V4: Go Live like Discord: any member, LIVE badge, opt-in Watch Stream, several streamers, watcher cap. **Code done:** 96 server tests (cap race: 6 watchers for 3 seats × 50 rounds). Checked in 2 tabs with a fake canvas screen: Go Live dialog with preview, watcher received 1280×720 @ 30 fps inside the voice page while the voice connection stayed up, Stop streaming ended the capture track and sent the watcher back to the grid; guest `/share` → `/view` still works after the shared-code extraction. Still open: real screens, GPU encode count with 3 watchers, friends' upload
- [ ] Stage V5: Polish: editable display names, member counts, chimes, shortcuts, per-peer stats, Kick. **Code done:** 104 server tests (profile file: atomic write, corrupt-file fallback, concurrent writers). Checked in 2 tabs: a display name changed in one tab appeared in the other, channel member count, admin Kick with confirm step (`voice.admins`). Still open: chimes and Ctrl+Shift+M / Ctrl+Shift+D by ear and in real Chrome, the stats panel with real network numbers
- Follow-up after first real use: **phone layout** (≤ 700 px: channel list ↔ stage with ←, bottom bar, bottom sheets, full-width stream view, Go Live hidden without `getDisplayMedia`, screen kept awake in a call), **per-person volume menu** from the sidebar or a tile (also right-click; 0–400 %, reset, mute for me), `start.bat` opens `/app` (login), Go Live uses `restrictOwnAudio` against echo. Checked at 375×812 and on desktop in 2 silent tabs; still to check on a real phone
- Look and weight: **Tailwind CSS v4** restyle with inline SVG icons (no Preflight, guest pages unchanged), **lazy routes** (login loads 84 kB instead of 113 kB compressed), **Voice Activity in an AudioWorklet** (mic opens 43 ms after speech, not throttled when the tab is in the background; main-thread timers 60 → 10.5 per second), leaner JVM (RAM 191 → 154 MB, start 2.3 → 1.5 s). Numbers in `measurements.md`

**Still open:** real-world tests (unplugging the cable, switching Wi-Fi), packet loss simulation with clumsy, confirming hardware encoding, the learning journal.

---

## Stage 0: Measure before coding
- **Build:** measure upload in the evening, 3 times, keep the lowest. The viewer measures download.
- **Learn:** bandwidth, latency, jitter, loaded latency / bufferbloat.
- **Done when:** you can write "My upload is X Mbps, the target is ...".
- **Outcome:** upload is far from the bottleneck; the viewer's download and the encoder are.

## Stage D: High-level design
- **Build:** requirements via the [7 Đ questions](7D.md), MVP/V2/Later scope, back-of-envelope, diagrams, protocol, decisions, failure modes.
- **Outcome:** WebRTC P2P, server does signaling only, in-memory rooms, random room codes, home server + Cloudflare Tunnel.

## Stage 1: WebRTC between two tabs, no server
- **Build:** Angular with two pages (share / view). The share page uses `getDisplayMedia` (with **preview**), `RTCPeerConnection`, creates an offer. SDP copied by hand. Runs on localhost.
- **Review:** ICE candidate handling; `stop()` the tracks and `close()` the connection on stop; assigning `srcObject` correctly in Angular.
- **Learn:** offer/answer, SDP, ICE.
- **Break it:** close the share tab; inspect `chrome://webrtc-internals`.
- **Done when:** the viewer tab plays smoothly and you can explain why the copy/paste happens twice.
- **Lesson:** "2K but blurry" → Chrome's default 2.5 Mbps cap; raising `maxBitrate` fixed it.
- **Audio spike result:** confirmed echo when sharing system audio (friend hears their own Discord voice). Fixed in the UI: audio source indicator + warning + send-audio toggle; share a tab to avoid it.

## Stage 2: Signaling server with Spring Boot
- **Build:** plain WebSocket (`WebSocketHandler`). Rooms with codes, relaying `offer` / `answer` / `ice-candidate` as JSON. Rooms in a `ConcurrentHashMap`. The Angular build is served by Spring Boot.
- **Review:** room code from `SecureRandom`, long enough; `maxViewers` enforced atomically; clean up on WebSocket close; never send on one session from several threads; reject malformed or oversized messages.
- **Learn:** WebSocket vs HTTP; thread safety, `ConcurrentHashMap`; WebSocket session lifecycle in Spring.
- **Break it:** open several viewer tabs; close the share tab mid-stream; send junk; guess room codes.
- **Results:** second viewer → `ROOM_FULL` · same `viewerId` in a new tab → old tab stops (one bug fixed: the old tab kept playing) · wrong/short code → `ROOM_NOT_FOUND` · junk → `BAD_JSON` / `UNKNOWN_TYPE` · 100 KB message → close 1009 · foreign Origin → 403 · **Spring Boot killed while watching → video keeps playing at 30 fps** · 50 threads joining at once, 20 runs → always exactly 1 viewer admitted.

## Stage 3: Over the internet
- **Build:** HTTPS via Cloudflare Tunnel. Public STUN. TURN only if P2P fails.
- **Review:** TURN must be authenticated, ideally with short-lived credentials issued per session by Spring Boot; no secrets hard-coded in Angular; use `wss://`.
- **Learn:** NAT, STUN, TURN, ICE; UDP vs TCP.
- **Break it:** viewer on a 4G/5G hotspot; check whether the selected candidate is `host`, `srflx` or `relay`.
- **Done when:** a friend watches from home and you know whether it is P2P or relayed.
- **Lessons:** another home Wi-Fi worked P2P (`srflx`); 5G was blocked by carrier NAT → optional Cloudflare TURN. Cloudflare closes idle WebSockets after ~100 s → 25 s keepalive.

## Stage 4: 1440p60, backed by numbers
- **Build:** per-viewer `getStats()` panel every second (resolution, fps, bitrate, RTT, loss, jitter, codec, `encoderImplementation`, `qualityLimitationReason`). `contentHint` = `motion` / `detail`. `setParameters`: `maxBitrate`, `maxFramerate`, `degradationPreference`. Codec choice via `setCodecPreferences`. System audio.
- **Review:** bitrate never above the real link; use standard APIs instead of editing SDP by hand; stop the `getStats` loop when leaving the page.
- **Learn:** resolution × fps × bitrate; codecs; hardware vs software encoding; congestion control.
- **Break it:** simulate 2 % packet loss + 100 ms extra delay with clumsy.
- **Done when:** stable around 1440p60 (or 1080p60), `qualityLimitationReason` mostly `none`, and you know whether encoding runs on the GPU or the CPU.
- **Lesson:** the panel showed `cpu` with VP8 (software) → H.264/AV1 options to encode on the GPU. Changing quality needs no renegotiation; changing codec does.

## Stage 5: Packaging, on only when used, security
- **Build:** one command to start and stop Spring Boot and the tunnel. Password for the share page. ~~Emergency stop button~~ → replaced by the preview in stage 1. Keycloak: Later.
- **Review:** secrets in environment/secret files; compare tokens with `MessageDigest.isEqual`; rate limiting; never log tokens; authorize on the backend.
- **Learn:** basic Spring Security ideas, BCrypt vs a single secret, profiles and environment variables.
- **Break it:** open the share page without a password; send `create-room` directly over WebSocket; look for the password in the logs; close the window with X and check the tunnel is gone.
- **Results:** all blocked; Job Object kills Spring Boot and cloudflared even when the script is killed; the tunnel link returns 530 afterwards.

## Stage 6: Survive network failures
- **Build:** watch `connectionState` and show clear status; ICE restart, then a full reconnect if needed; WebSocket auto-reconnect with backoff + jitter; the server keeps a room for 1 minute.
- **Review:** bounded retries; never two peer connections for one viewer; always `close()` the old one.
- **Learn:** the WebRTC state machine; backoff and jitter; heartbeats.
- **Break it:** unplug the network for 5 s; kill Spring Boot while watching (video must keep going); switch Wi-Fi to 4G.
- **Done when:** it recovers on its own without reloading the page.
- **Results:** server killed and restarted → video uninterrupted, room re-created with the same code · Share page reloaded → same room and link · ICE restart on the same connection · P2P killed outright → viewer recovered on its own in ~21 s. Two bugs found only by breaking things (UI stuck on "waiting" after rejoin; viewer trying to recover while nothing was being shared).

## Stages 7–8: Many viewers (not built, just the map)
- P2P: every viewer costs another upload stream **and another encode**. An SFU on the home PC does not help (still the home upload).
- 3–10 viewers: rent a VPS, run an existing SFU (LiveKit), learn simulcast.
- Thousands of viewers: HLS through a CDN, trading latency for scale.

---

## Voice channels: stages V0–V5

Design, protocol and decisions VD1–VD18: [VOICE.md](VOICE.md). Same rule as before: a 5-line plan before each stage, no skipping stages.

**Work on the `feature/voice` branch.** While voice is being built, screen sharing runs from a frozen copy of `main` in `E:\Programming\Projects\screen-share-stable` (exported with `git archive`, its own `start.bat`, port 47080 and the named tunnel as before; see `STABLE.md` there). Never run the dev copy on port 47080 while the stable copy runs; test the dev copy on another port.

## Stage V0: Spike before designing further
- **Build:** a throwaway page `/spike/voice` (deleted after V0): `getUserMedia` with AEC/NS/AGC switches, a mic level meter, a `getStats()` readout (RTT, `jitterBufferDelay`, `jitterBufferEmittedCount`, `concealedSamples`). Two tabs on one machine first, then two machines over the tunnel.
- **Signaling: reuse the Room protocol unchanged, no server change.** One tab acts as sharer, the other as viewer. The sharer adds an audio transceiver with `direction: 'sendrecv'` carrying its mic; the viewer attaches its mic to **that same transceiver** (`transceiver.sender.replaceTrack(mic)` + `direction = 'sendrecv'`) before answering, which gives two-way audio on one peer connection.
- **Answer the 4 risks in VOICE.md §10:**
  - Echo: speakers on, A counts 1 to 10, does A hear itself back? AEC on vs off. Yes/no.
  - Noise suppression: noise floor (dBFS from an `AnalyserNode`) while only typing and with fans running, NS on vs off. A number in dB.
  - System-audio echo: tab A listens to B while sharing the entire screen with system audio. Try `restrictOwnAudio: true` and `suppressLocalAudioPlayback: true`, check `track.getSettings()`, listen on B. Yes/no + Chrome version.
  - Latency: RTT/2 + `jitterBufferDelay / jitterBufferEmittedCount` + ~50 ms, against 200 ms.
- **Review:** the viewer attaches its mic to the existing transceiver explicitly; an `addTrack` called before `setRemoteDescription` would create a second transceiver and need renegotiation.
- **Learn:** `getUserMedia` constraints, AEC/NS/AGC, Opus, jitter buffer, transceivers and `direction`, Chrome's autoplay policy.
- **Break it:** speakers at full volume; type on the keyboard while talking; one side on a 4G hotspot; leave the tab in the background for 5 minutes.
- **Done when:** 4 lines in `measurements.md`, one per risk, each with a number or a clear yes/no, and each failed result mapped to a decision (NS not enough → RNNoise; echo on speakers → headphones required + warning; `restrictOwnAudio` not working → V4 uses tab sharing or `setSinkId` to another device; latency > 200 ms → check TURN and the jitter buffer).

## Stage V1a: Login + Discord-like UI shell (no audio yet)
- **Build:** server: `auth` package: `AccountStore` reading `voice.users.<name>=<BCrypt hash>` from `secrets.properties`, `POST /api/login` (rate-limited per IP, dummy hash for unknown users), `GET /api/me`, `POST /api/logout`, HMAC-signed session token in an HttpOnly/Secure/SameSite=Strict cookie, WebSocket handshake interceptor that puts the username on the session (guests still allowed for `/view`). `scripts/add-user.ps1` prints a hash line; `start.ps1` warns when voice accounts exist but `signaling.public-url` (your named tunnel domain) is not set. `voice` package: servers → channels from config, `voice-servers` message (static lists, nobody in them yet). Client: `/login` page, `authGuard`, `/app` shell: `ServerRail`, `ChannelSidebar`, `VoiceStage` placeholder, `UserPanel` with the 🎙 / 🎧 / ⚙ buttons (state only), `SettingsDialog` with device lists (`enumerateDevices`) and the mic test meter, `Avatar` component with initials and colour.
- **Review:** BCrypt check and token signature compare are constant-time (`MessageDigest.isEqual`); the same error for unknown user and wrong password; passwords and tokens never logged; cookie flags; the Origin check now protects against cross-site WebSocket hijacking; identity is taken from the session, never from a message; `voice-*` messages from guests → `AUTH_REQUIRED`.
- **Learn:** BCrypt and why it is slow on purpose; stateful sessions vs stateless signed tokens (try both on paper: what happens on a restart, how do you revoke?); HttpOnly cookies vs localStorage; CSRF and `SameSite`; Angular route guards; CSS grid layout.
- **Break it:** log in with a wrong password 11 times; send `voice-servers` from a raw WebSocket without a cookie; edit one character of the cookie; remove a user from the config and restart; restart the server and check you are still logged in; open the app from another origin.
- **Done when:** you and a friend can log in through the tunnel, see the server and its channels in the Discord-like layout, test your mic in settings, and every break-it test is blocked.

## Stage V1b: 1-to-1 voice in the shell
- **Build:** server: `VoiceChannel`, `VoiceRegistry` + in-memory implementation, `voice-join` / `voice-joined` / `voice-member-joined` / `voice-member-left` / `voice-state` / `voice-leave`, relay between members by username. Client: click a channel to join, `VoiceConnectedPanel` (channel, ping, 🖥 Share opens `/share` in a new tab, 📞 Disconnect), 🎙 mute, 🎧 deafen, devices applied live (`replaceTrack`, `setSinkId`), AEC/NS/AGC, speaking ring on avatars (local level + `getSynchronizationSources`), settings in localStorage. 2 people only.
- **Review:** mute uses `track.enabled` (no renegotiation); device change uses `replaceTrack` and stops the old track; Disconnect stops the mic (Chrome's mic indicator goes off) and closes every peer connection; the speaking ring has a threshold and a hold time and never shows while muted.
- **Learn:** `enumerateDevices` (labels only after permission), `setSinkId`, `replaceTrack`, why mute should not renegotiate, Web Audio `AnalyserNode`.
- **Break it:** deny mic permission; unplug the headset mid-call; join from two tabs with the same account; switch microphone while talking.
- **Done when:** you and a friend talk for 30 minutes over the internet with mute/deafen/disconnect and device changes working, the rings light up for the right person, and the 4 numbers from V0 still hold.

## Stage V2: Up to 5 people + input mode
- **Build:** full mesh: the newcomer offers to every member in the `voice-joined` snapshot, existing members answer. A map of `PeerLink` per remote member, `gen` per pair. Live member lists in the sidebar (`voice-servers` pushed on every change). Per-user volume (reuse the gain → compressor → limiter chain). `max-members`. **Input mode like Discord** (VD15): `InputModeController`; Voice Activity with "automatically determine input sensitivity" + a manual slider over the live meter, ~300 ms hang time; a **Push to Talk** switch with key bind and release delay.
- **Review:** the join snapshot and the `voice-member-joined` broadcast come from **the same atomic step** (otherwise two simultaneous joiners can both wait, or both offer); a peer connection is closed on `voice-member-left`; never two peer connections for one member; speaking levels are never sent through the server. Input mode: PTT releases on `blur`/`visibilitychange`; PTT is ignored while typing in an input; mute and deafen always win over PTT and Voice Activity; the speaking ring follows what is actually transmitted.
- **Learn:** mesh vs SFU, n² connections, glare and the "perfect negotiation" pattern (and why we do not need it here), Read/Write: what goes through the server and what stays local. Noise gates, hang time, why a browser cannot have global hotkeys.
- **Break it:** 5 tabs joining at the same moment (race test like stage 2, repeated 20 times: every pair must connect exactly once); 7th person → `CHANNEL_FULL`; one member on a 4G hotspot. Hold the PTT key and Alt+Tab away, then release; whisper with Voice Activity on; type fast with Voice Activity on.
- **Done when:** 4–5 people talk with every pair connected, the member list is the same everywhere, PTT and Voice Activity behave like Discord, and you can explain why the newcomer offers.

## Stage V3: Self-healing voice
- **Build:** 20 s member grace period; rejoin with `connected: true` keeps working peer connections; ICE restart per pair by the original offerer, then a full re-offer; WebSocket reconnect with backoff + jitter (reuse stage 6); "Click to rejoin" after a reload.
- **Review:** bounded retries; a pair that is rebuilt gets a new `gen` and the old one is `close()`d; the grace timer and a returning member do not race (only remove if it is still the same session).
- **Learn:** the same state machine as stage 6, now with N peers instead of one.
- **Break it:** kill Spring Boot mid-call (talking must continue, the list must come back); unplug one member's network for 5 s; switch one member from Wi-Fi to 4G.
- **Done when:** every case recovers without anyone reloading, and the others never notice one member's blip.

## Stage V4: Go Live like Discord
- **First, measure (VOICE.md §10 risks 6–7):** how many simultaneous 1440p60 / 1080p60 encodes your GPU handles through Chrome (3 test watchers, `qualityLimitationReason` and fps), and each friend's upload.
- **Build:** server: `streams` per channel, `voice-stream-start` / `-stop` / `-watch` / `-unwatch` / `-watcher-joined` / `-watcher-left` / `-ended`, atomic watcher cap (`voice.max-stream-watchers`), `live`/`watchers` in `voice-servers`. Client: extract capture + quality + preview + stats from the Share page into shared code; `GoLiveDialog`; `StreamService` with one sendonly peer connection per watcher (`data.pc = stream:<streamer>`); `StreamTile` with LIVE badge, 👁 count and **Watch Stream**; `StreamView` with `LivePlayer` (fullscreen, separate stream volume, stats) and **Stop Watching**; streamer controls (watcher names, change quality, Stop Streaming). Several streamers at once; one watched stream per person. Apply the system-audio echo fix chosen in V0. `/share` and `/view` stay unchanged for guests.
- **Review:** the streamer always offers (D8); signaling messages are routed by `data.pc` and never reach the voice connection; the cap check + add is atomic; leaving the channel ends your stream and your watching; stopping the stream stops the capture tracks (Chrome's sharing bar disappears); the extracted share code still passes the old `/share` break-it tests.
- **Learn:** loose coupling between features (what voice and streams need to know about each other), the encoder as the real P2P limit, opt-in fan-out vs push to everyone, when an SFU + simulcast becomes worth it.
- **Break it:** start and stop the stream repeatedly while talking (voice must never drop); 4th watcher → "Stream full"; the streamer closes the tab mid-stream; two members live at once and a watcher switches between them; a watcher leaves the channel while watching; change quality while 3 people watch.
- **Done when:** you and your friends talk and watch each other's screens from one page like in Discord, at better quality than Discord free, without anyone opening `/share`.

## Stage V5: Polish
- **Build:** **editable display names** (VD18): `PUT /api/me/display-name`, stored in `data/profiles.json` with an atomic write (temp file + rename), shown everywhere with the username on hover; member counts per channel; join/leave chime; mute/deafen shortcuts (while the tab has focus); per-peer stats in a panel; Kick for voice.
- **Review:** display names validated on the server (1–32 chars, no control characters), rendered only with interpolation; concurrent writes to the JSON file serialised; a corrupt file falls back to usernames.
- **Learn:** the first persistent write in the app: atomic rename, why "write then rename" survives a power cut, why this is the last step before a real database.
- **Done when:** your friends use it instead of Discord for a whole evening.

## Later: text chat
Sketched in [VOICE.md §12](VOICE.md#12-later-text-chat-only-sketched): the first database (accounts move into it), history over REST. Starts only after V3, with its own design stage.
