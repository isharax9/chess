# Apex Chess v1.0.0 Signed Release & v1.1.0 Coaching Session + 120Hz Motion Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` or `superpowers:subagent-driven-development` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the signed `v1.0.0` GitHub Release (with automated signing secrets on both repos), then build and release `v1.1.0` featuring the full live Coaching Session workflow (offline TTS voice, 6-toggle Coach Settings, dual stacked Coach speech bubbles, live Suggestion & Threat arrows), the 3-stage Post-Game Review + Skills Earned + one-tap Analysis jump, and butter-smooth 120Hz board & navigation animations.

**Architecture:** Two clean sequential tracks: **Track A (`v1.0.0`)** provisions an out-of-repo PKCS12 signing keystore, uploads all 4 signing secrets via `gh secret set` to both `isharax9/chess` and `isharax9/apex-chess-android`, verifies locally signed APK/AAB + 16 KB alignment, and tags `v1.0.0`. **Track B (`v1.1.0`)** adds pure-Kotlin domain logic (`GameSkillsAnalyzer`, Coach dual-commentary & live threat/suggestion arrow synthesis), offline Android TTS (`CoachVoiceSpeaker`), spring-driven 120Hz Compose animations (`ChessBoardCanvas`, `HorizontalEvalBar`, `NavHost`), and the 3-stage `GameReviewScreen` → `AnalysisScreen` handoff without breaking any existing Bot, Puzzle, Lesson, or Retry Mistakes feature.

**Tech Stack:** Kotlin 2.1, Jetpack Compose (BOM `2025.02.00`), Material 3, Android `TextToSpeech` (offline), DataStore `1.1.4`, Room v2, Stockfish C++17 JNI (`16 KB` ELF aligned), GitHub Actions (`gh` CLI).

## Global Constraints

- Zero proprietary third-party assets or scraping; 100% clean-room original code & illustrations.
- Every user-facing string uses **Apex AI** (never raw "Stockfish" in consumer UI).
- Preserve 100% of existing features: 20 Bots, Continue Previous Game, 4 Apex AI Profiles + `(i)` dialogs, 126 Puzzles + Daily + My Mistakes, 12 Lessons, Interactive Ratings, 15 Awards, Retry Mistakes drills.
- Maintain 100% **16 KB (`0x4000`) ELF alignment** & 16 KB zip-alignment on all `arm64-v8a` `.so` libraries.
- Release keystore `.jks` MUST NEVER be committed to Git (stored strictly in `~/.apexchess/` and GitHub Secrets).
- Apply `verification-before-completion`: fresh command output before every completion claim.

## Review Focus

1. **Keystore secret safety**: Ensure `*.jks` / `*.keystore` are gitignored and never staged in either `isharax9/chess` or `isharax9/apex-chess-android`.
2. **Offline TTS lifecycle & fallback**: `CoachVoiceSpeaker` must shut down cleanly on disposal, interrupt stale utterances when moves happen fast, and never crash on devices without a TTS engine installed.
3. **Knight L-shaped arrow geometry on flipped boards**: Verify 90° bent knight arrows render cleanly in both White-bottom and Black-bottom orientations and animate smoothly from `0f → 1f`.
4. **Abort vs Resign threshold**: In Coach mode, before ply 2 (`moves.size < 2`), bottom bar shows **Abort** (exits cleanly without affecting ratings or saving an empty game); at ply `>= 2`, shows **Resign**.
5. **Analysis pre-load from Game Review**: Jumping from ply `k` of Game Review into Analysis must reconstruct exact `states`, `moves`, `sanMoves`, `currentPly = k`, and `opening`, and start MultiPV search on that exact position.

---

## Track A — `v1.0.0` First Signed Release & GitHub Secrets

### Task 1: Generate Release Keystore, Configure GitHub Secrets & Ship `v1.0.0`

**Files:**
- Modify: `/Volumes/data/Projects/chess/.gitignore` & `/Volumes/data/Projects/chess/android/.gitignore` (ensure `*.jks`, `*.keystore` are ignored)
- Create (outside Git): `~/.apexchess/apex-chess-release.jks`

**Interfaces:**
- Produces: GitHub Secrets `SIGNING_KEYSTORE_BASE64`, `SIGNING_STORE_PASSWORD`, `SIGNING_KEY_ALIAS`, `SIGNING_KEY_PASSWORD` on `isharax9/chess` and `isharax9/apex-chess-android`; Git tag `v1.0.0` + GitHub Release.

