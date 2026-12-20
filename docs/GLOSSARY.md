# Glossary

> 🇬🇧 **English** · 🇻🇳 [Tiếng Việt](vi/GLOSSARY.md)

Each entry: short meaning · where it shows up in this project · stage.

## Networking

| Term | Meaning | In this project | Stage |
|---|---|---|---|
| **Bandwidth** | How wide the pipe is (bits/second) | Upload 423 Mbps, viewer download ~64 Mbps | 0 |
| **Mbps vs MB/s** | Megabits vs megabytes per second. 1 MB/s = 8 Mbps. Speed tests use Mbps, download managers use MB/s | The viewer's "8 MB" | 0 |
| **Latency** | Time for a packet to cross the path (ms) | 34 ms to Singapore | 0 |
| **RTT** | Round-trip time: there and back | `currentRoundTripTime` in `getStats()` | 4 |
| **Jitter** | How much latency varies between packets | 10.9 ms. The receiver needs a jitter buffer, which adds delay | 0, 4 |
| **Bufferbloat** | Pushing close to 100 % of bandwidth fills router queues and latency explodes | Why bitrate stays ≤ 65 % of the link | 0, 4 |
| **Packet loss** | Share of packets lost | Losing a few frames is fine | 4 |
| **UDP vs TCP** | TCP guarantees complete, ordered delivery by resending (and waiting). UDP sends and moves on | Video uses UDP: late data is dropped, not waited for | 3 |
| **NAT** | A home router shares one public IP among many devices, so outsiders cannot reach a device directly | Why P2P is hard | 3 |
| **CGNAT / symmetric NAT** | Carrier-grade, multi-layer NAT (common on 4G/5G). STUN usually cannot get through | A viewer on 5G needed TURN | 3 |
| **Tunnel** | The home PC opens an **outbound** connection to Cloudflare, which forwards requests in. No router ports opened | Cloudflare Tunnel | 3 |
| **Heartbeat** | Periodic ping/pong to detect a connection that died silently | 25 s ping; no pong for ~55 s → reconnect | 3, 6 |

## WebRTC

| Term | Meaning | In this project | Stage |
|---|---|---|---|
| **Signaling** | Exchanging the information two peers need to find each other. WebRTC does **not** define how | Manual copy/paste in stage 1, WebSocket from stage 2 | 1, 2 |
| **Control plane / media plane** | The lightweight path that sets things up vs the heavy, continuous data path | Spring Boot = control plane, P2P video = media plane | 2 |
| **SDP** | Text describing "what I send, which codecs, which resolution" | Body of offers and answers | 1 |
| **Offer / answer** | Side A proposes (offer), side B accepts and replies (answer) | The sharer always offers (D8) | 1 |
| **ICE** | The algorithm that tries every possible path between two peers and picks the best | | 1, 3 |
| **ICE candidate** | One "address worth trying": `host` (LAN IP), `srflx` (public IP via STUN), `relay` (via TURN) | Shown as "Connection path" in the UI | 1, 3 |
| **Trickle ICE** | Send candidates as they are found instead of waiting for all of them → faster connection | `ice-candidate` messages | 2 |
| **ICE restart** | Re-run ICE on an existing connection (new ufrag/password) to find a new path without rebuilding everything | Sharer restarts ICE when a viewer's path degrades | 6 |
| **STUN** | A "mirror" server that tells you your public IP:port. Cheap and freely available | Google / Cloudflare STUN | 3 |
| **TURN** | A server that **relays** media when P2P fails. Costs the relay's bandwidth | Optional Cloudflare TURN, short-lived credentials | 3 |
| **Glare** | Both sides send an offer at the same time | Avoided by "the sharer always offers" | 2 |
| **DTLS-SRTP** | Encrypted RTP media. WebRTC always encrypts | Media plane | 3 |
| **`getDisplayMedia`** | API that asks permission to capture the screen. Needs HTTPS or localhost | Share page | 1 |
| **`getStats()`** | API returning connection statistics (fps, bitrate, loss…) | Stats panel | 4 |
| **`qualityLimitationReason`** | Why the encoder is lowering quality: `bandwidth`, `cpu`, `none`. `none` does not mean "good" | Diagnosing lag | 4 |
| **Congestion control** | WebRTC measures the network and raises/lowers the bitrate by itself | Why "adaptive quality" happens on the sender | 4 |

