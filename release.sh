#!/usr/bin/env bash
# Usage: ./release.sh [patch|minor|major|X.Y.Z] [--dry-run]
# --dry-run runs the preflight checks, prints the version it would release,
# and stops before touching anything.
# Bumps version, generates changelog, commits, tags, builds a signed .dmg,
# and publishes the updater manifest for that version. Older releases stay.

set -e

BUMP=patch
DRY_RUN=
for ARG in "$@"; do
  case "$ARG" in
    patch|minor|major) BUMP=$ARG ;;
    [0-9]*.[0-9]*.[0-9]*) BUMP=$ARG ;;
    --dry-run) DRY_RUN=1 ;;
    *) echo "Usage: $0 [patch|minor|major|X.Y.Z] [--dry-run]"; exit 1 ;;
  esac
done

# Load signing credentials — abort if missing to prevent unsigned builds
if [[ -f ./sign.sh ]]; then
  source ./sign.sh
else
  echo "✗ sign.sh not found — aborting. Create sign.sh with Apple signing credentials."
  echo "  See CONTRIBUTING.md § Releasing for details."
  exit 1
fi

# Tauri only signs AND notarizes when every one of these is set; a partial
# sign.sh produces a build Gatekeeper rejects on other machines (Helm v0.9.0 shipped
# signed but un-notarized this way). Fail loudly instead.
MISSING=()
for VAR in APPLE_SIGNING_IDENTITY APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID; do
  [[ -n "${!VAR:-}" ]] || MISSING+=("$VAR")
