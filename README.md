# ♟️ Apex Chess — Offline On-Device Android Chess Suite

**Apex Chess** (`com.apexchess.app`) is a 100% offline, subscription-free Android chess application built with **Jetpack Compose**, **Apple/macOS-inspired Liquid Glass chrome**, bespoke animated vector artwork, and a native **ARM64 NEON + DotProd** neural chess engine compiled directly from official Stockfish C++17 sources (exposed cleanly to players as **Apex AI**).

- **Zero internet required** — All 20 bots, live Coach mode, inbuilt Phone Voice TTS, 126+ tactical puzzles, 12 interactive lessons, Game Review, and Analysis Lab run completely on-device.
- **Android 15 / 16 / 17 Ready** — 100% **16 KB ELF page-size aligned** (`0x4000` across every `arm64-v8a` shared library) and 16 KB zip-aligned, with flagship X-axis LRA haptic compositions calibrated directly on Samsung Galaxy S26 Ultra (`SM-S948B`).

---

## 📋 Release Changelog

### `v1.3.0` — One-Tap Backup & Restore, Interactive Eval Bar Tutorial, Multi-Bot Home Showcase & 9-Level Custom Coach *(Latest)*
- **One-Tap Backup & Restore (JSON / PGN)** in Settings (`BackupManager`):
  - **Backup JSON**: Exports your entire local profile, Elo ratings, daily streak, bot crowns, puzzle & lesson progress, unlocked awards, settings, and every game (with full move-by-move reviews) via Android's native file picker—zero storage permissions required.
  - **Restore JSON**: Atomically validates and restores a saved Apex Chess backup with full foreign-key remapping and corrupt-file protection.
  - **Export All Games (`.pgn`)**: Exports your complete match history as a standard multi-game `.pgn` archive.
- **Interactive Eval Bar Tutorial + Illustrated Quick Guide Sheet** in Learn:
  - Featured **"How the Eval Bar Works"** card at the top of Learn with a live sample Eval Bar and two entry points:
    - **Hands-On Lesson** (`lesson_00_eval_bar`): 4 interactive steps with a live animated Eval Bar reacting in real time as you play an opening push (`0.00 → +0.30`), capture a Bishop (`+3.20`), win a Queen (`+9.00`), and deliver forced Checkmate (`M1`).
    - **Illustrated Quick Visual Guide Sheet** (`EvalBarQuickGuideSheet`): Plain-English 30-second cheat sheet with visual bars for Dead Even (`0.00`), White Advantage (`+3.20`), Black Advantage (`-5.00`), Forced Mate (`M2`), and everyday piece values.
- **Animated Multi-Bot Showcase on Home**:
  - Replaced the single last-played bot icon on Home's **Play Bots** card with `AnimatedBotsShowcaseIllustration`—a smooth 3-portrait fanned carousel cycling through your illustrated bots across all 5 tiers (`"20 AI Players"`).
- **Expanded 9-Level & Customizable Coaching Sessions** (`CoachSessionSetupSheet`):
  - Expanded **Play with Coach** from 4 tiers to **9 full-ladder levels** (`Beginner 250`, `Novice 550`, `Casual 850`, `Intermediate 1150`, `Club 1400`, `Advanced 1700`, `Master 2050`, `Grandmaster 2600`, `Apex Max 3400+`).
  - Added full **Customize Coaching Session** setup sheet (accessible from Home, More, and Bots): choose Level, Side (`White` / `Random` / `Black`), Clock (`Unlimited` / `10 min` / `15 | 10` / `5 min`), and Coaching Style (`Full Guidance`, `Balanced Coach`, `Challenge Mode`).

