---
name: release
description: Creates a release of the Rezepte app for all platforms (Web/PWA, Android APK, macOS app, Windows ZIP). Use when the user asks to release, publish, ship or build a new version of the app(s).
---

# Release all apps

Builds every app from the current commit, bumps the version and tags it. Run all commands from the repository root. Steps are sequential; stop and report if one fails.

## 1. Preconditions

- `git status --short` must be empty. If not, ask whether to commit the changes first.
- Run the checks, all must pass:
  ```bash
  npm test && npx tsc -b && npx oxlint
  ```

## 2. Version

- Current version: `"version"` in `package.json`. Releases use tags `vX.Y.Z` (see `git tag`).
- Unless the user names a version, increment the patch version (0.0.3 → 0.0.4). Confirm the version with the user via `ask_user` if unsure.
- Bump it everywhere with the single-source-of-truth script:
  ```bash
  npm run version:bump -- X.Y.Z
  ```
  This updates `package.json`, `package-lock.json`, `android/app/build.gradle` (`versionName` & `versionCode = X*10000 + Y*100 + Z`), and `ios/App/App.xcodeproj/project.pbxproj` (`MARKETING_VERSION` & `CURRENT_PROJECT_VERSION`).

## 3. Build

The macOS and Windows builds both run `npm run build` first, so `dist/` holds the web build afterwards.

```bash
npm run desktop:build          # → release/mac-arm64/Rezepte.app
npm run desktop:build:win      # → release/Rezepte-Windows-X.Y.Z.zip
npm run cap:sync               # web build + copy into android/
(cd android && JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" ./gradlew -q assembleDebug)
```

- The builds take a few minutes. Run them with a long `initial_wait` (600 s) and pipe the electron-builder output through `tail -5`, because it is very verbose.
- Android: there is no release keystore. The APK is debug-signed **on purpose**, because Google sign-in is registered with the debug key's SHA-1 (see README). Don't switch to `assembleRelease` unless the user sets up a release key.
- Code signing is skipped for macOS and Windows (expected).

## 4. Collect artifacts

```bash
V=X.Y.Z
cp android/app/build/outputs/apk/debug/app-debug.apk release/Rezepte-Android-$V.apk
(cd release/mac-arm64 && ditto -c -k --keepParent Rezepte.app ../Rezepte-macOS-arm64-$V.zip)
rm -rf release/Rezepte-Web-$V && cp -r dist release/Rezepte-Web-$V
```

Verify the version in the artifacts:

```bash
/usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" release/mac-arm64/Rezepte.app/Contents/Info.plist
grep -o '"versionName": "[^"]*"' android/app/build/outputs/apk/debug/output-metadata.json
ls -lh release | grep "$V"
```

`release/` is gitignored, so the artifacts are never committed.

## 5. Commit, tag, push

```bash
git add -A
git commit -m "version $V" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
git tag v$V
```

If `git remote -v` shows a remote, push with `git push && git push origin v$V`. If not, tell the user it is only local.

## 6. Report

Tell the user briefly:

| App | Artifact | Install |
|---|---|---|
| Web/PWA | `release/Rezepte-Web-X.Y.Z/` (= `dist/`) | Deploy to the static host (HTTPS) |
| Android | `release/Rezepte-Android-X.Y.Z.apk` | `adb install -r <apk>` or copy to the phone |
| macOS | `release/Rezepte-macOS-arm64-X.Y.Z.zip` | Unzip, move `Rezepte.app` to `/Applications` |
| Windows | `release/Rezepte-Windows-X.Y.Z.zip` | Unzip, run `Rezepte.exe` (SmartScreen: *More info → Run anyway*) |

Also mention the commit/tag, whether it was pushed, and that the builds are not code-signed.
