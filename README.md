# ♟️ Apex Chess — Neural Chess Engine & Offline Suite Monorepo

This main repository (`isharax9/chess`) hosts the **native C++17 Stockfish NNUE neural chess engine core** (`src/`), upstream engine synchronization tooling (`scripts/`), automated Android build & release CI/CD workflows (`.github/workflows/`), and integrates the **Apex Chess Android application** as the [`android/`](https://github.com/isharax9/apex-chess-android) git submodule.

> 📱 **Looking for the Android App README, live Samsung Galaxy S26 Ultra screenshots, UI features, and full app changelog?**  
> See the dedicated Android application repository: **[`isharax9/apex-chess-android` → `android/README.md`](https://github.com/isharax9/apex-chess-android#readme)**

---

## 🧠 How the Neural Chess Engine Works (Apex AI / Stockfish NNUE)

Apex Chess runs a **100% offline, on-device neural chess engine** compiled directly from official **Stockfish C++17** sources and exposed cleanly to players as **Apex AI**. Zero cloud servers, API calls, or internet connectivity are required.

```mermaid
flowchart LR
    A["Board Position (FEN / Moves)"] --> B["Feature Transformer (L1 = 1024)\nK32H3 + FullThreats + PP_3Wide"]
    B --> C["Incremental Accumulator Cache\n(ARM64 NEON+DotProd / x86 SSE4.1)"]
    C --> D["fc_0 (1024 → 32)\nSqrClippedReLU + ClippedReLU"]
    D --> E["fc_1 (64 → 32)\nSqrClippedReLU + ClippedReLU"]
    E --> F["Skip-Connected fc_2 (128 → 1)\n192 Material/Phase Layer Stacks"]
    F --> G["Parallel Alpha-Beta Search +\nWDL Win/Draw/Loss Model"]
    G --> H["JNI C++17 Bridge\nlibstockfish_jni.so (16 KB ELF)"]
    H --> I["Apex Chess Android App\n20 Bots · Coach · Eval Bar · Review"]
```

### 1. NNUE (Efficiently Updatable Neural Network)
- **Weights File**: `nn-f12a5c2e781c.nnue` (~138 MB, defined in [`src/evaluate.h`](src/evaluate.h) and downloaded via `scripts/net.sh`).
- **3 Specialized Input Feature Sets** ([`src/nnue/nnue_architecture.h`](src/nnue/nnue_architecture.h)):
  - **`K32H3` (PSQ Features)**: King-bucketed piece-square positional geometry.
  - **`FullThreats` (Threat Features)**: Attack and defense interactions between pieces on the board.
  - **`PP_3Wide` (Piece-Pair Features)**: Multi-piece coordination patterns.
- **Incremental Accumulator (`L1 = 1024`)**: Instead of re-evaluating the entire board from scratch on every candidate move, `AccumulatorStack` and `AccumulatorCaches` incrementally add/remove only the features affected by the moved or captured piece—making neural evaluation fast enough for millions of nodes per second on mobile CPUs.
- **Quantized Sparse Feed-Forward Head (`192` Layer Stacks)**:
  - `fc_0`: Sparse-input affine transform (`1024 → 32`) followed by paired `SqrClippedReLU` + `ClippedReLU` activations (`64` outputs).
  - `fc_1`: Dense affine layer (`64 → 32`) followed by paired `SqrClippedReLU` + `ClippedReLU` activations (`64` outputs).
  - `fc_2`: Skip-connected output affine layer (`128 → 1`) across **192 game-phase / material stacks** outputting a crisp centipawn evaluation.

### 2. Search Engine, WDL Calibration & Adaptive Play
- **Alpha-Beta Search**: Parallel Lazy SMP search with Iterative Deepening, Transposition Tables, Aspiration Windows, Null-Move Pruning, and Late Move Reductions (LMR).
- **WDL (Win / Draw / Loss) Probability Model**: Converts centipawn evaluations into calibrated expected scores—powering the live **Eval Bar**, **Move Classification** (`Brilliant`, `Great`, `Best`, `Inaccuracy`, `Mistake`, `Blunder`), **Game Review Accuracy %**, and **Estimated Performance Elo**.
- **4 Consumer-Friendly Resource Profiles**: *Battery Saver* (`1` thread / `32 MB` hash), *Balanced* (`2` threads / `64 MB`), *Tournament Pro* (`4` threads / `128 MB`), and *Grandmaster Max* (`6` threads / `256 MB`).

### 3. Native Android JNI Bridge & 16 KB Page Alignment
- **Direct C++17 Integration**: [`android/app/src/main/cpp/stockfish_jni.cpp`](https://github.com/isharax9/apex-chess-android/blob/main/app/src/main/cpp/stockfish_jni.cpp) embeds Stockfish's `Stockfish::Engine` class directly in-process via CMake (`-std=c++17 -O3 -DNNUE_EMBEDDING_OFF`)—auto-discovering `src/*.cpp` so upstream Stockfish updates compile cleanly without manual file lists.
- **Mobile SIMD Acceleration**:
  - **`arm64-v8a`**: `-DIS_64BIT -DUSE_NEON=8 -DUSE_NEON_DOTPROD -DUSE_POPCNT -march=armv8.2-a+dotprod`
  - **`x86_64`**: `-DIS_64BIT -DUSE_SSE2 -DUSE_SSSE3 -DUSE_SSE41 -msse4.1 -mpopcnt`
- **Android 15 / 16 / 17 16 KB Alignment**: Linked with `-Wl,-z,max-page-size=16384` so every `LOAD` segment is verified `0x4000`-aligned in CI.

---

## 📅 Main Repository Release & Engine Timeline

### Apex Chess Suite Releases (`isharax9/chess`)

| Version | Release Date (UTC+05:30) | Summary |
| :--- | :--- | :--- |
| **`v1.4.0`** *(Latest)* | **2026-12-27 19:45** | Migrated to MacNa package (`com.macna.apexchess`) with verified signing key, Android 16 (API 36) target, native debug symbols, GPLv3 LICENSE, hosted offline Privacy Policy, Play Store assets & CI certificate verification |
| **`v1.3.1`** | **2026-12-21 00:45** | Larger high-contrast Bot hints, full scrollable/expandable Coach & Game Review advice (zero `...` truncation), instant TTS stop on back/exit + muted-by-default TTS, and cleaner Learn path |
| **`v1.3.0`** | **2026-12-20 17:45** | One-tap Backup & Restore (JSON/PGN), Interactive Eval Bar Tutorial + Illustrated Quick Guide Sheet, Animated Multi-Bot Home Showcase & 9-Level Customizable Coach Sessions |
| **`v1.2.1`** | **2026-12-20 17:19** | Filtered uninstalled/duplicate Android TTS catalog entries (12 genuine distinct offline voices) & locked fixed header heights for zero vertical board shift |
| **`v1.2.0`** | **2026-12-20 17:10** | Native Phone Voice TTS & Live Move Announcer, Piece-by-Piece Flagship LRA Haptic Engine (`8/8` primitives tuned on Galaxy S26 Ultra) & 44.1 kHz Staunton Wood Acoustics |
| **`v1.1.0`** | **2026-12-20 15:55** | Full Coaching Session (dual bubbles, 6-toggle settings), 3-Stage Game Review & Skill Meters, 120Hz Board Motion, 90° L-Shaped Knight Arrows & CI Keystore Fix |
| **`v1.0.0`** | **2026-12-20 15:43** | Initial Signed Offline Android Chess Suite Release — ARM64 NEON+DotProd JNI Core, 16 KB ELF Alignment, Continue Previous Game, 4 Apex AI Profiles, 20 Bots, 126+ Puzzles & CI/CD Pipeline |

### Upstream Stockfish Engine Base Dates (`upstream/master`)

| Tag / Commit | Date | Details |
| :--- | :--- | :--- |
| **`stockfish-dev-20261219-a7af0dc9`** *(Active Base)* | **2026-12-19** | Latest upstream C++17 NNUE engine sync (`nn-f12a5c2e781c.nnue`, bulk affine weights & ~240% NNUE eval speedup) |
| **`sf_19`** | **2026-09-05** | Stockfish 19 major release milestone |
| **`sf_18`** (`stockfish-dev-20260131-cb3d4ee9`) | **2026-01-31** | Stockfish 18 major release milestone |
| **`sf_17.1`** | **2025-03-30** | Stockfish 17.1 release milestone |

---

## 📁 Repository Layout

| Path | Purpose |
| :--- | :--- |
| [`src/`](src/) | Official Stockfish C++17 chess engine & NNUE neural network source tree + desktop `Makefile` |
| [`android/`](https://github.com/isharax9/apex-chess-android) | **Apex Chess Android App** git submodule (Jetpack Compose UI, Room DB, JNI bridge, Haptics, TTS) — see [`android/README.md`](https://github.com/isharax9/apex-chess-android#readme) |
| [`scripts/`](scripts/) | `install.sh` (one-command Android build + USB install), `sync-stockfish.sh` (upstream engine sync), `net.sh` (NNUE weight fetch & SHA256 verify) |
| [`.github/workflows/`](.github/workflows/) | `android-release.yml` (unit tests, 16 KB alignment check, signed APK/AAB GitHub Releases) & `sync-stockfish.yml` (automated weekly upstream engine sync) |
| [`docs/`](docs/) | Design specs, implementation plans, and reference media |
| [`tests/`](tests/) | Native Stockfish engine test suite |

---

## 🛠️ Cloning, Building & Syncing

### Clone Full Monorepo (Including Android Submodule)
```bash
git clone --recurse-submodules https://github.com/isharax9/chess.git
cd chess
```

### Build & Install the Android App on Any Connected Phone
```bash
# Builds Debug APK with NDK r27c + NNUE and installs via adb (preserves app data)
./scripts/install.sh
```
For full Android architecture, screenshots, Gradle commands, and multi-device ADB instructions, see **[`android/README.md`](https://github.com/isharax9/apex-chess-android#readme)**.

### Compile Native Desktop / CLI Stockfish Engine (`src/`)
```bash
cd src
make -j profile-build
```
Run `make help` inside `src/` to inspect all platform targets (x86-64 AVX-512/AVX2/BMI2, Apple Silicon / ARM64 NEON, etc.).

### Sync Upstream Stockfish Updates
```bash
./scripts/sync-stockfish.sh
```
Or run [`.github/workflows/sync-stockfish.yml`](.github/workflows/sync-stockfish.yml) manually / on its weekly schedule to pull official Stockfish engine & NNUE updates while keeping `android/` cleanly isolated.

---

## 🚀 Automated CI/CD Release Pipeline

- **Workflow**: [`.github/workflows/android-release.yml`](.github/workflows/android-release.yml)
- **Push / PR to `master` or `main`**: Runs all JVM unit tests, builds Debug APK, verifies **16 KB ELF page-size alignment (`0x4000`)** on every `arm64-v8a` `.so`, and uploads `ApexChess-APK`.
- **Git Tag Push (`v*`)**: Builds signed Release APK & Play Store AAB, verifies 16 KB ELF alignment, and publishes a **GitHub Release** with attached `.apk` and `.aab` artifacts.

---

## 📄 License & Acknowledgements

- **GNU General Public License v3.0 (GPLv3)**: Stockfish and Apex Chess's native engine core are free software distributed under GPLv3. See [`Copying.txt`](Copying.txt) and [`AUTHORS`](AUTHORS) for full license terms and engine contributors.
- **Neural Network Training Data**: Stockfish uses neural networks trained on data provided by the [Leela Chess Zero project](https://storage.lczero.org/files/training_data), made available under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/odbl-10.txt).
