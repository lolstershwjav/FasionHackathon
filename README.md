# FitLocker (prototype)

A React + TypeScript build of the FitLocker UI spec: a game-locker style virtual wardrobe on top of the Clothsy try-on API.

## Run it

Needs Node.js 20.12+.

```
npm install
cp .env.example .env.local   # add CLOTHSY_API_KEY and ANTHROPIC_API_KEY (both optional)
npm start                    # API server on :8787 + app on http://localhost:5173
```

- **No keys:** everything works with simulated try-ons and built-in (rule-based) styling and tagging.
- **CLOTHSY_API_KEY:** real try-ons switch on automatically. A look renders by chaining: the top on your photo, then the bottom on that result (1 credit per step). Steps are cached for 23 h, so re-rendering is free. Set `VITE_TRYON_MOCK=true` to force simulation while building UI.
- **ANTHROPIC_API_KEY:** Claude tags scanned clothes and powers the Stylist (outfits, inspiration-photo recreation, shop picks).

Keys are read only by `server/`; the browser never sees them.

## Deploy to GitHub Pages

**Live site:** https://lolstershwjav.github.io/FasionHackathon/

Every push to `main` builds and deploys automatically (`.github/workflows/deploy.yml`). One-time setup: in the repo go to **Settings > Pages** and set **Source** to **GitHub Actions**. You can also redeploy any time from the **Actions** tab ("Deploy to GitHub Pages" > Run workflow).

GitHub Pages only serves static files, so the Pages build runs **without the backend**: simulated try-ons, built-in styling and tagging, and web-link import only for image hosts that allow it. Background removal, weather, the closet and everything else work fully in the browser.

**Optional: real try-ons and AI on the Pages site.** Host `server/` anywhere that runs Node (Render, Railway, Fly.io, a VPS) with `CLOTHSY_API_KEY`, `ANTHROPIC_API_KEY` and `ALLOWED_ORIGINS=https://lolstershwjav.github.io`. Then add a repository variable `API_BASE` (Settings > Secrets and variables > Actions > Variables) set to the server's URL, e.g. `https://fitlocker-api.onrender.com`, and redeploy. Never put API keys in `VITE_*` variables: those end up in the public bundle.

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
server/index.mjs          Node proxy that holds the keys (Clothsy try-on + routes)
server/ai.mjs             Claude: garment tagging + stylist (structured outputs)
server/importImage.mjs    GET /api/import-image: fetches a web image or a page's og:image, safely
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

- The shop catalogue is seed data without product photos. Use "+ Try on any product link" in Shop to try real products.
- Seed closet items are colour swatches until you scan your own.
- Shoes, hats and bags show in the instant preview but aren't sent to Clothsy (top + bottom only).
- Pay-per-suggestion checkout is a demo (no payment).
