#!/usr/bin/env bash
set -euo pipefail

# Syncs this fork with official-stockfish/Stockfish while keeping ONLY the Android mobile pipelines.
#
# Usage:
#   ./scripts/sync-stockfish.sh                 # Sync latest major release tag (e.g., sf_19, sf_20)
#   ./scripts/sync-stockfish.sh master          # Sync latest upstream master branch
#   ./scripts/sync-stockfish.sh sf_20           # Sync a specific Stockfish release tag

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

MODE="${1:-latest_release}"

if ! git remote get-url upstream >/dev/null 2>&1; then
    echo "Adding upstream remote: https://github.com/official-stockfish/Stockfish.git"
    git remote add upstream https://github.com/official-stockfish/Stockfish.git
fi

echo "Fetching latest tags and branches from official-stockfish/Stockfish..."
git fetch upstream --tags --prune

if [ "$MODE" = "latest_release" ]; then
    TARGET_REF=$(git tag -l 'sf_*' | grep -E '^sf_[0-9]+(\.[0-9]+)*$' | sort -V | tail -n 1)
    if [ -z "$TARGET_REF" ]; then
        echo "Error: Could not find any sf_* release tags in upstream."
        exit 1
    fi
elif [ "$MODE" = "master" ]; then
    TARGET_REF="upstream/master"
else
    TARGET_REF="$MODE"
fi

TARGET_SHA=$(git rev-parse "${TARGET_REF}^{commit}")
echo "Target Stockfish ref: $TARGET_REF ($TARGET_SHA)"

if git merge-base --is-ancestor "$TARGET_SHA" HEAD; then
    echo "Already up-to-date with Official Stockfish ($TARGET_REF)!"
    exit 0
fi

echo "Merging $TARGET_REF into $(git branch --show-current)..."
set +e
git merge --no-commit --no-ff "$TARGET_REF"
set -e

# Strip any upstream desktop/WASM workflows so only mobile & sync pipelines remain
for f in .github/workflows/*.yml .github/workflows/*.yaml; do
    [ -e "$f" ] || continue
    base=$(basename "$f")
    if [ "$base" != "android-release.yml" ] && [ "$base" != "sync-stockfish.yml" ]; then
        git rm -f --ignore-unmatch "$f" >/dev/null 2>&1 || rm -f "$f"
    fi
done

# Preserve mobile-only scripts, workspace rules, and Android submodule pointer
git checkout HEAD -- .github/workflows/android-release.yml .github/workflows/sync-stockfish.yml scripts/install.sh scripts/sync-stockfish.sh .gitmodules AGENTS.md android 2>/dev/null || true

# Preserve Android build-output ignore entry if .gitignore conflicted
if git ls-files -u -- .gitignore | grep -q .; then
    git checkout --theirs -- .gitignore
    grep -qxF 'build-output/' .gitignore || printf '\n# Android build outputs\nbuild-output/\n' >> .gitignore
    git add .gitignore
fi

if [ -n "$(git ls-files -u)" ]; then
    echo "Manual conflict resolution needed for:"
    git ls-files -u
    exit 1
fi

git add -A
git commit -m "Sync Official Stockfish upstream ($TARGET_REF)"

echo "Downloading & validating latest Stockfish NNUE..."
(cd src && sh ../scripts/net.sh)

echo "Synced cleanly with $TARGET_REF! Run './scripts/install.sh' to build & install with the updated engine."
