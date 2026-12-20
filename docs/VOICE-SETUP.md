# Voice setup: create accounts and first run

> 🇬🇧 **English** · 🇻🇳 [Tiếng Việt](vi/VOICE-SETUP.md)

Voice uses **accounts listed in a config file** (VOICE.md VD10): there is no sign-up page. You create an account for yourself and for each friend, then send each friend their username and password privately.

---

## Step 0: run the right code

Voice only exists on the `feature/voice` branch in `E:\Programming\Projects\screen-share`. The **stable copy** (`screen-share-stable`) **has no voice yet**.

Both copies use port 47080, so they **cannot run at the same time**. Close the stable copy's `start.bat` window before running the dev copy.

Build the dev copy once (the password tool needs the jar):

```powershell
cd E:\Programming\Projects\screen-share
git switch feature/voice
.\start.bat -NoTunnel -NoBrowser
```

Wait for the green banner, then press **Ctrl+C**. `signaling\target\signaling-0.0.1-SNAPSHOT.jar` now exists.

---

## Step 1: create an account line

Run once for **each person** (you, friend 1, friend 2…):

```powershell
.\scripts\add-user.ps1
```

1. Enter a username: 2–20 characters of `a-z`, `0-9`, `_`, lowercase. Examples: `minh`, `an`, `binh_2`.
2. Enter the password **twice**. Nothing shows while you type; that is expected.
3. The script prints one line like:
   ```
   voice.users.an=$2a$10$Qx...53 characters...
   ```
   Copy the whole line.

**Why the real password is not stored:** the file only holds a **BCrypt hash**. Someone who reads the file still does not learn the password, and each guess costs ~100 ms of CPU, so trying millions of passwords is impractical (GLOSSARY: BCrypt).

---

## Step 2: fill in `signaling\secrets.properties`

Open `E:\Programming\Projects\screen-share\signaling\secrets.properties` (it is in `.gitignore`, never committed) and add:

```properties
# One line per person (pasted from step 1)
voice.users.minh=$2a$10$....
voice.users.an=$2a$10$....

# Key that signs the login cookie: random, at least 32 characters
voice.session-secret=<paste the string generated below>

# Who may remove others from voice (names must exist in voice.users)
voice.admins=minh
```

Generate `voice.session-secret` with a cryptographically secure generator:

```powershell
$b = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)
```

**Why a secret is needed:** the login cookie is `name|expiry` plus an HMAC signature made with this secret (VD13). Without the secret nobody can forge a cookie. If you leave it empty, the app makes a random one at every start, so **everyone is logged out on each restart**.

### Check the domain (required for voice)

Your file already has `signaling.public-url=https://<your domain>`. Also check that `signaling.allowed-origins` **contains that exact domain**:

```properties
signaling.allowed-origins=http://localhost:*,http://127.0.0.1:*,https://<your domain>
```

**Why:** the cookie belongs to one fixed domain. The server also only accepts logins and WebSockets from the origins in this list, so a foreign page cannot borrow your cookie (cross-site WebSocket hijacking). A missing domain makes login fail with **403**.

---

## Step 3: start and log in

```powershell
.\start.bat
```

- `logs\server.out.log` shows `Voice accounts: 2` (the number of `voice.users` lines you added).
- Open `https://<your domain>/app`. It redirects to `/login`; log in, then click the **General** channel.
- If the app does not start, read the error in the log. Usual causes: a badly formatted username, a hash pasted with missing characters, a secret shorter than 32 characters, or a name in `voice.admins` that is not in `voice.users`. The app **stops on purpose** so you see the error immediately, instead of running with a login that fails for no visible reason.

---

## Step 4: send it to your friends

Send each person **privately**: the link `https://<domain>/app`, their username and their password (a private message, not the group chat).

After logging in they can set a **display name** in ⚙ → Account. The username cannot be changed.

---

## Managing accounts later

| You want to | Do this |
|---|---|
| Add someone | Step 1 → paste one more line → restart the app |
| Change someone's password | Run `add-user.ps1` again with the same username → **replace** the old line → restart |
| Revoke someone | Delete their `voice.users.<name>` line → restart. Their cookie stops working because the server checks that the account still exists on every connection |
| Log **everyone** out (suspected leaked cookie) | Change `voice.session-secret` → restart |
| Remove someone from a call | Admin clicks their tile → **Remove from voice** (they can rejoin: a kick, not a ban) |

Friends **cannot change their own password**, because that page does not exist yet. It comes when accounts move into a database along with text chat (VOICE.md §12).

---

## Going further (system design)

- **Read-heavy, rarely written** (**Read/Write**): accounts are read on every login and every WebSocket, but written only when you edit the file by hand. A config file is enough; no database yet.
- **Stateless token** (VD13): the server keeps no session table, so a restart logs nobody out. The price: a single token cannot be revoked on its own; to block someone, delete the account or change the secret.
- **Simplicity**: for a few friends, "the admin edits a file" is far cheaper than building sign-up, password reset and email verification. When the number of people or the need for self-service grows (a real pain), that is when a database and an account page become worth it.
