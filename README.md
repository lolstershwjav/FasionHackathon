# FitLocker

FitLocker is a game-inspired wardrobe organizer and virtual try-on demo for HackTheFashion Global '26. The React frontend works on GitHub Pages with IndexedDB. A separate Node service holds API credentials.

## Local setup

Use Node 24 and run:

```sh
npm ci
cp .env.example .env.local
npm run server
```

In another terminal run `npm run dev`. Without AI keys, the Stylist uses built-in quick picks; without the Clothsy key, try-on stays simulated. Set `GEMINI_API_KEY` in `.env.local` to enable Gemini tagging and outfit recommendations. Build with `npm run build` and open the production build with `npm run preview`. Production previews are offline demos unless `VITE_API_BASE` was set at build time. The Vite development server proxies API calls to port 8787.

## GitHub Pages and live try-on

1. In GitHub Settings → Pages, select **GitHub Actions**. The workflow builds Vite and deploys `dist`. Relative paths and hash navigation support the project URL.
2. Deploy `render.yaml` from a Render account with repository access, or create an equivalent Node web service. Use Node 24, `npm ci --omit=dev`, `npm run server`, and health path `/api/health`. The service reads `PORT` from its host and defaults to 8787 locally.
3. Set `CLOTHSY_API_KEY` and `GEMINI_API_KEY` in the Render environment. Gemini is the primary provider for AI garment tagging and the Stylist. Optionally set `ANTHROPIC_API_KEY` as a fallback when Gemini is not configured. Set `ALLOWED_ORIGINS=https://lolstershwjav.github.io` for the project site. Keep all credentials on the server.
4. Set the GitHub Actions repository variable `API_BASE` to the backend HTTPS origin and rerun **Deploy to GitHub Pages**. Confirm `/api/status` reports `tryon: true` and `ai: true` with `aiProvider: Gemini`; test wardrobe scanning, a daily fit, a windy/beach request, and an anchor-piece outfit.
5. For judging, warm up the service before the demo. Confirm the provider account has credits. Use the simulator for UI rehearsals.

Clothsy takes one garment per job. FitLocker fits a top first, then uses that result as the person image for the bottom. The result shows which garments were processed. The second pass may alter the first garment. Shoes, headwear and bags appear in the 2D outfit preview. Each new stage can consume a provider credit. Session-only image and stage caching can reuse an unchanged top across bottoms. Uploaded files and result URLs expire, and FitLocker clears local photos, comparison looks and cache when replacing or deleting the personal photo.

The backend validates requests and responses, uses bounded timeouts and idempotency keys, and rate-limits paid calls. `CLOTHSY_DAILY_CREDIT_LIMIT` defaults to 24 new stages and `AI_DAILY_REQUEST_LIMIT` to 120 calls per rolling process window. The in-memory limits and polling handles reset on restart. Use one backend instance for this demo setup, and set provider budget limits independently. For a long-running public deployment, use persistent or shared quotas and job bookkeeping.

## Gemini personal stylist

The Stylist uses Gemini 3.8 Flash structured JSON output to recommend outfits from owned wardrobe items, with current temperature, conditions, wind and rain probability. Users can choose an owned anchor item, request an occasion or vibe, receive optional accessory ideas, and reject an item, style, color, clothing type or accessory category. Rejections are saved with the local wardrobe preferences and included in future AI requests. The browser sends wardrobe metadata to the backend, never the Gemini key. Garment photos are sent to the backend for tagging, and an optional inspiration photo is sent only when the user requests look recreation.

## Default test locker

The public site starts with 95 owned demo pieces: 25 shirts, 25 pants, 30 accessories (15 shoes and 15 bags), and 15 headwear items. Each item uses a real Pexels clothing/accessory photograph, referenced in `src/testLocker.ts` and listed in `public/test-locker/manifest.json`. Images are served from the Pexels CDN under the Pexels License. Existing prototype wardrobes are upgraded once while user-added pieces, preferences and saved outfits are retained. The sample items are for testing and do not represent real product listings.

## Wardrobe and privacy

