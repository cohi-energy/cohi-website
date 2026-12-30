# Cohi Landing Page

The marketing site for Cohi's bill-optimization app: free rate-plan checking and switching for homes and small businesses, and portfolio-wide energy-spend screening for multifamily owners and operators. Primary conversion is app signup (`app.cohi.energy/register`); secondary is the portfolio-review contact form.

## San Francisco EBO and California AB 802 benchmarking

The main menu opens the SF service at `/benchmarking`. The other primary pages
are `/benchmarking/ab-802` and `/benchmarking/compare`. Use these spellings
in links, the sitemap and metadata. Keep the HTML files and the legacy
aliases in `scripts/benchmarking-routes.mjs`. The deploy workflow also stages
the SF page as a directory index. Test the bare URL, slash and reload on the
actual host before switching ad destinations. A Pages redirect uses JavaScript
to preserve safe campaign tags and anchors. With scripts disabled the meta
refresh and direct link reach the destination without forwarding query data.
Only the destination loads analytics. Keep actual historical paths in reports.

Each filing service has Service data and a quote form at
`#benchmarking-contact`. Both use the shared form script. Their distinct
sources identify the landing page in the notification and the server-side
`benchmarking_inquiry` conversion. The header CTA must point at the local form
without `data-account-entry-link`, which would redirect to the billing app.

`benchmarking-brochure.html` and `benchmarking-brochure.css` are the editable
source for the one-page US Letter brochure at `assets/cohi-benchmarking.pdf`.
The brochure links to the existing San Francisco inquiry URL. This is a customer-facing marketing brochure, not an internal
report packet.

