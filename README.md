# FitLocker (prototype)

A React + TypeScript build of the FitLocker UI spec: a game-locker style virtual wardrobe on top of the Clothsy try-on API.

## Run it

Needs Node.js 22.13+ (for the built-in SQLite).

```
npm install
cp .env.example .env.local   # add CLOTHSY_API_KEY and ANTHROPIC_API_KEY (both optional)
npm start                    # API server on :8787 + app on http://localhost:5173 (Windows, macOS, Linux)
npm test                     # backend end-to-end tests (SQLite + Postgres, no keys needed)
```

Data is saved to `backend/data/fitlocker.db` (SQLite) with no setup. Set `DATABASE_URL` to use Postgres or Supabase instead. Every setting is described in `.env.example`.

- **No keys:** everything works with simulated try-ons and built-in (rule-based) styling and tagging.
- **CLOTHSY_API_KEY:** real try-ons switch on automatically. A look renders by chaining: the top on your photo, then the bottom on that result (1 credit per step). Steps are cached for 23 h, so re-rendering is free. Set `VITE_TRYON_MOCK=true` to force simulation while building UI.
- **ANTHROPIC_API_KEY:** Claude tags scanned clothes and powers the Stylist (outfits, inspiration-photo recreation, shop picks).

Keys are read only by `backend/`; the browser never sees them.

## Backend

`backend/` is a single Node server with no framework. The full API contract, with an example response for every route, is in **[docs/API.md](docs/API.md)**, and the examples themselves are in `backend/fixtures/`.

- **Persistence.** On first visit the app gets an anonymous session token. Wardrobe, saved outfits and learned preferences sync to the database, so they survive reloads and cleared browser storage. Without a backend (the GitHub Pages build) they stay in the browser's IndexedDB.
- **Catalogue.** `GET /api/catalog` supports search (`q`) and filters for category, brand, store, colour, style and price range, plus sorting. The seed catalogue is **demo data** and is labelled that way in the Shop tab. To add real products, import product pages from shops you're allowed to use: `npm run catalog -- import <url> [--category top]`. Price, currency, brand, sizes and colours are read from the page, and the product is marked *verified* with that date. `npm run catalog -- verify` re-checks prices and stock, and `npm run catalog -- list` shows what's loaded.
- **Feedback.** Taps, saves, renders, wears and "View at store" clicks are logged per session (`/api/feedback`).
- **Try-on jobs.** Every try-on job is recorded. The same photo and garment within 24 h reuse the existing job, so double taps and retries don't spend a second credit. One shared counter tracks Clothsy credits used by the whole team, and `CLOTHSY_DAILY_CREDIT_LIMIT` can cap it. Try-ons are only accepted with consent and confirmation that the person in the photo is an adult.
- **Stylist credits.** 10 free sessions a day per session, counted on the server. "Unlock 10 more" is a simulated pay-per-suggestion: no payment is taken.
- **Cleanup.** Every 10 minutes the server forgets expired uploads and renders (Clothsy deletes them after 24 h) and sessions idle for 180 days. "Delete my photos" also clears the session's upload and render records.

## Deploy to GitHub Pages

**Live site:** https://lolstershwjav.github.io/FasionHackathon/

Every push to `main` builds and deploys automatically (`.github/workflows/deploy.yml`). One-time setup: in the repo go to **Settings > Pages** and set **Source** to **GitHub Actions**. You can also redeploy any time from the **Actions** tab ("Deploy to GitHub Pages" > Run workflow).

GitHub Pages only serves static files, so the Pages build runs **without the backend**: simulated try-ons, built-in styling and tagging, and web-link import only for image hosts that allow it. Background removal, weather, the closet and everything else work fully in the browser.

**Full version (backend + database), about 10 minutes:**

1. **Database:** create a free Supabase project, then copy the Postgres connection string (Project settings > Database > Connection string, "Session pooler").
2. **API server:** on Render, choose New > Blueprint and pick this repo. `render.yaml` sets up the service. Paste `DATABASE_URL`, `CLOTHSY_API_KEY` and `ANTHROPIC_API_KEY` when asked. Check that `https://<your-service>.onrender.com/api/status` responds.
3. **Connect the site:** in GitHub, open Settings > Secrets and variables > Actions > Variables and add `API_BASE` = `https://<your-service>.onrender.com`. Re-run the Pages workflow.

Render's free plan sleeps when idle, so the first request after a while takes about 30 s. Never put API keys in `VITE_*` variables: those end up in the public bundle.

To check a production build locally: `npm run build && npm run preview`.

## How it works

**Digitizing clothes (Scan tab).** Photo → downscaled → background removed in the browser (`@imgly/background-removal`, model downloads once) → cropped to the garment → Claude vision tags name, category, colour, pattern, season, style and warmth (fallback: colour and shape heuristics) → saved to the Locker as a transparent cutout on this device (IndexedDB). For try-on, the cutout is flattened onto white and uploaded to Clothsy's free image upload, so scanned clothes can be tried on. Several photos at once = batch scan.