### `v1.2.1` — Genuine Distinct TTS Voices & Zero-Jitter Board Layout
- **Eliminated Duplicate / Fallback TTS Voices**: Filtered out uninstalled Android TTS catalog placeholders (`KEY_FEATURE_NOT_INSTALLED` / `notInstalled`) and bare locale aliases that previously fell back silently to the same default voice, leaving only genuinely installed, distinct offline US & UK voices with friendly names (`US · Aria`, `US · Leo`, `US · Noah`, `UK · Sophie`, `UK · Arthur`, etc.).
- **Zero-Jitter Board Stability in Coach, Bot, Puzzle & Lesson Modes**: Locked fixed heights for the Coach Dual-Bubble header (`136.dp`), Bot/OTB Hint & Quip banner (`54.dp`), Puzzle feedback card (`78.dp`), and Lesson Coach card (`86.dp`) so the chessboard never shifts vertically when Coach tips, hints, reply bubbles, or Follow-Up/Retry buttons appear.

### `v1.2.0` — Native Phone Voice TTS, Piece-by-Piece Flagship LRA Haptics & 44.1 kHz Staunton Acoustics
- **Inbuilt Mobile Voice TTS & Live Move Announcer**:
  - Added Android 11–17 `<queries>` TTS service discovery (`android.intent.action.TTS_SERVICE`) so Apex Chess reactively discovers every installed phone TTS engine and on-device Studio Neural / HD voice pack (verified with 18+ Studio Neural on-device voices on Galaxy S26 Ultra).
  - **Phone Natural** default preset (`1.00x` speed, `1.00x` pitch) preserves your phone's natural neural voice with zero pitch distortion, plus **Warm Mentor**, **Crisp Analyst**, and **Calm Master** presets, custom speed/pitch sliders, engine switcher, and direct shortcut to system Phone Voice settings.
  - **Spoken Move & Game Announcements** (`ChessSpeechFormatter`) calls out moves, captures, en passant, castling, promotions, checks, checkmates, and puzzle solves in natural English, alongside spoken Coach commentary and Lesson tips.
- **Piece-Signature Flagship LRA Haptic Engine (`ChessHapticsEngine`)**:
  - Calibrated against the Samsung Galaxy S26 Ultra's flagship X-axis Linear Resonant Actuator (`8/8` hardware primitives: `TICK`, `LOW_TICK`, `CLICK`, `THUD`, `SPIN`, `QUICK_RISE`, `SLOW_RISE`, `QUICK_FALL`, using `VibrationAttributes.USAGE_TOUCH` with amplitude-waveform fallbacks for older devices).
  - **Every chess piece has its own physical weight & rhythm** across pickup, square-crossing drag detents, and landing:
    - ♙ **Pawn**: Nimble light ivory tap (single step) & brisk two-beat opening stride (double push).
    - ♘ **Knight**: Unmistakable 3-beat equine L-gallop (takeoff → 90° pivot → firm landing).
    - ♗ **Bishop**: Silky diagonal tuck & swift satin long-diagonal sniper glide.
    - ♖ **Rook**: Solid stone fortress lock & heavy rolling sweep with deep LRA `THUD`.
    - ♕ **Queen**: Commanding `QUICK_RISE` regal surge + crisp sovereign double-lock.
    - ♔ **King**: Heaviest weighted monolith `THUD` + dignified settle.
  - **Tactical Event Choreography**: Attacker-and-victim mass-weighted Captures, En Passant swipe, two-piece Kingside/Queenside Castling choreography, ascending Promotion burst, triple-beat Check heartbeat, Checkmate victory crescendo, and Illegal move refusal.
  - **Sound & Piece Haptics Studio** in Settings: live hardware motor readout, 3-tier Haptic Strength (`Subtle` / `Balanced` / `Pro Crisp`), and interactive tap-to-feel test bench for all 6 pieces and 5 tactical events.
- **44.1 kHz Physical-Modeling Staunton Wood Acoustics**:
  - Upgraded `SoundEffectsPlayer` from 22.05 kHz sine waves to 44.1 kHz coupled board-cavity & hardwood contact transient synthesis with distinct acoustic mass per piece.
- **Visual & Profile Polish**:
  - Dedicated **Board Themes & Notation** screen, lifelike illustrated bot portraits, and custom **Profile Photo** upload.

