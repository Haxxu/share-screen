# share-screen

> 🇬🇧 **English** · 🇻🇳 [Tiếng Việt](README.vi.md)

Self-hosted screen sharing at **1440p 60 fps** for a few friends, watched straight in the browser. It runs on your own PC and is only on while you use it.

It is also a **system design learning project**: every decision has a reason, a measurement and a "break it yourself" test behind it.

## Features

- **High quality**: pick resolution (1440p / 1080p / 720p) × frame rate (30 / 60 / 90), codec (H.264 / AV1 / VP9 / VP8) and Game or Text mode. **Change it live**, viewers are not disconnected.
- **System audio**, plus a custom player for desktop (keyboard shortcuts) and phones (double-tap for fullscreen, auto-rotate to landscape). **Volume up to 400 %** per viewer, so the stream can be balanced against a loud Discord call (Web Audio gain + compressor + limiter, no clipping).
- **Viewers just open a link**: nothing to install, no account. The UI is available in **Vietnamese and English** (switch in the top bar, remembered per browser).
- **Real-time stats panel** per viewer: resolution, fps, bitrate, RTT, packet loss, jitter, encoder, `qualityLimitationReason`.
- **One double-click** (`start.bat`) starts everything and opens a public link through Cloudflare Tunnel. **Closing the window shuts everything down.**
- **Self-healing**: network drops, server restarts and reloading the Share page never force viewers to reload.
- **Basic security**: one shared password for sharer and viewers (checked on the backend, wrong tries limited per IP so a bot cannot lock your friend out), a **Kick** button per viewer, dead connections freed after ~70 s, phone-friendly viewing (screen wake lock, Picture-in-Picture, one-click 1080p + H264 when a phone is watching), 128-bit room codes, server bound to `127.0.0.1`, no secrets in the code.

### Voice channels (branch `feature/voice`, see [docs/VOICE.md](docs/VOICE.md))

- **Discord-like voice for 2–5 friends** at `/app`: server rail, voice channels, round avatars that light up when someone speaks, mute / deafen / disconnect, per-person volume up to 400 %.
- **Voice Activity or Push to Talk** (switch in settings), input/output device, echo cancellation, noise suppression, auto gain, mic test.
- **Go Live**: stream your screen to the channel at up to 1440p60; others choose **Watch Stream** (up to 3 watchers per stream, several streamers at once).
- **Accounts** listed in `signaling/secrets.properties` (no sign-up page), signed HttpOnly cookie that survives server restarts. Needs a stable domain (`signaling.public-url`, named tunnel).
- Add a friend: build once, run `scripts\add-user.ps1`, paste the printed `voice.users.<name>=…` line into `signaling/secrets.properties`, set `voice.session-secret` (32+ random characters), and optionally `voice.admins=<you>` to be able to remove people from voice. Step by step: [docs/VOICE-SETUP.md](docs/VOICE-SETUP.md).

## Architecture in one sentence

Spring Boot only **introduces** the two browsers to each other over WebSocket (*control plane*). Video and audio travel **directly peer-to-peer** over UDP, encrypted with DTLS-SRTP (*media plane*), never through the server or Cloudflare. If the server dies, the video that is already playing keeps going.

```
 Share browser ──WebSocket──▶ Spring Boot ◀──WebSocket── View browser
       │                  (signaling, a few KB)                 ▲
       └═════════ video + audio P2P (UDP, ~15 Mbps) ═══════════┘
```

Full diagrams, protocol, decisions and trade-offs: [docs/DESIGN.md](docs/DESIGN.md).

## Requirements

| | Required | Notes |
|---|---|---|
| Windows 10/11 | ✅ | `start.bat` uses PowerShell and a Windows Job Object. The Java/Angular code itself runs anywhere |
| JDK 21+ | ✅ | e.g. Eclipse Temurin |
| Node.js 22 | For building | The script finds it through `fnm` if available |
| `cloudflared` | For friends watching over the internet | `scoop install cloudflared` or `winget install --id Cloudflare.cloudflared` |
| Chrome / Edge | ✅ | The sharer uses desktop Chrome. Viewers: desktop Chrome or Android |

## Quick start

1. **Set a password** (recommended): copy `signaling/secrets.properties.example` to `signaling/secrets.properties` and fill in `signaling.share-password=...`. That file is git-ignored.
2. **Double-click `start.bat`**. The first run builds everything (about a minute), then Chrome opens the Share page on a `https://….trycloudflare.com` link.
3. Enter the password → **Pick screen** → **Start** → **Copy link** → send it to your friends.
4. When you are done, **press Ctrl+C or close the window**: Spring Boot and the tunnel stop, and the link dies immediately.

For audio, share the **entire screen** (or a tab) and turn on "Share system audio".

`start.bat` / `scripts\start.ps1` options: `-Build` (rebuild even if nothing changed) · `-NoTunnel` (local only) · `-NoBrowser` (do not open Chrome) · `-PublicUrl https://share.example.com` (only with `-NoTunnel`: the tunnel runs elsewhere, e.g. a Cloudflare named tunnel service; the banner and Chrome use this address) · `-QuickTunnel` (ignore `signaling.public-url` and open a Quick Tunnel). Logs go to `logs/`.

