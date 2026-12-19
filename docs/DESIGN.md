# Design: share-screen (1440p60 screen sharing)

> 🇬🇧 **English** · 🇻🇳 [Tiếng Việt](vi/DESIGN.md)

This is the design doc in its **current** form (stages 0–6 implemented).
The Vietnamese version is the original working document: the question-and-answer session where each requirement was argued out, kept as a decision log.

**Contents:** 0. Scope · 1. Functional requirements · 2. Non-functional requirements · 3. Back-of-envelope · 4. Architecture · 5. Protocol · 6. Decisions & trade-offs · 7. Failure modes

---

## 0. Scope

The first round of requirements quickly grew into a "mini Discord" (10 viewers, multiple sharers, Keycloak login, database, chat, Docker, Android). Each idea was reasonable; doing all of them at once was over-engineering. So the scope was split by version:

| | MVP (stages 1–4) | V2 (stages 5–6) | Later (only with real pain) |
|---|---|---|---|
| Viewers | **1**, P2P (`maxViewers` is configurable) | 1–3 (encoder measured in stage 4) | 4–10 → SFU (e.g. LiveKit) |
| Sharers | 1 | 1 | Several + switching between them |
| Access | Random room code | + sharer password | Accounts (Keycloak?) |
| Storage | No DB, log file | No DB | DB once there are users/chat |
| Recovery | Reload the page | Self-healing (stage 6) | |
| Network | localhost → internet + STUN | + TURN (Cloudflare, optional) | |
| Packaging | Manual | One-click script | Docker if more processes appear |
| Viewer devices | Desktop Chrome | + Android Chrome | |

**Next feature track: voice channels** (2–5 people, username/password login with accounts in config, Discord-like UI, mute/deafen, device selection, noise suppression), designed in [VOICE.md](VOICE.md). Screen sharing as described here is unchanged by it; "Go Live" from a voice channel (stage V4) reuses the Room flow. D4 ("no accounts") still holds for screen-share guests; voice adds config-file accounts (VD10).

