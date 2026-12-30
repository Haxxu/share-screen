# Design: voice channels

> 🇬🇧 **English** · 🇻🇳 [Tiếng Việt](vi/VOICE.md)

**Status: proposed, not implemented.** This is the high-level design for adding Discord-style voice channels to share-screen, with a basic login and a Discord-like UI. Screen sharing for guests (`/share`, `/view`) stays as described in [DESIGN.md](DESIGN.md). Voice is a new feature track (stages V0–V5 in [ROADMAP.md](ROADMAP.md)); text chat comes later and is only sketched in §12.

**Contents:** 0. Summary · 1. Scope · 2. Functional requirements · 3. Non-functional requirements · 4. Back-of-envelope · 5. Architecture · 6. UI · 7. Protocol · 8. Decisions & trade-offs · 9. Failure modes · 10. Risks to verify first · 11. Stages · 12. Later: text chat · 13. What about Rust? · 14. Open questions

---

## 0. Summary

- **Goal:** 2 people talking (you and a friend), up to **~5** at most. Log in with a username and password. A Discord-like UI: a server rail on the left, voice channels inside the server, round avatars that light up when someone speaks, and a bottom panel with share screen, disconnect, mic on/off, headphones on/off and settings (input/output device, noise suppression).
- **Not a separate app.** Same repo, same Spring Boot process, same `/ws` WebSocket, same Angular app, same Cloudflare Tunnel and `start.bat`. Voice is a **separate module** (`auth` and `voice` packages in Java, `auth/` and `voice/` folders in Angular) and a **separate concept** (`VoiceChannel`, not `Room`). Reasons: it reuses the tunnel, ICE/TURN credentials, rate limiting, keepalive and reconnect logic; one origin means no CORS (D7); one process to start and stop.
- **Accounts live in a config file, not a database:** `secrets.properties` lists `username → BCrypt hash`. You add your friends by hand; there is no sign-up page. Login sets a signed, HttpOnly session cookie that survives server restarts.
- **Media:** full-mesh P2P WebRTC, audio only (Opus). Each pair of members has its own `RTCPeerConnection`. The server stays signaling-only.
- **Audio quality comes from the browser:** Chrome's built-in echo cancellation (AEC), noise suppression (NS) and automatic gain control (AGC). Nothing custom until a measurement shows it is not enough.
- **Input mode like Discord:** Voice Activity by default (the mic only transmits above a sensitivity threshold), or a **Push to Talk** switch in settings with a key bind and a release delay.
- **Screen sharing like Discord ("Go Live"):** any member of a voice channel can go live; the others see a red LIVE badge and **choose** to "Watch Stream", which opens the stream inside the voice page. Several members can be live at the same time. The existing `/share` and `/view` pages keep working unchanged for guests without an account. In V1 the "Share screen" button just opens `/share` in a new tab; V4 brings Go Live.
- **Runs only while your PC is on**, like screen sharing: you start `start.bat` when you want to call your friends. Friends reach it through your **named Cloudflare Tunnel on your own domain** (`signaling.public-url`), not a random `trycloudflare.com` link. A stable domain is what makes login work: a session cookie belongs to one domain, so with a new quick-tunnel domain every start everyone would be logged out each time. No VPS.
- **While voice is being built,** a frozen copy of the current app (`main`) runs from a separate folder, so screen sharing keeps working (see [ROADMAP.md](ROADMAP.md#voice-channels-stages-v0v5)).

---

## 1. Scope

| | Voice MVP (V0–V3) | Voice V2 (V4–V5) | Later (only with real pain) |
|---|---|---|---|
| Members per channel | **2**, then **up to 5** (`voice.max-members`, default 6) | Same | > 6 → SFU (LiveKit) |
| Servers & channels | **Static `servers → channels` from config**; the model allows several servers, the UI starts with one | + member count per channel in the sidebar | Created from the UI → needs a DB |
| Accounts | **Username + password, accounts in `secrets.properties` (BCrypt)**, signed session cookie | Same | Sign-up, password change, avatar upload → DB (with chat) |
| Display name | The username (V1a–V4) | **Editable display name** in settings, stored server-side in a small JSON file (V5) | Moves into the DB with chat |
| Avatars | Initials on a colour derived from the username, green ring when speaking | Same | Uploaded pictures |
| Controls | Mute, deafen, disconnect, input/output device, AEC/NS/AGC toggles, mic test meter | Per-user volume (0–400 %), join/leave chime, mute/deafen shortcuts | |
| Input mode | Open mic (V1b) → **Voice Activity with sensitivity** or **Push to Talk** switch (V2) | Same | Push to Talk while the tab is **not** focused (needs a native app: global hotkeys are impossible in a browser) |
| Noise suppression | Chrome built-in | Same | RNNoise (WASM in an AudioWorklet) if built-in NS fails a real test |
| Screen sharing | "Share screen" opens `/share` in a new tab (as today) | **Go Live like Discord:** any member, several streamers at once, opt-in "Watch Stream", up to 3 watchers per stream at high quality | > 3 watchers per stream or viewer-chosen quality → SFU + simulcast · stream preview thumbnails |
| Recovery | Reload rejoins (one click) | Self-healing like stage 6 | |
| Storage | None (config file only) | + one JSON file for display names (V5, VD18) | DB arrives with text chat (§12) |

**Out of scope for now:** text chat, video cameras, recording, DMs, roles/permissions, mobile app, voice running 24/7 without your PC.

---

## 2. Functional requirements

- **A user can:** log in with username + password · stay logged in across reloads and server restarts (30 days) · log out.
- **A member can:** see the server rail, the server's voice channels and who is in each channel (even before joining) · join a channel by clicking it, leave with Disconnect · mute/unmute the mic · deafen/undeafen (deafen also mutes the mic, undeafen restores the previous mic state, like Discord) · choose the microphone and the output device · switch echo cancellation, noise suppression and auto gain on/off · test the mic with a level meter · see who is muted/deafened/speaking (round avatar with a lit border) · set a volume per other member (V2).
- **Input mode (V2), like Discord:** **Voice Activity** (default): the mic transmits only while the level is above the input sensitivity, either "automatically determined" or set with a slider next to a live meter. **Push to Talk** (a switch): the mic transmits only while the bound key is held (default: backquote, rebindable), with a release delay (default 20 ms, slider 0–2000 ms). Only works while the app tab has focus.
- **Go Live (V4), like Discord:** a member in a voice channel presses 🖥 Share screen, picks a screen/window/tab, chooses quality (resolution × fps, Game/Text mode) and sees a **preview** before going live · the others see a red **LIVE** badge next to that member and a **Watch Stream** button on their tile · watching is opt-in and shows the stream large inside the voice page (fullscreen, stream volume separate from the person's voice volume, stats) · **Stop Watching** returns to the avatar grid · the streamer sees who is watching (👁 count + names) and can change quality or stop at any time · several members can be live at the same time; a watcher watches one stream at a time.
- **Display name (V5):** each user can set a display name in settings; it is shown everywhere, with the username on hover so nobody can pass as someone else.
- **The system:** connects every member to every other member · shows a per-member connection state (connecting / connected / reconnecting / failed) · keeps audio flowing when the signaling server restarts · remembers device and audio settings per browser.
- **Unchanged:** guests can still watch a screen share with `/view/{code}` and the shared viewer password, without an account.

---

## 3. Non-functional requirements (the 8 Đ)

| Đ | Requirement | Consequence |
|---|---|---|
| Measure | **Mouth-to-ear < 200 ms** one way (< 150 ms is "good" for conversation, > 400 ms people start talking over each other). Concealed audio < 2 %, loss < 1 % | Stats per peer from `getStats()`: RTT, `jitterBufferDelay`, `concealedSamples`, `packetsLost` |
| Measure | No audible echo on a 2-person call with **speakers** (not headphones) | AEC on by default; V0 spike measures it |
| Read/Write | Accounts: written by hand, rarely; read on every login and WebSocket handshake. Member list: written on join/leave/mute, read by everyone. Audio levels: 50 updates/s per member | Accounts in a config file; member state through the server; **speaking indicator computed locally**, never sent through the server |
| Wait | Login < 1 s (BCrypt ~100 ms). Click a channel → hear the others < 2 s. Mute takes effect immediately | Trickle ICE; mute = `track.enabled = false` (no renegotiation) |
| Duplicate | Same user in two tabs → newest wins. Joining twice → one membership. Late or repeated signaling messages are harmless | Identity = username, idempotent `voice-join`, `gen` per pair |
| Failure | Server dies → conversation continues **and nobody is logged out**. Member's network blips → that member reconnects, others are unaffected. USB headset unplugged → fall back to the default device | Stateless signed session token; server off the media path; per-pair ICE restart; `devicechange` handling |
| Wait | Push to Talk: key down → transmitting within one audio frame (20 ms) | PTT only flips `track.enabled`, never touches the peer connections |
| Crowd | 5 members today, maybe 10 one day. A stream watched by everyone else in a 5-person channel = 4 watchers | Mesh works up to ~6 for audio (VD2). Video is different: each watcher costs the streamer one more **encode**, so watching is opt-in and capped at 3 per stream (VD17) |
| Correctness | "Max N members" holds under simultaneous joins. Every member sees the same member list **eventually** (within a second). A removed account loses access at its next connection | Atomic join; one snapshot for the join reply and the broadcast; account checked on every handshake |
| Simplicity | A few friends, home PC | No DB, no Keycloak, no SFU, no custom audio DSP, no new process |

---

## 4. Back-of-envelope

| Item | Calculation | Result |
|---|---|---|
| One voice stream on the wire | Opus mono ~32 kbps + headers (IP/UDP/RTP/SRTP ≈ 60 B × 50 packets/s ≈ 24 kbps) | **~56 kbps** |
| Upload per member, 5 people | 4 peers × 56 kbps | **~0.22 Mbps** (0.3 % of the viewer's 64 Mbps) |
| Peer connections | n(n−1)/2 | 2 people: **1** · 5 people: **10** total, 4 per member |
| Opus encode in a mesh | Chrome encodes once per sender → 4 encodes per member | Opus ≈ 1–2 % of one core each: negligible |
| TURN if one friend is on 5G | 4 streams × 56 kbps × both directions × 3 h | **~0.6 GB**: negligible next to video |
| Signaling per join (5 people) | 4 offers + 4 answers + ~40 candidates, a few KB each | < 100 KB, QPS ≈ 0 |
| Login | BCrypt cost 10 ≈ 50–100 ms of CPU per attempt | Fine for friends; also why login is rate-limited (CPU is the attack surface) |
| Accounts | ~10 lines in a config file | No database needed |
| Latency budget | capture 10 + Opus frame 20 + network 20–40 + jitter buffer 40–80 + playout 20 | **~110–170 ms** → fits < 200 ms |
| Go Live, your PC, 3 watchers at 1440p60 | 3 × ~15 Mbps upload, 3 encodes | 45 of 423 Mbps upload (~11 %); **3 hardware encodes at 1440p60 = the real limit**, to measure in V4 |
| Go Live from a friend's PC | their upload is unknown until measured (a speed test, like stage 0) | 1080p60 × 2 watchers ≈ 20 Mbps: the streamer's presets must be capped by **their** upload, measured, not assumed |
| Two streamers live at once, you watching one | you download 1 stream (~15 Mbps) | Fine: a watcher only receives what they chose to watch |

**Conclusion:** voice is ~300 times lighter than the 1440p video stream. Network and CPU are not the risk. The risks are **echo**, **NAT on mobile**, **getting mesh signaling right** (glare, stale messages, races) and **getting auth right** (cookies + WebSocket).

**Why mesh stops at ~6:** each member encodes and uploads once per peer, and the connection count grows as n². At 10 people that is 9 encodes and 9 ICE sessions per member and 45 connections in total. It still works for audio, but every phone and every weak network pays for it; an SFU turns that into 1 upload per member.

---

## 5. Architecture

```mermaid
flowchart LR
    subgraph HOME["🏠 Your PC (Windows)"]
        direction TB
        B["Spring Boot 127.0.0.1:47080<br/>• /api/login · /api/me · /api/logout<br/>• /ws signaling (rooms + <b>voice channels</b>)<br/>• RoomRegistry · <b>VoiceRegistry</b> (in-memory)<br/>• <b>AccountStore</b> (config) · TURN credentials"]
        T["cloudflared"]
        T -- "HTTP / WS" --> B
        A["Chrome: you (Angular /app)"]
    end
    CF["☁️ Cloudflare"]
    F1["Chrome: friend 1"]
    F2["Chrome: friend 2"]
    TURN["Cloudflare TURN<br/>(optional)"]

    T <-. "outbound tunnel" .-> CF
    A -- "HTTPS + WSS (control plane)" --> CF
    F1 -- "HTTPS + WSS" --> CF
    F2 -- "HTTPS + WSS" --> CF
    A <== "🎙️ Opus P2P" ==> F1
    A <== "🎙️ Opus P2P" ==> F2
    F1 <== "🎙️ Opus P2P" ==> F2
    F2 -.-> TURN
```

Every pair talks directly (thick arrows). The server checks who you are, knows who is in which channel, and relays offers, answers and ICE candidates between members, exactly like screen sharing.

### Server side: `auth` package

- `AccountStore`: reads `voice.users.<username>=<BCrypt hash>` from `secrets.properties` at startup. Usernames: 2–20 chars, `[a-z0-9_]`, validated at startup (a bad line stops the app with a clear message).
- `POST /api/login {username, password}` → rate-limited per IP (same `PasswordGate` idea: 10 wrong per minute → 5 min lock) → BCrypt check. Unknown usernames are checked against a dummy hash so the response time does not reveal which usernames exist. Success → `Set-Cookie: session=<token>; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=30 days`.
- **Session token = `base64url(username . expiresAt) . HMAC-SHA256(secret)`** (VD13). Stateless: the server keeps no session table, so a restart does not log anyone out. Verified with `MessageDigest.isEqual`. The account must still exist in `AccountStore` (removing a line revokes that user). Rotating `voice.session-secret` logs everyone out.
- `GET /api/me` → `{username}` or 401 (used by the Angular route guard). `POST /api/logout` → clears the cookie.
- **WebSocket handshake interceptor:** reads the cookie on the `/ws` upgrade. Valid → the username is stored on the session. No cookie → still allowed (guest viewers of `/view`), but every `voice-*` message is refused with `AUTH_REQUIRED`. The existing **Origin check** becomes essential: cookies are attached automatically, so without it another site could open a WebSocket as your user (cross-site WebSocket hijacking).
- Helper to create hashes: `scripts/add-user.ps1` asks for a username and password (hidden input) and prints the line to paste into `secrets.properties`. Passwords never appear in the repo or the logs.

### Server side: `voice` package

- Config: `voice.servers[0].id=home`, `.name=…`, `voice.servers[0].channels[0].id=general`, `.channels[0].name=General` (non-ASCII names written as `\uXXXX` escapes, because `.properties` files are read as ISO-8859-1). Channel ids are **unique across all servers** (`[a-z0-9_-]{1,32}`, checked at startup), so `voice-join` only needs the channel id.
- `VoiceChannel`: `id`, `name`, `members: Map<username, Member>`. `Member` = `session`, `muted`, `deafened`, `joinedAt`, `connected` (false during the grace period).
- `VoiceRegistry` interface + `InMemoryVoiceRegistry`, same pattern as `RoomRegistry` (D3). Channels come from config, so they **exist again after a restart** without anyone re-creating them. One voice membership per username across all channels (joining another channel moves you).
- `SignalingHandler` dispatches `voice-*` types to a `VoiceHandler`; offers/answers/candidates between members use the same relay rules (the server never reads `data`, only checks that sender and target are in the same channel).
- On WebSocket close: the member is marked `connected: false` and removed after a **20 s grace period**, so a short network blip does not tear down the others' peer connections (same idea as `room-grace`).
- **Streams (V4):** `VoiceChannel.streams: Map<streamer, Stream>`; `Stream` = `watchers: Set<username>`, `startedAt`. "Watch" checks the cap and adds the watcher in one atomic step (same as "max viewers" in stage 2). A streamer who leaves the channel or disconnects past the grace period ends their stream.

### Client side (Angular)

- Routes: `/login`, `/app` and `/app/:serverId` (guarded: no session → `/login`), `''` → `/app`. `/share` and `/view/:code` unchanged.
- `AuthService` (`/api/me`, login, logout), `authGuard`.
- `VoiceService` (one per tab): mic stream, member lists, one `PeerLink` per remote member (reusing `webrtc.ts`: ICE queue, `gen`).
- `AudioSettingsService`: devices, AEC/NS/AGC, per-user volumes, persisted in localStorage per browser.
- `SpeakingDetector`: local mic level (AnalyserNode) and remote levels (`getSynchronizationSources`), ~10 polls per second, threshold + 250 ms hold.
- `InputModeController` (V2): decides whether the mic transmits. `transmitting = !muted && !deafened && (pushToTalk ? keyHeld || inReleaseDelay : level > sensitivity || inHangTime)` and writes it to `track.enabled`. Voice Activity uses a ~300 ms hang time so word endings are not cut. PTT listens to `keydown`/`keyup` on the page and **releases on `blur`/`visibilitychange`** (otherwise a key released while another window has focus leaves the mic stuck open).
- `StreamService` (V4): capture + quality + preview reused from the Share page (extracted into shared code), one sendonly `RTCPeerConnection` per watcher (separate from voice, VD6), the existing stats panel; the watch side reuses `LivePlayer` (fullscreen, 0–400 % volume, stats).

### Client audio pipeline

```mermaid
flowchart LR
    MIC["🎙️ Mic<br/>getUserMedia(deviceId,<br/>echoCancellation, noiseSuppression,<br/>autoGainControl, channelCount: 1)"]
    TR["Audio track<br/>mute = track.enabled=false"]
    METER["AnalyserNode<br/>(mic test meter,<br/>own speaking ring)"]
    S1["sender → peer A"]
    S2["sender → peer B"]
    MIC --> TR
    TR --> METER
    TR --> S1
    TR --> S2
    R1["receiver ← peer A"] --> G1["&lt;audio&gt; (muted, attached)<br/>+ GainNode per user"]
    R2["receiver ← peer B"] --> G2["GainNode per user"]
    G1 --> OUT["AudioContext.setSinkId(output)<br/>deafen = suspend / gain 0"]
    G2 --> OUT
```

- **One mic track shared by all senders.** Changing the microphone = new `getUserMedia` + `sender.replaceTrack()` on every peer: no renegotiation, nobody notices.
- **Mute** = `track.enabled = false`: Opus then sends silence frames, which cost almost nothing. Instant, no renegotiation.
- **Deafen** = remote audio to gain 0 (or suspend the `AudioContext`) **and** mute the mic.
- **Output device** = `AudioContext.setSinkId()` (or `HTMLMediaElement.setSinkId()` if Web Audio is not used).
- **Per-user volume above 100 %** reuses the gain → compressor → limiter chain from the screen-share player (DESIGN §1).
- **Speaking indicator for others** = `receiver.getSynchronizationSources()[0].audioLevel`, polled **locally**. Nothing goes through the server.

---

## 6. UI

Plain Angular components and CSS grid, dark theme close to Discord. No UI library until a component is genuinely painful to build (Angular CDK `Dialog` is the first candidate, for settings).

```
┌────┬────────────────────────┬──────────────────────────────────────┐
│ 🏠 │ Home server         ▾  │ 🔊 General                           │
│    │ ▾ VOICE CHANNELS       │                                      │
│ ＋ │ 🔊 General             │     ╭───╮      ╭─────────────╮       │
│    │    (A) an   🔴LIVE     │     │ T │      │  A  🔴 LIVE │       │
│    │    (B) binh   🔇       │     ╰───╯      │ 👁 2         │       │
│    │    (T) tui             │      tui       │[Watch Stream]│       │
│    │ 🔊 Game                │                ╰─────────────╯       │
│    │                        │   ╭───╮  green ring = speaking       │
│    │                        │   │ B │  binh 🔇                     │
│    │                        │   ╰───╯                              │
│    ├────────────────────────┤                                      │
│    │ ● Voice connected      │                                      │
│    │   General · 42 ms      │                                      │
│    │   [🖥 Share] [📞 Leave] │                                      │
│    ├────────────────────────┤                                      │
│    │ (T) tui     🎙  🎧  ⚙  │                                      │
└────┴────────────────────────┴──────────────────────────────────────┘
```

| Component | Content |
|---|---|
| `ServerRail` | One round icon per server (one for now). The "＋" is not functional until servers can be created (DB) |
| `ChannelSidebar` | Server name, "Voice channels" group, each channel with its members listed underneath (small avatars, mute/deafen icons). Click a channel = join it |
| `VoiceStage` | Large avatars of the members in the channel you are in, with name, mute/deafen badges, connection state (dimmed while reconnecting) |
| `VoiceConnectedPanel` | Only while in a channel: channel name, ping (RTT from `getStats`), 🖥 Share screen, 📞 Disconnect |
| `UserPanel` | Your avatar + username, 🎙 mic toggle, 🎧 headphones toggle (red slash when off), ⚙ settings |
| `SettingsDialog` | **Voice & Video:** input device, output device, mic test meter, echo cancellation / noise suppression / auto gain toggles, warning when AEC is off. **Input Mode** (V2): a **Push to Talk** switch (off = Voice Activity, as in Discord); with Voice Activity: "Automatically determine input sensitivity" switch + sensitivity slider drawn over the live meter; with Push to Talk: key bind ("Record keybind") and release delay slider, plus a note that it only works while the tab has focus. **Account:** username, display name (V5), log out |
| `StreamTile` (V4) | A member who is live: larger tile, red **LIVE** badge, 👁 watcher count, **Watch Stream** button (disabled with "Stream full" when the cap is reached) |
| `GoLiveDialog` (V4) | After the browser's screen picker: quality (resolution × fps, Game/Text mode, codec under "advanced"), **preview**, then **Go Live**. Reuses the Share page's settings |
| `StreamView` (V4) | The watched stream, large, inside the voice page: `LivePlayer` (fullscreen, stream volume, stats), **Stop Watching**. For the streamer: own preview, watcher names, change quality, **Stop Streaming** |
| `Avatar` | Circle with initials, background from a fixed palette indexed by a hash of the username (same colour everywhere). **Speaking:** 2–3 px green ring + soft glow, appears when the level crosses the threshold and stays 250 ms after it drops (no flicker). Muted users never show the ring |

---

## 7. Protocol

### HTTP (new: the first REST endpoints of the app)

| Method & path | Body / response | Notes |
|---|---|---|
| `POST /api/login` | `{username, password}` → 204 + `Set-Cookie`, or 401 / 429 | Rate-limited per IP. Same error for wrong username and wrong password |
| `GET /api/me` | → `{username, displayName, admin}` or 401 | Route guard. `displayName` is null when unset (V5); `admin` from `voice.admins` |
| `POST /api/logout` | → 204, cookie cleared | |
| `PUT /api/me/display-name` | `{displayName}` → 204, or 400 | V5. 1–32 chars, no control characters; everyone gets an updated `voice-servers` |

All `/api/*` responses are `Cache-Control: no-store`. The `/api/*` POSTs require the same `Origin` as the WebSocket.

### WebSocket `/ws` (additions)

All messages go through the existing `/ws` endpoint, same rules (JSON, 64 KB max, Origin check, ping/pong). New types are prefixed `voice-` so that `chat-` can follow later. Identity comes from the session cookie, **never from the message**.

| type | Direction | Payload | Notes |
|---|---|---|---|
| `voice-servers` | C → B | – | Requires login. Subscribes this session to member-list updates |
| `voice-servers` | B → C | `servers: [{id, name, channels: [{id, name, members: [{username, muted, deafened, connected, live, watchers}]}]}]` | Sent as the reply and again whenever membership, mute or live state changes. `live`/`watchers` from V4 |
| `voice-join` | C → B | `channel`, `connected` | Idempotent. `connected: true` = I still have working peer connections (reconnect after a blip). Joining another channel leaves the current one |
| `voice-joined` | B → C | `channel`, `members` (snapshot **excluding** you), `iceServers` | You **offer to every member in this list** (VD5) |
| `voice-member-joined` | B → channel | `username`, `muted`, `deafened`, `connected` | Existing members **wait** for the newcomer's offer |
| `voice-member-left` | B → channel | `username` | Close that peer connection |
| `voice-state` | C → B → channel | `muted`, `deafened` | Server stores it and broadcasts it. Not for speaking (local) |
| `voice-leave` | C → B | – | Same as closing the WebSocket, without the grace period |
| `voice-stream-start` | C → B | – | V4. Only a member of a channel. Idempotent. Everyone gets an updated `voice-servers` (LIVE badge). Prefixed `voice-` so it never collides with the Room's `stream-started` |
| `voice-stream-stop` | C → B | – | V4. Ends the stream; watchers get `voice-stream-ended` |
| `voice-stream-watch` | C → B | `streamer`, `view`? | V4. Atomic cap check (`voice.max-stream-watchers`, default 3) → `STREAM_FULL`, or the streamer gets `voice-stream-watcher-joined`. A streamer in its grace period (`connected:false`) cannot take new watchers → `NOT_LIVE` (nobody could send the offer); existing watchers keep watching. Watching another stream unwatches the previous one. `voice-joined.members[]` also carries `live`/`watchers` |
| `voice-stream-view` | C → B | `streamer`, `view` | A1. Changes what I want from the stream I am watching. Dropped silently if I am not watching that streamer right now (checked atomically). `view = {maxShortSide, maxFps, paused, mobile}`: `maxShortSide` 0 or 144–4320, `maxFps` 0 or 5–120 (0 = source), out-of-range numbers are clamped, wrong types → `BAD_MESSAGE`. Only these four fields are forwarded; the server stores nothing |
| `voice-stream-unwatch` | C → B | `streamer` | V4. The streamer gets `voice-stream-watcher-left` and closes that connection |
| `voice-stream-watcher-joined` / `voice-stream-watcher-left` | B → streamer | `username`, `view`? | V4. **The streamer offers** to a new watcher (owner of the tracks offers, as D8) |
| `voice-stream-watcher-view` | B → streamer | `username`, `view` | A1. The streamer applies it to **that watcher's sender only** (`scaleResolutionDownBy` by short side, `maxFramerate`, `maxBitrate`, `active`): no renegotiation, other watchers unaffected. The watcher re-sends its view after every new-generation offer, after reconnecting, and when the streamer comes back |
| `voice-stream-ended` | B → watchers | `streamer` | V4. Back to the avatar grid |
| `voice-kick` | C → B | `username` | V5. Admins only (`voice.admins`), same channel → `FORBIDDEN` / `NO_TARGET`. Removes the target like `voice-leave` (stream cleanup included) |
| `voice-kicked` | B → target | `by` | V5. The WebSocket stays open; the client tears down voice and streams and may rejoin (a kick, not a ban) |
| `offer` / `answer` / `ice-candidate` | C → B: `to`, `data` | Delivered as `from`, `data` | Same types as screen sharing. In a channel, `to`/`from` are usernames. `data.gen` per pair, `data.pc` = `voice` or `stream:<streamer>` so the client routes the message to the right peer connection (VD6) |
| `error` | B → C | `code` | New codes: `AUTH_REQUIRED`, `CHANNEL_NOT_FOUND`, `CHANNEL_FULL`, `NOT_IN_CHANNEL`, `NOT_LIVE`, `STREAM_FULL` |

**Close codes:** reuse `4001 replaced` (the same user joined voice from a newer tab: the old tab stops its mic and peers). New `4006 session expired` (cookie expired or account removed: the client goes to `/login`).

### Join flow (third person joining)

```mermaid
sequenceDiagram
    autonumber
    participant C as Carol (new)
    participant B as Spring Boot
    participant A as Alice
    participant D as Bob

    Note over C,B: WebSocket upgrade carries the session cookie → username = carol
    C->>B: voice-join {channel: general}
    Note over B: atomic: check max, add Carol,<br/>take a snapshot [Alice, Bob]
    B-->>C: voice-joined {members: [Alice, Bob], iceServers}
    B-->>A: voice-member-joined {carol}
    B-->>D: voice-member-joined {carol}
    Note over C: getUserMedia already done (mic test)
    par Carol → Alice
        C->>B: offer {to: alice, gen: 1}
        B->>A: offer {from: carol}
        A->>B: answer {to: carol}
        B->>C: answer {from: alice}
    and Carol → Bob
        C->>B: offer {to: bob, gen: 1}
        B->>D: offer {from: carol}
        D->>B: answer {to: carol}
        B->>C: answer {from: bob}
    end
    Note over C,D: trickle ICE in both directions per pair
    C==>>A: 🎙️ Opus (P2P)
    C==>>D: 🎙️ Opus (P2P)
```

**Rule (VD5): the newcomer offers, existing members answer.** Because the server adds Carol and builds her snapshot in one atomic step, two people joining in the same millisecond still agree: whoever was added second sees the first in their snapshot and offers; the first receives `voice-member-joined` and waits. No pair ever has two offerers, so no glare.

**ICE restart** on a degraded pair is done by **whoever made the original offer** for that pair (same "one fixed side" idea as D8).

### Go Live flow (V4)

```mermaid
sequenceDiagram
    autonumber
    participant A as Alice (streamer)
    participant B as Spring Boot
    participant C as Carol (watcher)

    Note over A: 🖥 Share screen → browser picker → quality → preview
    A->>B: voice-stream-start
    B-->>C: voice-servers {alice: live, watchers: 0} → LIVE badge
    Note over C: clicks "Watch Stream"
    C->>B: voice-stream-watch {streamer: alice}
    Note over B: atomic: cap check, add Carol to watchers
    B->>A: voice-stream-watcher-joined {carol}
    A->>B: offer {to: carol, data: {pc: "stream:alice", gen: 1}}
    B->>C: offer {from: alice}
    C->>B: answer {to: alice, pc: "stream:alice"}
    B->>A: answer {from: carol}
    A==>>C: 🎬 video + audio (sendonly, its own peer connection)
    Note over C: Stop Watching → voice-stream-unwatch → Alice closes that connection
```

The voice connection between Alice and Carol is untouched the whole time (VD6): starting, stopping or changing the quality of a stream can never cut the conversation.

---

## 8. Decisions & trade-offs

| # | Chosen | Rejected | Why |
|---|---|---|---|
| VD1 | **Same app, same process, separate modules** | Separate voice server / repo | Reuses tunnel, TURN, rate limiting, reconnect, `start.bat`. A second process would need its own tunnel or CORS. Confirmed 2026-12-20: voice runs only while your PC is on, so there is no 24/7 requirement that would justify a separate always-on server |
| VD2 | **Full-mesh P2P** | SFU (LiveKit) | 2–5 people × 56 kbps is nothing. An SFU needs a VPS and a new component. Revisit at > 6 members or when screen sharing inside a channel must reach > 3 viewers |
| VD3 | **New `VoiceChannel` concept** | Stretch `Room` (1 sharer + viewers) | A room is one-to-many with an owner; a channel is many-to-many with no owner. Mixing them would put "if voice…" branches into tested code |
| VD4 | **Static `servers → channels` from config** | Created from the UI | Nothing to persist, channels survive restarts for free. UI-created servers/channels need a DB, which arrives with chat |
| VD5 | **Newcomer offers** | "Perfect negotiation" (polite/impolite peers) | One fixed rule per pair, derived from the atomic join order. Perfect negotiation is only needed when both sides renegotiate; voice never renegotiates (VD6, VD7) |
| VD6 | **Voice and screen share in separate peer connections** | One connection per pair carrying both | Voice never renegotiates, so a codec change or a stream start cannot break the conversation. Costs one more ICE session per pair, which is cheap |
| VD7 | **Mute = `track.enabled = false`**, device change = `replaceTrack` | Remove/add the track, or `stop()` the mic | Instant and no renegotiation. Trade-off: Chrome's "mic in use" indicator stays on while muted (Discord behaves the same) |
| VD8 | **Chrome's built-in AEC/NS/AGC** | RNNoise / custom DSP in an AudioWorklet | Free, already tuned, runs natively. Add RNNoise only if the V0 spike shows built-in NS is not enough (keyboard, fan) |
| VD9 | **Speaking indicator computed locally** | Server broadcasts "X is speaking" | 50 level updates/s per member would be most of the server's traffic. Each client already receives the audio and can read its level |
| VD10 | **Accounts in `secrets.properties` (username → BCrypt hash), added by hand** | Shared password + display name (first draft) · DB with sign-up · Keycloak | Real per-person identity (who is speaking, kicking one person, newest-tab-wins per user) without a database. A few friends do not need sign-up. Moves to a DB when chat needs one (§12). Replaces D4's "no accounts" for the voice part only |
| VD11 | **Member grace period 20 s** | Remove immediately on WebSocket close | A blip on one member's signaling should not make everyone tear down and rebuild their peer connections |
| VD12 | **No Rust for now** | Rewrite server or client in Rust | See §13 |
| VD13 | **Stateless HMAC-signed session token** | Server-side session table (in memory) | Stage 6 made server restarts invisible; an in-memory session table would log everyone out on each restart. Trade-off: one token cannot be revoked alone, only by removing the account or rotating the secret, which is fine for friends |
| VD14 | **HttpOnly cookie** (`Secure`, `SameSite=Strict`) | Token in localStorage + `auth` message | JavaScript cannot read an HttpOnly cookie, so an XSS bug cannot steal the session. The cookie rides along on the WebSocket upgrade automatically. Trade-off: cookies need CSRF thinking → `SameSite=Strict` + the existing Origin check. Depends on a **stable domain** (your named tunnel): quick-tunnel mode gives a new domain each start, so voice login is only supported with `signaling.public-url` set |
| VD15 | **Input mode like Discord: Voice Activity (default) or Push to Talk, both by flipping `track.enabled`** | Always-open mic · gating with a Web Audio node in the send path | Same mechanism as mute (VD7): instant, no renegotiation, nothing sent while silent. Trade-off: Voice Activity can clip the first syllable (no look-ahead), hence a low default threshold and a hang time. PTT works only while the tab is focused: browsers cannot read keys of other windows, Discord's desktop app can because it is native |
| VD16 | **Go Live inside the voice protocol** (`voice-stream-*`, membership is the permission) | Reuse `Room` (room code + viewer password) | Members are already authenticated and in the same channel; a room code and a second password would be friction and a second source of truth. `Room`, `/share` and `/view` stay for guests without accounts. The capture/quality/stats/player code is shared, not the server-side concept |
| VD17 | **Opt-in watching, capped at 3 watchers per stream** (`voice.max-stream-watchers`) | Everyone in the channel receives every stream automatically | Each watcher costs the streamer one more encode and upload (P2P, no SFU). Opt-in means nobody pays for a stream nobody looks at, like Discord. The cap comes from the stage 4 encoder limit and is measured again in V4; beyond it → SFU + simulcast (Later) |
| VD19 | **Kick limited to admins listed in config** (`voice.admins`) | Anyone can kick · roles stored in a DB | Without any rule, one friend could keep removing another; a list in the same file as the accounts is enough for a few friends. Roles come with the DB (§12) |
| VD18 | **Display name stored server-side in a small JSON file** (V5) | Config only (not editable by the user) · localStorage (others would not see it) · a DB now | Like Discord, each user edits their own name and everyone sees it. A JSON file written atomically (write temp file, then rename) is the smallest persistence that works; it moves into the DB with chat. Username shown on hover against impersonation; avatar colour stays based on the username |

---

## 9. Failure modes

| Failure | Effect | Handling |
|---|---|---|
| Your PC is off / `start.bat` not running | Friends opening the link see a Cloudflare error page | Expected (voice is on demand). Tell friends in your usual chat when you are online; a friendly "offline" page on Cloudflare is possible Later |
| App started in quick-tunnel mode (`-QuickTunnel`) | New domain → every session cookie is lost, Origin check fails for the real domain | Voice login requires `signaling.public-url` (named tunnel); the start script warns if voice accounts exist without it |
| Password guessing on `/api/login` | Account takeover, CPU burnt on BCrypt | 10 wrong per minute per IP → 5 min lock (as `PasswordGate`), same error for unknown user and wrong password, dummy hash for unknown users |
| Another website opens a WebSocket to us (the browser attaches the cookie) | Acts as the logged-in user | Origin check on `/ws` (already in place, now essential) + `SameSite=Strict` |
| Session cookie stolen | Someone joins voice as you | HttpOnly (no JS access), Secure (HTTPS only), 30-day expiry; rotate `voice.session-secret` to log everyone out |
| Account removed from config while logged in | Should lose access | Checked on every handshake and `/api/me`; an open WebSocket is closed with `4006` after a config reload or restart |
| Server restarts | Audio keeps flowing, **nobody is logged out** | Stateless token; channels come back from config; clients re-send `voice-join {connected: true}` and keep their peer connections |
| Mic permission denied / no mic | Cannot talk | Clear message; can still join and **listen** (receive-only) |
| USB headset unplugged mid-call | Mic track ends, output device disappears | Listen to `devicechange` and track `ended` → switch to the default device + toast |
| Speakers instead of headphones | Others hear an echo of themselves | AEC on by default; settings show a warning if AEC is off; V0 measures it |
| Screen sharing system audio while in a voice channel | Friends hear their own voices again (the Discord problem from DESIGN §1, now caused by our own app) | Go Live asks Chrome for `restrictOwnAudio: true` (drop the audio played by this tab, where the voice channel plays: the browser equivalent of Discord excluding its own process). The dialog shows a green note when Chrome reports it active and then defaults "send audio" on; otherwise send audio stays off and it suggests sharing a tab or sending voice output to a non-default device. ⚠️ Still to confirm by ear (V0 risk 3). `/share` for guests is unchanged |
| One member's WebSocket drops | Others see "reconnecting" | 20 s grace period; the member rejoins with `connected: true` |
| One pair fails (NAT), others fine | Two people cannot hear each other | Per-member status; ICE restart by the original offerer; TURN if configured |
| Two people join in the same millisecond | Could create glare or a missing link | Atomic join + snapshot (§7); covered by a race test like stage 2 |
| Same user in two tabs | Double mic, echo | Newest wins, old tab gets `4001` and stops everything |
| Late answer/candidate from an old connection | Could corrupt the new one | `gen` per pair, ignored if stale |
| Page reloaded | Chrome blocks autoplay of audio without a user gesture | Rejoin needs one click ("Click to rejoin"); the click also unlocks audio |
| Background tab | Timers throttled | Audio keeps playing; only the stats/speaking polling slows down, which is acceptable |
| Push to Talk key released while another window has focus | `keyup` never arrives → mic stuck open | Release on `blur` and `visibilitychange`; the 🎙 icon shows "transmitting" so it is visible |
| Push to Talk bound to a key that is also typed (e.g. a letter) | Typing in a text field transmits | Ignore PTT while focus is in an input; default key is backquote |
| Voice Activity threshold too high / too low | First words cut / background noise transmitted | Live meter with the threshold line in settings; "automatically determine" as default |
| A 4th member clicks Watch Stream | Streamer's encoder overloaded, everyone's stream degrades | `STREAM_FULL`, button shows "Stream full" (VD17) |
| Streamer leaves the channel or their tab dies | Watchers look at a frozen frame | Server ends the stream (`voice-stream-ended`) on leave or after the grace period; track `ended` on the streamer side sends `voice-stream-stop` |
| Two members live at once on a weak upload | Both streams degrade | Congestion control lowers bitrate; quality presets capped by the streamer's measured upload; stats panel shows `qualityLimitationReason` |
| Display name file corrupted mid-write (power cut) | Names lost | Write to a temp file then atomic rename; on a parse error fall back to usernames and log it |

---

## 10. Risks to verify first

**V0 spike (audio):**
1. **Echo with speakers** using Chrome's AEC: 2 tabs on 2 machines, one on speakers. Heard or not?
2. **Noise suppression is good enough** for your keyboard and PC fans: noise floor in dBFS with NS on vs off.
3. **System-audio echo when sharing the screen while in a voice channel:** does `restrictOwnAudio` (or `suppressLocalAudioPlayback`) exist in your Chrome version and does it remove the voice channel from the captured audio? If not, which fallback do you accept?
4. **Mouth-to-ear latency:** RTT/2 + `jitterBufferDelay / jitterBufferEmittedCount` + ~50 ms for capture/encode/playout, compared with 200 ms.

**V1a (auth):**
5. ⚠️ **`Secure` cookies on `http://127.0.0.1`** during local development: Chrome treats localhost as a secure context, but check it on the real setup; otherwise make the flag configurable for local runs only.

**V4 (Go Live):**
6. **How many 1440p60 / 1080p60 encodes can your RX 9070 XT run at once through Chrome** before `qualityLimitationReason` turns to `cpu` or fps drops? This decides the default `max-stream-watchers` (3 is a guess from stage 4).
7. **Your friends' upload:** one speed test each before they go live, to cap their presets.

Each answer can change the design: (1) or (2) failing → RNNoise or "headphones recommended"; (3) failing → shapes how V4 handles stream audio; (5) failing → a dev-only cookie setting; (6) lower than 3 → a lower cap or quality steps per watcher count.

---

## 11. Stages

Full Build / Review / Learn / Break it / Done when: [ROADMAP.md](ROADMAP.md#voice-channels-stages-v0v5).

| Stage | Result |
|---|---|
| **V0** Spike | 2 tabs, then 2 machines, reusing the Room protocol unchanged; answers to §10 risks 1–4 |
| **V1a** Login + UI shell | Accounts in config, `/api/login`, signed cookie, WebSocket handshake auth, `/login` page, Discord-like layout with static channels and settings dialog, **no audio yet** |
| **V1b** 1-to-1 voice | `voice-join`, 2 people in the shell, open mic with mute/deafen/disconnect, device selection, AEC/NS/AGC, mic test, speaking ring, Share button opens `/share` |
| **V2** Up to 5 people + input mode | Mesh, newcomer offers, live member lists, per-user volume, **Voice Activity / Push to Talk** like Discord |
| **V3** Self-healing | Grace period, rejoin with `connected: true`, ICE restart per pair, server restart test |
| **V4** Go Live like Discord | Any member goes live (picker, quality, preview), LIVE badge, opt-in Watch Stream inside the voice page, several streamers at once, cap per stream |
| **V5** Polish | Editable display names, member counts, join/leave chime, mute/deafen shortcuts, per-peer stats, Kick |

---

## 12. Later: text chat (only sketched)

What chat changes, so that today's decisions do not block it:

- **First real persistence:** history must survive a restart → the first database (SQLite or Postgres). Accounts move from `secrets.properties` into it (import the existing lines once); servers and channels can then be created from the UI (VD4).
- **Read-heavy:** each message is written once and read many times (scroll back). Pagination by message id, not offset.
- **Delivery:** live messages over the same WebSocket (`chat-*` types); history over REST (`GET /api/channels/{id}/messages?before=`), which can be cached.
- **Correctness:** message order per channel (server-assigned id), idempotent send (client message id) so a retry does not post twice.
- **Kept open by this design:** `voice-` prefix, string server/channel ids, usernames as identity, `VoiceRegistry` and `AccountStore` behind interfaces, the `/api` prefix.

---

## 13. What about Rust?

**Not now.** The server only relays a few KB of signaling; Spring Boot sits idle. A native Rust client would lose the browser's AEC/NS/jitter buffer (the hardest part of voice) and would make friends install something, which breaks "just open a link".

Rust becomes interesting only if one of these turns into a real pain:
- A **desktop client** for push-to-talk outside the browser or lower RAM than Chrome (e.g. Tauri, which still uses WebRTC in a webview, or native with `cpal` + `opus` + `webrtc-rs`).
- A **custom SFU**, but LiveKit already exists and is the better choice for a few friends.

If the goal is to learn Rust, a small separate project (for example a UDP echo/latency tester for your network) teaches more without risking the working app.

---

## 14. Open questions

None at the design level. Measurements in §10 may still change details.

Answered on 2026-12-20: voice runs only while your PC is on, through your named Cloudflare Tunnel on your own domain, no VPS (VD1, VD14) · accounts in config (VD10) · servers → channels from config (VD4) · split V1 into V1a/V1b · input mode like Discord: Voice Activity by default, Push to Talk switch (VD15) · screen sharing like Discord's Go Live (VD16, VD17) · editable display names like Discord (VD18).
