# Apex Chess — Play Online with a Friend (Design Spec)

**Date:** 2026-12-29
**Status:** Approved (Approach 1 — Cloudflare Workers + Durable Objects + Web Guest Board + Android Client)

## 1. Intent & Why

Apex Chess is currently 100% offline (Play vs Bot, Coach mode, Pass & Play, Puzzles, Lessons, Game Review). Because the player base is still growing, random global matchmaking would result in empty lobbies. Instead, players want to challenge a specific friend directly over the internet by sharing a short room code or invite link. Because there is no iOS app yet, invite links must work both inside the Android app and directly in any mobile/desktop web browser so iPhone and desktop friends can play immediately with zero installation and zero sign-up friction.

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Zero-account friend invites:** No sign-up, login, or OAuth. Android players use their local Apex Chess profile display name; Web guests enter a display name (defaulting to `"Guest"`).
- **Short room codes + shareable links:** 6-character unambiguous room code (e.g., `K7M-4NP`) and link (`https://<host>/r/K7M4NP`) with native Android share sheet and one-tap copy.
- **Cross-platform instant play:** Android App ↔ Android App and Android App ↔ Web Browser (iOS Safari, Android Chrome, Desktop).
- **Authoritative live chess server:** Server validates every move, enforces turns, runs authoritative clocks with server-side timeout alarms, handles 60-second disconnect grace periods, draw offers, aborts (before 2 plies), resignations, and rematches (auto-swapping colors).
- **Fair play:** Hints, Evaluation Bar, Coach commentary, and Takebacks are strictly disabled during live online games.
- **Full post-game integration:** Completed online games save automatically into Android's Room `games` table (`mode = "ONLINE"`) so players can immediately run on-device Stockfish Game Review and inspect them in Game History.
- **Privacy & Play Store compliance:** Update `android/docs/privacy-policy/index.html` to clearly describe optional Online Friend Play.

### Non-Goals (v1)
- Random matchmaking queues, global leaderboards, or user accounts/authentication.
- Rated online Elo affecting local bot ratings (friend games are unrated friendly matches).
- Text/voice chat or spectator mode.
- Push notifications when the app is closed.

### Anti-Goals
- Breaking offline functionality — every existing offline mode must continue working identically with airplane mode enabled.
- Polling loops or client-trusted clocks that drift or allow cheating.
- Requiring a paid hosting tier or external database/Redis service to run.

## 3. Approaches Considered

1. **Cloudflare Workers + Durable Objects + Embedded Static Web Board (Chosen):** One TypeScript deployment serves both the mobile-first web guest app (`dist/web` via Workers Static Assets) and per-room SQLite-backed Durable Objects with WebSocket Hibernation. Zero external DB/Redis glue, single-threaded room atomicity, server alarms for exact clock flags & disconnect timeouts, no 5-minute WebSocket cutoff, free tier friendly, and `wrangler dev` enables instant local testing with the Galaxy S26 Ultra.
2. **Vercel Next.js + Fluid Compute WebSockets + Upstash Redis:** Rejected due to 300s Hobby WebSocket lifetime forcing mid-match reconnects on Rapid games plus extra Redis pub/sub and atomic locking complexity.
3. **Standalone Node.js WebSocket Server (Render/Fly.io/Railway):** Rejected because free tiers sleep (30–50s cold starts) or require monthly hosting fees.

## 4. Architecture Overview

```mermaid
flowchart LR
    A[Apex Chess Android App\nKotlin / Compose / OkHttp WS] -- HTTPS REST + WSS --> W[Cloudflare Worker\n/api/* & /.well-known/*]
    B[Web Guest Client\niOS Safari / Chrome / Desktop] -- HTTPS REST + WSS --> W
    W -- Route by Room Code --> DO[GameRoom Durable Object\nSQLite + WebSocket Hibernation\nchess.js + Authoritative Clocks + Alarms]
    W -- Static Assets SPA --> B
```

### Repository Structure
- `online/` — Cloudflare Worker + Durable Object server (`wrangler.jsonc`, `package.json`, `worker/`, `shared/`)
- `online/web/` — Mobile-first React + TypeScript + Vite web guest chess board, built into `online/dist/web`
- `android/` — Native Android app integration (`core/online/`, `ui/screens/online/`, `PlayMode.ONLINE` in `PlayViewModel`/`PlayScreen`, deep links, settings, privacy policy)