## Video

| Term | Meaning | In this project | Stage |
|---|---|---|---|
| **Codec** | How video is compressed: H.264, VP8, VP9, AV1 (newer = better compression but heavier / less hardware support) | Chosen with `setCodecPreferences` | 4 |
| **Hardware vs software encoding** | Compressing on the GPU's video engine (fast, light on CPU) vs on the CPU | VP8 ran on CPU (`libvpx`) → `qualityLimitationReason = cpu` | 4 |
| **Bitrate** | Bits per second of compressed video | 1440p60 ≈ 12–20 Mbps | 0, 4 |
| **QP / PSNR** | Quantization parameter (higher = more compression, blurrier) / signal-to-noise quality score | QP 67 → 21, PSNR 39.4 → 46.2 dB after raising the bitrate cap | 4 |
| **Glass-to-glass latency** | From a change on your screen to that change on the viewer's screen | Target < 500 ms | 4 |
| **SFU** | A server that receives one stream and forwards it to many viewers | Later (4–10 viewers), e.g. LiveKit | 7 |
| **Simulcast** | Sending several quality versions at once so an SFU can pick one per viewer | Later | 7 |
| **HLS** | Video split into small files served via CDN. Scales enormously, 2–10 s latency | Not used (D1) | 8 |

## Voice

