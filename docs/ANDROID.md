# Android app: design

A thin native shell around the existing web app, for a friend watching and talking from a phone.
Vietnamese version: [vi/ANDROID.md](vi/ANDROID.md).

## Problem
1. Android cuts the microphone of a browser tab once the user switches to another app. The friend still hears us, but we stop hearing them. A PWA does not change this.
2. While the page holds the mic, sound may be routed to the earpiece, so the stream gets quiet in the popup (likely cause, not yet measured on the friend's phone).

## Approach
A Kotlin app with one `WebView` that opens `https://<your-domain>/app`. UI, login, signaling and WebRTC are the web app's. The server is unchanged: the page's Origin and cookie are the real domain's.

| # | Decision | Why |
|---|---|---|
| AD1 | Load the live site instead of bundling the web build | Web changes reach the phone without a new APK; no CORS or cookie changes |
| AD2 | Plain Kotlin, no Capacitor | We need a few native calls, not a plugin system |
| AD3 | Foreground service, types `microphone` and `mediaPlayback` | Lets an app keep recording after it leaves the screen |
| AD4 | Start the service while the app is visible, when the page asks for the mic | Android 14+ refuses to start a microphone service from the background |
| AD5 | The page reports call on/off through `addWebMessageListener`, limited to the server's origin | The service runs only during a call (battery); other origins cannot reach native code |
| AD6 | Server address is typed on first launch and stored on the phone | The repo and APK are public; the domain is not baked in |
| AD7 | Navigation outside the server's origin opens in the normal browser; mic is granted to that origin only | Other pages never run inside the app |
| AD8 | ~~Loudspeaker by default, headset when connected; a button toggles speaker/earpiece~~ | Superseded by AD19 ([audio routes](#audio-routes-for-headsets-ad19ad22)) |
| AD9 | Native Picture-in-Picture only while a video is fullscreen | WebView has no video PiP; shrinking the whole page would be unreadable |

## Failure modes
| Failure | Result |
|---|---|
| Phone maker kills background apps (Xiaomi, Oppo, Samsung...) | Call drops; exempt the app from battery optimisation |
| WebView renderer crashes | The app recreates the WebView and reloads; the user taps the channel again |
| App swiped away from Recents | Service stops, mic is released |
| Mic permission refused | Listen-only, as on the web |
| Server predates the call on/off message | Service starts with the mic request and stops when the app closes |

## Stages
- **A0 (spike)**: AD1–AD9 at minimum size. Pass = on the real phone, join voice, use Facebook for 5 minutes, and the other side still hears the friend.
- **A1**: lighter watching, phone microphone handling, live from the phone (below).
- If A0 fails on the real phone: native WebRTC client (much larger), decided separately.

## A0 results
Android 16, 5.2 minutes with another app open: mic not silenced, the other side's received packets went 387 → 16252. Without the service: silenced within 20 s and the connection dropped. The emulator mic delivers silence, so this shows the mic stays open and packets flow, not that speech is audible. 

Real phone (Android 16, 2026-12-23): the user reports that the app works well with their friend. Not reported separately: how long it stayed in the background, popup loudness, the speaker/earpiece button, headsets.

Keep a backup of `android/release.jks` and `android/keystore.properties` (gitignored): an update signed with another key cannot be installed over the app.

## Getting the APK: `/download`
Only logged-in users can download it (account menu, or the link on the login page).

| Decision | Why |
|---|---|
| The server reads the APK from a file outside the jar (`signaling.android-apk`, default `android/dist/screen-share-android.apk`) | A new APK is offered without rebuilding the server |
| `GET /api/android-app` and `GET /download/screen-share-android.apk` check the same session as `/api/me`, before looking at the file | Anonymous callers get 401 and cannot tell whether an APK exists. Hiding buttons is not protection |
| `Cache-Control: private, no-store`, no ETag | Cloudflare caches `.apk` by default; a logged-in download must never be served from the edge to a stranger |
| The page re-checks the session before starting the download | An expired session leads to login instead of saving a 401 body as an `.apk` |

Trade-off: without an ETag a browser cannot resume an interrupted download, so it starts over.

## A1: lighter watching, better mic, live from the phone

### Lighter watching (web + server)
| # | Decision | Why |
|---|---|---|
| AD10 | A watcher sends a **view request** `{maxShortSide, maxFps, paused, mobile}`; the streamer applies it to that watcher's sender only (`scaleResolutionDownBy`, `maxFramerate`, `maxBitrate`, `active`) | One phone must not lower quality for the others; no renegotiation. Short side, not height, so a portrait phone stream scales correctly |
| AD11 | Phone default "Auto": 1080p30, 720p30 on cellular. Choices: Auto / Data saver (720p30, about 1.5 Mbps) / Sharp (source) | 1440p60 is up to 15.5 Mbps, about 7 GB per hour |
| AD12 | Hidden page (not in PiP) for 3 s → `paused`: video stops being sent, audio and voice continue; visible → resume | Nobody is looking; saves data and battery |
| AD13 | With codec on Auto, a phone watcher gets H.264 first | Phones usually decode it in hardware |

`voice-stream-watch` may carry `view`; new `voice-stream-view {streamer, view}` changes it while watching. The server checks that the sender is watching that streamer, validates and clamps the values, and forwards only those fields: `voice-stream-watcher-joined {username, view}` and `voice-stream-watcher-view {username, view}`. It stores nothing: the watcher sends its view again after each new-generation offer. Old clients without `view` keep full quality.

### Microphone on phones (web)
| Case | Behaviour |
|---|---|
| Push to Talk on a touch screen | A large hold-to-talk button; releasing, cancelling or losing the pointer always closes the mic |
| The system takes the mic (track `mute`), e.g. a phone call | "Mic paused" badge, own state visible in the UI; continues when `unmute` arrives, re-acquires if it does not |
| Track `ended` while hidden | Re-acquire with backoff and again when the page becomes visible; never overlapping attempts |
| `AudioContext` suspended or interrupted | Resume on visible, on `statechange` and on touch; if the level meter is dead, the Voice Activity gate must not leave the mic silently closed |

### Live from the phone (native)
WebView has no `getDisplayMedia`, so capture, encoding and the video connections are native; the page keeps signaling, permissions and UI.

| # | Decision | Why |
|---|---|---|
| AD14 | `MediaProjection` → native libwebrtc → one sendonly connection per watcher | Hardware H.264, works while another app is on screen. Passing frames through the page would encode twice and depend on a hidden WebView |
| AD15 | Same signaling messages and `stream:<user>` name as a desktop stream; the page relays SDP/ICE to native | Watchers and server cannot tell the difference |
| AD16 | The system consent dialog every time, `mediaProjection` service type only while live, a Stop action in the notification | Android rule, and the user must always see that the screen is shared |
| AD17 | Default 720p30, optional 1080p30 / 1080p60; short side is the resolution | Upload and heat; up to 3 watchers means up to 3 encoders |
| AD18 | Video only at first. The voice call carries the mic as before | Device sound needs separate capture and must exclude our own app to avoid echo |

Bridge object `AndroidScreen` (WebMessageListener, exact server origin, main frame only). JSON strings; `id` = `<watcher>:<gen>`, chosen by the page; unknown ids are ignored.

| Page → native | Native → page |
|---|---|
| `hello` | `hello {v:1, video:true, audio:false}` |
| `capture-start {shortSide, fps, mode}` | `capture-started {width, height, fps}` or `capture-stopped {reason}` |
| `capture-quality {shortSide, fps, mode}` | `capture-size {width, height}` (rotation, resize) |
| `capture-stop` | `capture-stopped {reason: user, system, denied, error}` |
| `peer-open {id, iceServers, codec, limits}` | `peer-candidate {id, candidate}` |
| `peer-offer {id, iceRestart}` | `peer-offer {id, sdp}` |
| `peer-answer {id, sdp}` | `peer-state {id, connection, signaling}` |
| `peer-candidate {id, candidate}` | `peer-error {id, op}` |
| `peer-limits {id, limits}` | |
| `peer-stats {id}` | `peer-stats {id, width, height, fps, bytesSent, codec, encoder, rttMs, limitation}` |
| `peer-close {id}` | |

`limits` = `{maxBitrate, maxFps, scaleDownBy, active}`. `candidate` = `{candidate, sdpMid, sdpMLineIndex}`. Capture and all peers end when the page loads again, the call ends, the user stops sharing, or the app exits.

**Privacy:** everything on the screen is sent, including notifications and typed text. The dialog says so before starting.

Contract details fixed during the build:
- Messages are `{"type": ..., ...}` with flat fields; `limits` and `candidate` are nested. Only `hello` is answered outside a call. Out-of-range values drop the whole message.
- `capture-stop` gets no reply when nothing is captured. `capture-quality` is always answered with `capture-size`.
- `peer-error.op` is the message type; errors in open, offer or answer make the page rebuild that peer.
- Limits carry no mode: native takes "keep resolution" or "keep frame rate" from the capture mode.
- Turning the screen off stops sharing, so the lock screen is never sent.
- Pausing when hidden (AD12) also applies to desktop watchers whose window is minimised or fully covered.

## Audio routes for headsets (AD19–AD22)

A Classic Bluetooth headset cannot play high-quality sound (A2DP) and use its own mic (SCO: mono, low quality) at once. So the user chooses a route.

| # | Decision | Why |
|---|---|---|
| AD19 | Routes are output+mic combinations: `auto`, `headset-phone-mic`, `headset`, `speaker`, `earpiece`. Only the ones possible right now are enabled | Not every pair exists on Android |
| AD20 | `auto`: BLE Audio or wired/USB headset with mic → `headset`; Classic Bluetooth or headphones without mic → `headset-phone-mic`; nothing → `speaker`. The last-connected headset wins; unplugging goes back. The choice is stored on the phone and applies when its device is present. A headset connected while `speaker`/`earpiece` is chosen takes over until removed or a new choice | Good sound and no echo by default |
| AD21 | The route may force echo cancellation: **off** for `headset-phone-mic` on Bluetooth (WebView's platform AEC switches the phone to call mode and A2DP is lost); **on** for `headset` on Classic Bluetooth, for `earpiece`, and for `speaker` with a headset connected (only call-type playback goes there). The page says so | WebView owns the recorder and player, we can only steer it through constraints |
| AD22 | Bridge `AndroidAudio`; the app re-applies the route whenever the mic opens or closes, a device changes, and every second | WebView also sets the audio mode and communication device, in the same process |

| Case | Behaviour |
|---|---|
| SCO does not connect within 5 s, or the headset drops it | Falls back to `headset-phone-mic` (or `speaker`), `reason: sco-failed`; picking `headset` again or reconnecting retries |
| Phone call (mode IN_CALL / ringing) | Hands off; the route is applied again afterwards |
| Another app changes the mode or device | Re-applied; Android gives priority to the mode owner |
| Wired or USB headset **with** mic | `headset-phone-mic` is unavailable: Android picks the headset mic and the app does not own the recorder |
| Call ends | Communication device cleared, SCO stopped, mode and volume keys restored |
| Volume keys | Follow the stream that is playing (media or call) |
| Notification button | Headset ↔ speaker; speaker ↔ earpiece without a headset |
| Old APK or browser | No bridge, the page is unchanged |

Bridge `AndroidAudio` (same boundary as `AndroidScreen`): page → `{type:"get"}`, `{type:"route", id}`; native → `{type:"state", selected, active, routes:[{id, available, device?, why?}], sco:"off|connecting|on|failed", aec:"keep|on|off", mic:"default|speakerphone", reason?, diag}` on every change. With `mic:"speakerphone"` the page opens the mic with WebView's "Speakerphone" device so WebView does not start SCO by itself. The bridge ignores the device pickers of the browser. No new permission.

Read in Chromium's sources (main branch; the phone's WebView may differ): opening a mic selects a communication device on every Android version (default: wired, USB, Bluetooth, speaker); `MODE_IN_COMMUNICATION` and the voice-communication preset are used only when platform echo cancellation is requested; `echoCancellation:false` removes it; before Android 12, WebView starts SCO only with the `BLUETOOTH` permission, which the app does not request.

**Not verified** (the emulator has no Bluetooth, earpiece or headset): real A2DP/SCO switching and sound quality, the SCO state broadcast and the 5 s limit, AEC override on a phone with a hardware canceller, whether playback already open follows a route change without rejoining, BLE Audio, wired/USB, two headsets, phone calls, Android 8–11.

### Checklist on a real phone
Open the route button in the voice panel → Diagnostics → Copy.

1. Bluetooth headset, Automatic: sound is full quality, others hear you. Expect `active: headset-phone-mic`, `mode: 0`, `recording: device=MIC`, `sco: off`.
2. Pick "headset mic": quality drops, the headset mic is used. Expect `sco: on`, `mode: 3`, `communicationDevice: BT_SCO`.
3. Pick the phone-mic route again: quality returns (if not, leave and rejoin, and report it).
4. Turn the headset off, then on: speaker, then back to the headset.
5. Use another app for a minute: both sides still hear.
6. Receive a phone call, end it: the previous route returns.
