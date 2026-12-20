# ♟️ Apex Chess — Offline On-Device Android Chess Suite

**Apex Chess** (`com.apexchess.app`) is a 100% offline, subscription-free Android chess application built with **Jetpack Compose**, **Apple/macOS-inspired Liquid Glass chrome**, bespoke animated vector artwork, and a native **ARM64 NEON + DotProd** neural chess engine compiled directly from official Stockfish C++17 sources (exposed cleanly to players as **Apex AI**).

- **Zero internet required** — All 20 bots, live Coach mode, 126+ tactical puzzles, 12 interactive lessons, Game Review, and Analysis Lab run completely on-device.
- **Android 15 / 16 / 17 Ready** — 100% **16 KB ELF page-size aligned** (`0x4000` across every `arm64-v8a` shared library) and 16 KB zip-aligned.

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
- **12 Interactive Guided Lessons**
  - Isometric diamond stepping-stone path across *Playing The Game*, *Tactical Weapons*, and *Strategy & Endgames*.
- **Interactive Local Progression & 15 Unlockable Awards**
  - Automatic Rapid / Blitz / Bullet / Puzzle Elo tracking with interactive Rating Detail sheets (W/D/L stats, rating progression sparkline, one-tap rated play), Daily Streak tracking, and 15 unlockable 3D Award medals.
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
| **Testing** | 18 JVM unit tests (`PerftTest`, `FenPgnSanTest`, `DomainEnginesTest`, `ProgressionAndContentTest`) + Hardware JNI instrumentation tests (`StockfishJniTest`) |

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
