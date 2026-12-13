# Rezepte – Markdown recipe app

A web app (installable PWA, Electron desktop and Android via Capacitor) for viewing and editing Markdown recipes, with tags, a weekly meal plan, a shopping list and optional Google Drive, OneDrive or WebDAV sync.

## Features

- **Recipes as Markdown**: view recipes and edit them directly as Markdown, with images inserted from camera/gallery (auto-resized, saved to `bilder/` next to the recipe)
- **Tags** such as `Hauptgericht`, `Dessert`, `Italienisch`, `Vegan`, plus full-text search and filtering by tags. Tags can be grouped into **tag groups** in the settings (e.g. "Gang", "Küche"); each group gets its own dropdown where several tags can be selected. Within a group any selected tag matches (OR), across groups and for ungrouped tags all must match (AND)
- **Overview** with pagination (10/20/50 recipes per page, set in the settings) and a drawn default image for recipes without a photo
- **Share** a recipe as Markdown (default), HTML or PDF. Choose the format in Settings. HTML exports always use the light recipe theme with embedded fonts, hero and inline images. PDF prints that same HTML: Android shares a PDF attachment, desktop generates a PDF file, and web browsers open the print dialog (choose **Save as PDF**). Local images must be available on the device or through sync; external image hosts must allow cross-origin reads. Markdown remains text-only.
- **Recipe links**: `[[Pizzateig]]` or `[[Pizzateig|the dough]]` (by file name or title) and relative links like `[Teig](../Basis/Pizzateig.md)` open the other recipe; links to missing recipes are greyed out. The editor's *Link recipe* button inserts one
- **Weekly meal plan**: add recipes to days and set servings per entry. Each recipe shows how often it was planned (🍳), and the overview can be sorted by that count (default) or by name (in the settings). Recipes linked in the ingredients (e.g. `- 1 [[Pizzateig]]`) are planned on the same day too; for lines containing "optional" the app asks first
- **Shopping list** built from the meal plan (a week or the whole plan): ingredients are scaled by servings, summed across recipes (g/kg and ml/l are converted), and you can tick items off or add your own. Text in brackets `(...)` and lines linking to other recipes are ignored. Each item shows the recipes and dates it is needed for, and the list can be filtered by date. Adding keeps existing items, meals already on the list aren't added twice, only meals from today on are added, items only needed for past meals are removed automatically, and removing a meal from the plan removes its ingredients
- **Google Drive, OneDrive or WebDAV sync** of recipes, images, meal plan, shopping list and shared settings across devices
- **Offline first**: the local library uses open-source SQLite (`wa-sqlite`) in the PWA, Electron and Android. The SQLite database includes recipes, image bytes, plan, shopping list, app documents and their sync state. SQLite pages are persisted by the browser's IndexedDB-backed virtual filesystem; no database server or RxDB license is required.
- UI in **German / English**

## Recipe file format

~~~markdown
<!--
tags: [Japanisch, Snack]
serves: 2
preperation_time: 10 min
waiting_time: 10h-3Tage
cooking_time: 10 min
draft: false
-->
# Title (otherwise the file name is used)
*Optional description*
![](bilder/foto.jpg)
## Zutaten
- 6 Eier
- 100ml Sojasauce
## Zubereitung
1. Eier weich kochen …
## Notizen
…
~~~

