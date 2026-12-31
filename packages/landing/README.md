# Season Sprint — Landing page

Static marketing site served at **https://www.seasonsprint.com** (apex
`seasonsprint.com` redirects here). The app lives separately at
**https://app.seasonsprint.com**.

Plain HTML and CSS, with no build step.

## Local preview

```bash
pnpm -F landing dev      # serves this folder on http://localhost:3000
```

## Files

- `index.html` — the landing page
- `downloads.html` — a notice at `/downloads`, for old links: the phone apps and
  desktop trackers that used to be there were retired in December 2026
- `404.html` — shown for addresses that don't exist
- `styles.css` — THE FINALS-inspired theme (mirrors `packages/web`)
- `assets/logo.svg` — brand logo (copied from `packages/web/public/logo.svg`)
- `assets/og-landing.png` — social preview image (`og:image`/`twitter:image` for
  `index.html`). A 2400×1260 (1.5× of 1600×840, the 1.91:1 ratio Discord/Twitter
  crop to) capture of the landing hero. Regenerate after a hero redesign with:
  `chromium --headless --hide-scrollbars --force-device-scale-factor=1.5 \
  --window-size=1600,840 --screenshot=assets/og-landing.png https://www.seasonsprint.com/`
- `assets/fonts/` — self-hosted Inter, Space Grotesk and JetBrains Mono (latin
  subset, variable woff2) with their SIL OFL licences
- `favicon.ico`
- `robots.txt` — allows all crawlers, points to the sitemap
- `sitemap.xml` — lists `/` for search engines
- `google*.html` — Google Search Console site-verification file (keep
  permanently; deleting it un-verifies the property)

All app CTAs point at `https://app.seasonsprint.com`.

`assets/shot-web.png` and `assets/shot-phone.png` are the web app with made-up
scores, at 1400×1030 and 560×1212.

---

## Hosting

A **static site on Render** with root directory `packages/landing`, build command
`pnpm -F landing build` (does nothing, but Render needs one) and publish directory `.`.
It deploys when a PR merges to `main`. The app is a separate Render site.

- **DNS** is at name.com. `www` is a `CNAME` to `season-sprint-landing.onrender.com`,
  `app` one to `season-sprint.onrender.com`.
- The apex `seasonsprint.com` is an `A` record to `216.24.57.1`, an address that all of
  Render shares. Which site answers there is decided by the custom domains in Render.
- **Redirects** are set in Render's dashboard, not in a file.
