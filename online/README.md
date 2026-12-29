# Apex Chess Online Multiplayer Server

Cloudflare Workers + SQLite-backed Durable Objects backend (`GameRoom`) and static asset host for **Apex Chess — Play Online with a Friend**.

One Worker deployment serves:
- **Authoritative Chess API & WebSockets** (`/api/*`, `/.well-known/assetlinks.json`) with per-room SQLite Durable Objects, WebSocket Hibernation, `chess.js` rule enforcement, server-authoritative clocks, and Durable Object alarms (clock flagouts, 60s disconnect abandonment, and room TTL cleanup).
- **Mobile-First Web Guest Board** (`dist/web` via Cloudflare Workers Static Assets SPA) so iOS/desktop friends can join `/r/<CODE>` in any browser with zero sign-up.

## Live Deployment

- **Production Worker & Web Guest UI:** `https://apex-chess-online.apexchess.workers.dev`
  - Health check: `https://apex-chess-online.apexchess.workers.dev/api/health`
  - Room invite links: `https://apex-chess-online.apexchess.workers.dev/r/<CODE>`
  - Digital Asset Links: `https://apex-chess-online.apexchess.workers.dev/.well-known/assetlinks.json`

## Quick Start (Local Development)

### 1. Install Dependencies
```bash
cd online
npm install
npm --prefix web install
```

### 2. Build the Web Guest App
```bash
npm run build:web
```

### 3. Run Locally with Wrangler (`http://127.0.0.1:8787`)
```bash
npm run dev
```

Verify health:
```bash
curl http://127.0.0.1:8787/api/health
# {"ok":true,"version":1}
```

### 4. Local USB Testing with Apex Chess Android (Galaxy S26 Ultra / ADB)
Forward port `8787` from the phone to your Mac over USB:
```bash
adb reverse tcp:8787 tcp:8787
```
Then in the Apex Chess Android app:
1. Open **Settings → Online Play → Server URL**.
2. Set it to `http://127.0.0.1:8787`.
3. Create a friend room on Android and open the share link (`http://127.0.0.1:8787/r/<CODE>`) in your Mac browser to play cross-platform locally.

For LAN Wi-Fi testing without USB, bind all interfaces:
```bash
npx wrangler dev --ip 0.0.0.0 --port 8787
```
and point the Android app's Server URL to `http://<your-mac-lan-ip>:8787`.

## Testing & Typechecking

```bash
npm run typecheck
npm test
npm run build
```

## Deploy to Cloudflare Workers

1. Authenticate with Cloudflare:
   ```bash
   npx wrangler login
   ```
2. (Optional) Configure Android App Links SHA-256 certificate fingerprints for `com.macna.apexchess` in `wrangler.jsonc` (`vars.ANDROID_SHA256_CERT_FINGERPRINTS`) or as a Worker variable (comma-separated).
3. Build the Web Guest UI and deploy:
   ```bash
   npm run deploy
   ```

## REST & WebSocket Endpoints (Protocol v1)

| Endpoint | Description |
|---|---|
| `GET /api/health` | Health check (`{ ok: true, version: 1 }`) |
| `POST /api/rooms` | Create a new friend room (`201`) |
| `GET /api/rooms/:code` | Room preview for join screen (`200` / `404`) |
| `POST /api/rooms/:code/join` | Claim the open seat (`200` / `404` / `409` / `410`) |
| `GET /api/rooms/:code/ws?token=<playerToken>` | Live WebSocket connection (`101` / `401` / `404`) |
| `GET /.well-known/assetlinks.json` | Android Digital Asset Links for `com.macna.apexchess` |