### `v1.1.0` — Full Coaching Session, 3-Stage Game Review & 120Hz Motion
- **Live Coaching Session**: Dual-bubble Coach commentary, 6-toggle live Coach Settings sheet, horizontal evaluation bar, live suggestion & opponent threat arrows, progressive 3-step hints, and refutation follow-up previews.
- **3-Stage Game Review & Skill Meters**: Accuracy summary, Opening/Middlegame/Endgame skill meters, guided walkthrough, Retry Mistakes drills, and one-tap Jump to Analysis Lab.
- **120Hz Board Motion & 90° L-Shaped Knight Arrows**: Physical piece lift arc with dynamic shadows, animated arrows, and spring-pop move classification badges.

### `v1.0.0` — Initial Offline Android Chess Suite Release
- Native ARM64 NEON + DotProd Stockfish C++17 JNI engine (**Apex AI**) with **16 KB ELF page alignment** (`0x4000`), 4 consumer-friendly AI profiles, 20 adaptive bots (`250–3400+` Elo), Auto-Save & Continue Previous Game, 126+ tactical puzzles, 12 interactive lessons, local Elo ratings, 15 3D unlockable awards, and automated GitHub Actions release CI/CD.

---

## 📱 Live Screenshots (Samsung Galaxy S26 Ultra)

### Home Hub, Continue Previous Game, Interactive Ratings & Live Play

| Home Hub & Continue Game | Interactive Rating Detail | Live Matte-Dark Board |
| :---: | :---: | :---: |
| <img src="docs/screenshots/01_home.png" width="260" alt="Home Hub with Liquid Glass & Continue Game"/> | <img src="docs/screenshots/02_rating_detail.png" width="260" alt="Interactive Rating Detail Sheet"/> | <img src="docs/screenshots/03_play_board_active.png" width="260" alt="Live Match Board"/> |

### Puzzles Progression Map, Guided Lessons & Game History

| Tactical Puzzles Path | Interactive Learn Path | Searchable Game History |
| :---: | :---: | :---: |
| <img src="docs/screenshots/05_puzzles_path.png" width="260" alt="Puzzles Winding Path"/> | <img src="docs/screenshots/06_learn_path.png" width="260" alt="Learn Stepping-Stone Path"/> | <img src="docs/screenshots/07_review_hub.png" width="260" alt="Game History & Review Hub"/> |

### Full Coaching Session, 3-Stage Game Review & L-Shaped Knight Arrows (`v1.1.0`)

| Live Coaching Session | 6-Toggle Coach Settings (TTS) | 3-Stage Review Summary & Skills |
| :---: | :---: | :---: |
| <img src="docs/screenshots/14_coach_session.png" width="260" alt="Live Coaching Session"/> | <img src="docs/screenshots/15_coach_settings.png" width="260" alt="6-Toggle Coach Settings"/> | <img src="docs/screenshots/16_review_summary.png" width="260" alt="Game Review Summary with Skills"/> |

| Guided Walkthrough & Skill Meter | One-Tap Jump to Analysis (L-Arrows) | 20 Adaptive Apex AI Bots |
| :---: | :---: | :---: |
| <img src="docs/screenshots/17_review_walkthrough.png" width="260" alt="Guided Game Review Walkthrough"/> | <img src="docs/screenshots/18_analysis_jump.png" width="260" alt="Analysis Lab with 90-degree Knight Arrows"/> | <img src="docs/screenshots/12_bots.png" width="260" alt="20 Adaptive Bots"/> |

### Profile, 3D Awards, 4 Apex AI Profiles & More Hub

| Profile & 3D Embossed Awards | 4 Apex AI Engine Profiles | Tap `(i)` Profile Info Dialog |
| :---: | :---: | :---: |
| <img src="docs/screenshots/09_profile_awards.png" width="260" alt="Profile and 3D Embossed Awards"/> | <img src="docs/screenshots/10_settings_ai_profiles.png" width="260" alt="4 Apex AI Engine Profiles"/> | <img src="docs/screenshots/11_ai_profile_info.png" width="260" alt="Tournament Pro Info Dialog"/> |

---

## ✨ Key Features

