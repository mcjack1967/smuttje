# Rezepte – Markdown recipe app

A web app (installable PWA, Android-ready via Capacitor) for viewing and editing recipes stored as Markdown files, with tags, a weekly meal plan, a generated shopping list and Google Drive sync.

## Features

- **Recipes as Markdown**: view recipes and edit them directly as Markdown, with images inserted from camera/gallery (auto-resized, saved to `bilder/` next to the recipe)
- **Tags** such as `Hauptgericht`, `Dessert`, `Italienisch`, `Vegan`, plus full-text search and filtering by tags (AND)
- **Weekly meal plan**: add recipes to days and set servings per entry. Each recipe shows how often it was planned (🍳), and the overview can be sorted by that count (default) or by name
- **Shopping list** built from the week's plan: ingredients are scaled by servings, summed across recipes (g/kg and ml/l are converted), and you can tick items off or add your own
- **Google Drive sync** of recipes, images, meal plan and shopping list across devices
- **Offline first**: everything is stored in IndexedDB, and changes sync when you're back online
- UI in **German / English**

## Recipe file format

~~~markdown
# Optional title (otherwise the file name is used)
```
Vorbereitungszeit: 10 min
Zubereitungszeit: 10h-3Tage
Portionen: 2
Tags: Japanisch, Snack
```
![](bilder/foto.jpg)
## Zutaten
- 6 Eier
- 100ml Sojasauce
## Zubereitung
1. Eier weich kochen …
## Notizen
…
~~~

- Meta keys and headings may be German or English (`Prep time`, `Cook time`, `Serves`, `Ingredients`, `Steps`, `Notes`). YAML frontmatter (`---`) also works.
- Unknown meta lines and extra `##` sections are kept when the app saves the file.
- Images: relative Markdown links (`![](bilder/x.jpg)`), Obsidian embeds (`![[x.jpg]]`) and URLs are supported.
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

Each origin has its own local storage: data on `localhost:5173` (dev) isn't shared with `localhost:4173`, so sync via Google Drive first.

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
    └── shopping.json
```

### How sync works

- Sync runs when the app starts, a few seconds after each change, when the window regains focus or the device comes back online, every 5 minutes, and when you tap the sync badge.
- If a recipe changed on two devices, the Drive version keeps the original name and the local version is saved as `Name (Konflikt …).md`.
- Deleted recipes are moved to the Drive trash.
- Images are downloaded only when needed and then cached.
- For the meal plan and shopping list, the most recent local change wins.

## Hosting

The PWA needs HTTPS (except on localhost). Any static host works (GitHub Pages, Netlify, Cloudflare Pages): deploy the `dist/` folder. On Android or iOS, open the site and choose "Add to Home screen" to install it.

## Android app (Capacitor)

The Capacitor packages and `capacitor.config.ts` are already set up. You need Android Studio installed.

```bash
npx cap add android   # once
npm run cap:sync      # build + copy web assets
npm run cap:open      # open in Android Studio, then run/build the APK
```

**Google sign-in inside the native app:** Google blocks OAuth in embedded WebViews, so the browser token flow used by the web app won't work in the APK. Add a native sign-in plugin (e.g. `@capgo/capacitor-social-login`) that returns an access token with the Drive scope, and register it at startup:

```ts
import { setTokenProvider, storeToken } from './lib/auth'
setTokenProvider(async (_clientId, interactive) => { /* call plugin, storeToken(token, expiresIn), return token */ })
```

Until then, you can use the installed PWA on Android, which supports everything including Drive sync.

## Project structure

```
src/
├── lib/
│   ├── recipe.ts        Markdown ⇄ recipe model (parse/serialize, tags, sections)
│   ├── ingredients.ts   ingredient parsing, unit normalisation, aggregation
│   ├── plan.ts          meal plan / shopping list model and generation
│   ├── db.ts            IndexedDB (local cache + offline storage)
│   ├── drive.ts         Google Drive REST client
│   ├── auth.ts          Google OAuth token handling (pluggable provider)
│   └── sync.ts          two-way sync engine
├── store.tsx            app state + actions (React context)
├── pages/               recipe list/view/edit, meal plan, shopping list, settings
└── components/
```