- Times are free text; `0` means "not set". `draft: true` marks the recipe as a draft in the app.
- The older format, a fenced block after the title (`Vorbereitungszeit: 10 min`, `Zubereitungszeit`, `Portionen`, `Tags`) or YAML frontmatter (`---`), is still read. Meta keys and headings may be German or English (`Prep time`, `Cook time`, `Serves`, `Ingredients`, `Steps`, `Notes`).
- Unknown meta lines and extra `##` sections are kept when the app saves the file.
- Images: relative Markdown links (`![](bilder/x.jpg)`), Obsidian embeds (`![[x.jpg]]`) and URLs are supported.
- **New recipes** start from `.recipe-app/recipe-template.json` in the Drive folder (field `markdownTemplate`; a built-in default is used until it's synced). `RECIPE NAME` becomes the title, the `##` headings are replaced by the headings in the app language, and placeholder lines left unchanged (e.g. `- INGREDIENT`) are removed when saving.
- The servings value (`Portionen`) is used to scale ingredients for the shopping list. Ingredient lines are list items like `200 g Mehl`, `1/2 TL Salz` or `2-3 Tomaten`.

## Development

```bash
npm install
npm run dev       # http://localhost:5173
npm test          # unit tests (parser, ingredients, sync engine)
npm run lint
npm run build     # static build in dist/
```

## Install as a desktop app (PWA)

1. `npm run build && npm run preview` and open http://localhost:4173 (or your hosted URL).
2. Install it:
   - **Safari (macOS 14+)**: File → *Add to Dock…*
   - **Chrome / Edge**: install icon in the address bar, or menu → *Cast, save and share → Install page as app…*
3. The app opens in its own window and works offline. Run the preview server (or redeploy) again to pick up new versions.

Each origin has its own local library: `localhost:5173` (dev) does not share data with `localhost:4173`. To share across installations, connect them to the same cloud library.

### Upgrading an existing library

Close older tabs of the app before upgrading. On first open, the app copies the old IndexedDB records into SQLite in one transaction, including unsynced edits, pending deletions, image bytes and conflict-resolution metadata. Keep the existing app origin/profile and allow space for both copies. The migration does not upload data or remove the old library; subsequent launches use SQLite without re-importing it. Clearing local app data removes both copies. Use HTTPS or localhost in a browser with Web Locks support.

## Google Drive setup (one-time)

1. In the [Google Cloud Console](https://console.cloud.google.com/), create a project.
2. **APIs & Services → Library**: enable the **Google Drive API**.
3. **OAuth consent screen**: choose *External*, fill in the app name, add the scope `.../auth/drive`, and add your Google account(s) as **test users**. You can stay in "Testing" mode for personal use.
4. **Credentials → Create credentials → OAuth client ID → Web application**.
   - Authorized JavaScript origins: `http://localhost:5173`, `http://localhost:4173` and the URL where you host the app (e.g. `https://<you>.github.io`).
5. Enter the client ID in the app under **Einstellungen**, or put it in `.env.local` as `VITE_GOOGLE_CLIENT_ID=...`.
6. In the app: **Mit Google verbinden**, then search for or paste your recipe folder (link or ID), or create a new one.

Note: in Testing mode, Google may ask you to sign in again after about 7 days.

### What is stored in Drive

```
Rezepte/                  ← the folder you selected
├── Ramen Eier.md
├── Asiatisch/            ← subfolders are supported
│   ├── Curry.md
│   └── bilder/curry.jpg
└── .recipe-app/
    ├── mealplan.json
    ├── shopping.json
    ├── settings.json          language, recipes per page, sort order, tag groups
    └── recipe-template.json   template for new recipes (edited in Drive only)
```

### How sync works

- Sync runs when the app starts, a few seconds after each change, when the window regains focus or the device comes back online, every 5 minutes, and when you tap the sync badge.
- If a recipe changed on two devices, the Drive version keeps the original name and the local version is saved as `Name (Konflikt …).md`.
- Deleted recipes are moved to the Drive trash.
- Images are downloaded only when needed and then cached.
- The meal plan, shopping list and settings are merged when changed on several devices. Conflicting edits to the same shopping item stop sync with an error instead of overwriting either version; resolve the conflict before retrying. Settings are merged per setting.
- Settings are shared across devices, except the Google client ID/secret and the Drive folder: they're needed to reach Drive in the first place and differ between web and desktop app. A new device takes over the settings from Drive.

## OneDrive setup

1. In [Microsoft Entra app registrations](https://entra.microsoft.com/), register a **public client** for accounts in any organizational directory and personal Microsoft accounts. Add the Microsoft Graph **delegated** permission `Files.ReadWrite.AppFolder`. The app requests `offline_access` for session renewal. Do not create a client secret or enable implicit grant.
2. Under **Authentication**, register the redirects for the platforms you use:
   - **Single-page application**: the exact URL of `index.html` on your deployed site, including its subdirectory (development: `http://localhost:5173/index.html`).
   - **Mobile and desktop applications**: `http://localhost` for Electron's loopback callback; `de.recipes.app://oauth/onedrive` for Android.
3. In **Settings → Cloud sync**, select **Microsoft OneDrive**, enter the application's **client ID**, and connect. Alternatively set `VITE_MICROSOFT_CLIENT_ID` before building. Use the same registration on all devices: OneDrive's `Apps` folder is scoped to the registered app.
4. The app syncs the same Markdown files, images and `.recipe-app` documents as Google Drive, but only inside its OneDrive app folder. OAuth sessions are device-specific and never synced.

## WebDAV setup

Create a dedicated recipe folder on your HTTPS WebDAV server. In **Settings → Cloud sync → WebDAV**, enter its direct collection URL (not a share link), username and app password, then select **Connect to WebDAV**. For Nextcloud the URL typically ends in `/remote.php/dav/files/USERNAME/Recipes/`. The URL and username stay on the device; re-enter the password after reopening or reloading the app.

The server must support Basic authentication, recursive discovery using depth-one `PROPFIND` (including `.recipe-app`), `MKCOL`, `GET`, conditional `PUT`/`DELETE`, and strong file ETags. For cross-origin requests, configure CORS to allow the app origin, these methods and the `Authorization`, `Depth`, `Content-Type`, `If-Match` and `If-None-Match` headers; expose `ETag` and allow unauthenticated `OPTIONS` preflights. Use the final URL: authenticated redirects are not followed.

**Switching libraries:** a local library is bound to one provider, account and folder, not mirrored to multiple clouds. Changing the dropdown does not transfer or delete files. To move a Google library, finish syncing on Google first, back up the entire recipe folder (including images and `.recipe-app`), then copy its contents into the OneDrive app folder. Connect from a fresh app profile to verify the copy. Do not clear the original profile while it has unsynced changes.

## Hosting

The PWA needs HTTPS (except on localhost). Any static host works (GitHub Pages, Netlify, Cloudflare Pages): deploy the `dist/` folder. On Android or iOS, open the site and choose "Add to Home screen" to install it.

## Android app (Capacitor)

The Capacitor packages, `capacitor.config.json` and the `android/` project are already set up. (The config is JSON because TypeScript 7 can no longer load `capacitor.config.ts`.) You need Android Studio installed.

```bash
npm run cap:sync      # build + copy web assets into android/
npm run cap:open      # open in Android Studio, then run on a device/emulator
```

Or build a debug APK from the command line (using Android Studio's bundled JDK):

```bash
cd android
JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" ./gradlew assembleDebug
# → android/app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

**Google sign-in inside the native app:** Google blocks OAuth in embedded WebViews, so the APK uses the native Android account picker via [`@capgo/capacitor-social-login`](https://github.com/Cap-go/capacitor-social-login) (`src/lib/nativeAuth.ts`, `MainActivity.java` forwards the Drive authorization result). One-time setup in the same Google Cloud project as the web client:

1. **Credentials → Create credentials → OAuth client ID → Android**, package name `de.recipes.app`, plus the SHA-1 of the signing key. For debug builds:
   ```bash
   keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android | grep SHA1
   ```
   Add another SHA-1 for your release key (and the Play App Signing key, if published on Play).
2. In the app settings, keep using the **Web** client ID. The Android client ID is never entered anywhere; Google matches it via package name + SHA-1.

If sign-in fails, check `adb logcat | grep GoogleProvider`, which prints the package name and SHA-1 the app is using.

## Desktop app (Electron, macOS / Windows)

The same web app runs as a native desktop app (`electron/`). Google sign-in uses the system browser, and the login is remembered (stored encrypted on the computer).

1. In Google Cloud Console → *Credentials*, create an OAuth client of type **Desktop app**. Enter its client ID and client secret in the app's settings (the same client works on macOS and Windows).
2. Run it during development: `npm run desktop`
3. Build:
   - macOS: `npm run desktop:build` → `release/mac-arm64/Rezepte.app` (copy it to `/Applications`)
   - Windows: `npm run desktop:build:win` → `release/Rezepte-Windows-<version>.zip`. Unzip it on the Windows PC and start `Rezepte.exe`. The app isn't code-signed, so Windows SmartScreen asks once: *More info → Run anyway*.

Building a Windows installer (`nsis` target) on Apple Silicon additionally needs Rosetta (`softwareupdate --install-rosetta`); the ZIP doesn't.

## Project structure

```
src/
├── lib/
│   ├── recipe.ts        Markdown ⇄ recipe model (parse/serialize, tags, sections)
│   ├── ingredients.ts   ingredient parsing, unit normalisation, aggregation
│   ├── plan.ts          meal plan / shopping list model and generation
│   ├── merge.ts         three-way merge of the synced app documents
│   ├── db.ts            SQLite records, transactions and legacy IndexedDB migration
│   ├── sqlite.ts        SQLite WASM connection and persistent virtual filesystem
│   ├── drive.ts         Google Drive REST client
│   ├── oneDrive.ts      Microsoft Graph app-folder client
│   ├── auth.ts          Google OAuth token handling (pluggable provider)
│   ├── nativeAuth.ts    native Google sign-in for the Android app
│   ├── tags.ts          tag groups and tag filter matching
│   ├── share.ts         export and share recipe documents
│   ├── template.ts      template for new recipes
│   ├── links.ts         links between recipes ([[wiki links]], relative .md links)
│   └── sync.ts          two-way sync engine
├── store.tsx            app state + actions (React context)
├── pages/               recipe list/view/edit, meal plan, shopping list, settings
└── components/
```