- **Apple / macOS Liquid Glass Chrome & Tactile Depth UI**
  - Translucent frosted top header & bottom navigation dock with a sliding Liquid Glass lens indicator, specular rim highlights, and crisp white active vector silhouettes.
  - Depth-of-field cards with directional studio gradients, radial accent glows, spring press physics, and 3D extruded green CTA buttons.
  - Bespoke multi-layered animated Compose vector illustrations (ticking Rapid stopwatch, glowing Blitz lightning, drifting Bullet shell, flickering Streak flame, Rook-Bot mascot, illustrated Coach portrait, and 3D metallic Award medals).
- **Auto-Save & Continue Previous Game**
  - Accidentally closed the app or hit Back mid-match? Every move auto-saves to DataStore and surfaces a highlighted **Continue Previous Game** card on Home to resume your exact position, clocks, and turn immediately.
- **20 Adaptive Apex AI Opponents (250 – 3400+ Elo)**
  - 5 tiers (*Novice*, *Casual*, *Club*, *Master*, *Grandmaster & Apex AI*), distinct playstyles, live quips, trophy crowns, and Bullet / Blitz / Rapid / Unlimited clocks.
- **Play with Coach (Unlimited & Free)**
  - Real-time move classification badges (`Brilliant`, `Great`, `Best`, `Inaccuracy`, `Mistake`, `Blunder`), deterministic tactical motif explanations (forks, pins, skewers, hanging pieces, mate threats), 3-step progressive hints (*Idea → Piece → Exact Move*), threat arrows, refutation previews, and unlimited takebacks.
- **Full On-Device Game Review & Retry Mistakes**
  - WDL-calibrated Accuracy %, estimated performance Elo, interactive Advantage Graph, best-line previews, PGN import/export, and interactive **Retry Mistakes** drills.
- **126+ Curated Puzzles, Daily Puzzle & "My Mistakes"**
  - Winding Wood → Master rank path (`400–2210` Elo), deterministic Daily Puzzle, personal puzzles mined automatically from your own reviewed games, and Apex AI alternate-win verification.
- **13 Interactive Guided Lessons & Eval Bar Tutorial (`v1.3.0`)**
  - Isometric diamond stepping-stone path across *Playing The Game*, *Tactical Weapons*, and *Strategy & Endgames*, led by a hands-on **How the Eval Bar Works** interactive lesson + **Illustrated Quick Visual Guide**.
- **One-Tap Backup & Restore (`v1.3.0`)**
  - Export/restore your complete offline profile, ratings, awards, bot trophies, settings, and reviewed games as `.json`, or export all games as a `.pgn` archive right from Settings.
- **Interactive Local Progression & 15 Unlockable Awards**
  - Automatic Rapid / Blitz / Bullet / Puzzle Elo tracking with interactive Rating Detail sheets (W/D/L stats, rating progression sparkline, one-tap rated play), Daily Streak tracking, and 15 unlockable 3D Award medals.
- **Inbuilt Mobile Phone Voice TTS & Live Move Announcer (`v1.2.0`)**
  - Uses your phone's built-in neural TTS engine (such as Samsung Galaxy S26 Ultra's on-device Studio Neural voices) to announce moves, checks, checkmates, Coach explanations, and Lesson tips—100% offline with selectable engine, voice packs, tone presets, and speed/pitch sliders.
- **Piece-Signature Flagship LRA Haptics & 44.1 kHz Staunton Wood Sound (`v1.2.0`)**
  - Every chess piece (♙ Pawn, ♘ Knight, ♗ Bishop, ♖ Rook, ♕ Queen, ♔ King) and event (Capture, En Passant, Castle, Promotion, Check, Checkmate) plays a bespoke hardware `VibrationEffect.Composition` LRA waveform paired with 44.1 kHz physically modeled wood acoustics, plus an interactive **Sound & Piece Haptics Studio** in Settings.
- **4 Friendly Apex AI Engine Profiles**
  - Choose between **Battery Saver**, **Balanced**, **Tournament Pro**, and **Grandmaster Max** — with plain-English `(i)` info dialogs explaining how each mode works instead of raw technical sliders.

---

## 🏗️ Architecture & Tech Stack