- Scan individual pieces or a batch. Review each result, correct its category or name, and decide whether to add it. Duplicate warnings compare exact file and processed image data, plus visual similarity for new scans with matching colors and categories.
- In Locker, use category **Edit** to change an item's details. Search supports phrases such as “black shirts,” “winter jackets,” “clothes I rarely wear” and “under $50.” “Rarely” matches items with at most two recorded wears.
- Save up to three generated looks for side-by-side comparison. Saving a preferred outfit keeps the selection in the Locker. Try-on photos and generated images stay in the current tab, with a maximum 24-hour local lifetime. Clearing the tab's copies doesn't change Clothsy's retention.
- Use **Wore it** to record owned garments once per local day. Statistics has an undo for the latest log, cost-per-wear and reuse metrics. Profile also links to travel forecasts, owned packing suggestions and a checklist.
- Use **Profile → Export wardrobe** to create a JSON backup. Restore replaces the local wardrobe after confirmation. Backups contain garment images and wardrobe metadata, along with outfits, preferences and wear history. Personal try-on photos, results and cloud credentials are excluded.
- Optional cloud transfer uses manual upload and download with a private wardrobe key. Set `WARDROBE_INVITE` and `WARDROBE_DB_PATH` on a backend with a persistent SQLite volume. Free Render web services have ephemeral disks, so the blueprint leaves sync disabled. Create a cloud wardrobe with the invite, save the generated key privately, and use it to download on another device. Simultaneous edits cause a revision conflict. Export local edits before downloading a newer cloud copy. IndexedDB continues to work offline.

## Hackathon timeline and image quality

These upgrades were prepared before the published December 8–31 event. Devpost requires existing projects to receive significant updates after the submission period opens and to explain them in the entry. Log eligible updates by commit and date after the actual opening. Follow the [official rules](https://hackthefashion-global-26.devpost.com/rules), including consent from adults whose images are used.

For a real Clothsy quality check, use consented adult photos and test top-only, bottom-only, then both stage orders using the same garments. Compare garment color and pattern, silhouette, preservation of the other garment, and artifacts around hands and edges. Record timings and failed jobs separately from simulated or cached runs. Review the [Clothsy API documentation](https://clothsyai.fabricvton.com/docs/api).

## Judge demo

Open the Locker and use the 95-piece default test wardrobe. The category tiles show the exact counts; use **Sample garments** to pick the black tee and blue jeans. The default locker thumbnails are real stock photos from Pexels; some are product/flat-lay photos and some show garments being worn. On a deployed backend, use a photo of a consenting adult for the person input. Generate the first look and add it to comparison. Swap the blue jeans for khaki chinos, generate again, then save the preferred outfit. To demonstrate the scanner, photograph one garment you own and review it before adding it to the Locker.

For the 1–3 minute submission video, capture the public site, one scan, the two actual Clothsy results, and saving the preferred outfit. Show the garment inputs and explain that the backend submits one garment per stage and reuses the unchanged top. For screenshots, capture the Locker and the comparison with permission from the adult shown. Keep a simulation available for troubleshooting, and identify it as such.

Devpost's schedule places the submission window between December 8, 2026 at midnight ET and December 31 at 5 p.m. ET. This judge-demo preparation is pre-submission work. Keep a dated record of any significant in-window change and its test results for the entry.

## Submission-window update · December 8, 2026

[Commit 4b16ef5](https://github.com/lolstershwjav/FasionHackathon/commit/4b16ef585d2128b58842e7711a65d033469562ae) adds **Style this piece** to the Locker. Pick an owned garment or choose an underused piece from Wardrobe Stats. FitLocker proposes up to two combinations from the current wardrobe, keeping the chosen piece in both. It ranks matches by color compatibility and uses garment photo availability to break ties. Use **Try on and compare** on each look to queue Clothsy renders one at a time, or add free outfit previews. In **Compare looks**, pick and save the preferred outfit.

Verified December 8 after [submissions opened](https://hackthefashion-global-26.devpost.com/details/dates). The production build passed. Chromium checks at 320, 375, 768, and 1440 pixels covered underused-piece selection, distinct looks, free previews, saving and reloading an outfit, consent cancellation and acceptance, and clearing photos and renders. A simulated API verified that two consecutive try-ons reuse the first top render and that a credit-exhaustion response leaves the free preview available. Separate logic checks covered sparse, owned-only wardrobes and the 90-day threshold. The deployed backend reported try-on enabled. An actual Clothsy render requires an adult photo and consent, so the checks used no live credits.
