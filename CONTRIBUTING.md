# Contributing

## Setup

```bash
npm install
npm start                # tauri dev (full app)
```

## Checks

All five must be green before work is done:

```bash
npm test                 # Vitest UI tests
npm run test:types       # tsc --noEmit
npm run lint             # biome check
npm run test:rust        # cargo test --workspace (also regenerates src/bindings)
npm run lint:rust        # cargo fmt --check + clippy -D warnings
```

## Building locally

```bash
npm run tauri build -- --bundles app   # unsigned Forge.app, for a quick try
```

Output goes to `src-tauri/target/release/bundle/`.

## Releasing

**Always use `release.sh` to cut a release.** Don't bump versions or build by hand.

```bash
./release.sh patch --dry-run   # preflight only: prints the version it would release
./release.sh patch             # 0.1.0 → 0.1.1
./release.sh minor             # 0.1.0 → 0.2.0
./release.sh major             # 0.1.0 → 1.0.0
```

What it does:

1. Sources `sign.sh` and aborts unless it exports all four Apple variables
   (`APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`) and
   the signing identity is in the login keychain. Never an unsigned or
   un-notarized release.
2. Checks for the updater signing key (`TAURI_SIGNING_PRIVATE_KEY` or
   `TAURI_SIGNING_PRIVATE_KEY_PATH`). Without one, the release ships without
   `Forge_X.Y.Z_aarch64.app.tar.gz` and `latest.json`, so the in-app updater won't see it
   (Check for Updates then reports "GitHub returned 404" for that release).
3. Checks that `gh` is installed and signed in, and that the tag doesn't exist.
4. Bumps `package.json`, `tauri.conf.json` and `Cargo.toml`, prepends the
   commit log since the last tag to `CHANGELOG.md`, and commits
   `chore: release vX.Y.Z`.
5. Runs `npm run tauri build` (Tauri signs and notarizes the app), verifies it
   with `codesign`, `stapler` and `spctl`, then notarizes and staples the DMG.
6. Copies the DMG to `releases/vX.Y.Z/`, updates `Casks/forge.rb`, commits
   `release: add Forge_X.Y.Z_aarch64.dmg`, and tags `vX.Y.Z`.
7. Pushes `main` and the tag, then publishes the GitHub Release (marked Latest)
   with the changelog entry as notes and `Forge_X.Y.Z_aarch64.dmg` attached.

CI (`.github/workflows/release.yml`) then builds the Linux packages and
attaches them to that release.

`sign.sh` lives at the repo root and is git-ignored. Never commit it, and keep
the updater private key outside the repo (`~/.tauri/forge-updater.key`).

### If a release fails

- **Build or notarization fails** after the `chore: release` commit: run
  `git reset HEAD~1`, then `git checkout -- package.json package-lock.json CHANGELOG.md src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock`,
  and rerun. Rerunning without that bumps the version twice.
- **Push failed** (e.g. `main` moved on GitHub): the two release commits and
  the tag exist only on this machine, and nothing was published. A rerun stops
  with "exists here but not on origin". If `main` didn't move, fix the cause and
  finish by hand: `git push && git push origin vX.Y.Z`, then the
  `gh release create` line below. Otherwise undo and rerun: `git tag -d vX.Y.Z`,
  `git reset HEAD~2`, `git checkout -- <the files above> Casks/forge.rb`,
  `git pull`, and run the release again.
- **Fails after the tag is pushed:** finish by hand with
  `gh release create vX.Y.Z --latest --title "Forge vX.Y.Z" --notes-file <changelog entry> releases/vX.Y.Z/Forge_X.Y.Z_aarch64.dmg`.