**Out of scope:** recording · text chat (after voice, see [VOICE.md §12](VOICE.md#12-later-text-chat-only-sketched)) · viewer-selected resolution (needs SFU + simulcast) · sharing from a phone · user accounts for screen sharing (voice has config-file accounts, VD10).

---

## 1. Functional requirements

- **Sharer can:** create a room and get a link · pick a screen/window/tab and **preview** it before going live · start and stop sharing · change quality, mode and codec while live · see per-viewer stats · protect room creation with a password.
- **Viewer can:** join with a link · see "waiting for the sharer" until the stream starts · watch video with system audio · go fullscreen, adjust volume, use keyboard shortcuts or touch gestures.
- **The system:** recovers automatically from network blips, server restarts and the sharer reloading the page.

Note: "the viewer automatically adjusts quality" is really done by the **sender**: WebRTC congestion control lowers the bitrate. Viewers cannot pick 1080p vs 1440p like on YouTube without an SFU and simulcast.

**Audio and echo (confirmed in real use):** sharing a **tab** sends only that tab's audio. Sharing a **window or the entire screen** with audio sends **system audio**, which also contains your friend's voice coming out of Discord, so they hear themselves echoed ~0.5 s later. Your microphone is never captured (it is an input, not an output). The app cannot separate Discord from the mix (the browser hands over one mixed stream), so the Share page now **shows the audio source** (tab vs system, re-checked every second because the source can be switched mid-stream) with a warning, and has a **send-audio toggle** (`track.enabled`, takes effect instantly, no renegotiation). Fixes outside the app: share a tab, or set Discord's Output Device to something other than the Windows default device.

**Window audio (Chrome 141+):** the app requests `windowAudio: "window"`, so when a **window** is picked Chrome can offer **that window's audio only** instead of system audio. It is only a hint (Chrome may ignore it on some platforms), so the Share page still checks the real source: a window with an audio track not labelled "System" is treated as window audio. Tab sharing is not ideal for video: while a tab is captured, Chrome keeps fullscreen inside the tab, so YouTube cannot fill the sharer's screen. Result on Windows: Chrome only offered system audio, so `windowAudio` does not help there yet.

**Viewer volume:** the phone's hardware volume keys change Discord and the stream together, so the player always shows its own volume slider (0–400 %). Above 100 % the audio goes through Web Audio: `GainNode` → gentle compressor (4:1, -24 dB) → limiter (20:1, -1 dB). Measured offline: a loud source at 400 % peaks at 4.75 with 34k clipped samples without processing, 0.96 with 0 clipped through this chain; a quiet source gets ~3.5× louder with no clipping. A loud source cannot get louder than full scale, only cleaner; the `<video>` element stays muted but attached, since Chrome only feeds a remote WebRTC stream into Web Audio while a media element consumes it.

**Louder, still clean (measured offline, 3 source levels):** the chain is gain → compressor (8:1, -36 dB) → make-up gain ×2 → limiter (-1 dB). Compared with the previous 4:1 compressor, a quiet source is ~30 % louder (RMS 0.211 → 0.275) and a loud source no longer clips (130 → 0 samples). The sender also raises the Opus bitrate from WebRTC's ~32 kbps voice default to 128 kbps via `setParameters`.

---

## 2. Non-functional requirements (the 7 Đ questions)

See [7D.md](7D.md) for the framework. The answers that shaped the design:

| Đ | Requirement | Consequence |
|---|---|---|
| Measure | Upload 423+ Mbps, viewer download ~64 Mbps. "Done" = receiving ≥ 55 fps at 60, `qualityLimitationReason` mostly `none`, loss < 1 %, jitter < 30 ms | Bitrate cap ≤ 65 % of the narrowest link; stats panel |
| Measure | Under a weak network: keep sharpness, drop fps (text); keep fps, drop sharpness (games) | `contentHint` + `degradationPreference`, Game/Text mode |
| Read/Write | 1 writer, 1 (later 2–3) readers. Room state: rare writes, a read per relayed message | P2P; in-memory rooms |
| Read/Write | Nothing needs to survive a shutdown except optional session logs | No database |
| Wait | Glass-to-glass latency < 500 ms (Discord is ~300–500 ms). Link to first frame < 3 s (< 5 s via TURN) | WebRTC, trickle ICE |
| Wait | Only media and signaling are synchronous | No message queue |
| Duplicate | Opening a second tab replaces the first. Pressing Share twice still gives 1 room and 1 peer connection per viewer. Messages may arrive late or twice | `viewerId`, idempotent `create-room`, `gen` numbers |
| Failure | Server dies → video must keep playing. Network drop → recover without reload | Server off the media path; reconnect + ICE restart |
| Failure | P2P blocked by NAT (mobile networks) | Optional TURN |
| Failure | Sharing something sensitive by mistake | Preview before going live |
| Crowd | Up to ~10 viewers within a year | P2P up to ~3, SFU beyond (encoder cost) |
| Correctness | "Max N viewers" must hold even if two people join in the same millisecond | Atomic check-and-add |
| Correctness | Lost video frames are fine, stats may lag a second | UDP, 1 s polling |
| Simplicity | A few friends, home PC | No DB, no Keycloak, no VPS, script instead of Docker |

---

## 3. Back-of-envelope

| Item | Calculation | Result |
|---|---|---|
| Pixel rate | 2560×1440×60 / 1920×1080×60 / 1920×1080×30 | 221M / 124M / 62M pixels/s |
| Estimated bitrate | ≈ 0.05–0.09 bit/pixel (screen/game content) | 1440p60 **12–20** · 1080p60 8–12 · 1080p30 4–6 Mbps |
| Audio | Opus stereo | ~0.128 Mbps (negligible) |
| Narrowest link | min(sharer upload 423, viewer download ~64) | **~64 Mbps** (viewer side) |
| Video budget | 64 × 65 % | **~40 Mbps** → bitrate presets capped at 25 Mbps |
| Sharer upload used | 20 / 423 | ~5 %: upload is **not** the bottleneck |
| Signaling | a few dozen messages × a few KB per session | < 100 KB/session, QPS ≈ 0 |
| Room memory | ~1 KB × a few rooms | negligible |

**Conclusion:** the expected bottlenecks are the **viewer's download** and the **encoder**, not the server and not the sharer's upload. Measurements later confirmed the encoder part (VP8 on CPU → `qualityLimitationReason = cpu`).

---

## 4. Architecture

```mermaid
flowchart LR
    subgraph HOME["🏠 Sharer's PC (Windows)"]
        direction TB
        S["Chrome: Share page (Angular)<br/>getDisplayMedia · preview<br/>RTCPeerConnection per viewer · stats panel"]
        B["Spring Boot 127.0.0.1:47080<br/>• serves Angular (static)<br/>• WebSocket /ws (signaling)<br/>• RoomRegistry (in-memory)<br/>• TURN credentials · password"]
        T["cloudflared<br/>(Cloudflare Tunnel)"]
        T -- "HTTP / WS" --> B
    end

    CF["☁️ Cloudflare<br/>https://….trycloudflare.com"]
    STUN["Public STUN"]
    TURN["Cloudflare TURN<br/>(optional, only if P2P fails)"]

    subgraph FRIEND["🏠 Viewer"]
        V["Chrome: View page (Angular)<br/>LivePlayer · room state"]
    end

    T <-. "outbound tunnel" .-> CF
    S -- "HTTPS + WSS (control plane)" --> CF
    V -- "HTTPS + WSS (control plane)" --> CF
    S -. "what is my public IP?" .-> STUN
    V -. "what is my public IP?" .-> STUN
    S == "🎬 MEDIA PLANE: video + audio<br/>DTLS-SRTP over UDP, direct P2P" ==> V
    S -.-> TURN
    TURN -.-> V
```

**How to read it:**
- **Thick arrow `==>`**: heavy data (video). Goes directly P2P, **not** through Spring Boot and **not** through Cloudflare.
- **Normal arrows**: control plane. Small, used to set up and maintain connections.
- **Dashed arrows**: helpers. STUN is a "mirror" that tells each side its public IP:port. TURN relays media only when P2P is impossible.
- The sharer opens the Share page **through the tunnel URL** so that the invite link is a public URL.

### Connection flow

```mermaid
sequenceDiagram
    autonumber
    participant S as Sharer (Chrome)
    participant B as Spring Boot (signaling)
    participant V as Viewer (Chrome)

    S->>B: create-room {password}
    B-->>S: room-created {code, ownerToken, iceServers}
    Note over S: Send /view/{code} to a friend
    V->>B: join-room {code, viewerId, connected: false}
    B-->>V: joined {state: WAITING, iceServers}
    B-->>S: viewer-joined {viewerId}
    Note over S: getDisplayMedia → preview → Start
    S->>B: stream-started
    B->>V: stream-started
    S->>B: offer {to: viewerId, data: {sdp, gen}}
    B->>V: offer {from: sharer, data}
    V->>B: answer {data: {sdp, gen}}
    B->>S: answer {from: viewerId, data}
    par Trickle ICE (both directions)
        S->>B: ice-candidate
        B->>V: ice-candidate
    and
        V->>B: ice-candidate
        B->>S: ice-candidate
    end
    S==>>V: 🎬 Video + audio (SRTP/UDP, P2P, not through B)
    Note over B: From here on B can die and the video keeps playing
    S->>B: stream-stopped
    B->>V: stream-stopped → back to WAITING
```

**Rule:** the **sharer always creates the offer** (it owns the tracks). A viewer joining while LIVE gets an offer immediately; a viewer joining while WAITING gets one when the sharer presses Start.

### Recovery (stage 6)

| Situation | What happens |
|---|---|
| Viewer's WebSocket drops, video still flowing | WebSocket reconnects (exponential backoff + full jitter, max 10 tries) and re-joins with `connected: true` → the sharer keeps the existing peer connection |
| P2P path degrades (`disconnected` > 5 s or `failed`) | Sharer performs an **ICE restart** on the same connection (max 2), the viewer answers on the same peer |
| Still broken after 15 s | Viewer drops the peer, reconnects the WebSocket and re-joins with `connected: false` → the sharer creates a new peer connection (new `gen`). Max 3 times, then a "Retry" button |
| Sharer's WebSocket drops or the Share page is reloaded | The server keeps the room for `room-grace` (60 s). The sharer comes back with `resume-room` + `ownerToken`; same room, same link |
| Server restarts (all rooms lost) | Video keeps playing. The sharer re-creates the room **with the same code** (needs the password); viewers retrying `join-room` get back in |

---

## 5. Protocol

**HTTP:** only static Angular files (`/`, `/share`, `/view`, `/view/{code}` → `index.html`). `index.html` is `no-cache`; hashed `*.js`/`*.css` are cached for a year. No REST API.

**WebSocket `/ws`:** every message is JSON `{ "type": "...", ... }`, at most **64 KB** (larger → close 1009). The `Origin` header must match `signaling.allowed-origins` (otherwise 403).

| type | Direction | Payload | Notes |
|---|---|---|---|
| `ping` / `pong` | C → B / B → C | – | Keepalive every 25 s (Cloudflare closes idle WebSockets after ~100 s); also used as a heartbeat |
| `create-room` | S → B | `password`? | Sending twice returns the same room (idempotent) |
| `resume-room` | S → B | `code`, `ownerToken`, `password`? | Reclaim a room after a disconnect; re-create with the same code if the server lost it |
| `room-created` | B → S | `code`, `ownerToken`, `resumed`, `iceServers` | Code and token: 22 chars base64url, 128 bits each |
| `join-room` | V → B | `code`, `viewerId`, `connected`, `mobile`, `password`? | `viewerId` lives in localStorage. Password = the shared `share-password`, checked before taking a slot |
| `kick-viewer` | S → B | `viewerId` | Sharer only. The viewer's connection is closed with 4004 |
| `joined` | B → V | `state` (WAITING/LIVE), `iceServers` | |
| `viewer-joined` | B → S | `viewerId`, `connected`, `mobile` | Also sent for every current viewer after `resume-room` |
| `viewer-left` | B → S | `viewerId` | |
| `offer` / `answer` / `ice-candidate` | S → B: `to`, `data` · V → B: `data` | Delivered as `from`, `data` | The server never reads `data`. `data.gen` = peer connection generation; `data.iceRestart` on restart offers. Viewers can only talk to the sharer |
| `stream-started` / `stream-stopped` | S → B → V | – | Sharer only |
| `room-closed` | B → V | – | The sharer did not come back within the grace period |
| `error` | B → * | `code`, `message` | `ROOM_NOT_FOUND`, `ROOM_FULL`, `BAD_JSON`, `BAD_MESSAGE`, `UNKNOWN_TYPE`, `BAD_ROLE`, `NOT_IN_ROOM`, `NO_TARGET`, `TOO_LARGE`, `AUTH_REQUIRED`, `AUTH_FAILED`, `AUTH_LOCKED`, `RESUME_DENIED` |

**Close codes:** `4001 replaced` = this tab was replaced by a newer tab with the same `viewerId` (the old tab stops its video). `4003 too many attempts` = 3 wrong passwords on one connection. `4004 kicked` = the sharer removed this viewer (no auto-reconnect). `4005 idle timeout` = no message (not even a ping) for 70 s, the server freed the slot (the client reconnects normally).

**Server rules:**
- Room full (`maxViewers`) → `ROOM_FULL`. Same `viewerId` joining again → the **old session is closed** ("newest wins").
- One password, two gates: creating a room (sharer) and joining (viewer) both use `share-password`. Wrong password 10 times within a minute **from the same IP** (taken from Cloudflare's `CF-Connecting-IP`, trusted because the server only listens on 127.0.0.1) → that IP is locked for 5 minutes, even for the right password. Other IPs are unaffected, so a guessing bot cannot lock your friend out.
- Every 20 s the server closes connections that sent nothing for 70 s (clients ping every 25 s), so a dead phone connection cannot hold the only viewer slot. `ROOM_FULL` rejections are logged with a masked IP.
- `iceServers` (STUN + short-lived TURN credentials) are only handed to someone who created or joined a valid room.

---

## 6. Decisions & trade-offs

| # | Chosen | Rejected | Why |
|---|---|---|---|
| D1 | **WebRTC** | HLS / RTMP | Latency must be < 500 ms; HLS is 2–10 s behind |
| D2 | **P2P** | SFU (LiveKit) | 1–3 viewers, plenty of upload. An SFU needs a VPS, money and complexity |
| D3 | **In-memory rooms** behind a `RoomRegistry` interface | DB / Redis | Room state is tied to live WebSockets that die on restart anyway. Multi-instance would need message routing (Redis pub/sub), not storage |
| D4 | **Random 128-bit room code** + sharer password | Keycloak / accounts | A few friends. Keycloak is a whole server with its own DB |
| D5 | **Home server + Cloudflare Quick Tunnel** | VPS | Signaling costs almost nothing and video bypasses the server. Free, HTTPS included, no router ports opened |
| D6 | **Plain WebSocket** (`WebSocketHandler`) | STOMP / Socket.IO / SSE | Needs both directions; STOMP adds broker semantics we do not need; plain WebSocket teaches the lifecycle |
| D7 | **Angular served by Spring Boot** | Two servers | Same origin: no CORS, one process, one tunnel |
| D8 | **Sharer always offers** | Viewer offers | The sharer owns the tracks; one fixed rule avoids "glare" (both sides offering at once) |
| D9 | **TURN via Cloudflare, off by default** | coturn at home / always on | No router port forwarding, works behind carrier NAT; billed per GB so it is only enabled when a key is configured |
| D10 | **Script + Windows Job Object** | Docker Compose | Two processes on one Windows PC. The Job Object guarantees the tunnel dies with the window |

---

## 7. Failure modes

| Failure | Effect | Handling |
|---|---|---|
| Spring Boot dies while watching | Video **keeps playing** | WebSockets reconnect; the room is re-created with the same code (verified) |
| Cloudflare drops an idle WebSocket (~100 s) | Would look like the viewer left | 25 s ping/pong keepalive |
| Connection silently dead after a network switch | Browser still thinks it is connected | Heartbeat: no pong for ~55 s → reconnect |
| Viewer's network drops for a few seconds | Video freezes | Overlay on the player, ICE restart, then full rejoin; no reload needed (verified) |
| Share tab closed / PC sleeps / game crashes | Track ends | Sharer sends `stream-stopped`, viewers go back to WAITING |
| Sharer reloads the Share page | Stream lost (needs a new screen pick) | Same room and link via `resume-room`; viewers wait |
| Discord voices echo back to the viewer | Friend hears themselves ~0.5 s late | Audio source shown on the Share page + warning for system audio; one-click "stop sending audio" |
| Viewer opens a second tab | Two sessions with the same `viewerId` | Newest wins; old tab closes its video |
| Late answer/candidate from an old connection | Could corrupt the new connection | Ignored thanks to `gen` |
| P2P blocked by NAT (4G/5G) | No picture | Clear error message; optional TURN |
| Junk / oversized / malformed messages | Could crash the handler | Validation, 64 KB limit, `error` replies |
| Guessing a room code | Watching uninvited | 128-bit codes; room full → refused |
| A stale or dead connection holds the viewer slot | Your friend gets "room full" | Idle connections closed after 70 s; sharer can **Kick**; rejections logged |
| A stranger with the link joins | Watching uninvited | Shared password for viewers; Kick button |
| Phone viewer's tab gets killed by Android (1440p VP8 decoded on CPU, screen off, switching to the Discord app) | "The tab closed itself", must reopen the link | Screen wake lock while watching; Picture-in-Picture button; viewer reports `mobile` and the Share page offers one-click 1080p + H264 (hardware decoding on almost every phone) |
| Guessing the password | Using your server and TURN, or watching | Backend check, constant-time compare, 3 tries per connection, 10/min lock **per IP** |
| Window closed with X / script killed | Tunnel could stay open to the internet | Windows Job Object kills Spring Boot and cloudflared |
| Browser caches an old `index.html` | Users see an old UI | `index.html` is `no-cache`; hashed assets are immutable |
| Network or CPU too slow | Lower quality | Congestion control + `degradationPreference` per Game/Text mode; stats panel shows the reason |