The two service pages list six companies whose buildings Cohi has benchmarked.
The names describe building-level experience. No company logos are used.
[FirstService Residential](https://www.fsresidential.com/california/),
[Action Property Management](https://www.actionlife.com/),
[Associa Northern California](https://www.associaonline.com/branch-locations),
[Powerstone Property Management](https://www.powerstonepm.com/),
[Structure Properties](https://structureproperties.com/) and Anvil Property
Management are the approved display names. The Anvil name was supplied directly.
Permission for public customer references is unverified.

## Service and comparison pages

The SF and energy address fields offer full SF addresses from the local
benchmarking API. Choosing one fills the field. Manual entry works if the
suggestion service is unavailable. Keep the best-effort notice and direct
SF Environment verification link visible on both tools.

- `benchmarking.html` checks an address or parcel once on submission. It keeps
  the official year and status visible above the optional quote. The city
  result can help select a service. It never determines state coverage.
  Only a verified SF entrance outside the current EBO list can suggest that
  filing may be unnecessary. An unknown address or a service failure cannot.
- `benchmarking/ab-802.html` puts gross versus conditioned area,
  deadlines, ownership and the 24-unit examples before the service walkthrough.
  A city check is optional and opens the SF page.
- `benchmarking/compare.html` at `/benchmarking/compare` compares a whole-building Site EUI with SF reports.
  Its address tool uses the private history snapshot. The manual comparison
  needs only `assets/energy-2025.json`. The HTML contains the table and example.
  Every filing-help link opens the same SF quote form.
- The [status and energy runbook](https://github.com/cohi-energy/cohi/blob/main/docs/billing/benchmarking-lookup.md)
  covers release order, live checks, data validation and the source audit.
  [SF organic measurement](https://github.com/cohi-energy/cohi/blob/main/docs/analytics/sf-organic.md) covers the 46
  search terms, evidence gaps and business metrics.

### Editing and testing

`index.html` owns the header, footer and shared asset versions. After changing
them, use `node scripts/sync-benchmarking-pages.mjs` from the repository root
to regenerate all three pages and the compatibility redirects. Update the shared
controls in `scripts/benchmarking-components.mjs`. The generator adjusts local navigation
and the quote action and omits the homepage tagline. The sync workflow rejects
stale generated markup, service metadata or brand files. Brand assets still
come from `scripts/sync-brand-assets.mjs`. Layout lives in `benchmarking.css`.
All pages use the homepage fonts, halftone, menu behavior and form script.

The December 2026 skyline decoration turns off at midnight Pacific on
January 1, 2027. Reduced motion keeps the artwork still. The default HTML
includes working email links when scripts cannot load.

The old letter band, checklist, reference-number walkthrough and universal
quote-first requirements have been replaced by the lookup, state comparison
and percentile flows. The browser checks cover those workflows, repeated and
failed requests, mobile and keyboard navigation, the shared footer, fonts and
the printable brochure. They run before the mirror with no live email or
analytics. Use the existing frontend image locally after `./scripts/dc.sh ensure`.

```bash
./scripts/dc.sh run --rm --no-deps \
  -v "$PWD/website:/app/website:ro" \
  -v "$PWD/brand/fonts:/app/brand/fonts:ro" \
  frontend node /app/website/tests/benchmarking.cjs
```

After changing brochure text or styles, regenerate the PDF using the vendored
brand fonts, then visually inspect the exported PDF before committing it:

```bash
./scripts/dc.sh run --rm --no-deps \
  -v "$PWD/website:/app/website" \
  -v "$PWD/brand/fonts:/app/brand/fonts:ro" \
  frontend node /app/website/tests/render-brochure.cjs
```

The exporter refuses a layout taller than one Letter page and requires all
three brand fonts to load. The PDF contains selectable text and live links.
It is a web/email/office-print asset, without commercial press bleed or CMYK
conversion. Stop the owned stack with `./scripts/dc.sh stop` when finished.

### Sources for the approved copy

- [SF Environment](https://www.sfenvironment.org/benchmarking-overview) and
  its [FAQ](https://www.sfenvironment.org/benchmarking-faq) explain the May 1
  deadline, the local size thresholds and when a single filing covers both rules.
- The [California Energy Commission](https://www.energy.ca.gov/programs-and-topics/programs/building-energy-benchmarking-program/building-energy-benchmarking)
  explains the June 1 deadline, unit count, area and exemptions. Its
  [recognized local programs](https://www.energy.ca.gov/programs-and-topics/programs/building-energy-benchmarking-program/exempted-local-benchmarking)
  include San Francisco. Verify program changes with both agencies before each
  filing season.
- [SF Environment's directory](https://www.sfenvironment.org/help-benchmarking)
  is the source of the consultant link. Keep the listing separate from a city endorsement.

## Filing guide, not-found page, phone and structured data

`sf-benchmarking-guide.html` explains how to file under the San Francisco
ordinance, at `/sf-benchmarking-guide`. Its quote buttons go to the SF page's
form, and its sources list names every page it relies on. It and `404.html`
share `benchmarking-guide.css`.

**The filing guide is held back.** It is served at its address, but it carries
`<meta name="robots" content="noindex">`, it is not in `sitemap.xml`, and no
other page or script names it. `FILING_GUIDE_RELEASED` in
`scripts/tests/test-website-contact-form.mjs` is the switch: the static test
requires the pages to be in the state it names, held while it is `false`.
Leave `robots.txt` open to the guide while it is held, because a crawler that
may not fetch the page never reads its `noindex`.

**Releasing the filing guide** is one change, in a single commit:

1. Set `FILING_GUIDE_RELEASED` to `true` in the static test.
2. Delete the guide's `<meta name="robots" content="noindex">` line.
3. Add `https://cohi.energy/sf-benchmarking-guide` to `sitemap.xml`, with the
   release date as its `lastmod`.
4. In `benchmarking.html`, under the question "Which San Francisco buildings
   need benchmarking?", add this after the answer's last paragraph:
   `<p><a class="sf-link" href="sf-benchmarking-guide">How to file it yourself, step by step</a></p>`
5. In `index.html`, end the portfolio card's benchmarking sentence with
   `, or follow our <a href="sf-benchmarking-guide">San Francisco filing guide</a>.`
   in place of its closing `.`.
6. In `404.html`, add
   `<li><a class="bm-text-link" href="/sf-benchmarking-guide">How to file under San Francisco&rsquo;s energy benchmarking ordinance</a></li>`
   after the San Francisco service page's link.
7. In `posthog.js`, add `/sf-benchmarking-guide` and
   `/sf-benchmarking-guide.html` to `COHI_LANDING_PATHS`, so a first visit that
   starts there keeps its address.
8. Run `node scripts/sync-benchmarking-pages.mjs`, which copies the new answer
   into the page's structured data.
9. Reread the SF Environment pages listed below on the release day, correct
   anything that changed, and set the guide's "Program guidance reviewed" date
   and its `dateModified` to that day. Then run the static test and the
   browser check.

`404.html` is what GitHub Pages serves at any address with no file, so it names
every link, image, stylesheet and script from the root (`/styles.css`, not
`styles.css`), carries `noindex`, stays out of the sitemap and links the
homepage and both service pages (and the guide, once it is released). Its hero
stretches so the footer sits at the bottom of a tall window. The local preview
server in `tests/serve.cjs` answers a missing path with it too.

The phone number, (415) 379-0018, appears as a `tel:+14153790018` link in the
footer of every page that has one, and in the guide's closing section. The
three generated pages take theirs from the homepage footer. The header and the
print brochure have none. Each link carries `data-cta-destination="phone"` and
a `data-cta-location` unique on its page (`footer_phone`, `guide_help_phone`),
and the number matches the homepage Organization's `telephone`.

Structured data: the homepage Organization names a square logo,
`assets/cohi-logo.png` (512 x 512, the mark from `assets/brand/logo-dark.svg`
on the brand background `#faf8f1`; it is not generated, so redraw it by hand if
the mark changes), the company's LinkedIn page in `sameAs`, and San Francisco
as `areaServed`. The generator gives each service page a Service, then a second
block with a BreadcrumbList and a FAQPage whose questions and answers are the
visible ones, word for word. Write curly quotes in those answers as themselves:
the generator reads `&amp;` and stops at any other HTML entity. The guide
carries Article and BreadcrumbList, written by hand.

Sources for the guide, read on SF Environment's own site on December 3, 2026:

- [Ordinance overview](https://www.sfenvironment.org/san-franciscos-existing-buildings-ordinance):
  the ordinance's three requirements. Energy benchmarks are due annually on
  May 1; nonresidential buildings need an energy audit by a qualified
  professional every five years; commercial buildings of 50,000 sq ft or more
  must use 100% renewable electricity. Coverage: nonresidential 10,000 sq ft or
  more heated or cooled, multifamily residential 50,000 sq ft or more.
- [Building ordinance page](https://www.sfenvironment.org/existing-buildings-energy-performance-ordinance):
  "The 2025 Annual Energy Benchmark is due May 1, 2026"; one SF benchmark also
  satisfies AB 802. **The guide's May 1, 2027 date for the 2026 benchmark is
  derived** from that sentence and the overview's "due annually on May 1": on
  December 3, 2026 the filing instructions had no 2026 report template yet.
  When SF Environment posts it, confirm the date and update the guide's
  "Program guidance reviewed" line.
- [Filing instructions](https://www.sfenvironment.org/energy-benchmarking-compliance-san-francisco):
  the seven steps the guide restates. PG&E's [Building Benchmarking
  Portal](https://www.pge.com/benchmarking) sends utility data to Portfolio
  Manager at no cost and is the recommended route; SFPUC customers request
  theirs from the SFPUC by email, at the address the instructions give (the
  site links the instructions rather than printing the address, which the
  repository identifier guard would flag). The assessor's parcel number goes in the
  "San Francisco Building ID" field, several separated by a space. Each
  reporting year, this year and past years back to 2019, has its own report
  link; fix every alert before sending, then Send Response, E-Sign and Send
  Data. pge.com is therefore an allowed outbound host in the static test.
- [Benchmarking FAQ](https://www.sfenvironment.org/benchmarking-faq): no
  extensions; each building has complied, not complied or qualified for an
  exemption, and compliance status is public on DataSF; the ENERGY STAR receipt
  and SF Environment's confirmation email; why reports are sent back (temporary
  values, default values, fewer than 12 months, energy use intensity or score
  out of bounds). Its temporary-values answer still names a use detail that
  begins after January 1, 2014, a date left from the program's early years;
  the guide states the rule for the reporting year being filed instead. It
  lists the exemptions (sale, tenant turnover, vacancy, under 10,000
  sq ft, demolition). The same FAQ says PG&E does not provide whole-building
  aggregated data, so the guide says "utility data" and sends owners to the
  portal the filing instructions name, without calling it aggregated.
- [Renewable electricity](https://www.sfenvironment.org/100-renewable-electricity-commercial-buildings-ordinance):
  commercial buildings of 50,000 gross sq ft or more, phased in by size
  (500,000 or more by the end of 2022, 250,000 by the end of 2024, 50,000 by
  the end of 2030); CleanPowerSF SuperGreen, SFPUC Hetch Hetchy Power and PG&E
  Solar Choice are the named routes; multifamily and mixed-use residential
  buildings are not covered. The overview and this page give different dates
  for the compliance paperwork, so the guide leaves those dates out.
- [Strategic Decarbonization Assessment](https://www.sfenvironment.org/strategic-decarbonization-assessment-sda):
  an SDA fulfills the audit requirement.

None of these pages publishes a penalty amount, so the guide states none.

## Repository Ownership

This site is authored in `cohi/website` and mirrored to `cohi-energy/cohi-website` for GitHub Pages deployment.

- **Source of truth:** `cohi/website`
- **Deploy target:** `cohi-website/master`
- **Policy:** Direct edits in `cohi-website` are emergency-only and should be pulled back into `cohi` with `git subtree`

## Setup

### Configuration

Configuration is handled via GitHub Secrets for production deployment (keeps API keys secure).

#### For Local Development:

Run the dev script:
```bash
./dev.sh
```

This handles everything automatically. If you need to manually configure, edit `config.js` with:
- `POSTHOG_API_KEY`: Your PostHog API key (starts with `phc_`)
- `POSTHOG_HOST`: `https://us.i.posthog.com`
- `GOOGLE_MAPS_API_KEY`: optional, the contact form's address suggestions (the
  `cohi-website` browser key allows `http://localhost:8001`; left as the
  placeholder, the address field is plain text)

**Note:** `config.js` is gitignored and will not be committed to the repository.

#### For Production (GitHub Pages):

Secrets are injected at build time in the standalone `cohi-website` repository after the subtree sync completes. See [Deploying to GitHub Pages](#deploying-to-github-pages) below.

### Contact Form

The contact form posts to the app's own API, which stores the submission and
emails it to us. `navigation.js` resolves the app origin at runtime
(`https://app.cohi.energy` in production); its only setting is the optional
`GOOGLE_MAPS_API_KEY` for address suggestions.

Before submission, `turnstile.js` reads the public sitekey from
`GET /api/contact/turnstile`. The app waitlist bundles this same file.
Cloudflare Managed mode shows a check only when interaction is needed.
The API owns both keys and enforcement. Keep the secret out of this site.
See [setup and rollout](https://github.com/cohi-energy/cohi/blob/main/docs/website-contact-form.md#turnstile-setup-and-rollout).

`POST /api/contact/submissions` persists the submission, emails the whole thing
to the team with `reply_to` set to the visitor, and sends the visitor a branded
acknowledgement. The handler in `script.js` inspects the response and only shows
success when the app accepted it. All three forms require a building address.
The API checks public parcel data before saving the inquiry. A nonmatch
redirects to an opt-in waitlist without forwarding any form values. An
unavailable lookup keeps the form filled for a retry.

This replaced a Google Apps Script Web App that appended a row to a Google
Sheet. That path sent no mail, silently dropped the phone number, and was posted
to with `mode: 'no-cors'`, so its response was opaque and a failed write still
showed the visitor a success message. Do not reintroduce a `no-cors` sink here.

Submissions are visible in the app's admin dashboard, in the **Contact**
section. Full reference: [docs/website-contact-form.md](https://github.com/cohi-energy/cohi/blob/main/docs/website-contact-form.md).

To exercise the form locally you need the API running, because the form now
posts to it. From this directory:

```bash
(cd .. && ./scripts/dc.sh up -d)
```

```bash
./dev.sh
```

Two details worth stating: `./scripts/dc.sh` lives at the repository root, not
here, so it needs the `cd ..`. And the stack takes port 8000 for the API, which
is why `./dev.sh` serves on 8001 by default. Any port except 5173 and 5174 (the
app's own, which navigation.js maps back to the marketing site) works for the
form: it posts through the Vite dev server on 5173, which proxies `/api` and answers CORS
for any `localhost` origin itself. If your stack serves the frontend over HTTPS
(`DEV_APP_SCHEME=https` or local certificates), set
`APP_BASE_URL = 'https://localhost:5173'` in `config.js`: the page otherwise
copies its own `http` scheme and posts to a TLS listener over plain HTTP.

### PostHog Analytics

The site includes PostHog analytics for user tracking with cross-subdomain support between cohi.energy and app.cohi.energy.

#### Features:
- **Cross-subdomain identity**: PostHog's id cookie is shared on `.cohi.energy`, so a browser the app identified visits the site as that person (one person per browser), and the app links an anonymous visitor's website history to their person when they sign in
- **Automatic pageviews** on both production hosts can create a PostHog profile
  under a signed-out visitor's random ID. The website filters first-visit URLs
  from the shared cookie so it cannot resend an app invite link. Keep
  `COHI_LANDING_PATHS` in `posthog.js` current when adding public pages.
  [PostHog charges the identified event rate](https://posthog.com/docs/data/anonymous-vs-identified-events)
  for these visits even if the visitor never signs in.
- **Privacy-safe explicit events**: Autocapture and session recording are disabled; heatmaps (clicks, pointer movement and scroll depth) and CTA clicks are on; the contact form's event is recorded by the app server
- **Privacy signals**: a browser that sends Do Not Track or Global Privacy Control loads no PostHog at all, as in the app; it covers that browser only
- **Lead/account correlation**: When analytics is allowed, a contact form submission carries the visitor's PostHog ids and then calls the app's lead-correlation endpoint, which returns `lead_id` and an HMAC email hash; the app server, not the browser, sets the email and name on the PostHog person. Correlation must never block the submission.

#### Setup:
1. Get your PostHog API key from [PostHog](https://posthog.com) (starts with `phc_`)
2. For local dev: add to `config.js`:
   - `POSTHOG_API_KEY` - Your API key
   - `POSTHOG_HOST` - `https://us.i.posthog.com`
3. For production: add as GitHub Secrets (see [Deploying to GitHub Pages](#deploying-to-github-pages))

#### PostHog Dashboard Config:
Ensure both domains are in the Authorized Domains list:
- `https://cohi.energy`
- `https://app.cohi.energy`

#### Helper Functions:
- `trackCTAClick(destination, ctaLocation)` - Track CTA button clicks (for future app.cohi.energy links)
- `cohiAnalyticsAllowed()` - False when PostHog is not running on this host (Do Not Track or GPC among the reasons), or the visitor opted out

PostHog loads only on `cohi.energy` and `www.cohi.energy`; set `POSTHOG_DEV_ENABLED = true` in a local `config.js` to test locally (events land in the production project). The contact form's `contact_form_submitted` event is recorded by the app server. Events and privacy rules: `docs/analytics/` in the main repo.

## Viewing Locally

All day-to-day website development now happens from `cohi/website`.

### Quick Start (Recommended)
```bash
./dev.sh
```

This script will:
1. Create `config.js` from template if it doesn't exist
2. Prompt you to fill in credentials if needed
3. Start a local server on `http://localhost:${PORT:-8001}`

To serve on another port:

```bash
PORT=8002 ./dev.sh
```

### Editing Workflow

This site is plain HTML, CSS, and JavaScript. There is no Vite-style hot module reloading for `website/`.

- Edit files in `website/`
- Save your changes
- Refresh the browser to see the update immediately
- Keep `config.js` local and uncommitted

### Section Animations

All section animations (hero skyline, bill-to-chart, plan-compare deck, admin checklist, monitoring timeline, house fill) are hand-written CSS/SVG driven by `script.js` scroll observers. There is no build step; edit `styles.css` and refresh.

### Optional Live Reload

If you want automatic browser refresh while editing, run:

```bash
npx browser-sync start --server --files "*.html,*.css,*.js,assets/**/*" --startPath index.html --port 8001 --no-open
```

This is optional and separate from `./dev.sh`.

### Manual Setup
If you prefer manual setup:

1. Copy template: `cp config.template.js config.js`
2. Edit `config.js` with your credentials
3. Start server:
   ```bash
   node tests/serve.cjs 8001
   ```
4. Open http://localhost:8001

## Deploying to GitHub Pages

Deployment is automated via GitHub Actions. The workflow injects secrets at build time, keeping API keys secure.

### Source of Truth

Day-to-day website changes should be made in `cohi/website`, not directly in `cohi-website`.

1. Edit files under `cohi/website`
2. Merge those changes to `cohi/main`
3. Let `.github/workflows/sync-website-subtree.yml` mirror the subtree to `cohi-website/master`
4. Let the standalone `cohi-website` GitHub Pages workflow deploy the updated site

If the subtree sync ever fails, first verify that the `website-sync` environment in `cohi` still holds `SUBREPO_DEPLOY_KEY`, that its public half is still a deploy key with write access on `cohi-energy/cohi-website`, and that deploy keys may bypass the ruleset protecting `master`. A host key error means GitHub rotated its SSH keys: update the keys pinned in the workflow, as the root README's "Website Subtree Sync (GitHub Pages)" setup describes.

### Initial Setup (One-time)

1. **Add GitHub Secrets**
   - Go to the `cohi-website` repository on GitHub
   - Click **Settings** → **Secrets and variables** → **Actions**
   - Add the following secrets:
     - `POSTHOG_API_KEY` - Your PostHog API key (starts with `phc_`)
     - `POSTHOG_HOST` - PostHog host URL (`https://us.i.posthog.com`)

2. **Enable GitHub Pages with Actions**
   - In `cohi-website`, go to **Settings** → **Pages**
   - Under **Source**, select **GitHub Actions**

3. **Add the subtree sync deploy key**
   - Follow the root README's "Website Subtree Sync (GitHub Pages)" setup: a deploy key with write access on `cohi-website`, its private half stored as `SUBREPO_DEPLOY_KEY` in the `website-sync` environment of `cohi`

### Deploying

Normal deployments flow through `cohi`:

```bash
git add website
git commit -m "Update marketing site"
git push origin main
```

The sync workflow will push `website/` to `cohi-website/master`, and the standalone repository will then deploy to GitHub Pages.

### Emergency Recovery

If someone makes an emergency fix directly in `cohi-website`, pull it back into `cohi` immediately:

```bash
git remote add cohi-website https://github.com/cohi-energy/cohi-website.git
git fetch cohi-website master
git subtree pull --prefix=website cohi-website master --squash
```

### Emergency Direct Deploys

Direct pushes to `cohi-website/master` still trigger Pages deployment, but they should be treated as exceptions:

```bash
# Run in the standalone cohi-website repository
git add .
git commit -m "Emergency website fix"
git push origin master
```

After any emergency direct deploy, sync the fix back into `cohi/website` so the canonical source does not drift.

The `cohi-website` GitHub Action will:
1. Generate `config.js` from secrets
2. Deploy to GitHub Pages

Your site will be live at: `https://cohi.energy` (or your configured domain)

## File Structure

```
cohi/website/
├── index.html           # Main HTML file (all copy is in the HTML itself)
├── benchmarking.html    # San Francisco benchmarking service page
├── benchmarking/ab-802.html # AB 802 benchmarking service page
├── benchmarking/compare.html  # Compare a building's energy use
├── sf-benchmarking-guide.html  # How to file under the San Francisco ordinance (held back)
├── 404.html             # Not-found page (root-relative links, noindex)
├── styles.css           # Stylesheet (built entirely on assets/brand/brand.css tokens)
├── script.js            # Scroll animations, form handling, CTA tracking, mobile nav
├── navigation.js        # Auth-aware app links (register vs /app)
├── posthog.js           # PostHog analytics tracking
├── config.template.js   # Config template with placeholders (committed)
├── config.js            # Local generated config with secrets (gitignored)
├── dev.sh               # Local development script
├── robots.txt           # Crawl policy + sitemap pointer
├── sitemap.xml          # Every public page (not 404.html)
├── assets/brand/        # GENERATED brand tokens + lockups (never edit by hand;
│                        #   edit brand/tokens.js and run scripts/sync-brand-assets.mjs)
├── assets/og-image.png  # Social preview card (1200x630)
├── assets/cohi-logo.png # Square logo named in the homepage structured data
├── .github/
│   └── workflows/
│       └── deploy.yml   # Workflow mirrored to cohi-website for GitHub Pages deploys
└── README.md            # This file
```

## Contact Form

The contact form posts to the app API, which stores the submission and emails it
to the team and the visitor. See [Contact Form](#contact-form) above for how it
works, or [docs/website-contact-form.md](https://github.com/cohi-energy/cohi/blob/main/docs/website-contact-form.md) for the
full reference.

Required fields (marked with a red asterisk):
- Name
- Email
- Building address (typed or selected from suggestions)
- Message

Optional fields:
- Phone number (a US number when given)

Each field is checked when the visitor leaves it and on submit, with its own
message under it. The rules are in
[docs/website-contact-form.md](https://github.com/cohi-energy/cohi/blob/main/docs/website-contact-form.md#fields).

There is also a hidden `reference_code` honeypot field (sent to the API as
`company_website`), named after nothing autofill fills. Real users never see or
tab to it, so any value means a bot, and the API drops those submissions.
