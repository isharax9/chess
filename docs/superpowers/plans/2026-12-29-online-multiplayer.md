# Apex Chess Online Friend Multiplayer Implementation Plan

> **For agentic workers:** Executed via `/swarm` parallel workers (disjoint file ownership) + dedicated verifier, followed by local S26 Ultra build/install testing per `AGENTS.md` (NO git commit/push before local on-device confirmation).

**Goal:** Deliver end-to-end online chess with friends via shareable room codes and links, powered by a Cloudflare Workers + Durable Objects authoritative server, a mobile-first Web Guest board (for iOS/desktop friends), and full native Android Apex Chess integration.

**Architecture:** Three disjoint, contract-locked deliverables sharing the v1 JSON REST + WebSocket protocol in [2026-12-29-online-multiplayer-design.md](file:///Volumes/data/Projects/chess/docs/superpowers/specs/2026-12-29-online-multiplayer-design.md): (1) Cloudflare Worker + SQLite Durable Object `GameRoom` (`online/`), (2) React/Vite mobile-first Web Guest app (`online/web/` → `online/dist/web`), and (3) Android OkHttp client, lobby, deep links, and `PlayMode.ONLINE` (`android/`).

**Tech Stack:** Cloudflare Workers, Durable Objects (SQLite + WebSocket Hibernation), `chess.js`, Vitest, React 19, TypeScript, Vite, Kotlin, Jetpack Compose, OkHttp 4.12 + MockWebServer, Kotlinx Serialization.

**Spec:** `/Volumes/data/Projects/chess/docs/superpowers/specs/2026-12-29-online-multiplayer-design.md`

## Global Constraints
- **Exact Wire Protocol Parity:** Every REST path, HTTP status, JSON field name, `TimeControlId`, `TerminationCode`, and WebSocket message `type` MUST match Section 5 of the spec verbatim across `online/worker`, `online/web`, and `android`.
- **Offline Compatibility:** All existing offline modes (`BOT`, `COACH`, `OTB`, Puzzles, Lessons, Analysis, Review) MUST remain 100% functional without network connectivity.
- **Fair Play in Online Mode:** Zero live hints, eval bar, coach feedback, or takebacks while `PlayMode.ONLINE` is active.
- **No Premature Git Commits/Pushes:** Per `AGENTS.md`, do NOT run `git commit`, `git tag`, or `git push` — local verification on Android hardware comes first.
- **Room Code Normalization:** Alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, 6 chars, strip hyphens/spaces/URL prefixes (`https://.../r/CODE`, `apexchess://room/CODE`).

## Review Focus (5 Edge Cases Pinned by Tests)
1. **Flagged move race condition:** A player submits a legal move after their clock has already hit 0ms → server MUST reject the move and terminate with `TIMEOUT` for the opponent (tested in `online/worker`).
2. **Duplicate move submission on reconnect retry:** Client resends move with `clientMoveIndex < uciMoves.length` → server ignores duplicate without returning `ILLEGAL_MOVE` and replies with fresh `state` snapshot (tested in `online/worker`).
3. **Rematch color swap & token binding:** After accepting a rematch, White and Black seats swap while each player's existing `playerToken` stays valid and receives a fresh `welcome` with the new `assignedColor` (tested in `online/worker` & `android`).
4. **URL/hyphenated code paste on Join:** Pasting `https://apex-chess-online.workers.dev/r/k7m-4np` or `apexchess://room/k7m4np` normalizes cleanly to `K7M4NP` on both Web and Android (tested in `online/worker` & `android`).
5. **Android deep-link / process-restore & unrated history save:** Finished online game saves as `mode = "ONLINE"`, does NOT alter local bot Rapid/Blitz/Bullet Elo, and `ABORTED` games are NOT saved to Game History (tested in `android`).

---

### Task 1 (Worker: `server`): Cloudflare Worker + Durable Object GameRoom (`online/`)
**Files (Exclusive Ownership):**
- Create: `online/package.json`, `online/tsconfig.json`, `online/wrangler.jsonc`, `online/vitest.config.ts`, `online/README.md`
- Create: `online/shared/protocol.ts`, `online/shared/timeControls.ts`
- Create: `online/worker/roomCode.ts`, `online/worker/clock.ts`, `online/worker/gameRoom.ts`, `online/worker/index.ts`
- Test: `online/worker/__tests__/roomCode.test.ts`, `online/worker/__tests__/gameRoom.test.ts`

**Deliverable & Verification:**
- `cd /Volumes/data/Projects/chess/online && npm install && npm test && npm run typecheck` passes 100%, covering room creation, join errors (`404`/`409`/`410`), legal & illegal moves, promotion, checkmate/stalemate/threefold/fifty-move/insufficient-material, authoritative clocks + timeout on move + alarm timeout, idempotent retry (`clientMoveIndex`), draw offer/accept/decline/auto-clear on move, abort (<2 plies) vs reject (>=2 plies), resign, 60s disconnect grace + abandon alarm, rematch color swap, and `/.well-known/assetlinks.json`.

---

### Task 2 (Worker: `web`): Mobile-First Web Guest Chess Board (`online/web/`)
**Files (Exclusive Ownership):**
- Create: `online/web/package.json`, `online/web/tsconfig.json`, `online/web/vite.config.ts`, `online/web/index.html`
- Create: `online/web/src/protocol.ts`, `online/web/src/styles.css`, `online/web/src/sound.ts`, `online/web/src/pieces.tsx`, `online/web/src/ChessBoard.tsx`, `online/web/src/OnlineClient.ts`, `online/web/src/App.tsx`, `online/web/src/main.tsx`
- Create: `online/web/src/__tests__/protocol.test.ts`

**Deliverable & Verification:**
- `cd /Volumes/data/Projects/chess/online/web && npm install && npm test && npm run build` passes cleanly and emits static bundle to `online/dist/web/index.html` + assets.
- Uses `chess.js` for client-side legal move highlights & promotion detection, supports touch tap + drag-and-drop, mobile-first layout (zero awkward scroll on iOS Safari), reconnect via `sessionStorage`, "Open in Apex Chess" Android banner on `/r/:code`, live clocks, draw/resign/abort/rematch controls, sound toggle, and copy/share invite link.

---

### Task 3 (Worker: `android`): Native Android Online Play Integration (`android/`)
**Files (Exclusive Ownership):**
- Modify: `android/gradle/libs.versions.toml`, `android/app/build.gradle.kts`, `android/app/src/main/AndroidManifest.xml`
- Modify: `android/app/src/main/java/com/apexchess/app/core/chess/ChessModels.kt` (add `ABANDONED`, `ABORTED`)
- Create: `android/app/src/main/java/com/apexchess/app/core/online/OnlineProtocol.kt`
- Create: `android/app/src/main/java/com/apexchess/app/core/online/OnlineTimeControlMapper.kt`
- Create: `android/app/src/main/java/com/apexchess/app/core/online/OnlineSessionStore.kt`
- Create: `android/app/src/main/java/com/apexchess/app/core/online/OnlineGameClient.kt`
- Create: `android/app/src/main/java/com/apexchess/app/ui/screens/online/OnlineLobbyViewModel.kt`
- Create: `android/app/src/main/java/com/apexchess/app/ui/screens/online/PlayFriendScreen.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ApexChessApplication.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/data/preferences/SettingsRepository.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/screens/play/PlayViewModel.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/screens/play/PlayScreen.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/components/GameActionBar.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/components/GameBottomSheets.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/components/GameOverModal.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/screens/home/HomeScreen.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/screens/more/MoreScreen.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/screens/settings/SettingsScreen.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/MainActivity.kt`
- Modify: `android/docs/privacy-policy/index.html`
- Test: `android/app/src/test/java/com/apexchess/app/core/online/OnlineProtocolTest.kt`
- Test: `android/app/src/test/java/com/apexchess/app/core/online/OnlineGameClientTest.kt`

**Deliverable & Verification:**
- `cd /Volumes/data/Projects/chess/android && ./gradlew :app:testDebugUnitTest` passes 100% (existing + new online tests) and `:app:assembleDebug` compiles cleanly.

---

### Task 4 (Worker: `verifier`): Full-Stack Contract, Live E2E & On-Device Build Verification
**Checks:**
1. Protocol parity audit across `online/shared/protocol.ts`, `online/web/src/protocol.ts`, and `OnlineProtocol.kt`.
2. Run all unit test suites (`online` Vitest, `online/web` tests + Vite build, `android` `:app:testDebugUnitTest`).
3. Start local `wrangler dev --port 8787`, run a real end-to-end HTTP + WebSocket two-player script verifying room creation, web static serving at `/r/<code>`, join, moves, clock tick, draw offer/decline, resign, rematch color swap, and `/.well-known/assetlinks.json`.
4. Run `/Volumes/data/Projects/chess/scripts/install.sh` (checking connected Android device / S26 Ultra per `AGENTS.md`).
5. Report exact verification evidence and any findings back to `@coordinator` (never committing/pushing!).
