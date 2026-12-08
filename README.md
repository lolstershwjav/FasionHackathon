# FitLocker

FitLocker is a game-inspired wardrobe organizer and virtual try-on demo for HackTheFashion Global '26. The React frontend works on GitHub Pages with IndexedDB. A separate Node service holds API credentials.

## Local setup

Use Node 24 and run:

```sh
npm ci
cp .env.example .env.local
npm run server
```

In another terminal run `npm run dev`. Without API keys, use the simulated try-on and the existing Stylist quick picks. Build with `npm run build` and open the production build with `npm run preview`. Production previews are offline demos unless `VITE_API_BASE` was set at build time. The Vite development server proxies API calls to port 8787.

## GitHub Pages and live try-on

1. In GitHub Settings → Pages, select **GitHub Actions**. The workflow builds Vite and deploys `dist`. Relative paths and hash navigation support the project URL.
2. Deploy `render.yaml` from a Render account with repository access, or create an equivalent Node web service. Use Node 24, `npm ci --omit=dev`, `npm run server`, and health path `/api/health`. The service reads `PORT` from its host and defaults to 8787 locally.
3. Set `CLOTHSY_API_KEY` to an active key in the hosting dashboard. Set `GEMINI_API_KEY` if live Stylist and AI garment tags are wanted (`ANTHROPIC_API_KEY` works as a fallback provider). Set `ALLOWED_ORIGINS=https://lolstershwjav.github.io` for the project site. Keep credentials on the server.
4. Set the GitHub Actions repository variable `API_BASE` to the backend HTTPS origin and rerun **Deploy to GitHub Pages**. Confirm `/api/status` reports `tryon: true` and run an authorized adult test photo with a photographed top or bottom.
5. For judging, warm up the service before the demo. Confirm the provider account has credits. Use the simulator for UI rehearsals.

### Faster try-ons and fewer API calls

- **Background preparation.** While the outfit is being chosen, FitLocker hashes the inputs, flattens and uploads the garment images (free uploads), and uploads the person photo once consent is given. Consent is now asked when the photo is added. Clicking **Try this look** starts the paid stage right away.
- **Progressive result.** The top-only stage appears as soon as it finishes, while the bottom is still being fitted. Polling starts after 1.2 s instead of 2.5 s.
- **Saved renders.** Each finished stage is downloaded through `/api/try-on/:id/image` and saved in IndexedDB for up to 7 days. Choosing an outfit that was already rendered for the same photo shows it instantly, with no credit. A saved top stage is reused as the starting point for any bottom, even after the provider's link has expired. **Delete my photos** wipes them.
- **Lean AI calls.** The stylist prompt sends short item refs (`c0`, `s3`) in pipe-separated lines, the top three learned preferences, at most 15 budget-filtered shop items, and the weather rounded to 5 °F. Tagging thumbs are 384 px and inspiration photos 768 px, read at low/medium media resolution, with minimal thinking and capped output. Identical requests are answered from caches on the device (tags by image digest, looks per session) and on the server (`AI_CACHE_TTL_MS`). `/api/status` reports call, cache-hit and token counts.

Clothsy takes one garment per job. FitLocker fits a top first, then uses that result as the person image for the bottom. The result shows which garments were processed. The second pass may alter the first garment. Shoes, headwear and bags appear in the 2D outfit preview. Each new stage can consume a provider credit. Session-only image and stage caching can reuse an unchanged top across bottoms. Uploaded files and result URLs expire, and FitLocker clears local photos, comparison looks and cache when replacing or deleting the personal photo.

The backend validates requests and responses, uses bounded timeouts and idempotency keys, and rate-limits paid calls. `CLOTHSY_DAILY_CREDIT_LIMIT` defaults to 24 new stages and `AI_DAILY_REQUEST_LIMIT` to 120 calls per rolling process window. The in-memory limits and polling handles reset on restart. Use one backend instance for this demo setup, and set provider budget limits independently. For a long-running public deployment, use persistent or shared quotas and job bookkeeping.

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

Open the Locker and use **Sample garments** to pick the black tee and blue jeans. The four sample flat lays are AI-generated for FitLocker and show garments only. On a deployed backend, use a photo of a consenting adult for the person input. Generate the first look and add it to comparison. Swap the blue jeans for khaki chinos, generate again, then save the preferred outfit. To demonstrate the scanner, photograph one garment you own and review it before adding it to the Locker.

For the 1–3 minute submission video, capture the public site, one scan, the two actual Clothsy results, and saving the preferred outfit. Show the garment inputs and explain that the backend submits one garment per stage and reuses the unchanged top. For screenshots, capture the Locker and the comparison with permission from the adult shown. Keep a simulation available for troubleshooting, and identify it as such.

Devpost's schedule places the submission window between December 8, 2026 at midnight ET and December 31 at 5 p.m. ET. This judge-demo preparation is pre-submission work. Keep a dated record of any significant in-window change and its test results for the entry.
