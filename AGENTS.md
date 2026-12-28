---
description: Local S26 Ultra test-first install and GitHub release workflow for Apex Chess after any new feature or implementation.
---

# Apex Chess Local Test, S26 Ultra Install & Release Rule

Whenever a new implementation, feature, or user-facing fix is completed in this repository, **always** follow this exact order — **test locally on the Samsung Galaxy S26 Ultra first, before committing or releasing to GitHub**:

## 1. Verify Unit Tests Locally
Run the Android JVM unit test suite and ensure all tests pass:
```bash
cd /Volumes/data/Projects/chess/android && ./gradlew :app:testDebugUnitTest
```

## 2. Build & Install Locally to Samsung Galaxy S26 Ultra (Test First)
Install the freshly built APK directly onto the connected **Samsung Galaxy S26 Ultra** (`model:SM_S948B`, serial `R5GL21HE5FY`) so it can be verified on real hardware before any commit or release:
```bash
/Volumes/data/Projects/chess/scripts/install.sh
```
- `scripts/install.sh` automatically prioritizes the Samsung Galaxy S26 Ultra (`model:SM_S948B`) when multiple devices are connected, builds the APK, installs it via `adb -s <serial> install -r`, and launches `com.macna.apexchess/com.apexchess.app.MainActivity`.
- Confirm the install and launch succeeded on the S26 Ultra (or report clearly if the phone is disconnected over USB/wireless ADB).
- **Do NOT commit, tag, or push to GitHub until local on-device testing is verified / confirmed.**

## 3. Cut & Publish GitHub Release (After Local Verification)
Once local testing on the S26 Ultra is approved:
1. In `android/app/build.gradle.kts`, increment `versionCode` by `1` and bump `versionName` semantically (patch `x.y.Z` for bugfixes/polish, minor `x.Y.0` for new features).
2. Commit the changes inside the `android/` submodule (`origin`: `isharax9/apex-chess-android`), tag `v<versionName>`, and push both `main` and tags:
   ```bash
   git -C /Volumes/data/Projects/chess/android add -A
   git -C /Volumes/data/Projects/chess/android commit -m "v<versionName>: <concise summary>"
   git -C /Volumes/data/Projects/chess/android tag v<versionName>
   git -C /Volumes/data/Projects/chess/android push origin main --tags
   ```
3. Update the `android` submodule pointer (and any root repo changes) in `/Volumes/data/Projects/chess` (`origin`: `isharax9/chess`), tag `v<versionName>`, and push both `master` and tags to trigger `.github/workflows/android-release.yml` (which builds & publishes the verified signed Release APK + Play Store AAB):
   ```bash
   git -C /Volumes/data/Projects/chess add -A
   git -C /Volumes/data/Projects/chess commit -m "v<versionName>: <concise summary>"
   git -C /Volumes/data/Projects/chess tag v<versionName>
   git -C /Volumes/data/Projects/chess push origin master --tags
   ```
4. Re-run `/Volumes/data/Projects/chess/scripts/install.sh` if the version bump changed after the last S26 Ultra install so the phone stays on the released build.