## 5. Canonical Wire Protocol Specification (v1)

All three components (`online/worker`, `online/web`, `android`) MUST implement this exact contract verbatim.

### 5.1 Room Codes & Links
- **Alphabet:** `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (32 chars, excludes `0`, `O`, `1`, `I`)
- **Length:** 6 characters (e.g., `K7M4NP`), displayed formatted as `K7M-4NP`.
- **Normalization:** Trim, extract code from `/r/<code>` or `apexchess://room/<code>` if a URL is pasted, strip hyphens/spaces, uppercase, validate `^[A-HJ-NP-Z2-9]{6}$`.
- **Share URL:** `${origin}/r/${roomCode}`
- **Custom Scheme Deep Link:** `apexchess://room/${roomCode}`

### 5.2 Time Controls
| `timeControlId` | Label | `initialMs` | `incrementMs` |
|---|---|---|---|
| `UNLIMITED` | Unlimited | `0` | `0` |
| `BULLET_1_0` | 1 min | `60000` | `0` |
| `BULLET_2_1` | 2 \| 1 | `120000` | `1000` |
| `BLITZ_3_2` | 3 \| 2 | `180000` | `2000` |
| `BLITZ_5_0` | 5 min | `300000` | `0` |
| `RAPID_10_0` | 10 min | `600000` | `0` |
| `RAPID_15_10` | 15 \| 10 | `900000` | `10000` |

### 5.3 REST API
All JSON endpoints include CORS headers (`Access-Control-Allow-Origin: *`, `GET, POST, OPTIONS`, `Content-Type`) for dev & web convenience.

1. **`GET /api/health`**
   - `200`: `{ "ok": true, "version": 1 }`

2. **`POST /api/rooms`**
   - Request:
     ```json
     {
       "hostName": "Ishara",
       "timeControlId": "RAPID_10_0",
       "hostColorPreference": "WHITE" | "BLACK" | "RANDOM"
     }
     ```
   - `hostName` sanitized: trimmed, fallback `"Player"`, max 24 chars.
   - `201`:
     ```json
     {
       "roomCode": "K7M4NP",
       "playerToken": "<uuid>",
       "assignedColor": "WHITE" | "BLACK",
       "shareUrl": "https://<origin>/r/K7M4NP",
       "wsUrl": "wss://<origin>/api/rooms/K7M4NP/ws",
       "snapshot": { ...RoomSnapshot... }
     }
     ```

3. **`GET /api/rooms/:code`**
   - `200`:
     ```json
     {
       "roomCode": "K7M4NP",
       "status": "WAITING" | "PLAYING" | "FINISHED" | "ABORTED",
       "timeControlId": "RAPID_10_0",
       "hostName": "Ishara",
       "hostColor": "WHITE" | "BLACK",
       "guestColor": "BLACK" | "WHITE",
       "whiteName": "Ishara" | null,
       "blackName": null | "Alex",
       "canJoin": true
     }
     ```
   - `404`: `{ "error": "ROOM_NOT_FOUND", "message": "Room not found or expired." }`

4. **`POST /api/rooms/:code/join`**
   - Request: `{ "playerName": "Alex" }` (trimmed, fallback `"Guest"`, max 24 chars).
   - `200`:
     ```json
     {
       "roomCode": "K7M4NP",
       "playerToken": "<uuid>",
       "assignedColor": "BLACK" | "WHITE",
       "wsUrl": "wss://<origin>/api/rooms/K7M4NP/ws",
       "snapshot": { ...RoomSnapshot... }
     }
     ```
   - `404`: `{ "error": "ROOM_NOT_FOUND", "message": "Room not found or expired." }`
   - `409`: `{ "error": "ROOM_FULL", "message": "This game already has two players." }`
   - `410`: `{ "error": "ROOM_ENDED", "message": "This game has already ended." }`

5. **`GET /api/rooms/:code/ws?token=<playerToken>`**
   - Upgrades to WebSocket if token matches `whiteToken` or `blackToken`. Otherwise `401` / `404`.
   - On connect: marks seat connected, clears `disconnectDeadlineMs`, sends `{ "type": "welcome", "assignedColor": ..., "snapshot": ... }` to the connecting socket and `{ "type": "state", "snapshot": ... }` to the opponent socket.