- [ ] **Step 1: Generate PKCS12 release keystore outside Git**
  - Run `keytool -genkeypair` into `~/.apexchess/apex-chess-release.jks` (`RSA 2048`, validity `10000` days, alias `apexchess`, strong random passphrase saved to `~/.apexchess/signing-credentials.txt` with `chmod 600`).
- [ ] **Step 2: Upload all 4 signing secrets to both GitHub repositories**
  - Use `gh secret set` for `SIGNING_KEYSTORE_BASE64`, `SIGNING_STORE_PASSWORD`, `SIGNING_KEY_ALIAS`, `SIGNING_KEY_PASSWORD` on `isharax9/chess` AND `isharax9/apex-chess-android`.
  - Verify with `gh secret list -R isharax9/chess` and `gh secret list -R isharax9/apex-chess-android`.
- [ ] **Step 3: Verify signed local Release APK & AAB + 16 KB alignment**
  - Run `./gradlew :app:testDebugUnitTest :app:assembleRelease :app:bundleRelease` with `SIGNING_*` env vars exported.
  - Verify `apksigner verify --print-certs` shows our `apexchess` release certificate (not Android Debug) AND `llvm-readelf -l` confirms `0x4000` on all 3 `arm64-v8a` `.so` files.
- [ ] **Step 4: Tag and publish `v1.0.0` Release**
  - Create annotated tag `v1.0.0` on `isharax9/chess` (`master`) and `isharax9/apex-chess-android` (`main`), push tags, and monitor `gh run watch` until the `Apex Chess Android Build & Release Pipeline` workflow succeeds and publishes the GitHub Release with attached `.apk` and `.aab`.

---

## Track B — `v1.1.0` Full Coaching Session, 3-Stage Game Review & Butter-Smooth 120Hz Motion

### Task 2: Butter-Smooth 120Hz Board Motion, L-Shaped Knight Arrows, Horizontal Eval Bar & Fluid Navigation

**Files:**
- Modify: `android/app/src/main/java/com/apexchess/app/ui/components/ChessBoardCanvas.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/components/EvalBar.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/MainActivity.kt`

**Interfaces:**
- Produces:
  - `HorizontalEvalBar(score: EngineScore, wdl: WdlScore?, flipped: Boolean, modifier: Modifier)` in `EvalBar.kt`
  - Enhanced `ChessBoardCanvas` with spring-damped piece glide (`165ms` cubic ease + subtle `1.0 → 1.13 → 1.0` capture/move arc scale), animated `0f → 1f` arrow growth, true **90° L-shaped bent arrows** whenever `|df| == 1 && |dr| == 2 || |df| == 2 && |dr| == 1`, and spring-pop square badges (`0f → 1.18f → 1f`).
  - Smooth `NavHost` `enterTransition` / `exitTransition` (`slideInHorizontally` + `fadeIn` 240ms FastOutSlowIn; crossfade 180ms for bottom tabs).

- [ ] **Step 1: Add `HorizontalEvalBar` in `EvalBar.kt`**
  - Smoothly animated horizontal progress bar (`animateFloatAsState` with `spring(dampingRatio = 0.82f, stiffness = 260f)`), tabular score (`+0.32`, `+11.5`, `M2`) inside the winning side with crisp contrast.
- [ ] **Step 2: Upgrade `ChessBoardCanvas.kt` with 120Hz motion & L-shaped knight arrows**
  - Add animated arrow progress (`Animatable(0f) → 1f`, `210ms FastOutSlowInEasing`), L-shaped orthogonal-elbow path for knight moves (`|df|+|dr| == 3 && df != 0 && dr != 0`), spring-pop `badgeScale` (`Animatable(0f) → 1f` with `Spring.DampingRatioMediumBouncy`), and subtle move-lift arc on gliding pieces.
- [ ] **Step 3: Add fluid transitions to `NavHost` in `MainActivity.kt`**
  - Configure smooth `fadeIn` + subtle horizontal slide transitions so switching screens feels silky at 120Hz.
- [ ] **Step 4: Compile & run unit tests**
  - Run `./gradlew :app:testDebugUnitTest :app:compileDebugKotlin` → Expected: PASS, 0 warnings.

---

### Task 3: Offline Voice Coaching (Android TTS) & 6-Toggle Live Coach Settings