| Term | Meaning | In this project | Stage |
|---|---|---|---|
| **`getUserMedia`** | API that asks permission to use the microphone (or camera). Takes constraints such as `deviceId`, `echoCancellation` | Mic in voice channels | V0 |
| **AEC / NS / AGC** | Acoustic echo cancellation (removes your speakers' sound from your mic) / noise suppression / automatic gain control | Chrome's built-in versions, switchable in settings (VD8) | V0 |
| **Opus** | The audio codec WebRTC uses: good from ~16 kbps voice up to 128+ kbps music | ~32 kbps mono for voice, 128 kbps stereo for screen-share audio | V0 |
| **Jitter buffer** | The receiver holds packets briefly to play them evenly despite jitter. Bigger = smoother but later | `jitterBufferDelay` in the latency budget | V0 |
| **Packet loss concealment** | The decoder invents plausible audio for lost packets | `concealedSamples` in `getStats()` | V0 |
| **Mouth-to-ear latency** | From speaking to the other person hearing it. < 150 ms good, > 400 ms people talk over each other | Target < 200 ms | V0 |
| **Mesh** | Every participant connects directly to every other one: n(n−1)/2 connections | Voice channels up to ~6 people (VD2) | V2 |
| **Perfect negotiation** | A WebRTC pattern where one side is "polite" and yields when both send offers (glare) | Not needed: the newcomer always offers (VD5) | V2 |
| **`replaceTrack`** | Swap the track a sender sends without renegotiating | Changing the microphone mid-call | V1 |
| **`setSinkId`** | Choose which output device an audio element or `AudioContext` plays to | Output device setting | V1 |
| **Mute vs deafen** | Mute: others cannot hear you. Deafen: you cannot hear others (and are muted too) | 🎙️ and 🎧 buttons | V1 |
| **Autoplay policy** | Browsers block sound until the user has interacted with the page | "Click to rejoin" after a reload | V1 |
| **`getSynchronizationSources`** | Per-receiver info including the current `audioLevel` of the incoming audio | Speaking indicator, computed locally (VD9) | V2 |
| **RNNoise** | A small neural-network noise suppressor, runs in the browser via WASM | Later, only if built-in NS is not enough | Later |
| **Transceiver** | A send+receive pair for one media line in a peer connection, with a `direction` (`sendrecv`, `recvonly`…) | V0 spike: both sides' mics on one transceiver, no renegotiation | V0 |
| **Voice Activity / noise gate** | Transmit only while the input level is above a threshold (the "input sensitivity") | Default input mode, like Discord (VD15) | V2 |
| **Hang time** | How long a gate stays open after the level drops, so word endings are not cut | ~300 ms for Voice Activity | V2 |
| **Push to Talk (PTT)** | Transmit only while a key is held, with a release delay. Browsers only see keys while the page has focus | Switch in settings (VD15); releases on `blur` | V2 |
| **Go Live / opt-in fan-out** | One member streams; others choose to watch. Each watcher is one more send (and, in P2P, one more encode) | Discord-style streams, capped at 3 watchers (VD17) | V4 |
| **AudioWorklet** | JavaScript that runs on the browser's audio rendering thread, block by block (128 samples), not on the page's main thread | Voice Activity gate: not slowed down when the tab is in the background | Perf |
| **Timer throttling** | Browsers slow `setTimeout`/`setInterval` in background tabs (about once per second, less after minutes) to save battery | Why the old 20 ms mic loop could cut first words | Perf |
| **Lazy loading (code splitting)** | Split the app into chunks downloaded only when a route needs them | Login / guest pages do not download the voice code | Perf |

## Backend / system design

| Term | Meaning | In this project | Stage |
|---|---|---|---|
| **WebSocket** | A persistent two-way connection. With HTTP the client asks and only then the server answers | Signaling at `/ws` | 2 |
| **Thread safety** | Many threads touching the same data without corrupting it | `ConcurrentHashMap`, one sender per session | 2 |
| **Atomic operation** | Check and modify in one step that nothing can interrupt | "Room full?" + add viewer | 2 |
| **Idempotency** | Doing it twice has the same effect as doing it once | Pressing Share twice still gives one room | 2 |
| **Race condition** | The result depends on timing between concurrent actions | Two joins in the same millisecond; grace expiry vs sharer returning | 2, 6 |
| **Generation number** | A counter attached to each attempt so stale messages can be recognised | `gen` on every peer connection | 6 |
| **Backoff + jitter** | Retrying with growing, randomised delays so clients do not retry in lockstep | WebSocket reconnect | 6 |
| **Thundering herd** | Many clients retrying at the same moment and overwhelming a server | Why reconnects use full jitter | 6 |
| **Grace period** | Keeping state around briefly after a disconnect in case the client comes back | Rooms kept 60 s for the sharer | 6 |
| **Timing attack** | Guessing a secret by measuring how long a comparison takes | Passwords compared with `MessageDigest.isEqual` | 5 |
| **Heuristic caching** | Browsers guess a cache lifetime when there is no `Cache-Control` | Old `index.html` cached for years → `no-cache` | 4 |
| **Job Object** | A Windows feature that kills a group of processes together | Closing the start window kills Spring Boot and cloudflared | 5 |
| **BCrypt** | A password hash that is slow on purpose (cost factor) and salted, so stolen hashes are expensive to guess | Account lines in `secrets.properties` (VD10) | V1a |
| **HMAC-signed token** | Data + a keyed signature: the server can verify it later without storing it | Stateless session token that survives restarts (VD13) | V1a |
| **Stateful vs stateless session** | The server remembers each session in a table, or the client carries a signed proof. Stateless survives restarts but is harder to revoke one by one | Chosen: stateless (VD13) | V1a |
| **HttpOnly cookie** | A cookie JavaScript cannot read, only the browser sends it | Session cookie: an XSS bug cannot steal it (VD14) | V1a |
| **CSRF / `SameSite`** | Another site making your browser send a request with your cookies / a cookie flag that stops that | `SameSite=Strict` on the session cookie | V1a |
| **Cross-site WebSocket hijacking** | CSRF for WebSockets: another site opens a WebSocket to our server and the browser attaches the cookie | Blocked by the Origin check on `/ws` | V1a |
| **Username enumeration** | Learning which usernames exist from different errors or response times | Same error + dummy BCrypt hash for unknown users | V1a |
| **Atomic rename** | Write a new file next to the old one, then rename it over the old one in one step, so a crash leaves either the old or the new file, never half of one | Display names in `data/profiles.json` (VD18) | V5 |
