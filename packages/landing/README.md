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
scores, at 1400×1040 and 560×1212.

---

## Deploy: split www (landing) from app (the Vue app)

The goal: landing page on `www.seasonsprint.com` + apex, the existing app on
`app.seasonsprint.com`. Hosting is **Render**; DNS is at the domain's DNS host.

The app's Render service is `season-sprint.onrender.com`. The apex
`seasonsprint.com` is an A record to `216.24.57.1` — Render's **shared** apex IP
that routes by hostname, so which service answers for the apex is decided by the
custom-domain assignment inside Render, not by the IP. Leave every `mc.*` and
`clerk`/`accounts`/`clk*`/`clkmail` DNS record untouched.

### 1. Move the existing app to `app.seasonsprint.com`

In the **Render** dashboard, open the app service (`season-sprint`, the
`packages/web` build):

- **Settings → Custom Domains**: add `app.seasonsprint.com`, then remove
  `www.seasonsprint.com` and `seasonsprint.com`.
- In **DNS**: add a `CNAME` record `app.seasonsprint.com` →
  `season-sprint.onrender.com`.

No code change is needed for the app. It reads the API base from
`VUE_APP_API_BASE_URL` (set in Render); the server uses open CORS, so serving
from the `app.` subdomain does not break API calls.

### 2. Create a Render static site for this landing page

New **Static Site** in Render, pointed at this repo:

- **Root Directory:** `packages/landing`
- **Build Command:** `pnpm -F landing build` (does nothing, but Render needs one).
- **Publish Directory:** `.`
- **Custom Domains:** add `seasonsprint.com` **and** `www.seasonsprint.com`.

Note the `*.onrender.com` hostname Render assigns this new site, then in **DNS**:

- Change `www.seasonsprint.com` `CNAME` from `season-sprint.onrender.com` to the
  new landing site's `<new-landing>.onrender.com` target.
- Leave the apex A record `seasonsprint.com → 216.24.57.1` as-is. Moving the
  `seasonsprint.com` custom domain from the app service to the landing site (in
  Render) is what re-points the apex.

### 3. Update Clerk allowed origins

In the **Clerk dashboard** (production instance for `clerk.seasonsprint.com`),
add `https://app.seasonsprint.com` to the allowed origins / redirect URLs so
sign-in keeps working after the app moves to the subdomain.

### Cutover order (avoids downtime)

1. Add `app.seasonsprint.com` to the app + its DNS record; confirm the app
   loads there.
2. Update Clerk origins; confirm sign-in works on `app.`.
3. Deploy this landing site and attach `www` + apex; flip the DNS records.
