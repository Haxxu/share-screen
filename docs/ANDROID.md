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
| AD8 | Loudspeaker by default during a call, headset when one is connected; a notification button toggles speaker/earpiece | Addresses problem 2. The button is unverified: the emulator has no earpiece |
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
- **A1**: mute button in the notification, stop decoding video while hidden.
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