**AI stylist (Stylist tab).** Claude gets the closet, the shop, live weather and learned preferences, and returns structured JSON: real item IDs for each slot, a short explanation, up to 3 shop picks, and (for inspiration photos) each piece matched to your closet. The server rejects any ID that doesn't exist. 10 free sessions a day, then a demo pay-per-suggestion unlock.

**Learned preferences.** Tapping, saving and rendering items builds style, store, colour and price affinities. The Shop ranks by closet fit + taste + price fit, and the "Biggest closet gap" card picks the purchase that unlocks the most new outfits per dollar.

**Other features.** Quick-swap carousel, colour-aware Shuffle, before/after try-on slider, live weather (Open-Meteo) for Recommend and Pack, packing from your real clothes for any city's forecast, wear logging and cost-per-wear stats, try-on photo kept in memory only and auto-deleted after 24 h.

**Licence note.** `@imgly/background-removal` is AGPL-3.0. Keep this repo open source under a compatible licence, or swap it out.

## Layout

```
src/
  App.tsx                 shell: top bar, photo column, active tab (hash routes: #shop, #pack, ...)
  store.ts                Zustand store: selection, closet, outfits, scan count, render state, consent, photo
  data.ts                 seed closet, shop items, outfits, weather, destinations (prototype stand-ins)
  types.ts                Item / Outfit / Selection / PackRequest ...
  lib/color.ts            colour helpers + "goes with N of yours" heuristic
  api/tryon.ts            browser client -> our backend (mock mode, polling, friendly error copy)
  components/
    PhotoPreview.tsx      paper-doll layered preview, user photo upload, AI-generated label
    PhotoColumn.tsx       photo + weather chip + Shuffle / Save
    ItemCard.tsx, icons.tsx, ConsentModal.tsx, Toast.tsx, TopBar.tsx
  tabs/
    LockerTab.tsx         Home (tiles + Recommend) / Category (rail, grid, suggestions, Try this look) / Outfits
    ShopTab.tsx           search, Under $50, style, Filters panel, personalization bar
    ScanTab.tsx           drop zone, paste-a-link import, Cropped / Background removed / Auto-tagged
    PackTab.tsx           destination, days, bag, laundry, packing formula
    StatsTab.tsx          most worn + cost per wear, unworn 90 days, delete my photos
  api/importImage.ts      add clothes from a web link (image URL or product page)
  lib/slots.ts            slot keywords, used by Shop search and web-import tagging
  api/backend.ts          client for sessions, wardrobe, outfits, preferences, feedback, catalogue, credits
  sync.ts                 keeps wardrobe/outfits/preferences in the backend database
backend/index.mjs         the API server (routes, sessions, Clothsy proxy, credits, try-on jobs)
backend/db.mjs            SQLite (default) or Postgres (DATABASE_URL), schema in backend/schema.sql
backend/catalog.mjs       catalogue search/filters, product-page import and price verification
backend/userdata.mjs      sessions, wardrobe, outfits, profile, feedback, credits, jobs, cleanup
backend/ai.mjs            Claude: garment tagging + stylist (structured outputs)
backend/importImage.mjs   GET /api/import-image: fetches a web image or a page's og:image, safely
backend/catalog/seed.json demo catalogue (labelled demo)
backend/fixtures/         example responses for every route (the frontend contract)
backend/test/             end-to-end API tests
docs/API.md               API contract
src/lib/imaging.ts        background removal, crop, cutouts, upload prep
src/lib/recs.ts           shop ranking, closet-gap score, offline stylist
src/lib/weather.ts        Open-Meteo live weather + trip forecasts
src/tabs/StylistTab.tsx   AI stylist + inspiration recreate
```

## Adding clothes from the internet

On the Scan tab, paste a link into the box under the drop zone, or drag a photo onto the drop zone from a shop's website. Both kinds of link work:

- a direct image link (right-click a photo, then "Copy image address")
- a product page from most online shops (the page's main photo and title are used)

The image is fetched by `/api/import-image` (served by both `npm run dev` and `npm run server`), then goes through the same pipeline as a photo: background removal, crop, and AI tagging (the page title is used as a hint when AI is off). The route refuses non-web schemes and private, loopback and cloud-metadata addresses, and caps size (8 MB) and time (10 s). Put it behind sign-in before deploying publicly.

## Still stand-ins

- The shop catalogue is demo data until real products are imported (`npm run catalog -- import <url>`). It is labelled in the Shop tab. Use "+ Try on any product link" in Shop to try any real product.
- Seed closet items are colour swatches until you scan your own.
- Shoes, hats and bags show in the instant preview but aren't sent to Clothsy (top + bottom only).
- Pay-per-suggestion checkout is a demo (no payment).
- No accounts: a session is one browser's anonymous profile. Auth and production security hardening are deferred.