| Layer | Technology |
| :--- | :--- |
| **UI & Design System** | Jetpack Compose (Material 3), Custom Canvas Vector Art & Animations, Navigation Compose |
| **Native Chess Core** | Official Stockfish C++17 + JNI (`libstockfish_jni.so`), NDK `r27c` (`27.3.13750724`), CMake `3.31.6`, NEON + DotProd (`arm64-v8a`), SSE4.1 (`x86_64`), **16 KB ELF Page Alignment (`-Wl,-z,max-page-size=16384`)** |
| **Rules & Domain** | Pure-Kotlin FIDE MoveGenerator (Perft-verified), FEN/PGN/SAN + Figurine SAN codecs, ECO Opening Book, Offline `TacticalDetector` & `CoachEngine`, WDL `GameReviewPipeline`, `PuzzleEngine`, `ProgressionEngine` |
| **Persistence** | Room SQLite (`v2` with lossless `MIGRATION_1_2`) + Jetpack DataStore (`1.1.4`, 16 KB aligned) |
| **Audio, Voice & Haptics** | 44.1 kHz Procedural Staunton Wood PCM Synthesizer, Hardware-Adaptive `ChessHapticsEngine` (`VibrationEffect.Composition` 8/8 LRA Primitives + Waveform Fallback), Native On-Device Android `TextToSpeech` + `ChessSpeechFormatter` |
| **Testing** | 29 JVM unit tests (`PerftTest`, `FenPgnSanTest`, `DomainEnginesTest`, `GameSkillsAnalyzerTest`, `ProgressionAndContentTest`, `AudioAndHapticsTest`, `BackupManagerTest`) + On-Device Hardware Instrumentation tests (`StockfishJniTest`, `S26UltraHardwareAudioHapticsTest`) |

---

## 🛠️ Building & Installing Locally

### Prerequisites
- **JDK 17**
- **Android SDK 35**, **NDK `27.3.13750724`**, **CMake `3.31.6`**

### Clone (with Android Submodule)
```bash
git clone --recurse-submodules https://github.com/isharax9/chess.git
cd chess
```

### One-Command Build, Install & Launch on Connected Device
```bash
# Auto-detects USB device (or specify ANDROID_SERIAL=<device-id>)
./scripts/install.sh
```

### Run Tests & Build APKs Manually
```bash
cd android
./gradlew :app:testDebugUnitTest
./gradlew :app:assembleDebug
./gradlew :app:assembleRelease
```

---

## 🚀 Automated CI/CD Release Pipeline & Upstream Sync

### GitHub Actions Android Release Pipeline
- **Workflow**: [`.github/workflows/android-release.yml`](.github/workflows/android-release.yml)
- **Triggers**:
  - Push / PR to `master` or `main`: Runs all JVM unit tests, builds Debug APK, verifies **16 KB ELF page-size alignment** on every `arm64-v8a` `.so`, and uploads `ApexChess-APK`.
  - Git tag push (`v*`, e.g. `git tag v1.0.0 && git push origin v1.0.0`) or manual `workflow_dispatch`: Builds signed Release APK & Play Store AAB, verifies 16 KB ELF alignment, and automatically publishes a **GitHub Release** with attached `.apk` and `.aab` files.
- **Optional Release Signing Secrets** (Repository Settings → Secrets → Actions):
  - `SIGNING_KEYSTORE_BASE64` (base64-encoded `.jks` keystore)
  - `SIGNING_STORE_PASSWORD`
  - `SIGNING_KEY_ALIAS`
  - `SIGNING_KEY_PASSWORD`
  *(If omitted, release builds fall back cleanly to debug signing so CI never breaks.)*

### Syncing Upstream Stockfish Updates
```bash
./scripts/sync-stockfish.sh
```
Or trigger [`.github/workflows/sync-stockfish.yml`](.github/workflows/sync-stockfish.yml) manually / weekly to stay current with official Stockfish engine & NNUE releases while keeping `android/` isolated.

---

## 📄 License

Apex Chess's native chess engine core is powered by official Stockfish under the **GNU General Public License v3.0 (GPLv3)**. See [Copying.txt](Copying.txt) for full license terms.