**Files:**
- Create: `android/app/src/main/java/com/apexchess/app/ui/audio/CoachVoiceSpeaker.kt`
- Create: `android/app/src/main/java/com/apexchess/app/ui/components/CoachSettingsBottomSheet.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/data/preferences/SettingsRepository.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ApexChessApplication.kt`

**Interfaces:**
- Produces:
  - `CoachVoiceSpeaker(context: Context)`: `speak(text: String, enabled: Boolean)`, `stop()`, `shutdown()`
  - 6 persisted flags in `AppSettings`: `coachVoiceEnabled`, `coachTeachLegalMoves`, `coachSuggestionArrows`, `coachThreatArrows`, `coachEvalBar`, `coachMoveFeedback`
  - `CoachSettingsBottomSheet(settings, onUpdateSettings, onDismiss)` matching the 6-toggle layout + green 3D **Save** CTA.

- [ ] **Step 1: Extend `AppSettings` and `SettingsRepository`** with the 6 Coach preference keys (sensible defaults: `coachVoiceEnabled = false`, `coachTeachLegalMoves = true`, `coachSuggestionArrows = false`, `coachThreatArrows = true`, `coachEvalBar = true`, `coachMoveFeedback = true`).
- [ ] **Step 2: Implement `CoachVoiceSpeaker.kt`** wrapping `android.speech.tts.TextToSpeech` with `QUEUE_FLUSH`, US English locale fallback, clean `stop()`/`shutdown()`, and exception safety. Wire instance on `ApexChessApplication`.
- [ ] **Step 3: Build `CoachSettingsBottomSheet.kt`** with all 6 tactile toggle rows and a full-width 3D green **Save** button.
- [ ] **Step 4: Compile & run unit tests** → Expected: PASS.

---

### Task 4: Full Live Coaching Session Workflow & Dual Stacked Coach Speech Bubbles

**Files:**
- Modify: `android/app/src/main/java/com/apexchess/app/domain/coach/CoachEngine.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/screens/play/PlayViewModel.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/screens/play/PlayScreen.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/components/GameActionBar.kt`