6. **`GET /.well-known/assetlinks.json`**
   - Serves Android Digital Asset Links JSON for package `com.macna.apexchess`, reading comma-separated SHA-256 fingerprints from env var `ANDROID_SHA256_CERT_FINGERPRINTS` (returns empty list gracefully if unset).

### 5.4 Canonical `RoomSnapshot`
```json
{
  "roomCode": "K7M4NP",
  "status": "WAITING" | "PLAYING" | "FINISHED" | "ABORTED",
  "timeControlId": "RAPID_10_0",
  "initialMs": 600000,
  "incrementMs": 0,
  "fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
  "uciMoves": [],
  "turn": "WHITE" | "BLACK",
  "white": { "name": "Ishara", "connected": true, "disconnectDeadlineMs": null },
  "black": null,
  "whiteTimeMs": 600000,
  "blackTimeMs": 600000,
  "clockRunning": false,
  "clockUpdatedAtMs": 1735430000000,
  "serverNowMs": 1735430000000,
  "drawOfferBy": null,
  "rematchOfferBy": null,
  "outcome": null,
  "gameNumber": 1
}
```
- `outcome`: `null` or `{ "termination": TerminationCode, "winner": "WHITE" | "BLACK" | null }`
- `TerminationCode` values (matching Android `GameTermination` 1:1):
  - `CHECKMATE`
  - `STALEMATE`
  - `DRAW_FIFTY_MOVE`
  - `DRAW_THREEFOLD`
  - `DRAW_INSUFFICIENT_MATERIAL`
  - `DRAW_AGREED`
  - `RESIGNED`
  - `TIMEOUT`
  - `ABANDONED`
  - `ABORTED`

### 5.5 WebSocket Messages

**Client → Server:**
- `{ "type": "move", "uci": "e2e4", "clientMoveIndex": 0 }`
- `{ "type": "offer_draw" }`
- `{ "type": "respond_draw", "accept": true | false }`
- `{ "type": "resign" }`
- `{ "type": "abort" }`
- `{ "type": "offer_rematch" }`
- `{ "type": "respond_rematch", "accept": true | false }`
- `{ "type": "ping", "ts": 1735430000000 }`

**Server → Client:**
- `{ "type": "welcome", "assignedColor": "WHITE" | "BLACK", "snapshot": RoomSnapshot }`
- `{ "type": "state", "snapshot": RoomSnapshot }`
- `{ "type": "error", "code": "ILLEGAL_MOVE" | "NOT_YOUR_TURN" | "GAME_NOT_ACTIVE" | "INVALID_ACTION" | "UNAUTHORIZED", "message": "..." }`
- `{ "type": "pong", "ts": 1735430000000, "serverNowMs": 1735430000050 }`

