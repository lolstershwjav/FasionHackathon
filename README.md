# FitLocker (prototype)

A React + TypeScript build of the FitLocker UI spec: a game-locker style virtual wardrobe on top of the Clothsy try-on API.

## Run it

Needs Node.js 18+.

```
npm install
npm run dev          # http://localhost:5173
```

Try-on renders are **simulated** by default, so no credits are spent. To use the real API:

```
# .env.local
VITE_TRYON_MOCK=false
```

```
CLOTHSY_API_KEY=your-key npm run server   # proxy on :8787; Vite forwards /api to it
```

Before spending credits, check the upstream paths and field names at the top of `server/index.mjs` against https://clothsyai.fabricvton.com/docs/api. They are placeholders.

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
server/index.mjs          zero-dependency Node proxy that holds the Clothsy key
server/importImage.mjs    GET /api/import-image: fetches a web image or a page's og:image, safely
```

## Adding clothes from the internet

On the Scan tab, paste a link into the box under the drop zone, or drag a photo onto the drop zone from a shop's website. Both kinds of link work:

- a direct image link (right-click a photo, then "Copy image address")
- a product page from most online shops (the page's main photo and title are used)

The image is fetched by `/api/import-image`. `npm run dev` serves it, and so does `npm run server`. The item keeps a link to the original image rather than a copy, which also gives the Clothsy try-on the public HTTPS garment URL it needs. The route refuses non-web schemes and private, loopback and cloud-metadata addresses, and caps size (8 MB) and time (10 s). Put it behind sign-in before deploying publicly.

## Still stand-ins (spec §15)

- Paper-doll figure instead of a photo (users can upload their own via the camera button).
- Colour swatches instead of garment cutouts. Set `imageUrl` on items to show real images; the real try-on needs a public HTTPS `imageUrl`.
- Hard-coded weather, shop items and wear stats.
- Recommend uses a simple light/dark scoring rule.
- Real try-on renders only the shirt. How to chain pants and shoes is still an open question (spec §16).
- A wear is logged when an outfit is saved.
- Everything is in memory, so a reload resets it.