**Interfaces:**
- Produces:
  - `CoachEngine.generateCoachReplyComment(boardBefore, move, boardAfter): String` (conversational commentary for the Coach's own move, e.g. castling safety, pawn tension, recaptures, king attacks).
  - `PlayUiState` fields: `coachReplyComment: String?`, `suggestionArrow: BoardArrow?`, `threatArrows: List<BoardArrow>`, `hintSquare: Int?`.
  - `PlayViewModel.abortMatch()` (clears active snapshot & exits without affecting Elo when `moves.size < 2`).

- [ ] **Step 1: Add unit-tested `generateCoachReplyComment` and live threat detection helper** in `CoachEngine.kt` + test in `DomainEnginesTest.kt`.
- [ ] **Step 2: Update `PlayViewModel.kt`** to populate `coachReplyComment`, live `suggestionArrow` (green `BEST_MOVE`), live `threatArrows` (red `THREAT` arrows for opponent hanging-piece / mate threats), `hintSquare` highlight when Hint is tapped, `abortMatch()`, and trigger `app.coachVoiceSpeaker.speak(...)` when `settings.coachVoiceEnabled` is on (and `stop()` in `onCleared()`).
- [ ] **Step 3: Upgrade Coach layout in `PlayScreen.kt` & `GameActionBar.kt`**:
  - Top bar: Back | `Apex Chess` brand mark | Gear icon (opens `CoachSettingsBottomSheet` in Coach mode!).
  - Full-width `HorizontalEvalBar` directly below top bar when `settings.coachEvalBar` is true.
  - Illustrated `CoachAvatarIllustration` + `AnimatedContent` **dual stacked crisp white speech bubbles** (top bubble = reaction to player's move, bottom pointer bubble = Coach's own move commentary).
  - Combine arrows cleanly based on `coachSuggestionArrows` & `coachThreatArrows` + active Hint arrow.
  - Compact bottom bar in Coach mode: `Options` | `Abort` (when `moves.size < 2`) or `Resign` | `Hint` | `Undo`.
- [ ] **Step 4: Run unit tests & assembleDebug** → Expected: PASS.

---

### Task 5: 3-Stage Post-Game Review + Skills Earned + Seamless Jump to Analysis

**Files:**
- Create: `android/app/src/main/java/com/apexchess/app/domain/review/GameSkillsAnalyzer.kt`
- Create: `android/app/src/test/java/com/apexchess/app/domain/GameSkillsAnalyzerTest.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/screens/review/GameReviewViewModel.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/screens/review/GameReviewScreen.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/screens/analysis/AnalysisViewModel.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/ui/screens/analysis/AnalysisScreen.kt`
- Modify: `android/app/src/main/java/com/apexchess/app/MainActivity.kt`

**Interfaces:**
- Produces:
  - `GameSkillsSummary(totalSkillsEarned: Int, categories: List<SkillProgress>, plySkillTags: Map<Int, SkillCategory>)` from `GameSkillsAnalyzer.analyze(report: GameReviewReport, focusColor: PieceColor)`
  - `AnalysisViewModel.loadSavedGame(gameId: Long, initialPly: Int)` + NavHost route `analysis_game/{gameId}/{ply}`
  - 3-stage `GameReviewScreen`:
    - **Stage 1 (`SUMMARY`)**: Coach takeaway bubble, Advantage Graph with colored dots, side-by-side Player vs Opponent Accuracy tiles, `Skills +N ★`, aligned Move Classification table (`Best`, `Excellent`, `Good`, `Inaccuracy`, `Mistake`, `Miss`, `Blunder`), 3D green **`Start Review`** CTA (plus quick **Retry Mistakes** chip).
    - **Stage 2 (`WALKTHROUGH`)**: Illustrated Coach bubble with classification icon + Figurine SAN (`★ ♕g7# is best`) + result/eval pill, animated **Skill Progress Bar** (`Captures 2/5`), `Explain` / `Best` / `Skills` / 3D green **`Next`** (becomes **`New Game`** on final move), plus top-right `🔍` Analysis button.
    - **Stage 3 (`AnalysisScreen`)**: Top horizontal `HorizontalEvalBar`, MultiPV line pills with Figurine SAN, opening banner, annotated 2-column Figurine SAN move table with classification badges, and bottom controls (`Options` | `Moves` | green `★` | `Back` | `Forward`).

- [ ] **Step 1: Write failing `GameSkillsAnalyzerTest.kt`** asserting skill detection (Captures, Tactics, Opening, King Safety, Checkmate) and progressive per-ply completion counts.
- [ ] **Step 2: Implement `GameSkillsAnalyzer.kt`** and verify `GameSkillsAnalyzerTest` passes.
- [ ] **Step 3: Upgrade `GameReviewViewModel.kt` & `GameReviewScreen.kt`** with `ReviewStage` (`SUMMARY`, `WALKTHROUGH`, `RETRY_DRILL`), `GameSkillsSummary`, Skill Progress Meter, `Explain`/`Best`/`Skills`/`Next`→`New Game` bar, and `onOpenAnalysis(gameId, ply)` callback.
- [ ] **Step 4: Upgrade `AnalysisViewModel.kt`, `AnalysisScreen.kt`, and `MainActivity.kt`** to support `loadSavedGame(gameId, initialPly)`, `HorizontalEvalBar`, MultiPV Figurine SAN pills, and annotated 2-column move table.
- [ ] **Step 5: Run full unit test suite & compile** → Expected: PASS.

---

### Task 6: Verification Before Completion, S26 Ultra Live Tour, README Update & `v1.1.0` Release

**Files:**
- Modify: `android/app/build.gradle.kts` (`versionCode = 2`, `versionName = "1.1.0"`)
- Modify: `README.md`, `android/README.md`, `docs/screenshots/*`

- [ ] **Step 1: Bump version to `1.1.0` (`versionCode = 2`)**.
- [ ] **Step 2: Run full verification gate (`verification-before-completion`)**:
  - `./gradlew :app:testDebugUnitTest :app:assembleDebug :app:assembleRelease :app:bundleRelease`
  - `llvm-readelf -l` (`0x4000` on every `arm64-v8a` `.so`) + `zipalign -c -P 16 -v 4` + `apksigner verify`
- [ ] **Step 3: Deploy & test live on Galaxy S26 Ultra (`R5GL21HE5FY`)**:
  - Test Play Coach (dual speech bubbles, horizontal eval bar, L-shaped knight arrows, 6-toggle Coach Settings sheet, TTS Voice, Abort/Resign), 3-Stage Game Review (Summary → Walkthrough → `🔍` Analysis jump), and capture fresh screenshots for README.
- [ ] **Step 4: Commit, push both repos, tag & release `v1.1.0`, and verify GitHub Actions release completes cleanly.**