**Fixed address (named tunnel):** put `signaling.public-url=https://share.<your-domain>` in `signaling/secrets.properties` (git-ignored, so your domain never reaches the repo) and add the same address to `signaling.allowed-origins`, otherwise the WebSocket gets 403. Then a plain double-click on `start.bat` is enough: no Quick Tunnel is opened, and the banner and Chrome use that address. Passing `-NoTunnel`, `-PublicUrl` or `-QuickTunnel` overrides it.

## Manual run / development

```powershell
cd web; npm ci; npm run build; cd ..
```

```powershell
cd signaling; .\mvnw.cmd -DskipTests clean package; cd ..
```

```powershell
java -jar signaling\target\signaling-0.0.1-SNAPSHOT.jar
```

Open `http://localhost:47080/share`. Run the jar **from the repository root** so Spring Boot can find `signaling/secrets.properties`.

- **UI work with hot reload:** run the jar as above, then `cd web; npm start` and open `http://localhost:4200/share` (`/ws` is proxied to 47080).
- **Backend tests:** `cd signaling; .\mvnw.cmd test`
- **Expose it manually:** `cloudflared tunnel --url http://127.0.0.1:47080`, then open the Share page **through the tunnel link** (if you open it on localhost, the invite link will be localhost too).

## Configuration

| Property | Default | Meaning |
|---|---|---|
| `signaling.share-password` | (empty) | **Shared** password: the sharer needs it to create a room, viewers need it to watch. Empty = anyone with the link gets in (the script warns you) |
| `signaling.max-viewers` | `1` | Max viewers per room (with P2P every viewer costs extra upload and one more encode) |
| `signaling.room-grace` | `60s` | How long a room is kept after the sharer disconnects |
| `signaling.turn.key-id` / `api-token` | (empty) | Cloudflare Realtime TURN, only needed when viewers on 4G/5G are blocked by NAT. **Paid** ($0.05/GB, only when video is actually relayed) |

Set them in `signaling/secrets.properties` or as environment variables (`SIGNALING_SHAREPASSWORD`, `SIGNALING_TURN_KEYID`, `SIGNALING_TURN_APITOKEN`).

## Known limitations

- **Viewers on 4G/5G** usually need TURN (mobile carrier NAT blocks P2P). Another home Wi-Fi usually does not.
- **Cloudflare Quick Tunnel** is meant for testing: a new link on every run and no uptime guarantee.
- **One viewer** by default. Many viewers need an SFU (see [ROADMAP](docs/ROADMAP.md), stages 7–8), not built yet.
- Viewers can see the sharer's **public IP address** (inherent to P2P). Only send the link to people you trust.
- Sharing the **entire screen** with audio sends all system audio, including **Discord voices** (your friend hears an echo). Share a **window** and pick that window's own audio in Chrome's dialog (Chrome 141+, if your platform supports it), or switch audio off on the Share page.
- The start script is Windows-only.

## Learning system design with this project

| File | Contents |
|---|---|
| [docs/7D.md](docs/7D.md) | **The "7 Đ + Simplicity" framework** (Measure, Read/Write, Wait, Duplicate, Failure, Crowd, Correctness, Simplicity) and how each question led to real decisions here |
| [docs/DESIGN.md](docs/DESIGN.md) | Requirements, back-of-envelope, diagrams, protocol, 8 decisions with trade-offs, failure modes |
| [docs/ROADMAP.md](docs/ROADMAP.md) | 7-stage roadmap: what to build · what to review · what to learn · how to break it |
| [docs/VOICE.md](docs/VOICE.md) | Next feature (proposed): Discord-style voice channels for 2–5 people, in the same app |
| [docs/GLOSSARY.md](docs/GLOSSARY.md) | Terms: SDP, ICE, STUN/TURN, NAT, SFU, jitter, backoff… |
| [docs/measurements.md](docs/measurements.md) | Real numbers: speed tests, `getStats()` before and after each optimisation (Vietnamese) |
| [docs/JOURNAL.md](docs/JOURNAL.md) | Learning journal (Vietnamese) |
| [CLAUDE.md](CLAUDE.md) | Instructions for the AI mentor (the project was built with Claude acting as a mentor, not a ghostwriter; Vietnamese) |

Vietnamese versions of the docs live in [docs/vi/](docs/vi/).

## Project layout

```
signaling/   Spring Boot 4 (Java 21): WebSocket signaling, in-memory rooms, TURN credentials, password
web/         Angular 22: Share page, View page, LivePlayer, getStats panel
scripts/     start.ps1: build + run + tunnel, everything dies with the window (Job Object)
docs/        Design and learning docs (English), docs/vi/ (Vietnamese)
start.bat    Double-click to run
```

## Notes

- This is an independent project, **not affiliated** with Discord, Cloudflare, Google or any other company mentioned. Product names are used for description only.
- You are responsible for **what you share** (e.g. copyrighted films or matches) and for following Cloudflare's terms when using the tunnel or TURN.

## License

[MIT](LICENSE): free to use, modify and redistribute, including commercially, as long as the copyright notice is kept.
