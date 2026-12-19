# Actietracker

Tracks the weekly acties at **Albert Heijn, Dirk and Vomar** and shows only the ones
that fit the products and meals your household usually buys, plus a few meal ideas.

## How it works

| Part | What it does | Where it runs |
|---|---|---|
| The app page | Add and delete products and meals, see matches and meal ideas | Cloudflare (free) |
| The daily check | Reads the three folders every morning | GitHub Actions (free) |
| Gemini Flash | Reads the Dirk page and the Vomar folder, matches the acties with your list, suggests meals | Google (free tier) |
| Alerts | Phone notification when something new from your list is on actie | ntfy (free, optional) |

The app is protected by a passcode you choose. Your list is stored at Cloudflare, not in this repository.

## Setup (one time, about 15 minutes)

Menu names can differ slightly from what you see on screen.

### 1. Put the app on Cloudflare

1. Log in at <https://dash.cloudflare.com> (create a free account if needed).
2. Go to **Workers & Pages** → **Create** → **Import a repository**.
3. Connect GitHub, pick `actietracker`, keep all settings as they are, press **Deploy**.
4. When it is done, open the new `actietracker` Worker → **Settings** → **Variables and Secrets** → **Add**.
   - Type: **Secret**
   - Name: `APP_PASSCODE`
   - Value: a passcode you make up (write it down)
   - Press **Deploy**.
5. Copy the app address. It looks like `https://actietracker.YOURNAME.workers.dev`.
6. Open that address on your phone, enter the passcode, and add your products and meals under **My list**.

### 2. Get a Gemini key

1. Go to <https://aistudio.google.com> and log in with a Google account.
2. Press **Get API key** → **Create API key** and copy it.

### 3. Tell GitHub the settings

In this repository: **Settings** → **Secrets and variables** → **Actions** → **New repository secret**.
Add these one by one:

| Name | Value |
|---|---|
| `APP_URL` | the app address from step 1.5 |
| `APP_PASSCODE` | the passcode from step 1.4 |
| `GEMINI_API_KEY` | the key from step 2 |
| `NTFY_TOPIC` | optional: an ntfy topic name for phone alerts (pick something hard to guess) |

### 4. Run the first check

**Actions** tab → **Daily actie check** → **Run workflow**. After a few minutes the app shows the acties.
From then on it runs by itself every morning.

For phone alerts: install the **ntfy** app and subscribe to the same topic name you used for `NTFY_TOPIC`.

## If something does not work

- The app shows which stores were read (✓) and which were not (✕). A ⚠ means the store could not be read
  in the last check, so its acties from the last good check are still shown (for at most a week).
- `data/last-run.json` in this repository holds a short report of the last run
  (which pages were tried and what went wrong). It contains no list items and no passwords.
- The pages that are read per store are in `sources.json`. If a store blocks the check,
  the next address in that list is used automatically.
  - Albert Heijn: `ah-app` is the data behind the AH app (ah.nl itself blocks GitHub's servers). No AI needed.
  - Vomar: `publitas:folder-deze-week` is the online folder that vomar.nl shows; Gemini reads the page pictures.
  - Dirk: the aanbiedingen page on dirk.nl, read by Gemini. If Gemini fails, the schema.org offer list on that page is used as a partial fallback. GitHub's servers are sometimes blocked (HTTP 403); the fallback address is tried next.
- The check counts as failed (red in the Actions tab) when matching failed, or when any store could not be read in that run. Older acties of an unread store are still saved and shown in the app for at most a week.

## For developers

```
npm install
npm test          # runs the tests (no internet needed)
npm run deploy    # manual deploy with wrangler
```

- `worker/index.js`: the small API and passcode check (Cloudflare Worker + KV).
- `public/index.html`: the page.
- `scripts/check.mjs`: the daily check. `scripts/lib.mjs`: helpers.
- Optional repository variable `GEMINI_MODEL` puts a model first; by default `gemini-flash-lite-latest` is used, with spares.