### 5.6 Authoritative Rules & Edge Cases
- **Clock activation:** For timed games (`initialMs > 0`), `clockRunning` becomes `true` once `status == "PLAYING"` AND `uciMoves.length >= 1` (matches Apex Chess local clock behavior so Black doesn't lose time while loading before White plays move 1).
- **Increment:** When a move is accepted while `clockRunning == true`, deduct elapsed time (`now - clockUpdatedAtMs`) from mover's clock first; if `<= 0`, finish game with `TIMEOUT` (opponent wins) instead of applying the move! Otherwise add `incrementMs`, set `clockUpdatedAtMs = now`, and reschedule Durable Object alarm.
- **Duplicate/retry move idempotency:** If `clientMoveIndex < uciMoves.length`, ignore silently (send fresh `state` snapshot) so reconnect retries never fail erroneously.
- **Draw offer lifecycle:** Making a move automatically clears any pending `drawOfferBy`. A player cannot accept their own draw offer.
- **Abort rule:** Allowed when `status == "WAITING"` (cancels room → `ABORTED`) OR `status == "PLAYING" && uciMoves.length < 2` (ends with `ABORTED`, `winner: null`). Once 2 plies are played, players must Resign or Offer Draw.
- **Disconnect grace period:** If a connected player drops during `PLAYING`, set `disconnectDeadlineMs = now + 60_000` (60s) and schedule DO alarm. Reconnecting clears it. If expired while still disconnected, opponent wins by `ABANDONED`.
- **Rematch:** Allowed when `status == "FINISHED"` (and both seats exist). When the other player accepts `respond_rematch { accept: true }`, swap White & Black seats (preserving each player's `playerToken` & display name!), reset FEN/moves/clocks/outcome/offers, set `status = "PLAYING"`, `gameNumber += 1`, and send each connected socket a fresh `welcome` with their newly assigned color!
- **Room expiration:** `WAITING` rooms auto-expire after 30 minutes via DO alarm; `FINISHED` / `ABORTED` rooms purge after 2 hours.

## 6. Android Integration Details
- **Permissions:** Add `android.permission.INTERNET` and `android.permission.ACCESS_NETWORK_STATE`.
- **Dependencies:** `com.squareup.okhttp3:okhttp:4.12.0` + `com.squareup.okhttp3:mockwebserver:4.12.0` (`testImplementation`).
- **Server URL Configuration:**
  - `BuildConfig.ONLINE_SERVER_URL` defaults to `"https://apex-chess-online.workers.dev"` (configurable via Gradle property `-PONLINE_SERVER_URL=...`).
  - `AppSettings.onlineServerUrl` (default `""` → uses `BuildConfig.ONLINE_SERVER_URL`), editable in Settings → "Online Play" so local testing (`http://127.0.0.1:8787` via `adb reverse tcp:8787 tcp:8787` or LAN URL) works without rebuilding the APK!
- **PlayMode & GameTermination:**
  - Add `PlayMode.ONLINE("Play Online")`.
  - Add `GameTermination.ABANDONED` and `GameTermination.ABORTED` cleanly across all `when` expressions.
- **Fair Play Guardrails:** In `PlayMode.ONLINE`:
  - `showVerticalEvalBar` = `false` (Eval Bar toggle hidden in `GameOptionsBottomSheet`).
  - Hints & Takebacks disabled/hidden (`OnlineActionBar`: `Options | Draw | Back | Forward | Resign/Abort`).
  - Stepping back/forward lets players inspect previous plies without interfering with incoming live moves.
- **Game History & Review:**
  - Finished online games (`moves.isNotEmpty()`, excluding `ABORTED`) save to Room `games` with `mode = "ONLINE"`, `botId = null`, real player & opponent names, `whiteElo = 0` / `blackElo = 0` (unrated friendly), and trigger instant quick-review + full Stockfish Game Review!
  - Local bot Rapid/Blitz/Bullet Elo is NOT modified by online friend games; daily streak still updates.
- **Deep Links:**
  - `MainActivity` (`launchMode = "singleTop"`) handles `apexchess://room/{code}` and `https://*/r/{code}` on both `onCreate` and `onNewIntent`, routing directly to `online_lobby?code={code}`.
- **Active Game / Reconnect:**
  - `OnlineSessionStore` persists `{ roomCode, playerToken, serverUrl }` while an online game is active so returning from background or restarting the app during the 60s window seamlessly rejoins!

## 7. Web Guest Board Details
- Built with React 19 + TypeScript + Vite inside `online/web/`, output to `online/dist/web` so `wrangler dev` and `wrangler deploy` serve it directly alongside `/api/*`.
- Aesthetic matches Apex Chess: dark matte `#1E1C1A` / `#262421`, emerald accent `#81B64C`, classic emerald board squares (`#EEEED2` / `#769656`), last-move yellow highlight (`#F6F669` / `#BACA44`), crisp vector Staunton chess pieces.
- Mobile-first portrait layout (fits cleanly on iPhone Safari without vertical page scroll during play), responsive desktop layout.
- Features:
  - `/` Home screen: Create a Friend Game (Name, Time Control, Color) OR Enter 6-char Room Code to Join.
  - `/r/:code` Join & Play screen:
    - Shows room preview ("Ishara invited you · 10 min · You play Black") + display name input + big emerald "Join Game" button.
    - On Android browsers, shows an optional compact pill: "Have Apex Chess? Open in App" linking to `apexchess://room/<code>`.
    - Live board: tap-to-select & tap-to-move + drag-and-drop, legal move dots/rings, check king highlight, promotion picker modal, board flip, move history strip (with ply inspection), captured pieces & material advantage, live server-synced clocks, Offer/Accept/Decline Draw banner, Abort/Resign confirmation, Rematch handshake, disconnect countdown toast, Web Audio synthesized wood move/capture/check/end sounds (with mute toggle), Share/Copy invite link button!
    - Stores `{ roomCode, playerToken }` in `sessionStorage` so accidental Safari refresh immediately reconnects to the live seat!
