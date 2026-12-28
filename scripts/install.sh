#!/usr/bin/env bash
set -e

# Apex Chess Fast Local Dev & Install Script
# Builds the debug APK locally (with Official Stockfish NDK + NNUE) and installs directly to a connected Android device.

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="$PROJECT_DIR/android"

# Locate Java 17
if [ -d "/opt/homebrew/opt/openjdk@17" ]; then
    export JAVA_HOME="/opt/homebrew/opt/openjdk@17"
    export PATH="$JAVA_HOME/bin:$PATH"
fi

# Locate Android SDK
if [ -z "$ANDROID_HOME" ] && [ -d "$HOME/Library/Android/sdk" ]; then
    export ANDROID_HOME="$HOME/Library/Android/sdk"
fi

# Locate adb
ADB="adb"
if ! command -v adb &> /dev/null; then
    if [ -f "$HOME/Library/Android/sdk/platform-tools/adb" ]; then
        ADB="$HOME/Library/Android/sdk/platform-tools/adb"
    else
        echo "Warning: 'adb' not found in PATH or ~/Library/Android/sdk/platform-tools."
    fi
fi

echo "Building Apex Chess debug APK (Stockfish NDK + Jetpack Compose)..."
cd "$ANDROID_DIR"
./gradlew :app:assembleDebug

APK_PATH="$ANDROID_DIR/app/build/outputs/apk/debug/app-debug.apk"
mkdir -p "$PROJECT_DIR/build-output/debug"
cp "$APK_PATH" "$PROJECT_DIR/build-output/debug/apex-chess-debug.apk"

echo "Build complete: $APK_PATH"

if [ -x "$(command -v "$ADB")" ]; then
    # Prefer Samsung Galaxy S26 Ultra (SM_S948B) when connected, then any USB hardware, then first online device
    SERIAL="${ANDROID_SERIAL:-}"
    if [ -z "$SERIAL" ]; then
        SERIAL=$($ADB devices -l | awk '/device / && /model:SM_S948B/ {print $1; exit}')
    fi
    if [ -z "$SERIAL" ]; then
        SERIAL=$($ADB devices -l | awk '/device / && /usb:/ {print $1; exit}')
    fi
    if [ -z "$SERIAL" ]; then
        SERIAL=$($ADB devices | awk 'NR>1 && $2=="device" {print $1; exit}')
    fi

    if [ -n "$SERIAL" ]; then
        echo "Installing Apex Chess directly to connected Android device ($SERIAL)..."
        $ADB -s "$SERIAL" install -r "$APK_PATH"
        echo "Launching Apex Chess on device ($SERIAL)..."
        $ADB -s "$SERIAL" shell am start -n com.macna.apexchess/com.apexchess.app.MainActivity
        echo "Done! Apex Chess is running on your device."
    else
        echo ""
        echo "No Android device detected via USB/Wireless adb."
        echo "Fresh APK is ready at: build-output/debug/apex-chess-debug.apk"
    fi
fi
