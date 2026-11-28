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
