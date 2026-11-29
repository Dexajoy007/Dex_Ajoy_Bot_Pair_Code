# **DEX-AJ-BOT Session Generator**

[![Generate Pair Code](https://img.shields.io/badge/Generate%20Pair%20Code-Click%20Here-brightgreen?style=for-the-badge)](https://ajoy-bot-pair-100.onrender.com/)

---

### Quick Start

- **Note: Mega is NOT required** - sessions are sent to the user's WhatsApp as `creds.json`.
  If you ever use `mega.js`, set `MEGA_EMAIL` and `MEGA_PASSWORD` as environment variables. Never commit passwords.

- **1) Deploy to Render**  
  [![Render - Deploy](https://img.shields.io/badge/Render-Deploy%20Web%20Service-46E3B7?logo=render&logoColor=white)](https://render.com)

  Build command: `npm install` - Start command: `npm start` - Node 20 or newer.

- **Pair code:** always `DEXAJ007` (shown as `DEXA-J007`). Keep a health ping on `/health` so Render doesn't sleep.

---

### What's new in v1.1.0

- WhatsApp library is now **[DexBaileys](https://www.npmjs.com/package/dexbaileys)** (`dexbaileys`).
- The page now tells the user when the device is **linked** and the session file is sent.
- **QR refreshes by itself** (WhatsApp rotates the QR every few seconds) and there is a "Generate New QR" button when it expires.
- Tapping Generate twice for the same number no longer breaks the code.
- Faster: the WhatsApp version is fetched once and cached, not on every request.
- Server protects itself: max 15 live sessions at a time, temp sessions are always deleted.

### Routes

| Route | Use |
| --- | --- |
| `/` | the page |
| `/pair?number=919876543210` | start pairing, returns `{ id, code }` |
| `/pair/status?id=...` | `waiting` / `linking` / `done` / `failed` / `expired` |
| `/qr` | start QR login, returns `{ id, qr }` |
| `/qr/status?id=...` | newest QR + status |
| `/health` | uptime ping |
| `/stats` | live session count |

### Optional environment variables

`PORT` (default 8000), `MAX_ACTIVE` (default 15), `RATE_MAX` (default 8 requests per 10 min per visitor), `LOG_LEVEL` (default `fatal`).

### Test

`npm test` - runs the offline tests (no real WhatsApp number is used).