done
if (( ${#MISSING[@]} > 0 )); then
  echo "✗ sign.sh did not export: ${MISSING[*]} — aborting."
  echo "  All four are required for signing + notarization. See CONTRIBUTING.md § Releasing."
  exit 1
fi

if ! security find-identity -v -p codesigning | grep -qF "$APPLE_SIGNING_IDENTITY"; then
  echo "✗ Signing identity not found in keychain: $APPLE_SIGNING_IDENTITY"
  echo "  Install the Developer ID Application certificate in your login keychain."
  exit 1
fi

echo "→ Signing credentials OK ($APPLE_SIGNING_IDENTITY)"

# The in-app updater checks this minisign signature. The private key lives at
# ~/.tauri/forge-updater.key (never in the repo); sign.sh may export its path as
# TAURI_SIGNING_PRIVATE_KEY_PATH, plus TAURI_SIGNING_PRIVATE_KEY_PASSWORD.
# It must match plugins.updater.pubkey in src-tauri/tauri.conf.json.
# Without the key (or with SKIP_UPDATER_SIGNING=1) the DMG ships without
# Forge_X.Y.Z_aarch64.app.tar.gz or latest.json, so the in-app updater will not see it.
SKIP_UPDATER_SIGNING=${SKIP_UPDATER_SIGNING:-}
if [[ -z "${TAURI_SIGNING_PRIVATE_KEY:-}" && -z "${TAURI_SIGNING_PRIVATE_KEY_PATH:-}" ]]; then
  SKIP_UPDATER_SIGNING=1
fi
if [[ -n "$SKIP_UPDATER_SIGNING" ]]; then
  echo "⚠ No updater signing — no Forge_X.Y.Z_aarch64.app.tar.gz or latest.json for this release"
fi

# Fail before bumping anything if the release cannot be published.
if ! command -v gh >/dev/null 2>&1 || ! gh auth status >/dev/null 2>&1; then
  echo "✗ gh is missing or not authenticated — aborting. Run 'gh auth login'."
  exit 1
fi

# The version this release would get, computed without touching any file.
NEXT_VERSION=$(node -e '
  const [major, minor, patch] = require("./package.json").version.split(".").map(Number);
  const bump = process.argv[1];
  if (/^\d+\.\d+\.\d+$/.test(bump)) { console.log(bump); process.exit(0); }
  console.log(bump === "major" ? `${major + 1}.0.0` : bump === "minor" ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`);
' "$BUMP")

if [[ "$(git branch --show-current)" != "main" ]]; then
  echo "✗ Not on main — aborting. Releases are cut from main."
  exit 1
fi

# The release commits take the whole index, so anything staged would ship.
if ! git diff --cached --quiet; then
  echo "✗ Staged changes would be swept into the release commit — aborting."
  echo "  Commit or unstage them first (git restore --staged <file>)."
  exit 1
fi

if git ls-remote --exit-code --tags origin "refs/tags/v$NEXT_VERSION" >/dev/null 2>&1; then
  echo "✗ Tag v$NEXT_VERSION already exists on origin — that version was already released."
  exit 1
fi
if git rev-parse -q --verify "refs/tags/v$NEXT_VERSION" >/dev/null; then
  echo "✗ Tag v$NEXT_VERSION exists here but not on origin: an earlier run stopped before pushing."
  echo "  Nothing was published. See CONTRIBUTING.md § If a release fails (\"Push failed\")."
  exit 1
fi

if [[ -n "$DRY_RUN" ]]; then
  echo "✓ Would release v$NEXT_VERSION (dry run — nothing changed)"
  exit 0
fi

# Bump package.json and capture the new version
NEW_VERSION=$(npm version "$BUMP" --no-git-tag-version | sed 's/^v//')
TODAY=$(date +%Y-%m-%d)

echo "→ Bumping to $NEW_VERSION"

# Sync tauri.conf.json
sed -i '' "s/\"version\": \".*\"/\"version\": \"$NEW_VERSION\"/" src-tauri/tauri.conf.json

# Sync Cargo.toml (first occurrence — the [package] version)
awk -v ver="$NEW_VERSION" 'done { print; next } /^version = "/ { sub(/^version = ".*"/, "version = \"" ver "\""); done=1 } { print }' src-tauri/Cargo.toml > src-tauri/Cargo.toml.tmp && mv src-tauri/Cargo.toml.tmp src-tauri/Cargo.toml

# Generate changelog from commits since last tag
LAST_TAG=$(git describe --tags --abbrev=0 2>/dev/null || echo "")
if [[ -n "$LAST_TAG" ]]; then
  LOG=$(git log "$LAST_TAG"..HEAD --pretty=format:"- %s" --no-merges)
else
  LOG=$(git log --pretty=format:"- %s" --no-merges)
fi

# Prepend new entry to CHANGELOG.md
CHANGELOG_ENTRY="## v$NEW_VERSION — $TODAY

$LOG"

if [[ -f CHANGELOG.md ]]; then
  EXISTING=$(cat CHANGELOG.md)
  printf '%s\n\n%s\n' "$CHANGELOG_ENTRY" "$EXISTING" > CHANGELOG.md
else
  printf '# Changelog\n\n%s\n' "$CHANGELOG_ENTRY" > CHANGELOG.md
fi

echo "→ Changelog updated"

# Commit version bump (tag after the DMG commit so the tag includes release artifacts)
git add package.json package-lock.json src-tauri/tauri.conf.json src-tauri/Cargo.toml CHANGELOG.md
git commit -m "chore: release v$NEW_VERSION"

echo "→ Building (signing + notarization can take a few minutes)..."

npm run tauri build

APP_PATH="src-tauri/target/release/bundle/macos/Forge.app"
DMG_PATH="src-tauri/target/release/bundle/dmg/Forge_${NEW_VERSION}_aarch64.dmg"

# Verify the artifacts are signed AND notarized before committing anything.
# An artifact that fails any of these checks is rejected by Gatekeeper on
# other machines and must never be shipped.
echo "→ Verifying signature and notarization..."
codesign --verify --deep --strict "$APP_PATH"
xcrun stapler validate "$APP_PATH"
if ! spctl -a -t exec -vv "$APP_PATH" 2>&1 | grep -q "Notarized Developer ID"; then
  echo "✗ Gatekeeper does not accept the app as notarized — not committing artifacts."
  echo "  Check the notarization log: xcrun notarytool history --apple-id \$APPLE_ID --team-id \$APPLE_TEAM_ID"
  exit 1
fi
codesign --verify "$DMG_PATH"
echo "✓ App is signed and notarized"

# Tauri notarizes the .app but not the .dmg around it. Notarize and staple the
# DMG too, so Gatekeeper accepts the downloaded disk image itself. Stapling
# changes the file, so this must run before the cask checksum below.
echo "→ Notarizing the DMG (a few more minutes)..."
xcrun notarytool submit "$DMG_PATH" --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_PASSWORD" --wait
xcrun stapler staple "$DMG_PATH"
xcrun stapler validate "$DMG_PATH"
if ! spctl -a -t open --context context:primary-signature -vv "$DMG_PATH" 2>&1 | grep -q "Notarized Developer ID"; then
  echo "✗ Gatekeeper does not accept the DMG as notarized — not committing artifacts."
  exit 1
fi
echo "✓ DMG is notarized"

# Copy DMG to releases/ and commit
RELEASE_DIR="releases/v$NEW_VERSION"
mkdir -p "$RELEASE_DIR"
cp "$DMG_PATH" "$RELEASE_DIR/"
cp -r "$APP_PATH" "$RELEASE_DIR/" 2>/dev/null || true

DMG_ASSET="$RELEASE_DIR/Forge_${NEW_VERSION}_aarch64.dmg"

# Sync Homebrew cask version and sha256 (sha256 only available after the DMG is built)
sed -i '' "s/^  version \".*\"/  version \"$NEW_VERSION\"/" Casks/forge.rb
DMG_SHA=$(shasum -a 256 "$DMG_ASSET" | awk '{ print $1 }')
sed -i '' "s/^  sha256 \".*\"/  sha256 \"$DMG_SHA\"/" Casks/forge.rb

# Tar the stapled .app (not the pre-notarization archive Tauri would make) and
# sign that. COPYFILE_DISABLE keeps AppleDouble entries out of the archive.
RELEASE_ASSETS=("$DMG_ASSET")
if [[ -z "$SKIP_UPDATER_SIGNING" ]]; then
  echo "→ Signing the updater archive..."
  UPDATER_ASSET="Forge_${NEW_VERSION}_aarch64.app.tar.gz"
  UPDATER_ARCHIVE="$RELEASE_DIR/$UPDATER_ASSET"
  COPYFILE_DISABLE=1 tar -czf "$UPDATER_ARCHIVE" -C "$(dirname "$APP_PATH")" "$(basename "$APP_PATH")"

  SIGN_ARGS=(signer sign --password "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}")
  if [[ -n "${TAURI_SIGNING_PRIVATE_KEY_PATH:-}" ]]; then
    SIGN_ARGS+=(--private-key-path "$TAURI_SIGNING_PRIVATE_KEY_PATH")
  elif [[ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" && -f "${TAURI_SIGNING_PRIVATE_KEY}" ]]; then
    SIGN_ARGS+=(--private-key-path "$TAURI_SIGNING_PRIVATE_KEY")
  fi
  npm run tauri -- "${SIGN_ARGS[@]}" "$UPDATER_ARCHIVE"

  PUB_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  node scripts/write-updater-manifest.mjs \
    --out "$RELEASE_DIR/latest.json" \
    --version "$NEW_VERSION" \
    --pub-date "$PUB_DATE" \
    --notes "Forge $NEW_VERSION" \
    --platform darwin-aarch64 \
    --signature "$UPDATER_ARCHIVE.sig" \
    --asset "$UPDATER_ASSET"

  RELEASE_ASSETS+=("$UPDATER_ARCHIVE" "$RELEASE_DIR/latest.json")
  git add "$RELEASE_DIR/latest.json"
fi

git add "$DMG_ASSET" Casks/forge.rb src-tauri/Cargo.lock
git commit -m "release: add Forge_${NEW_VERSION}_aarch64.dmg"
git tag "v$NEW_VERSION"

# Tag push starts Linux CI. Create the Release immediately after so it exists
# by the time the job uploads; the job attaches the Linux packages to it.
# This creates a new release for v$NEW_VERSION only. Older releases stay.
echo "→ Pushing commits and tag..."
git push
git push origin "v$NEW_VERSION"

echo "→ Publishing GitHub Release..."
NOTES_FILE=$(mktemp)
printf '%s\n\nApple Silicon macOS: %s (signed and notarized). Linux packages (.deb, .rpm, .AppImage) are built by CI and attached a few minutes after publishing; they are untested.\n' "$LOG" "Forge_${NEW_VERSION}_aarch64.dmg" > "$NOTES_FILE"
RELEASE_URL=$(gh release create "v$NEW_VERSION" --latest \
  --title "Forge v$NEW_VERSION" \
  --notes-file "$NOTES_FILE" \
  "${RELEASE_ASSETS[@]}")
rm -f "$NOTES_FILE"

echo ""
echo "✓ v$NEW_VERSION published: $RELEASE_URL"
echo "  Artifacts: $RELEASE_DIR"
if [[ -z "$SKIP_UPDATER_SIGNING" ]]; then
  echo "  Updater: $UPDATER_ARCHIVE and $RELEASE_DIR/latest.json"
fi
echo "  Linux packages are attached by CI in a few minutes."
