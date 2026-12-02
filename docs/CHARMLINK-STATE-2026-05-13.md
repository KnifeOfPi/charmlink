# Charmlink — State of the Repo (Resume Doc, 2026-05-13)

This is the "pick it up cold weeks later" doc. Reads top-to-bottom and assumes
no prior context. For deep history per phase, see `memory/` daily logs
referenced inline. **Last updated:** 2026-12-02 (docs sweep: §2 Phase 16 row
for #22/#23, §5 env vars, §6 schema + migrations, §10 open items, §11 — and
`README.md`, `docs/PHASE-3-CLOUDFLARE.md` and `docs/NEW-DOMAIN-TROUBLESHOOTING.md`
brought in line with the code). Before that, 2026-10-07 (Phase 15 — Phase 14 took every
creator domain down for 37 minutes on 2026-10-06; fixed, and every Phase 14
signal that would have blocked real visitors now runs in shadow (log-only)
mode — see §2 Phase 15 row and §4). Before that, 2026-10-06 (Phase 14 — hardening:
datacenter ASN detection activated via CF Transform Rules, IPQualityScore
proxy/VPN detection, browser fingerprinting, behavioral analysis, fingerprint
rotation detection, Turnstile escalation activated, 404 decoy, beacon rate
limits, internal route auth, IP source hardening, ABP decoupled from BFM.
See §2 Phase 14 row and §4 for the full stack). Before that, 2026-09-25
(Phase 13 — our own WAF rule had been blocking certificate renewal on 12
domains; fixed and live).

---

## 1. What Charmlink is

Instagram-safe link-in-bio platform for OF / Fanvue creators. One Next.js app
serves N custom domains; each creator gets a domain that looks like a personal
site, hides premium links from scrapers, and survives IG's bot crawl + IG
in-app WebView.

- **Repo:** `git@github.com:KnifeOfPi/charmlink.git` (branch: `main`)
- **Work dir (local):** `/Users/cepheus/.openclaw/workspace/agents/vela/charmlink`
- **Stack:** Next.js 16 (App Router) · TypeScript · Tailwind v4 · shadcn/ui ·
  Supabase (Postgres) · Vercel · Cloudflare (orange-cloud + Turnstile)
- **Live domains (verified via `SELECT count(*) FROM charmlink_creator_domains`,
  2026-08-26):** 53 total, all `is_primary = true` (one domain per creator so
  far — nobody has used the multi-domain capability yet). `https://charmlink.vercel.app`
  is also live but canonical/origin-locked for slug paths, not in that count.
  The per-domain list grew too long to hand-maintain here; query the join
  table or check `/admin/domains` for the current roster rather than trusting
  a static list in this doc.
- **Built by:** Vela (engineering) + Cepheus (ops/CF) + Aquila (sec review).
  Commits authored as `KnifeOfPi <nate@mindstar.space>`; real authorship lives
  in `Co-authored-by:` trailers.

---

## 2. Current Production Status

Phases 1–16 are **shipped + live**; `main` = `d543b00` (#24, 2026-11-19) as of
2026-12-02. `main` is protected (PR + Vercel check required) and every merge
deploys to production; check Vercel for the current deployment id. Phase 12 sweep:
2026-09-18, verified against
production DB queries and live Vercel deployment/runtime-log checks (not just
"the commit merged") — see §7.9 for how that verification worked. Phase 12 in
particular was verified by diffing every metric both ways for all 76 creators
before it shipped, not by reading the diff.
Branch `main` clean, no pending PRs.

Note for anyone reading an older copy: Phase 9 shipped on 2026-08-27/28 but its
docs sweep was written on a branch (`claude/repo-review-ed7w66`, commit
`1a005f9`) that was **never merged and no longer exists on the remote** — that
hash won't resolve in a fresh clone, so don't go looking for it. Phases 9 and 10
were both written up on 2026-08-30 from the commits on `main` themselves. If a
Phase 9 detail here looks thin, those commit messages are the primary source;
they are unusually detailed.

| Phase | What it added | Commit / PR |
|---|---|---|
| 1 | `isbot` v5.1.40, datacenter ASN list *(app-side check has never fired — Vercel emits no `x-vercel-ip-asn`; see Phase 12. The CF **edge** WAF ASN rules are separate and do work)*, Sec-Fetch heuristics, scraper UA list, HMAC-locked links API, server-side `cl_age` cookie | `b6605a7` (PR #1) |
| 2 | KV rate limiter (30/min links, 10/min age), honeypot DB writes, diag, 12-item cleanup | `cb550c8` (PR #2) |
| 3 | Cloudflare orange-cloud, 6 WAF custom rules via legacy `/firewall/rules` API, Turnstile escalation, origin lock on `*.vercel.app` | `5771b4c` (PR #3) + `3fac2de` + `49c7898` |
| 3.3 | Gated Bot Fight Mode behind `CHARMLINK_ENABLE_BFM` (default off — Free-tier BFM blocks real Chrome) | `e96d91b` (PR #6) |
| 4 | Killed site-wide age gate; per-link `/r/[linkId]` interstitial for `sensitive=true` links only; non-sensitive links redirect with no friction | `cfaae9e` (PR #7) |
| 4 hotfixes | Bare custom-domain root rewrite + dropped CF `x-is-bot` cloaking false-positive + IG WebView escape rewrites + load-on-mount fix | `fa23217`, `d7c1b0`, `7570c09`, `1458de8` |
| 5 | Per-creator themed decoy cloaking — link-preview scrapers get a wholesome themed blog HTML with **zero** Next/Vercel/Charmlink fingerprints | `452b572` |
| 5 polish | IG-banner color, chooser UI, iOS-only IG extbrowser scheme, Sec-Fetch-Site `none` allowance, `next.config` image whitelist | `947e009`, `faaff0c`, `9706029`, `85c17dc`, `f2aaac9`, `910f445` |
| 7 | **2026-05-29** Gray→cert→orange race fix: `provisionZone` now triggers `POST /v4/certs?teamId=` with 6× backoff + HEAD via Vercel IP before flipping orange; idempotency check skips ceremony for healthy domains. `cf-heal` CLI added. Admin route uses `charmlink_creator_domains` join table. `cf-backfill` iterates join table + adds verify step. | PR `fix/domains-525-ssl-race-heal-teamid` |
| 7.6 | **2026-06-01** `cf-heal` auto-resolves `VERCEL_TEAM_ID` in 3 tiers (env → file → `/v2/teams`). Missing team id was the silent root cause of `/v4/certs` 403s that made `cf-heal` "fail" on every domain. | `5cfb2e9` (PR #11) |
| 7.7 | **2026-06-02** Self-serve **Heal button** in `/admin/domains` + **auto-heal on domain add**. Button POSTs `/api/admin/domains/heal` → runs the same idempotent `provisionZone()` flow as the `cf-heal` CLI (pre-probe → gray → Vercel cert → re-orange). Returns `{ok, noop, preStatus, postStatus, steps}`. Eliminates the manual unproxy/remove/re-add loop and lets creators/VAs heal their own domains with no engineer. | `d596f62` (PR #12) |
| 8 | **2026-08-26** The conversion-funnel incident. Measured against production: 12.6% of "premium clicks" since 2026-05-10 were taps on a dead honeypot link the links API handed out on rejection, which then banned the visitor's IP for 24h — 86.6% of those bans hit ordinary mobile UAs, 0.12% hit actual bots. Root cause of the false rejections: link tokens were bound to client IP, which drifts on mobile between page render and the links fetch. Fixed all three (rejection payload is now inert, tokens no longer IP-bound, honeypot only bans requests that look automated), added a self-serve ban-flush (`/api/admin/bans` + dashboard card), fixed three analytics-correctness bugs found along the way (double-counted clicks, `is_bot` hardcoded false, 404s logged as DB errors), and verified the fix live via an accidental revert/restore that doubled as a natural experiment. See §7.9–§7.10 for the full incident writeup. | `c7460a7`, `8109fa3`, `f3e0c7f`, `ee524cb`, `84b57c9` (+ `deb8ee7`/`ebb505a` — a deliberate temporary revert and restore for on-device testing, see §7.9) |

| 9 | **2026-08-27/28** The person/site split and the photo experiment. `charmlink_models` makes the **person** the unit: creator rows became her individual *sites*, with identity and the photo pool owned by the model and overlaid onto each site (so detaching restores the site rather than blanking it). Avatar carousel added — up to 10 candidate photos, one drawn per render, its id stamped on that session's events so a conversion attributes back to the photo on screen. Analytics rewritten to match: `getAnalyticsBatch` groups every query by `creator_slug` instead of running `getAnalytics` per creator (the per-creator fan-out had grown to ~490 concurrent queries against a `max=3` pool and was 500'ing the whole dashboard), then `rollupByModel` folds sites into one row per person. Also: clicks-over-time chart, Threads in-app detection, the `escape_fallback` beacon, admin dark mode + searchable roster. | `365ae8c`, `940e174`, `49fa104`, `012f07f`, `0a110b1`, `4fa883e`, `69db21b`, `6b1f0ed`, `b9a87a2` |
| 10 | **2026-08-29/30** Attribution. Found that the in-app-browser escape had been recording **one visitor as two people** since 2026-05-11 — inflating pageviews, understating every CTR, making in-app traffic look like it never converted, and crediting the wrong photo in the A/B test (§7.11). Also found Thompson sampling had never actually run: the sampler was reading its posterior with a creator id where a model id was required, so the carousel was a plain even split from launch (§7.12). Fixed both, reset photo stats, and held every dashboard window at a `STATS_EPOCH` boundary so no figure reaches back into the inflated period. Added per-domain analytics (domain tabs on the creator card) — the rolled-up number had been hiding a 10x spread between one person's domains. Separately, the long-open "Instagram open-an-app dialog" theory was tested on-device and disproved (§10). | `6b1d8b9`, `fe944f7`, `2a81a52`, `e44b72d` (+ `b305ff6`/`e60a717`, the disproved gesture experiment) |
| 11 | **2026-08-31/09-01** Escape-vs-stay split test (`lib/escape-experiment.ts`, scoped to one creator from `ESCAPE_EXPERIMENT_START`) plus its `/admin/experiment` readout. Then **auto-redirect sites**: `charmlink_creators.autoredirect_link_id` (nullable FK → `charmlink_links.id`, `ON DELETE SET NULL`) turns a creator row into a site with no landing page — a visitor is sent straight to that link via the same escape cascade, recorded as a new `autoredirect` event type. Reuses the creator row (not a new table) so redirect domains inherit Cloudflare/Vercel provisioning, model grouping, and — critically — the decoy cloak, so a crawler still gets the wholesome blog. Added a per-creator `cloak_enabled` kill switch (Profile tab) to exempt one creator from cloaking without affecting anyone else. Also fixed a bug where a newly created domain could register but never resolve. Full runbook: `docs/CharmLink-AutoRedirect-SOP.pdf`. | `275bd7f`, `5ed54d3`, `5c76576`, `728630b`, `adc7097`, `a946c3d`, `6ff3c5b`, `582a5ce` |
| 12 | **2026-09-03/18** The analytics trust pass. Four faults, each of which had produced a confidently wrong number rather than an obvious break. (a) `autoredirect` events were rejected by the type CHECK constraint for the whole life of the feature, so three live redirect domains read as zero while OnlyFans recorded 152 clicks against the same links in a week — reported as "those sites are dead". Arrivals are now recorded server-side via `after()`, and the domain chips show arrivals instead of a hard 0. (b) 81% of those arrivals turned out to be automated with `is_bot` false on every row, because the datacenter-ASN gate never fires (Vercel emits no `x-vercel-ip-asn`); `lib/synthetic-traffic.ts` catches them by UA, analytics-only and never gating. Taken at face value the Instagram->OnlyFans handoff read 34% when the human figure is ~93%. (c) Top Referrers was 100% self-referential — the server read the `Referer` of its own fetch — now captured from `document.referrer` client-side. (d) Analytics keyed on the **editable** `creator_slug`, so renaming a creator detached its history or handed it to whoever took the freed slug: `kai`->`reynaa` stranded 845 views and 379 premium clicks, leaving bouncedat.club reporting less than half its real performance for a quarter. All read paths now key on `creator_id`, with a CI guard that fails on a fresh rename. Plus: "Today" resets at Pacific midnight not UTC; premium URLs no longer leak into the RSC payload; gray-cloud domains are detected and healed; a site with no `model_id` can no longer be invisible in the admin list, nor be created. | `df8def4`, `a88a9ee`, `d630863`, `ac32422`, `1301f1c`, `adddb02`, `73378e3`, `288e124`, `697772b`, `56bc412` |
| 13 | **2026-09-22** The certificate blind spot. `charmlink:challenge-datacenter-asns`, shipped 2026-05-10, managed-challenged AMAZON-02/AMAZON-AES/GOOGLE-CLOUD-PLATFORM — the exact ranges Let's Encrypt validates from. Every ACME HTTP-01 validation on a zone carrying that rule got a JavaScript interstitial, which a validator cannot solve, so origin certs silently stopped renewing. Real visitors were never affected, which is why it survived four months: the failure was invisible from every angle anyone looked from. It surfaced only when hannazuki.com became the first cert to come due (3 Jul → 1 Oct). A probe of all 73 active domains found **12** returning `403 cf-mitigated=challenge` on `/.well-known/acme-challenge/`, and the correlation with real issuance was exact — all 20 certs issued 3–22 Sep were unchallenged domains, zero of the 12 renewed. Fixed across 14 zones by exempting the ACME path (position-1 skip rule where the Free plan's 5-rule cap left room, expression narrowing where it did not); verified narrow, with `/` still challenged. Two second-order findings: the ASN list was mislabelled in this document as "AWS-GovCloud, Tencent", names that hid the connection to our own CA; and the same rules challenge Meta's ASN 32934, which is where Meta crawls landing pages from for **paid ad review**. | `fb9e2a3`, `77633e2` |
| 14 | **2026-10-06** Maximum hardening. The dormant datacenter-ASN detection was activated via CF Transform Rules (`x-client-asn` = `ip.src.asnum` on all 50 zones). IPQualityScore proxy/VPN detection added (catches residential proxies that bypass ASN checks). Browser fingerprinting (20+ signals: webdriver, window.chrome, AudioContext 24000Hz, WebGL SwiftShader, deviceMemory, screen.availTop, mediaDevices, RTT=0, pdfViewerEnabled, Google TTS voices, canvas hash) catches headless Chrome. Behavioral analysis (mouse/touch/scroll/click patterns, entropy, timing) catches bots that pass fingerprinting. Fingerprint rotation detection (>3 distinct fingerprints per IP in 24h) catches evasion attempts. Turnstile escalation activated (LOW confidence → challenge). 404 decoy on custom domains (no more Next.js 404 fingerprint leaks). Beacon rate limits (60/min track+pageview, 30/min autoredirect+escape-fallback). Internal route auth (HMAC-gated resolve-domain, resolve-creator-meta, creators). IP source hardened (`cf-connecting-ip` preferred). ABP decoupled from BFM (always blocks GPTBot/ClaudeBot/Bytespider). Resolver cache TTL fixed (30s failures, 5min success). Age gate enforced on `/api/redirect/[linkId]`. Admin gate on `/api/creators`. | `b78450e`, `f251a05`, `b2ecdb2` |
| 15 | **2026-10-06/07** Phase 14 outage and correction. Phase 14 imported Node `crypto` into `middleware.ts`/`lib/decoy/cloak.ts`; middleware runs on the **edge runtime**, which has no `crypto`, so every request threw, domain resolution returned null and **every custom domain served the bare CharmLink app root from 16:08 to 16:45 UTC** (premium clicks 32 → 0). Rolled back, then fixed with Web Crypto (`lib/internal-token.ts`, #17). Reading the Phase 14 code against real traffic showed its client-side checks would have decoyed real visitors once domains resolved — behaviour was sampled at page load before any interaction (flags everyone), the "3 weak fingerprint signals" rule matched every iPhone, rotation counted per-load values across carrier-NAT IPs, and the ASN list included the CDNs iCloud Private Relay/WARP exit through. First production traffic after the fix confirmed it: every real visitor's shadow log carried `no-mouse-movement, instant-interaction, no-scroll`. All of those now run in **shadow mode** (logged as `[links] shadow …`, not enforced); only near-certain tells decoy (§4). Added: traffic watchdog → Slack (#18), `npm run check:visitor-signals` / `check:traffic-watchdog` regression checks, self-hosted fonts so builds no longer fail when Google Fonts doesn't answer (#19). | `5c18666` (#17), `1512794` (#18), `606e1d8` (#19) |
| 16 | **2026-10-15/23** Operations fixes. (a) A creator created as slug `Account 2` (capital, space) could never be looked up, so its domain served a 404; the row was renamed and the creators API now normalises (`"Account 2"` → `account-2`) and rejects slugs outside `^[a-z0-9][a-z0-9_-]{0,63}$` or reserved paths, and domains are normalised too (`lib/slug.ts`, `npm run check:slug`). `app/[creator]/page.tsx` logs a warning when a custom domain maps to a missing creator. (b) A Slack domain monitor probing `/` from a server reported ~75 healthy domains as "still 403 / heal failed", because every zone now challenges datacenter IPs. `npm run domain-health` replaces it: it probes the ACME path, reads domains from the DB, and exits 1 only on real failures. | `ba2dd03` (#22), `392d95f` (#23) |

See `memory/archive-2026-05-10.md` for Phase 1–3 ship-day notes and
`memory/2026-05-11.md` for everything Phase 4 + 5 day-of.

---

## 3. Repo Layout (the parts that matter)

```
charmlink/
├─ app/
│  ├─ [creator]/                  ← public creator page (CreatorPage.tsx + AgeGate*, page.tsx)
│  ├─ admin/                      ← admin dashboard (5-tab shadcn UI)
│  │  └─ dashboard/page.tsx       ← (Phase 8) Blocked Visitors card — count + flush honeypot bans
│  ├─ api/
│  │  ├─ links/[creator]/route.ts ← HMAC-locked premium links API (token NOT IP-bound as of Phase 8)
│  │  ├─ resolve-creator-meta/    ← (Phase 5) creator meta lookup for decoy
│  │  ├─ age-confirm/             ← sets cl_age cookie (legacy, still wired for /r/[linkId])
│  │  ├─ honeypot/                ← bot capture — bans only requests that look automated (Phase 8)
│  │  ├─ redirect/[linkId]/       ← click-through tracking (session id sentinel, excluded from click counts)
│  │  └─ admin/bans/              ← (Phase 8) GET count / POST flush the honeypot ban list
│  ├─ r/[linkId]/page.tsx         ← Phase 4 per-link sensitive interstitial
│  ├─ not-found.tsx               ← (Phase 14) decoy 404 for custom domains
│  └─ robots.ts                   ← noindex everywhere
├─ lib/
│  ├─ bot-detect.ts               ← gating detection (isbot + Meta UA + Sec-Fetch + ASN + IPQS)
│  ├─ datacenter-asns.ts          ← 13 hosting ASN list (app-side check ACTIVE as of Phase 14)
│  ├─ ipqs.ts                     ← (Phase 14) IPQualityScore proxy/VPN detection
│  ├─ browser-fingerprint.ts      ← (Phase 14) 20+ signals for headless Chrome detection
│  ├─ behavioral-analysis.ts      ← (Phase 14) mouse/touch/scroll/click pattern tracking
│  ├─ fingerprint-rotation.ts     ← (Phase 14) detects bots rotating fingerprints
│  ├─ synthetic-traffic.ts        ← UA heuristics for the analytics is_bot flag ONLY
│  ├─ scraper-detect.ts           ← 12 link-preview UA patterns
│  ├─ event-bot-flag.ts           ← (Phase 8) resolves is_bot for events from middleware's x-is-bot header
│  ├─ rate-limit.ts               ← Vercel KV-based limiter
│  ├─ kv-ban.ts                   ← bad-IP ban list (24h TTL; flushed via /api/admin/bans)
│  ├─ link-token.ts               ← HMAC token mint/verify — NOT IP-bound (Phase 8); throws in prod if
│  │                                 CHARMLINK_LINK_TOKEN_SECRET is unset instead of using the dev fallback
│  ├─ turnstile.ts                ← server verify
│  ├─ turnstile-admin.ts          ← widget hostname auto-sync to CF
│  ├─ cloudflare.ts               ← zone provisioning (WAF rules, settings)
│  ├─ cloudflare-dns.ts           ← CNAME + orange-cloud
│  ├─ vercel-domains.ts           ← add/remove on Vercel project
│  ├─ decoy/
│  │  ├─ themes.ts                ← 8–10 wholesome decoy themes (Phase 5)
│  │  └─ cloak.ts                 ← scraper bypass renderer
│  ├─ themes.ts                   ← 13 visual themes for real creators
│  ├─ fonts.ts                    ← Google Fonts dynamic loader
│  ├─ db.ts                       ← DEDUPED_CLICKS predicate (Phase 8) excludes redirect-sourced rows
│  └─ analytics.ts, types.ts, utils.ts
├─ middleware.ts                  ← host → creator rewrite, scraper decoy injection, isbot UA check
├─ next.config.ts                 ← image remotePatterns (incl. public.onlyfans.com, imgur)
├─ scripts/
│  ├─ migrate.ts, migrate-v2.ts, migrate-v3.ts ← schema migrations
│  ├─ cf-backfill.ts              ← provision/repair CF state across all creators
│  └─ cf-heal.ts                  ← CLI: heal a single stuck domain (or --all)
├─ supabase/migrations/
│  ├─ 20260508000000_create_honeypot_logs.sql       ← Phase 2 honeypot logging
│  ├─ 20260511000000_add_cloak_enabled.sql          ← Phase 5 toggle column
│  └─ 20260529000000_create_creator_domains.sql     ← charmlink_creator_domains + sync trigger.
│      Backfilled in Phase 8 from the live schema (the table existed in prod since
│      Phase 6/7 but had no migration file); verify against prod before trusting it
│      if you ever change it — see the file's own provenance comment.
└─ docs/
   ├─ PHASE-3-CLOUDFLARE.md              ← CF wiring deep-dive (canonical)
   ├─ CharmLink-Admin-SOP.pdf            ← admin SOP for KOPi (+ charmlink-sop.py source)
   ├─ CLICK-CONVERSION-ANALYSIS-2026-08-26.pdf  ← Phase 8 incident report (+ .py source)
   ├─ NEW-DOMAIN-TROUBLESHOOTING.md      ← 525/stuck-domain runbook
   ├─ COMPETITOR-INTEL.md
   └─ CHARMLINK-STATE-2026-05-13.md      ← (this file)
```

---

## 4. The Detection / Cloaking Stack (top → bottom)

When a request hits `hannazuki.com/waifuzukii`:

1. **Cloudflare edge** (Phase 3 + Phase 14) — orange-cloud proxies through:
   - **WAF custom rules — all 78 live zones (Rulesets API, Phase 15, 2026-10-07).**
     Two layouts are live; `lib/cloudflare.ts` `WAF_RULES` is the canonical one and
     what new domains get. `scripts/cf-rules-backfill.ts` (dry-run by default)
     brings zones up to it and never changes a zone that already has
     `charmlink:` rules. The legacy `/firewall/rules` API is shut down.
     - **Canonical (66 zones + new domains), = hannazuki.com's layout:**
       1. `charmlink:acme-http01-bypass` — skip the rest for
          `/.well-known/acme-challenge/` (**first**, or cert renewal breaks — §13)
       2. `charmlink:block-meta-asn` — Meta ASN 32934 → managed challenge
       3. `charmlink:challenge-datacenter-asns` — `{16509 14618 396982 14061 8075 15169}`
          (AMAZON-02, AMAZON-AES, GOOGLE-CLOUD-PLATFORM, DIGITALOCEAN, MICROSOFT,
          GOOGLE) → managed challenge. Cloudflare 13335 deliberately absent
          (Private Relay / WARP users).
       4. `charmlink:block-empty-ua` → block
       5. `charmlink:block-tor` — country `T1` → block
       Link-preview crawlers are NOT blocked here, so the origin can decoy them.
     - **Older layout (10 zones, from Phase 3, left as-is):** meta-asn and
       datacenter challenges (old 8-ASN list incl. 13335) and `challenge-cf-bot`,
       each with the ACME exclusion inline; `block-empty-ua`; `block-bad-uas`
       (blocks facebookexternalhit, Twitterbot, Slackbot… at the edge — so the
       decoy never fires there). Aligning them is an open decision (§10).
       ASN labels and the cert-renewal incident: `docs/PHASE-3-CLOUDFLARE.md`.
   - **Transform Rule (Phase 14):** `charmlink:inject-asn` — sets `x-client-asn` = `ip.src.asnum`. **On all 78 live zones** since 2026-10-07 (the Phase 14 rollout had covered only 26 — one page of the CF zone list). New domains get it from `provisionZone` step 10.
   - **Note:** `lib/datacenter-asns.ts` carries a wider 12-ASN list for the app-side check in `lib/bot-detect.ts` (CDN networks Cloudflare 13335 / Fastly 54113 / Akamai 20940 were removed in Phase 15 — iCloud Private Relay and WARP users exit through them). An app-side hit is **low confidence**: the page renders and the links API answers with a Turnstile challenge, never an instant decoy. Only the 8 above are acted on at the CF edge — Free-plan rule expression length limits us.
   - **Bot Fight Mode:** OFF by default (`CHARMLINK_ENABLE_BFM` flag) — Free
     tier BFM nukes real Chrome users
   - **AI Bots + Content Bots:** blocked (GPTBot, ClaudeBot, Bytespider) — on all 78 live zones (fleet pass 2026-10-07), and on provision/Heal. `enableAdvancedBotProtection` used to also send `fight_mode: true`, so from 2026-10-06 any Heal would have switched Bot Fight Mode on — fixed 2026-10-07; it now leaves BFM to `CHARMLINK_ENABLE_BFM`.
   - **NOT BLOCKED at edge:** known social link-preview UAs (facebookexternalhit,
     Telegrambot, Discordbot, Slackbot, WhatsApp, LinkedInBot, Twitterbot) —
     we want them to reach origin so Phase 5 decoy fires
2. **Next.js middleware** (`middleware.ts`):
   - Host → creator slug rewrite (`hannazuki.com/` → `/waifuzukii`)
   - **Origin lock (shadow, Phase 15):** custom-domain requests that did not
     come through Cloudflare are logged `[origin-lock] shadow` — not blocked,
     because a gray-clouded zone would go dark. Enforce once the logs are clean.
   - Detect link-preview scrapers via UA → render Phase-5 themed decoy
     (`lib/decoy/cloak.ts`) inline, zero Next chrome, theme deterministic by
     creator slug
   - All other bots flagged via local UA `isbot()` check; `x-is-bot` header
     forwarded internally **only when we trust it** (we no longer trust CF's
     `x-is-bot`; killed in `d7c1be0`). As of Phase 8 this same header is also
     what `/api/track` and `/api/pageview` read to set `is_bot` on analytics
     events — before that it was hardcoded `false` on every event ever
     recorded, so "Bot Views" in the dashboard had never shown a real number.
   - **Resolver cache (Phase 14):** positive domain resolutions cached 5 min;
     failures cached 30s (was 5 min — a DB blip used to serve the generic app
     root for 5 minutes, leaking the "CharmLink" brand)
3. **`/api/links/[creator]` route** (Phase 1 → Phase 5 polish → Phase 14):
   - **Rate limit (30/min)** — per IP, via Vercel KV
   - **IP source (`lib/client-ip.ts`, Phase 15):** `cf-connecting-ip` is used only
     when Vercel's TCP peer (`x-real-ip`) is a published Cloudflare range;
     otherwise the peer itself. A direct origin hit can no longer choose its
     own rate-limit / ban key.
   - **Sec-Fetch-Site check:** permits `same-origin`, `none`, missing; rejects
     `cross-site` / `same-site` (Sec-Fetch-Site `none` was added in `f2aaac9`
     for iOS `instagram://extbrowser/` → Safari handoff)
   - **Origin === Host strict check** (real anti-CSRF guard)
   - **HMAC link token verify** — bound to slug + time bucket + age state; **not**
     bound to client IP as of Phase 8 (it was, and that's what was silently
     rejecting real mobile visitors — see §7.9)
   - **Client signals — fingerprint, behaviour, rotation (Phase 14, corrected
     Phase 15):** the page sends fingerprint reasons and behaviour data with the
     POST; `lib/client-signals.ts` decides server-side. **Only strong automation
     tells decoy** (`webdriver`, SwiftShader WebGL, headless 24 kHz audio). Weak
     fingerprint reasons, behaviour (sampled at page load, so it flags every
     visitor) and fingerprint rotation (>3 hashes per IP — normal behind carrier
     NAT) are **shadow only**: logged as `[links] shadow <slug>: …`, not enforced.
     The browser's own `fp_suspicious` flag is ignored (a bot reports `false`).
     Locked by `npm run check:visitor-signals`. Promote a shadow signal to
     enforcement only after measuring it against real visitors.
   - **Bot detection + Turnstile escalation:**
     - HIGH confidence bot → decoy (UA lists, honeypot ban, IPQS Tor / bot flag /
       fraud ≥ 90 — IPQS runs only here, never in middleware)
     - LOW confidence (datacenter ASN, missing Sec-Fetch on API routes,
       suspicious Accept) → Turnstile challenge
     - IPQS VPN / proxy / residential / recent-abuse → shadow only
     - Clean → real payload
4. **`<CreatorPage>` (client)**:
   - Loads premium links on mount (`1458de8` — interaction gate removed; the
     other layers are sufficient, and the gate was blanking iOS users who
     never scrolled)
   - **Browser fingerprint computed on mount (Phase 14)** — sent with links API POST
   - **Behavioral tracking started on mount (Phase 14)** — but the links POST
     also fires on mount, so it reports a visitor who has not interacted yet.
     Useful only if it is sampled at the premium-link tap instead (§10).
   - Sensitive links route to `/r/[linkId]` interstitial; non-sensitive
     redirect directly
   - IG WebView banner: hot-pink, two-button chooser (Chrome / Copy for Safari)
   - iOS auto-fires `instagram://extbrowser/?url=<current>` on mount to nudge
     IG into popping default browser. **iOS only** — Android skips this since
     `intent://` already handles it
5. **`/r/[linkId]` interstitial** (Phase 4):
   - Age gate lives here, not on landing
   - Real URL only injected after age confirm
   - Link token still binds to age state
6. **`/api/redirect/[linkId]` (Phase 14):**
   - Age gate enforced — sensitive links check `cl_age` cookie before
     redirecting. Previously anyone with a link UUID could skip the age gate.
7. **`/api/honeypot` (Phase 8 + Phase 14):**
   - Bans only when the request itself looks automated (empty/bot UA, or
     missing both `Sec-Fetch-*` and an HTML `Accept`)
   - Never bans on `ref=d1` (the old rejection payload parameter)
   - Every hit logged for monitoring
   - **IP source (Phase 14):** `cf-connecting-ip` preferred
8. **`/api/resolve-domain`, `/api/resolve-creator-meta`, `/api/creators` (Phase 14):**
   - `/api/resolve-domain` and `/api/resolve-creator-meta` require an
     `x-internal-token` HMAC computed from `CHARMLINK_LINK_TOKEN_SECRET`
     (`lib/internal-token.ts` — **Web Crypto, because middleware runs on the
     edge runtime; never import Node `crypto` there**, that is what caused the
     2026-10-06 outage).
   - `/api/creators` requires only the `CHARMLINK_ADMIN_KEY` Bearer token (no
     HMAC), and is open if that key is unset. Nothing calls it.
9. **`app/not-found.tsx` (Phase 14):**
   - Superseded for custom domains (Phase 15): middleware answers any path
     outside `/`, `/r/`, `/api/`, `/_next/`, the ACME path, favicon and robots
     with the plain-HTML decoy (404, `server: nginx`, no `/_next`). Before
     that, unknown paths reached Next.js — the stock 404, and other creators'
     pages: `aussieprincess.com/<slug>` rendered that creator. `not-found.tsx`
     now only serves the app host.
   - Canonical domain serves a simple branded 404
10. **Beacon endpoints (Phase 14):**
    - `/api/track`, `/api/pageview`: 60 req/min per IP
    - `/api/autoredirect`, `/api/escape-fallback`: 30 req/min per IP
    - Prevents analytics flooding and data poisoning

---

## 5. Environment Variables (Vercel — prod + preview)

| Var | Purpose | Required |
|---|---|---|
| `DATABASE_URL` | Supabase pooled connection | yes |
| `CHARMLINK_ADMIN_KEY` | Admin route bearer auth | yes |
| `CHARMLINK_LINK_TOKEN_SECRET` | Signs link tokens. As of Phase 8, `lib/link-token.ts` **throws on startup in production** if this is unset instead of falling back to the dev secret hardcoded in that file — a misconfigured deploy fails loudly instead of signing every token with a value that's public in this repo. | yes |
| `KV_REST_API_URL` / `KV_REST_API_TOKEN` | Vercel KV — backs the links-API rate limiter (30/min), the age-confirm rate limiter (10/min), and the honeypot ban list. Unset = rate limiting silently disabled and the honeypot can't ban at all (both fail open, not closed). Confirmed provisioned as of Phase 8 — the `/api/admin/bans` endpoint depends on it. | yes (prod) |
| `CLOUDFLARE_API_TOKEN` | CF provisioning (DNS + Rulesets WAF + `x-client-asn` transform + settings + bot protection) and Turnstile hostname sync. Account-owned `cfat_` token: verify at `/accounts/{id}/tokens/verify`, **not** `/user/tokens/verify` (which reports it invalid). Permissions: `docs/PHASE-3-CLOUDFLARE.md` | optional, but unset = no auto-provision |
| `CLOUDFLARE_ACCOUNT_ID` | Turnstile widget sync + token verification | yes with the CF token |
| `VERCEL_API_TOKEN` | Adds domains to Vercel project, issues certs | yes for domain adds |
| `VERCEL_PROJECT_ID` / `VERCEL_TEAM_ID` | Domain + cert API scope. `VERCEL_TEAM_ID` auto-resolves if unset (§2 Phase 7.6) | yes for domain adds |
| `TURNSTILE_SECRET_KEY` | Server-side Turnstile verify | optional (gracefully skipped) |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Public widget key (`Charmlink` widget) | optional (gracefully skipped) |
| `CHARMLINK_ENABLE_BFM` | Set `1` to flip CF Bot Fight Mode on — **leave unset** | no |
| `IPQS_API_KEY` | IPQualityScore proxy/VPN detection API key (free tier 5K lookups/month). Fail-open if unset or out of credits. Called only from `/api/links/[creator]` since Phase 15. **Credits ran out 2026-10-07** — Phase 14 called it on every request — so it is currently a no-op until topped up. | optional |
| `CRON_SECRET` | Authenticates Vercel's cron call to `/api/cron/traffic-alert` (sent as a Bearer token). Unset = the watchdog answers 503 and never runs. | yes (for alerts) |
| `SLACK_ALERT_WEBHOOK_URL` | Slack incoming-webhook URL the traffic watchdog posts to. | yes (for alerts) |
| `BLOB_READ_WRITE_TOKEN` | Auto-injected by Vercel when a Blob store is connected to the project. Required at runtime for `/api/admin/avatar` uploads. **Currently enabled** — store `charmlink-blob` (id `store_fmeJquaTvcKmJHZU`, public, iad1) connected 2026-05-13 via API. If you ever add Blob to a fresh project, **force a redeploy afterwards** — builds that completed before the env var was injected won't have access to the token. | yes (prod) |

Token / secret storage off-repo:
- CF token: `~/.openclaw/cloudflare-token` and Vercel env. Rotated in Oct 2026;
  the older token **lacked `cache:purge` scope** — check the current one before
  relying on a bulk edge flush. CF Account ID `1a52ed006170bc939725fbff79827c23`.

---

## 6. Database Schema (Supabase)

Shared instance with CharmaSutra. Tables:

- `charmlink_creators` — slug, name, avatar_url, custom_domain, theme JSON,
  effects JSON, `show_location`, `location_type`, `sensitive_default`,
  `cloak_enabled` (Phase 5, default true), `active`, `verified`, `font`, etc.
- `charmlink_links` — creator_id, label, subtitle, url, image_url,
  `deeplink_enabled`, `recovery_url`, `redirect_url`, `sensitive`, `badge`,
  `notes`, `tags`, visual override fields, ordering
- `charmlink_events` — pageviews + clicks + honeypot hits (used by analytics
  dashboard)
- `charmlink_creator_domains` — join table for multi-domain creators
  (`creator_id`, `domain`, `is_primary`); a trigger syncs the primary row back
  to `charmlink_creators.custom_domain` — never write that column directly
- `charmlink_models` — the person a group of sites belongs to (Phase 9);
  `charmlink_creator_avatars` — her candidate photos
- `charmlink_event_write_failures` — events that failed to insert (Phase 12)
- `charmlink_incidents` — hand-entered platform enforcement log (Phase 15,
  `/admin/incidents`, RLS on)
- `kv_*` (Vercel KV) — rate limit counters, ban list, traffic-watchdog state

**RLS:** on for `honeypot_logs` and every `charmlink_` table but two (no policies — the app uses its
privileged connection). **Off** on `charmlink_models` and
`charmlink_event_write_failures` (§10). Checked against the database 2026-12-02.

Migrations live in `supabase/migrations/` (15 as of 2026-12-02), applied via
the Supabase connector's `apply_migration` or by hand. The creators/links/events
base schema predates them and lives in `scripts/migrate*.ts`. Notable:
`20260529000000_create_creator_domains.sql` (join table + sync trigger, applied
out-of-band before it was committed), `20260828000000_create_models_grouping.sql`
(Phase 9), `20260904000000_event_write_failures.sql`,
`20261007000000_incidents.sql`, and `20261019_add_show_in_decoy.sql` (#24 — note
the short timestamp; it still sorts last). Run via Vercel-deployed migration script or feed SQL to Nate (no local
DATABASE_URL on Cepheus machine).

---

## 7. The Hard-Earned Lessons (lock these in)

These cost us hours; future-me should not re-learn them.

### 7.1 iOS Safari cannot be launched from a WebView. Period.
- Apple killed `x-safari-https://` in iOS 14.5 (2021), never replaced it
- No JS API exists to "open default browser"
- Working escape tools from inside IG WebView:
  1. **App schemes for non-default browsers** (`googlechrome://`, `firefox://`,
     `microsoft-edge-https://`, `brave://`) — deterministic launch if installed
  2. **`instagram://extbrowser/?url=<current>`** — undocumented but works on
     iOS; triggers IG's native "Open in External Browser" handoff
  3. **Clipboard copy + toast** — always works, requires manual paste
  4. **Helper text → IG's ⋯ menu** — works when nothing else does
- `window.open` / `window.location.href` to `https://` from inside any in-app
  WebView (IG, FB, TikTok, LinkedIn) are intercepted and stay inside
- **Current shipped flow:** auto-fire `instagram://extbrowser/` on iOS load
  (handoff to Safari), plus a chooser button (Open in Chrome | Copy for Safari)
- **Don't re-add** chained scheme fallbacks (`googlechromes://` after IG
  extbrowser) — see `85c17dc`; they rip the user out of Safari and into Chrome
  ~1.5s after handoff

### 7.2 Cloudflare-injected `x-is-bot` lies when BFM is off
- CF still emits `x-is-bot: true` on every request even with BFM disabled
- We read it once → cloaked everyone → blank pages everywhere (commit `d7c1be0`)
- **Rule:** never trust CF-injected headers in app logic. Verify with `curl -v`
  and use local `isbot` package against the UA instead.

### 7.3 Custom-domain bare root needs middleware, not Vercel rewrites
- Vercel `rewrites.json` can't see the Host header in time to dynamic-map
  `hannazuki.com/` → `/waifuzukii`
- Has to happen in Next.js middleware (`fa23217`)
- Path-stripping IG sometimes does made this user-visible

### 7.4 Vercel storage integrations need a forced redeploy
- When you add a Blob/KV/Postgres store to a Vercel project AFTER its latest
  build, the env var (e.g. `BLOB_READ_WRITE_TOKEN`) is injected but the
  already-built deployment doesn't have it. Routes that read it will throw at
  runtime.
- **Fix:** force a fresh redeploy via
  `POST /v13/deployments?forceNew=1` with `deploymentId` of the last good build,
  OR push an empty commit, OR click "Redeploy" in the dashboard.
- Confirmed 2026-05-13 with the avatar Blob migration — commit `3cd5ce3`
  initially built without the token, redeploy `dpl_DiYmsvx6CJyiLA7nKJk2gXZgg2bX`
  baked it in.

### 7.5 CF orange-cloud during cert issuance kills new domains (gray→orange flip required)
- Symptom: visiting a freshly-added custom domain returns `SSL handshake failed` (or CF `525`) for the first ~3 minutes.
- Root cause: chicken-and-egg between Vercel's ACME challenge and CF's edge cert
  - `addDomain()` triggers Vercel → Let's Encrypt HTTP-01 challenge
  - If CF CNAME is already proxied (orange) when the challenge fires, CF intercepts the validation request and answers with its own edge cert — which doesn't exist for this hostname yet → handshake fails
  - Vercel never finishes issuance, browser sees a TLS error forever
- **Fix (shipped `757569d` on 2026-05-14):** provisioning now creates CNAME `proxied=false` (gray) first, polls Vercel `/v10/projects/.../domains/<d>` until `verified=true` and no pending verification challenges (max 180s), then `setRecordProxied(zone, domain, true)` flips it to orange.
- New `provisionZone` step order: findZone → ensureProxiedDnsRecord(`proxied=false`) → settings → BFM (gated) → ABP → WAF → **waitForVercelCert** → **flipToProxied**.
- `scripts/cf-backfill.ts` also repairs existing gray-stuck zones — re-run if a domain was added during the broken-flow window.
- Manual rescue (if waitForVercelCert times out): in CF dashboard, set the CNAME to DNS-only, wait ~30s for `curl -sI https://<domain>` to return 200 with a valid LE cert, then flip back to proxied. Or: `curl -X PATCH "https://api.cloudflare.com/client/v4/zones/<zone>/dns_records/<rec>" -H "Authorization: Bearer $CF_TOKEN" -d '{"proxied":true}'`.

### 7.6 Don't delegate engineering work to ACP subagent loops
- ACP subagent runs that loop tsc/eslint/build hit context overflow and time
  out (~4 min, ~46k tokens). Vela has timed out this way twice on the same task.
- **Fix:** for any engineering delegation, use a single fat
  `claude -p --dangerously-skip-permissions` CLI call inside `exec`. Sub-tool
  output stays in the CLI's own context, not the orchestrator's. See CODING.md
  in the agent root.
- This is an OpenClaw orchestration rule, not a Charmlink rule, but it bit us
  on the Blob migration so worth noting.

---

### 7.7 Operator skipped `cf-heal` on bouncedat.club regression (2026-06-02)

*(Renumbered from a duplicate "7.6" during the Phase 8 docs sweep — this and
the ACP-subagent lesson above it were both mislabeled 7.6. No content changed,
only the numbers, so any external link to "7.7 Self-serve Heal button" below
needed updating to 7.8 too.)*

- **What happened:** Domain `bouncedat.club` (creator `kai`) sat at CF 525 for hours. Operator (Cepheus) manually unproxied → removed from Vercel project → re-added → waited for cert → re-proxied. Took ~12 min wallclock plus loop confusion with the human.
- **Should have been:** `cd ~/.openclaw/workspace/agents/vela/charmlink && npm run cf-heal -- bouncedat.club` — ~3 min, idempotent, already documented in `NEW-DOMAIN-TROUBLESHOOTING.md`.
- **Why it was skipped:** Cepheus's MEMORY.md + AGENTS.md didn't mention `cf-heal`. The runbook only lives in the charmlink repo. When the domain monitor alerts, the on-call session doesn't naturally land on the runbook.
- **Lesson locked in:** Added pointer in `cepheus/MEMORY.md` under "Key Infrastructure". Next CharmLink domain alert MUST start with `cf-heal --` before any manual CF/Vercel API calls.
- **Secondary lesson:** Domain `bouncedat.club` was attached to Vercel charmlink project but never added to `charmlink_creator_domains`. That's why the 6h health monitor never alarmed when SSL first broke. Row now inserted; future regressions will alarm.
- **Open work item (NOW SHIPPED — see 7.8):** the self-serve "Heal domain" button in `/admin/domains` was bumped to the top of TODO after this regression and shipped same-day as PR #12. With it, Kayla heals her own domains and no operator needs to remember `cf-heal`.

---

### 7.8 Self-serve Heal button + auto-heal shipped (2026-06-02, PR #12)

Direct outcome of the 7.7 regression. The manual unproxy/remove/re-add loop is
now a one-click (or zero-click) operation.

- **Heal button** (`/admin/domains`): each domain row gets a **Heal** action.
  It POSTs `{domain}` to `app/api/admin/domains/heal/route.ts`, which:
  1. Pre-probes domain health via HEAD. If already healthy (<500), returns
     `{ok:true, noop:true}` and exits fast — safe to click anytime.
  2. If unhealthy, runs the same idempotent `provisionZone()` cycle as the
     `cf-heal` CLI: **gray → wait for Vercel cert (6× backoff) → re-orange**.
  3. Returns `{ok, noop, preStatus, postStatus, steps}` so the UI shows what
     happened.
- **Auto-heal on add:** adding a new domain now triggers the heal flow
  automatically, so the gray→orange race is handled at creation time instead
  of surfacing as a 525 later.
- **VERCEL_TEAM_ID:** the route auto-resolves the team id the same 3-tier way
  `cf-heal` does (env → file → `/v2/teams`), so it never silently 403s on
  `/v4/certs` (the 7.7 + PR #11 root cause).
- **Operator note:** the `cf-heal` CLI still exists and is still the fastest
  path from a terminal. For non-engineers (Kayla et al.), the button is the
  supported path — no repo checkout, no env vars, no memorized command.
- **Net effect:** the "operator forgot `cf-heal`" failure mode from 7.7 is
  structurally gone. A broken domain is fixable by anyone with admin access in
  one click, and most new domains never break in the first place.

---

### 7.9 The honeypot was banning humans, not bots (2026-08-26)

KOPi asked "clicks are up but subs aren't — is there a technical barrier?"
The instinct was to suspect the destination page. It wasn't.

**The mechanism.** `POST /api/links/[creator]` rejects a request that fails
any of its gates (bad HMAC token, rate limit, high-confidence bot). The
rejection payload used to be a single *visible* link labelled "Loading…"
pointing at `/api/honeypot`. A real visitor who was falsely rejected saw a
page with exactly one tappable thing on it and tapped it. `/api/honeypot`
then banned that IP for 24h unconditionally — and because a banned IP gets
served the decoy page by middleware, their very next attempt produced
*another* rejection, another "Loading…" link, and another ban. Self-reinforcing.

**Why real visitors were being rejected in the first place.** The link token
was minted server-side using the request's IP, then verified against the IP
of the browser's follow-up POST moments later. On mobile those two addresses
routinely differ — WiFi/cellular handoff, carrier NAT rotation, IPv6 privacy
addressing. Every mismatch triggered the trap above.

**Measured against production** (`charmlink_events` + `honeypot_logs`,
2026-05-10 → 2026-08-26, care of Supabase MCP access to the Charmasutra
project — `vhdgfcrjjscnhcdsqsgs`):
- 25,522 clicks — **12.6% of every recorded premium click** — were taps on
  the dead honeypot link. None of them could reach OnlyFans.
- 33,517 honeypot hits total; **86.6% carried ordinary mobile browser
  User-Agents, 0.12% carried a bot signature.** The trap's true positive
  rate was near zero.
- 8,712 distinct IPs banned, each hit ~3.85 times on average — the
  re-ban loop, visible in the data.
- Reported premium clicks were also ~19% inflated from an unrelated bug
  (see 7.10) stacked on top of the above.

**The fix (three changes, one commit each):**
1. `c7460a7` — rejection payload is now `{ links: [] }`. Nothing to follow, nothing to ban on.
2. `c7460a7` — link token dropped the IP term entirely (`lib/link-token.ts`).
   Verified server-minted origin + creator scope + ~5-10min freshness + age
   state are still enough; Origin===Host and rate limiting are unaffected.
   Old IP-bound tokens still verify for a grace window so pages open at
   deploy time don't break.
3. `c7460a7` — the honeypot now bans only when the *request itself* looks
   automated (empty/bot UA, or missing both `Sec-Fetch-*` and an HTML
   `Accept`), and never on the `ref=d1` parameter the old payload used to
   tag its link. Every hit is still logged either way.

**Self-serve backlog cleanup:** fixing the honeypot stops *new* bans but does
nothing about the ~8,712 already in KV with up to 24h left on their TTL.
`ee524cb` added `GET/POST /api/admin/bans` (count / flush, scoped to
`cl:banned:*` only); `84b57c9` surfaced it as a **Blocked Visitors** card on
`/admin/dashboard` with a one-click flush, since KOPi couldn't run curl
commands from where they were. Read that card, don't assume — it's the
fastest way to check whether the ban list is climbing again after any future
honeypot change.

**How the fix was verified live — a natural experiment.** After shipping,
KOPi reported real phones weren't rendering premium links from Instagram at
all. Suspecting the fix, they asked for a temporary full revert (`deb8ee7`)
to compare against pre-fix behavior, then a restore (`ebb505a`) once satisfied.
Querying `charmlink_events` across that window gave an accidental
before/during/after control:

| Window | Trapped clicks |
|---|---|
| Before first fix | 21 |
| **Fix live (~25 min)** | **0** |
| Revert window (~24 min) | 22 |
| **Since restore** | **0** |

The trap switched off, back on, and off again exactly in step with each
deploy — causal, not correlational, proof the fix works. **Keep this
pattern in mind**: an accidental or deliberate revert/restore round-trip
around a live metric is a cheap, strong verification method when you have
event-level data to query. Don't waste it by failing to check the metric
during the revert window.

**Important negative result, worth not re-investigating:** the Instagram
"this webpage is trying to open [App]" confirmation dialog KOPi saw during
testing is **unrelated to any of this**. `git log -S "extbrowser"` across the
whole incident shows the IG auto-escape code (`instagram://extbrowser/` on
mount, `CreatorPage.tsx`) was untouched by every commit in this phase — it
predates it by months (`9706029`, `85c17dc`). It also turned out to be
isolated to KOPi's own device; other phones weren't seeing it. Leading
theory: they were reaching the real (JS-executing) page for the first time
in this test — previously banned, they'd have been served the no-JS decoy,
where the escape code never runs — so the prompt was always latent, just
newly reachable. Not conclusively confirmed; if it resurfaces, don't
re-blame Phase 8 code without checking that theory first.

### 7.10 Three analytics-correctness bugs found while investigating 7.9

Not revenue-affecting on their own, but they were making the incident harder
to diagnose and would keep corrupting every CTR/CVR number computed from
this data going forward. Fixed alongside the main fix (`8109fa3`, `f3e0c7f`):

- **Clicks double-counted.** A journey through `/api/redirect/[linkId]`
  wrote two click rows: the client beacon at tap time, plus a server-side
  row when the redirect was actually served. Measured at 6,358 duplicated
  journeys. Fix: the server-side row now carries a sentinel session id
  (`REDIRECT_EVENT_SESSION_ID`, exported from `lib/db.ts`) and analytics
  queries exclude it via a `DEDUPED_CLICKS` predicate — but the row itself
  is **kept**, not deleted, because the gap between "beacon fired" and
  "redirect served" is exactly the funnel signal that let us measure
  age-gate completion at 98.8% during the same investigation. Don't delete
  those rows chasing a cleaner schema; the redundancy is the point.
- **`is_bot` was hardcoded `false`** on every event ever recorded — `/api/track`
  literally wrote the literal `false`, and `/api/pageview` read it from the
  client-sent body, which the client also always sent as `false`. All
  708,845 rows in the table (at time of discovery) carried `is_bot=false`.
  "Bot Views" in the admin dashboard had never shown a nonzero number.
  Fix: both routes now resolve it server-side from the `x-is-bot` header
  middleware stamps on the forwarded request (`lib/event-bot-flag.ts`) —
  that header reflects middleware's detection (isbot + Meta-2026 UAs +
  Sec-Fetch + honeypot ban list) and can't be spoofed by the client, since
  middleware overwrites whatever the caller sent. **Correction (Phase 12):**
  the ASN layer named here has never fired — Vercel emits no
  `x-vercel-ip-asn` — so this header is weaker than it reads. See the Phase 12
  row.
- **Every creator-page 404 was logged as a database error.** `app/[creator]/page.tsx`
  called `notFound()` — which signals by *throwing* — inside a `try` whose
  `catch` logged `"[creator:page] DB error"`. The page still rendered the
  404 correctly, but a bad slug and a real DB outage were indistinguishable
  in the logs (14 occurrences / 12 users since 2026-06-16 by the time this
  was caught — the only error group Vercel's runtime-error aggregation had
  for the whole project). Fix (`f3e0c7f`): the `try` now wraps only the two
  DB calls; the missing-creator case is a silent guard after it.

### 7.11 The escape split one visitor into two people (2026-08-30)

The single highest-impact measurement bug found so far, and the root cause of
three separate things that each looked like their own problem.

Escaping an in-app browser works by handing the URL to a different browser,
which loads the page **from scratch**. That second load is a different browser
process: `sessionStorage` does not survive it, so the page minted a fresh
session id and re-ran the avatar draw. One human was recorded as two:

```
in-app load   → pageview, session A, photo A, then they leave  (no click)
browser load  → pageview, session B, photo B, and the click
```

What that corrupted, in order of how badly it misled us:

- **In-app traffic looked like it barely converted.** fav-site.com read 11.5%
  in-app against 26.4% everywhere else. The tell that it was an artifact and
  not behaviour: sessions that **failed** to escape converted at **21.9%**
  against **12.3%** for those that succeeded. That is backwards unless the
  successful ones are having their clicks counted somewhere else — which is
  exactly what was happening.
- **Pageviews were inflated, so every CTR read low**, in proportion to a
  domain's Instagram share. Corrected estimates at the time of the fix:
  hz-links.com 44.3% → ~60.6%, sweet-site.com 53.6% → ~74.8%, fav-site.com
  26.7% → ~30.7%, hannazuki.com 5.09% → ~5.29% (barely moves — only 7% IG).
- **The photo A/B test scored the wrong photo.** See §7.12.

The confirming evidence, worth reusing if this is ever doubted: on an
IG-bio-driven domain the two series are the same people counted twice.
hz-links.com ran **1.06 non-IG pageviews per IG pageview** with an **hourly
correlation of 0.80**. A domain with a genuine external traffic source
(hannazuki.com) ran 12.46 and 0.345.

**Clicks were never wrong.** The click was always recorded exactly once — it
just landed on the wrong session. Click totals, link breakdown, and everything
downstream in OnlyFans were correct throughout. Rankings and trends survived
too, because the inflation is roughly proportional within a domain over time.
Only the absolute CTR level was understated.

Fix (`fe944f7`, `lib/handoff.ts`): the identity travels in the only channel
that survives the jump — the URL. `cl_sid` and `cl_av` are appended to the
auto-escape and to both banner buttons. On arrival the session id is adopted
instead of minted, the carried photo is honoured instead of redrawn, **the
duplicate pageview is not recorded** (one visitor, one impression, one
denominator), and the params are stripped from the address bar so a shared
link cannot replay someone else's session.

Neither value is trusted: both must be UUIDs, and the avatar must appear in
**that creator's own rotation**, which is joined through her model — so a
crafted `cl_av` cannot pin or credit another creator's photo.

**Do not "simplify" this by dropping the params and reading a cookie.** The
in-app WebView and the real browser do not share a cookie jar either; the URL
is the only channel that crosses.

### 7.12 Thompson sampling never actually ran (2026-08-30)

`pickAvatar(slug, dbCreator.id)` forwarded the **creator's** id to
`getAvatarStats(modelId)`, which filters on `a.model_id`. No creator id is a
model id — checked against production, **0 of 70**. So the stats lookup
returned an empty set on every render, every photo drew from `Beta(1, 1)`, and
the highest uniform draw won. The carousel had been a plain even split since
launch, wearing Thompson sampling's clothes.

The fingerprint is in the impression counts: **173–230 across eight photos**,
where a working sampler handed a 36.5% photo and a 19.1% photo would have
concentrated hard on the winner. If allocation ever looks suspiciously even
again, suspect the posterior is empty before suspecting the sampler.

Fixed by passing `dbCreator.model_id` — the pool and its stats belong to the
person, not to one of her sites.

Photo stats were also **reset**, via `AVATAR_EPOCH_FILTER` in
`lib/stats-epoch.ts`. This is the one place a reset was the right call rather
than a correction: pre-epoch photo attribution is **unrecoverable**, not
merely inflated. A click was credited to whichever photo the second page load
happened to draw, and nothing in the data says which photo actually earned it.
Delete destroyed signal; correct distorted signal.

**Keep the avatar epoch separate from the dashboard's display window** (§10).
They share a value today and are deliberately two constants: the display
window is a presentation choice someone may reasonably widen later, while the
photo boundary is a correctness requirement that must hold regardless.
Coupling them would silently feed the sampler poisoned data.

### 7.14 A migration sat in the repo unapplied for months, under the cloak

`supabase/migrations/20260511000000_add_cloak_enabled.sql` was committed on
2026-05-11 and **never applied to production**. Discovered 2026-09-01 while
checking whether auto-redirect domains are hidden from Meta crawlers:
`information_schema` had no `cloak_enabled` column on `charmlink_creators`.

Cloaking was working anyway, and that is the interesting part. It survived on a
back-compat line in `/api/resolve-creator-meta`:

```ts
const cloakEnabled = raw === undefined || raw === null ? true : Boolean(raw);
```

Column missing → `raw` undefined → defaults to true → everyone cloaked. Correct
behaviour, reached by accident. Two consequences while it lasted: the project's
most important defence rested on a fallback that a later "the column always
exists, simplify this" cleanup would have silently removed, turning cloaking OFF
across every domain at once; and the per-creator kill switch this doc describes
in §4 did not actually exist, so the documented response to Meta clamping down
on one creator was unavailable.

Now applied (`NOT NULL DEFAULT TRUE`, all 71 sites true), so it is a no-op
behaviourally and the flag is real. Verified against production rather than
assumed: `fav-site.com` returns byte-identical responses before and after —
2,072B decoy titled "Five overnight hikes that don't require a permit" to
`facebookexternalhit`, 25,602B creator page to an iPhone UA, zero `onlyfans`
mentions and zero framework fingerprints in the decoy.

**The lesson is not about this column.** A migration file in the repo is not
evidence that the schema has it. Check `information_schema` before trusting one,
especially when the code has a "default if missing" fallback that will hide the
gap indefinitely. Note that testing a decoy from this sandbox is unreliable on
Cloudflare-proxied domains — a datacenter IP can draw CF's own "Just a moment..."
challenge, which is not our decoy.

### 7.13 The OnlyFans tracking data is NOT live, and its days are not days

`tracking_links` / `tracking_link_daily_stats` (synced from Infloww, shared DB
with Charmasutra) carry real click/subscriber/revenue figures per OnlyFans
campaign code — the only view CharmLink has of what happens after the click.
Four traps, all measured rather than assumed:

1. **It syncs twice a day, and only one sync counts.** Row writes cluster at
   ~03:00 Pacific (~10:10 UTC, ~14,700 rows — the real refresh) and ~17:00
   Pacific (~00:00 UTC, 5–420 rows — a trickle). Treat it as *one* daily
   refresh, overnight. Anything read before it is up to 24h stale.
2. **A row labelled date D is not day D.** `clicks` is cumulative and
   `clicks_gained` is the delta between consecutive syncs, so date D covers the
   24 hours **ending at the 10:10 UTC sync on D**. Verified: c1059 cumulative
   went 2,822 (Aug 27) → 2,894 (Aug 28), and Aug 28's `clicks_gained` is
   exactly 72. Comparing it to a calendar day silently misaligns by ~10 hours.
3. **A campaign code is unique only WITHIN an OnlyFans account, never across
   them — key on `campaign_url`, not `campaign_code`.** Code 1059 exists twice:
   `luvhannazuki/c1059` (of_user 232391596, Infloww id 3528842) and
   `hannazuki/c1059` (of_user 310182337, Infloww id 3968986). They are unrelated
   links on two different accounts that merely share a number. Filtering on
   `campaign_code in (…)` silently pulls in the other account's link. Note this
   also means fav-site.com's own two links live on *different accounts*:
   Premium Content → `luvhannazuki/c1059`, Free! → `hannazuki/c1007`.
   The table's unique constraint is `(tracking_link_id, date)` where
   `tracking_link_id` is the `tracking_links` UUID, so per-link/day rows are
   genuinely unique — the "duplicates" are this collision, not a sync artifact.
   (An earlier revision of this doc said the opposite and recommended `max()`
   to paper over it. `max()` gave right answers only because the other
   account's rows are all zero; the numbers below were re-derived keyed on
   `campaign_url` and are unchanged.)
4. **Per-day arrival rates are not trustworthy.** Even with the windows aligned,
   2026-08-26 computed **105%** — OnlyFans counted 249 clicks against our 236.
   Re-checked keyed on `campaign_url` in case trap 3 caused it; it did not, the
   figure is real. Only possible if those codes are also reached from somewhere
   other than the creator page (a bio link, a DM) or OF counts loads
   differently. Only multi-day aggregates hold.

**A refresh button is safe.** `unique_tracking_link_date (tracking_link_id,
date)` means a re-sync of a subset of links UPSERTs rather than inserting
duplicates, so an on-demand refresh can be pressed repeatedly without
corrupting the table. Note that the egress restriction that stops a sandboxed
agent session reaching `sharelink.infloww.com` does **not** apply to the
deployed app — production Vercel can call an n8n webhook freely.

**What the aggregate says** (fav-site.com, 8 days): ~71% of our recorded premium
clicks appear as OnlyFans clicks, and ~4% of those arrivals subscribe. So the
funnel is roughly: 209 in-app views/day → ~27% tap premium → ~71% arrive → ~4%
subscribe. The 29% that never arrive is the largest unexplained step in the
funnel; it does **not** correlate with Instagram share (62–87% arrival across
days with 13–26% IG traffic), so it is probably not the WebView — most likely
OF-side click de-duplication plus ordinary abandonment. Unresolved.

**This lag does not invalidate the split test** (§10.1). Both arms sit behind
the same sync and the same window offset, so the lag cancels in an arm-vs-arm
comparison. It only delays the readout and forces multi-day windows — never
compare one arm on one day.

---

## 8. Recent Commit Sequence (2026-05-11 → 2026-09-01)

In reverse chronological order. All on `main`. Two blocks contain a deliberate
revert kept in history rather than squashed, so the round-trip stays auditable:
`deb8ee7`/`ebb505a` (§7.9) and `b305ff6`/`e60a717` (the gesture-escape
experiment, §10 — built, deployed, tested on-device, disproved, reverted).

```
582a5ce docs(charmlink): auto-redirect SOP for handoff to a non-engineer         ← Phase 11
6ff3c5b fix(charmlink-admin): a new domain could be created but never found      ← Phase 11
a946c3d feat(charmlink-admin): expose the bot-cloaking kill switch               ← Phase 11
adc7097 chore(charmlink): apply the cloak_enabled migration, four months late    ← Phase 11
728630b harden(charmlink): withhold the redirect target from anything flagged as a bot  ← Phase 11
5c76576 feat(charmlink): auto-redirect sites — no landing page, straight to the target  ← Phase 11
2603ec8 fix(charmlink): gate the Android fallback cascade on page visibility     ← Phase 11
34e6ffb fix(charmlink-admin): show the visitor count CTR is actually computed from  ← Phase 11
d0a4cc1 fix(charmlink): photo stats and the sampler's posterior also counted taps  ← Phase 11
a476824 fix(charmlink-analytics): CTR counts visitors, not taps                  ← Phase 11
e91fece fix(charmlink): start the split test at 17:00, after the arms actually diverged  ← Phase 11
5ed54d3 feat(charmlink-admin): split test readout at /admin/experiment          ← Phase 11
275bd7f feat(charmlink): split test — is escaping the in-app browser worth it?  ← Phase 11
e44b72d feat(analytics): dashboard shows only post-attribution-fix data (STATS_EPOCH) ← Phase 10, §10
2a81a52 fix: make the photo sampler actually sample (model_id), reset photo stats     ← Phase 10, §7.12
fe944f7 fix: carry session + avatar across the in-app-browser escape (cl_sid/cl_av)   ← Phase 10, §7.11
6b1d8b9 feat(analytics): scope the creator card to a single domain (domain tabs)      ← Phase 10
e60a717 Revert "feat: gesture-triggered IG/Threads escape" — disproved on-device      ← Phase 10, §10
b305ff6 feat: gesture-triggered IG/Threads escape, opt-in via ?cl_escape=gesture      ← Phase 10 (experiment)
b9a87a2 feat(admin): drop dead Profile-tab avatar editor, add link card-image upload   ← Phase 9
4fa883e feat: detect Threads in-app webview (Threads/Barcelona UA tokens)              ← Phase 9
69db21b feat: measure IG webview escape failures (escape_fallback beacon)              ← Phase 9
6b1f0ed feat(admin): dark mode, searchable roster, drop the dead avatar card           ← Phase 9
4036915 fix(analytics): bucket is a Date from pg, not a string                         ← Phase 9
49fa104 feat(analytics): report per model, not per domain (rollupByModel)              ← Phase 9
012f07f fix(analytics): overview exhausted the connection pool and 500'd               ← Phase 9
365ae8c feat: group a model's domains under one identity (charmlink_models)            ← Phase 9
d902017 feat: portrait and rounded-square avatar frames                                ← Phase 9
6f4827c feat: aim the avatar crop at the face instead of the centre (focal points)     ← Phase 9
30f2b9f feat: show the creator's name in the browser tab                               ← Phase 9
4f5e605 feat: size the creator avatar as a hero element                                ← Phase 9
940e174 feat: avatar carousel A/B testing, bigger avatar, inline link editing          ← Phase 9
0a110b1 feat(analytics): clicks-over-time chart per creator, total vs premium          ← Phase 9
ab0e3e4 fix: Top Referrers grouped the raw referer string, not the source (see §10)    ← Phase 9
d544e7d docs: comprehensive sweep — README, resume doc, admin SOP catch up to Phase 8

84b57c9 feat(admin): Blocked Visitors card — see/clear honeypot bans from the dashboard  ← Phase 8
ee524cb feat(admin): GET/POST /api/admin/bans — count + flush the honeypot ban list      ← Phase 8
ebb505a Revert "revert: TEMPORARY rollback ... for Instagram testing" — restores the fix  ← Phase 8
deb8ee7 revert: TEMPORARY rollback of all 2026-08-26 changes for Instagram testing        ← Phase 8 (deliberate, see §7.9)
f3e0c7f fix(charmlink): stop 404s being logged as database errors on creator pages        ← Phase 8, §7.10
8109fa3 fix(charmlink): dedupe click counting, resolve is_bot server-side, drop dead iOS scheme  ← Phase 8, §7.10
dc8121b docs(charmlink): click-conversion funnel analysis report (PDF)                     ← Phase 8
c7460a7 fix(charmlink): stop the links-API rejection path from banning real users          ← Phase 8, §7.9 (the main fix)
ba79e6d fix(charmlink): make creator_domains migration match production exactly
6029c5f fix(charmlink-admin): analytics period selector didn't refetch stats
378b9f9 fix(charmlink): repair README drift, missing domains migration, env example, dev-secret fallback
d596f62 feat(admin): self-serve Heal button + auto-heal on domain add (#12)            ← Phase 7.7
5cfb2e9 fix(cf-heal): auto-resolve VERCEL_TEAM_ID — silent root cause of stuck domains (#11)  ← Phase 7.6
5240cce docs(charmlink): definitive new-domain troubleshooting (525 SSL race) (#10)
d927aa4 fix(domains): eliminate 525 SSL race + heal-on-detect + cert teamId (#9)
26e3c15 docs(state): fix WAF rule count + ASN list + add gray->orange lesson (7.5)
757569d fix(domains): gray→orange CF flip after Vercel cert issues (fixes SSL handshake on new domains)
3cd5ce3 feat(admin): Vercel Blob storage for avatar uploads (drop data-URL hack)   ← Avatar upload fix
57a7c19 docs: comprehensive state-of-repo doc for cold resume
910f445 fix(images): whitelist public.onlyfans.com + imgur for Next.js image optimizer
f2aaac9 fix(links-api): allow sec-fetch-site=none for iOS extbrowser handoff
85c17dc fix(ig-escape): iOS-only IG scheme, skip Chrome/Firefox/Brave chain
9706029 feat(ig-escape): auto-fire instagram://extbrowser/ on page load
452b572 feat(stealth): per-creator decoy theme bundles + bot-only cloak bypass   ← Phase 5
faaff0c style(ig-banner): switch banner from yellow to hot pink
947e009 feat(ig-banner): split escape button into Chrome + Copy-for-Safari chooser
1458de8 fix(ux): load premium links on mount; remove interaction gate
7570c09 fix(ig-webview): replace dead x-safari-https scheme with googlechrome:// + clipboard fallback
d7c1be0 fix(middleware,bot): stop cloaking real users; harden domain rewrite
fa23217 fix(middleware): rewrite custom domain root to creator slug (hotfix)
cfaae9e feat(age-gate): move from site-wide to per-link sensitive gate (Phase 4) (#7)
e96d91b fix(cf): gate Bot Fight Mode behind CHARMLINK_ENABLE_BFM (default off) (#6)
49c7898 feat(turnstile): auto-sync widget hostnames + render frontend challenge (#5)
3fac2de fix(cf): use legacy firewall API for Free tier compatibility (#4)
5771b4c Hardening Phase 3: Cloudflare orange-cloud + Turnstile escalation + origin lock (#3)
b00548c diag: surface honeypot DB write errors to logs
cb550c8 Hardening Phase 2: cleanup sweep (12 changes) (#2)
b6605a7 Hardening Phase 1: kill cloaking signals (5 changes) (#1)
```

---

## 9. Verified Working (last checked 2026-05-13 ~15:15 PDT)

- `curl -A facebookexternalhit hannazuki.com/waifuzukii` → 200, decoy title
  "Composting in a small flat: a slightly tedious how-to"
- `curl -A TelegramBot hannazuki.com/waifuzukii` → same composting decoy
  (slug-deterministic)
- `curl -A facebookexternalhit hollysworld.club/` → 200, different decoy theme
  ("What grew, what didn't, and what the slugs ate this year")
- iPhone Safari → real Charmlink page with premium links loaded on mount
- Decoy responses contain zero `dpl_|_next/static|cl-token|charmlink`
  fingerprints
- IG iOS WebView → page paints, auto extbrowser handoff to Safari, premium
  links load (sec-fetch-site `none` allowance is what made this work)
- `https://charmlink.vercel.app` HTTP 200 after Blob redeploy `dpl_DiYmsvx6CJyiLA7nKJk2gXZgg2bX`
- Avatar upload endpoint live on commit `3cd5ce3` with `BLOB_READ_WRITE_TOKEN` injected

### 9.1 Verified Working (2026-08-26, Phase 8)

No local shell access to the production domains this round (sandboxed
session, egress-blocked to the live hostnames) — everything below is Vercel
API + Supabase MCP telemetry, not a manual `curl`. Worth a human loading a
creator page from an actual phone to close that gap.

- Deployment `dpl_5VL8YoKfwF8UvMyhzvFJtVgmjVib` (commit `84b57c9`) — `READY`,
  `aliasError: null`, all 74 aliased hostnames (73 custom domains +
  `charmlink.vercel.app`) resolved to it.
- Runtime logs on that deployment: 150× `200`, 2× `404` (expected — bad
  slugs, no longer logged as DB errors per §7.10), **zero `500`s** — this
  also incidentally confirms `CHARMLINK_LINK_TOKEN_SECRET` really is set in
  prod, since the Phase 8 fail-closed change would 500 every creator page if
  it weren't.
- The revert/restore natural experiment in §7.9 — trapped-click count went
  21 → 0 → 22 → 0 in lockstep with deploy/revert/restore, verified via
  direct `charmlink_events` queries against Supabase project
  `vhdgfcrjjscnhcdsqsgs` (org `aqnhdkqzvbpblquwyhci`, the shared instance
  with Charmasutra — see §6).
- `git diff <build-sha> --name-only` used repeatedly during the revert
  round-trip to confirm the working tree was byte-identical to a specific
  prior commit before pushing — cheap insurance against a partial or
  mis-scoped revert.
- A 24h and 72h follow-up check on the real-world effect (reached-OF-per-100-
  views should rise from a measured baseline of 32.97) was scheduled via
  `send_later` (trigger `trig_012yLy9neEWbjN6HRzqnW5qj`, fires
  2026-08-27T23:57Z) rather than left for a human to remember. If you're
  reading this after that fired, check whether it actually got reported and
  re-arm the 72h one if not.

### 9.2 Verified Working (2026-08-30, Phase 10)

Same constraint as 9.1 — no egress to the live hostnames, so this is Vercel
API + Supabase MCP + local build/test, not a `curl`. The one thing that *was*
tested on a real phone is the gesture-escape experiment, and it failed (§10);
that is the model to copy when a claim depends on in-app browser behaviour.

- Production deployments `READY` at each step: `dpl_3PAqYSRsWY1WP4qJc6bGaDNT2LyL`
  (domain analytics), `dpl_8WxQgf5F511X52pejv9cmY2vMubP` (attribution fix,
  08:35:58Z — the instant `STATS_EPOCH` is anchored to).
- **The rollup is unchanged by the per-domain avatar split.** Summing a photo's
  per-domain rows reproduces the old model-wide total exactly *unless* an
  event's avatar belongs to one model and its `creator_slug` to another.
  Verified against production: **0 such rows.** That query is the one to re-run
  if the photo panel is ever suspected of double-counting.
- **The sampler's posterior was empty**: 0 of 70 creator ids match any avatar's
  `model_id` (§7.12). After the fix the same query shape returns 8 rows for
  Hanna's model, all at `0/0` — a clean, equal restart.
- **The escape-artifact evidence** (§7.11) came from three independent angles
  that agree: the session-level split (21.9% stayed vs 12.3% escaped), the
  non-IG:IG view ratio (1.06 on an IG-driven domain vs 12.46 on an
  externally-driven one), and hourly correlation (0.80 vs 0.345).
- Local gates on every commit: `tsc --noEmit` clean, `next build` compiles,
  `eslint` output on `CreatorPage.tsx` byte-identical to before (its 6 problems
  are all pre-existing — that file is the canary, don't "fix" them casually),
  plus 19 unit checks over the pure logic (11 on handoff-URL construction, 8 on
  the epoch clamp — including that an identical instant is not mis-clamped,
  which a lexicographic compare gets wrong since `periodCutoff` emits
  milliseconds and the epoch does not).
- A 24h check that the de-duplication actually happened was scheduled via
  `send_later` (trigger `trig_017tJGHAx9rgbyFeK8fqWvEL`, fires
  2026-08-31T10:00Z). Predictions to hold it to: fav-site.com views −13% and
  CTR 26.7% → ~30.7%, hz-links.com views −27% and CTR 44.3% → ~60.6%,
  hannazuki.com barely moving. **If the views did not drop, the handoff params
  are not surviving the escape on real devices and none of the corrected CTR
  figures in §7.11 can be trusted.**

### 9.3 Verified Working (2026-10-06, Phase 14)

> **Correction (2026-10-07):** this section only tested bots and datacenter
> traffic getting the decoy — which a total outage also passes. It never
> loaded a creator page as a normal visitor, and that is how the edge-runtime
> crash shipped. The "all 50 zones" claim below is 26 of 78 live zones. A
> release is verified when a real-visitor page load returns the creator page
> and real premium links, and the traffic watchdog stays quiet.

- **CF Transform Rule deployed to all 50 zones:** `charmlink:inject-asn` sets
  `x-client-asn` = `ip.src.asnum` on every request. Verified via CF API —
  6 zones already had it (from earlier partial run), 44 newly added.
- **IPQS API key verified working:** tested against Google DNS (clean),
  Cloudflare (clean), AWS (clean), Tor exit node (proxy=True, vpn=True,
  tor=True, fraud_score=100, recent_abuse=True, bot_status=True), NordVPN
  (same), residential IP (clean).
- **Live site tests:** `facebookexternalhit` → decoy page, `Meta-ExternalAgent`
  → decoy page, normal browser from datacenter IP → decoy page (IPQS/ASN
  detection working).
- **TypeScript compiles clean** on all commits.
- **ESLint:** `not-found.tsx` errors fixed (unescaped apostrophe, `<a>` →
  `<Link>`). Remaining errors in `CreatorPage.tsx` and `useAdminAuth.ts` are
  pre-existing and not from Phase 14 changes.

---

## 10. Known Open / Future Items

These were on the radar but not done. Pick up as needed.

- **Phase 15 follow-ups.** Done 2026-10-07: ASN header + WAF on all 78 live
  zones (Rulesets API), AI-bot blocking fleet-wide, trusted client IP, raw-HTML
  decoy 404, `main` protected (PR + Vercel check), traffic watchdog → Slack,
  incident log (`/admin/incidents`). Still open:
  - **Log every platform incident** in `/admin/incidents` — ban, restriction,
    link block — with what changed just before. It is the only outcome data
    the bot-defence decisions have.
  - **Origin lock:** read the `[origin-lock] shadow` logs for a week; if they
    show no real visitors, enforce (403 for custom-domain requests not via
    Cloudflare, ACME path exempt).
  - **Align the 10 older-layout zones?** They block link-preview crawlers at
    the edge (no decoy) and challenge Cloudflare's own ASN. A policy choice.
  - Sample behaviour at the premium-link tap, not page load; then measure
    every shadow signal for a week (`[links] shadow` logs, by device and IG
    vs not) and enforce only those under ~0.5% false positives on visitors
    who went on to click — starting with Turnstile, not decoy.
  - IPQS is not used as a gate (2026-10-07). If ever revived, use it to
    label analytics offline, not inline.
  - `charmlink_models` and `charmlink_event_write_failures` have RLS off —
    readable through Supabase's public API if an anon key is exposed.
  - **Turnstile widget is full.** A Free-plan widget allows 10 hostnames, so
    domains added since cannot be put on its allow-list (the sync logs the
    failure; the domain add still succeeds). Turnstile cannot render on those
    domains. Needs a second widget or a paid plan.
  - **Monitors:** any bot reporting domain health must use
    `npm run domain-health` (ACME-path probe), not a request to `/`.

- **CF token refresh** with `cache:purge` scope (current token can't bulk flush
  edge). Not blocking — most responses are `cf-cache-status: DYNAMIC` — but
  needed if a stale decoy ever gets cached at the edge.
- **Per-agent git identities** so commits show "Vela" / "Cepheus" / "Aquila"
  attribution directly instead of via `Co-authored-by:`. KOPi hasn't decided.
- **Decoy themes expansion** — currently 8–10 wholesome blogs in
  `lib/decoy/themes.ts`. Could add more variety to reduce repeat patterns
  across creators.
- **Avatar data-URL migration** — existing creators may still have
  `data:image/...` URLs in `avatar_url`. They render fine but bloat DB rows.
  Not blocking. Will age out organically as creators re-upload. Could write a
  one-shot migration to extract + push to Blob if it becomes a problem.
- **Phase 6 candidate ideas (not spec'd):**
  - Per-link click telemetry rollup in admin
  - Auto-detect IG-blocked domains via Charmlink's own analytics → flag for
    rotation
  - A/B testing per link
- **Hannazuki avatar** — pointing at `public.onlyfans.com`; verified working
  post-`910f445`. If OF rotates that CDN host, whitelist update needed.
- **Phase 8 24h/72h effectiveness check** — scheduled (see §9.1), not yet
  resolved as of this doc's last edit. Success looks like: zero trapped
  clicks sustained, reached-OF-per-100-views up from the 32.97 baseline
  toward ~38, reported premium clicks *down* ~16% (phantom clicks leaving
  the count — that's success, not a regression, don't let anyone read it
  the other way), honeypot bot-UA share up from 0.12%, Blocked Visitors
  count staying low rather than climbing back into the thousands.
- ~~**Datacenter ASN detection dormant**~~ — **ACTIVATED 2026-10-06 (Phase 14):**
  CF Transform Rule `charmlink:inject-asn` deployed to 26 of 78 live zones
  (see §4 — the rest still need it). Sets `x-client-asn` = `ip.src.asnum`.
  `bot-detect.ts` reads the header; a datacenter hit gets a Turnstile
  challenge (Phase 15), not a decoy. Original note: the app-side check had never fired
  because Vercel emits no `x-vercel-ip-asn` and CF didn't forward the ASN.
- ~~**Turnstile escalation inactive**~~ — **ACTIVATED 2026-10-06 (Phase 14):**
  `bot-detect.ts` now emits `confidence: "low"` for API routes with missing
  Sec-Fetch headers or suspicious Accept headers. The links API returns
  `turnstile_required` for these, and `CreatorPage.tsx` renders the widget.
  Original note: the Turnstile path was wired but inactive because bot-detect
  only returned `confidence: "high"`.
- ~~**Browser fingerprinting not built**~~ — **SHIPPED 2026-10-06 (Phase 14):**
  `lib/browser-fingerprint.ts` computes 20+ signals (webdriver, window.chrome,
  AudioContext 24000Hz, WebGL SwiftShader, deviceMemory, screen.availTop,
  mediaDevices, RTT=0, pdfViewerEnabled, Google TTS voices, canvas hash,
  plugins, timezone, language). Sent with links API POST. Only strong
  automation tells decoy; the rest is shadow-logged (Phase 15).
- ~~**Behavioral analysis not built**~~ — **SHIPPED 2026-10-06 (Phase 14):**
  `lib/behavioral-analysis.ts` tracks mouse/touch/scroll/click patterns
  (movement count/distance/entropy, touch events, scroll depth, time to first
  interaction, key presses, click timing). Shadow only since Phase 15 — it
  is sampled at page load, before anyone can interact.
- ~~**Fingerprint rotation detection not built**~~ — **SHIPPED 2026-10-06
  (Phase 14):** `lib/fingerprint-rotation.ts` stores fingerprint hashes in KV
  with 24h TTL. >3 distinct fingerprints per IP in 24h → shadow log only
  (carrier NAT puts many real visitors behind one IP).
- ~~**IPQualityScore integration not built**~~ — **SHIPPED 2026-10-06 (Phase 14):**
  `lib/ipqs.ts` queries IPQS Proxy Detection API. Catches residential proxies,
  VPNs, Tor exits that bypass ASN checks. Results cached in KV for 24h.
  Requires `IPQS_API_KEY` env var.
- ~~**404 decoy not built**~~ — **SHIPPED 2026-10-06 (Phase 14):**
  `app/not-found.tsx` serves decoy HTML on custom domains instead of stock
  Next.js 404 (which leaks `/_next` assets and `data-dpl-id` fingerprints).
- ~~**Beacon rate limits missing**~~ — **SHIPPED 2026-10-06 (Phase 14):**
  `/api/track` and `/api/pageview` limited to 60 req/min per IP;
  `/api/autoredirect` and `/api/escape-fallback` limited to 30 req/min per IP.
- ~~**Internal resolver routes public**~~ — **SHIPPED 2026-10-06 (Phase 14):**
  `/api/resolve-domain`, `/api/resolve-creator-meta`, and `/api/creators` now
  The two resolvers require an HMAC `x-internal-token` header; `/api/creators`
  requires only `CHARMLINK_ADMIN_KEY`.
- ~~**IP source spoofable**~~ — **SHIPPED 2026-10-06 (Phase 14):** all routes
  now prefer `cf-connecting-ip` (unspoofable, set by Cloudflare) over
  `x-forwarded-for` (client-influenced).
- ~~**ABP tied to BFM**~~ — **SHIPPED 2026-10-06 (Phase 14):** Advanced Bot
  Protection (GPTBot/ClaudeBot/Bytespider) now always applied regardless of
  `CHARMLINK_ENABLE_BFM` flag.
- ~~**Resolver cache TTL too long**~~ — **SHIPPED 2026-10-06 (Phase 14):**
  failures now cache 30s instead of 5 min. Prevents a DB blip from serving
  the generic app root (brand leak) for 5 minutes.
- ~~**Age gate skipped on redirect**~~ — **SHIPPED 2026-10-06 (Phase 14):**
  `/api/redirect/[linkId]` now checks `cl_age` cookie for sensitive links
  before redirecting.
- ~~**The Instagram "open an app outside" dialog**~~ — **the gesture lever was
  pulled on 2026-08-30 and it did not work.** Built behind an opt-in
  `?cl_escape=gesture` flag so default behaviour was untouched, deployed, and
  tested on a real device inside the real Instagram app: **the dialog still
  appeared after the gesture.** Reverted the same day; the tree is
  byte-identical to before the experiment (verified by empty diff against
  `4fa883e`). Do not re-try this without new information — it has now been
  tested on-device, not just reasoned about. What *is* established: the dialog
  is the OS/Instagram app's own gate on custom-scheme handoffs, fired by the
  `instagram://extbrowser/` auto-escape that has been in the tree since
  **2026-05-11** (`9706029`), so it is not attributable to any recent change
  (confirmed a third time by `git log -S "extbrowser"`). Remaining untested
  theory, unfalsifiable from our side: Instagram changed the behaviour app-side.
  The cheapest next test is a second device on a different IG app version.
- ~~**Historical trapped clicks are not backfilled**~~ — **the boundary
  timestamp constant this item asked for now exists**: `STATS_EPOCH` in
  `lib/stats-epoch.ts`, applied at `periodCutoff` in `lib/db.ts`, which is the
  single chokepoint all five analytics reads share. Every dashboard window is
  held at 2026-08-30T09:00:00Z, so "All Time" means all *trustworthy* time.
  Exactly as this item specified: **a boundary constant, not a backfill or a
  delete.** The rows are untouched — 736k events back to March, including 207k
  click records that were exact throughout — and remain queryable for
  forensics. Removing `clampToEpoch` restores the full view, which is why
  `periodCutoff` still returns the nullable "all time" it can no longer reach.
- ~~**Top Referrers is broken and always has been.**~~ **Fixed 2026-09-17
  (Phase 12):** the beacon now sends `document.referrer` and the route stores
  only that. Verified live 22–25 Sep: `l.instagram.com` 4,661 views, `t.co` 790.
  Original note, kept for history: The panel reports each
  domain's own hostname as its top referrer. Cause: `/api/pageview` reads
  `request.headers.get("referer")`, but the beacon is POSTed *from the creator
  page*, so the Referer is that page's own URL. The panel is just re-reporting
  each domain's pageview count. `ab0e3e4` fixed the *grouping* (raw string →
  hostname) but the underlying value was never the traffic source. **The real
  referrer is not captured anywhere**, which is why the origin of the
  hannazuki.com traffic flood below could not be identified from our own data.
  Fix would be to capture `document.referrer` client-side and send it in the
  beacon body — the browser-side value is the actual upstream page.
- ~~**hannazuki.com is absorbing a large low-converting traffic flood.**~~
  **Source identified, then it stopped.** Once referrers were captured, the
  flood turned out to be a **paid Facebook campaign** (Facebook in-app browser,
  from ~21 Aug), converting at 1.77% click→sub on a free account. It stopped
  abruptly at ~11:00 PDT on 18 Sep (1,452 → 0 Facebook pageviews/day; her
  non-Facebook traffic was unaffected). The operator closed it on 24 Sep as a
  one-off. Original note: It is
  ~53% of Hanna Zuki's total views at ~5% CTR, against 60%+ on her IG-bio
  domains. It was her *best* domain at 34–74% CTR through 2026-08-10, then took
  a ~50x traffic increase in the week of 08-17 and CTR collapsed to ~5%. The
  traffic looks genuinely human (diverse real-device UAs, top UA only 30.6%,
  96% US mobile) — not a bot farm, just very cold. Source unknown and
  unknowable until the referrer capture above is fixed. Also worth noting: that
  domain has only **one active link**; its second (`"Exclusive "`, note the
  trailing space, pointing at `http://vip.luvhannazuki.com/` over plain HTTP)
  is deactivated, while both high-converting domains lead with a *free* offer
  that takes ~37% of their clicks.

- **Open as of 2026-09-25:**
  - **hannazuki.com origin cert must renew before 1 Oct.** The ACME path was
    unblocked on 22 Sep (Phase 13). Confirm with a new Let's Encrypt
    `not_after` in `crt.sh` — not with `cf-heal`, whose 449 is expected. A
    scheduled check fires 28 Sep. The other 11 affected zones need the same
    check as their certs come due.
  - **Domain monitor noise and coverage.** It re-posts unchanged state ~3×/day,
    counts healthy no-op heals as "healed", and checks 53 domains when 73 active
    creators have one. It should alert on threshold crossings, source its list
    from the DB, and run the ACME-path probe from
    `docs/NEW-DOMAIN-TROUBLESHOOTING.md`.
    **Update 2026-10-23:** since the 2026-10-07 WAF rollout every homepage
    answers a datacenter/cloud IP with `403 cf-mitigated: challenge`, so a
    monitor probing `/` from a server reported ~75 healthy domains as "still
    403 / heal failed". Use **`npm run domain-health`** instead: it probes the
    ACME path (404 = DNS, TLS, proxy, origin and cert renewal all fine), reads
    the domain list from the DB, flags domains not behind Cloudflare, and exits
    1 only on real failures. Never run `cf-heal` on a 403 — it cannot change a
    WAF challenge.
  - **Bella's 4 GoDaddy domains** (gyozagirl.com, morefromhoney.com,
    moreofbella.com, seemorekawaii.com) are not on Cloudflare at all and carry
    ~1,950 premium clicks/week. Moving them needs registrar access.
  - **viewmysite.com is a parking page, not ours.** It serves a registrar
    `/lander`, yet creator slug `seta` is active with it as its custom domain
    and has recorded zero events. Deactivate the row or buy the domain.
  - **`getAvatarStatsBySlug` is model-wide, not per-domain.**

### 10.1 RUNNING EXPERIMENT — escape vs stay (fav-site.com, started 2026-08-30)

Testing the assumption the whole IG breakout rests on: **is escaping the
in-app browser actually better than staying in it?** It has never been
measured. It costs a page reload, surfaces the OS "open an app outside
Instagram?" dialog, and ~24% of attempts fail and strand the visitor anyway —
against a real browser having the visitor's cookies, passwords and payment
autofill.

- **Scope:** `hannaz` (fav-site.com) only, Instagram surface only. Her other
  domains keep today's behaviour and double as a concurrent control.
- **Arms:** `escape` (fire `instagram://extbrowser/` on mount, today's
  behaviour) vs `stay` (don't). The banner is **identical in both** — it is the
  constant, so this isolates the auto-escape rather than "escaping" in general.
- **Assignment:** derived, not stored — last hex digit of the session id
  (`lib/escape-experiment.ts`). Needs no schema change, survives the escape
  handoff for free (the far side adopts the same session id and re-derives the
  same arm), and is recoverable from any event row ever written. The JS and the
  SQL below were cross-checked against 24 real production session ids and agree
  on all of them; **if you change one, change the other.**
- **Kill switch:** `ESCAPE_EXPERIMENT_ENABLED = false` reverts everyone to
  `escape` with no other change.

**This test was not possible before §7.11.** An escaping visitor's click used
to land on a brand-new session in the other browser, so one arm's conversions
were recorded against a session the other arm never created.

```sql
-- Joins on session_id, NEVER on is_instagram: an escape-arm click happens in
-- Safari and carries is_instagram = false, so filtering clicks by surface
-- discards exactly the conversions that arm produced.
with assigned as (
  select distinct session_id,
         case when (('x'||right(session_id,1))::bit(4)::int) % 2 = 0
              then 'escape' else 'stay' end as arm
  from charmlink_events
  where creator_slug = 'hannaz'
    and type = 'pageview' and is_instagram and not is_bot
    and user_agent ilike '%instagram%'
    and session_id ~ '^[0-9a-f-]{36}$'
    and created_at >= '2026-08-30T10:00:00Z'
),
converted as (
  select distinct session_id from charmlink_events
  where type='click' and session_id <> 'redirect' and link_type='premium'
    and created_at >= '2026-08-30T10:00:00Z'
),
bailed as (select distinct session_id from charmlink_events where type='escape_fallback')
select a.arm, count(*) as visitors, count(c.session_id) as converted,
       round(100.0*count(c.session_id)/nullif(count(*),0), 2) as conversion_pct,
       count(b.session_id) as escape_failures
from assigned a
left join converted c on c.session_id = a.session_id
left join bailed    b on b.session_id = a.session_id
group by a.arm order by a.arm;
```

**Readout:** `/admin/experiment` ("Split Test" in the admin nav), served by
`GET /api/analytics/experiment`. The page leads with a *verdict*, not the two
percentages, and refuses to show a comparison below 100 visitors per arm — the
percentages are the part that lies at small n. It reports the 95% interval on
the difference, the minimum effect the current sample could actually detect,
progress toward a 5-point-sensitive result, and a banner if assignment looks
broken. Statistics in `lib/experiment-stats.ts`, cross-checked against Python's
`math.erf` to six decimal places.

**Sanity check that assignment is live:** `escape_failures` must fall to
**zero for the `stay` arm**. If the stay arm is still logging them, the
suppression is not reaching visitors and the arms are identical. The admin page
raises an amber banner when this trips.

**Do not read this before ~1,000 visitors per arm (~10 days at 209 in-app
views/day).** Run immediately before deploying, while both arms were still
executing identical code, the query returned 37.04% (n=27) against 54.17%
(n=24) — a **17-point gap generated entirely by noise**, in a pure A/A
comparison. Powered for 80% at p≈0.20: ~256/arm detects a 10pt difference,
~522 detects 7pt, ~1,024 detects 5pt. Anything read earlier than that is the
A/A result above wearing a conclusion.

**Caveat on what this measures.** The metric is the premium *click*, which is
the last thing CharmLink can see. It does not measure whether the visitor then
subscribed — and that is precisely where a WebView is expected to be weakest
(no saved passwords, no payment autofill). A `stay` win on clicks is therefore
**not** automatically a win on revenue. Settling that needs OnlyFans-side
numbers joined on the per-link tracking codes already in the premium URLs
(`/c1059`, `/c1007`), which is a separate piece of work.

---

## 11. How to Resume Cold

1. `cd ~/.openclaw/workspace/agents/vela/charmlink && git pull && git log --oneline -20`
2. Read this file + `docs/PHASE-3-CLOUDFLARE.md`
3. For history: `memory/archive-2026-05-10.md` (Phases 1–3),
   `memory/2026-05-11.md` (Phase 4 + 5 + IG WebView saga)
4. If shipping new code: spawn Vela with a **single fat CLI call** (per the
   ACP-vs-CLI rule in `CODING.md`). KOPi prefers "just deploy yourself" — no
   "merge first or test preview?" check-ins. Verify diff, sanity-check, push,
   verify live. In a claude.ai cloud session, a push to `main` is gated as a
   production deploy and needs the operator's explicit go-ahead in that session;
   pushing to the working branch is not.
5. Anything CF-related: check the zone's Rulesets entrypoints
   (`/zones/<id>/rulesets/phases/http_request_firewall_custom/entrypoint` and
   `.../http_request_late_transform/entrypoint`) — edge rules can silently block
   what app code expects to handle. The legacy `/firewall/rules` API is shut
   down (Oct 2026). After any
   rule change, run `npm run domain-health`.
6. **Before trusting any analytics number, read §7.11 and §7.12.** Two of the
   three worst bugs found in this project were measurement bugs that made real
   behaviour look like something it wasn't, and both survived months because
   the number they produced was plausible. When a metric surprises you, check
   whether the *counting* is wrong before theorising about visitors. The tell
   in both cases was an internal contradiction — a segment converting the wrong
   way round, an allocation that was too even — not an implausible headline.
7. **Supabase and Vercel tools come from claude.ai connectors.** Their
   approval prompts are set per tool at <https://claude.ai/customize/connectors>,
   not by `.claude/settings.json` — an allow rule there does not stop them. Note
   that `execute_sql` can also write to production; keep `apply_migration` on
   approval.
8. **`AGENTS.md` is not boilerplate.** This repo runs a Next.js whose APIs
   differ from what most models remember; read the relevant guide under
   `node_modules/next/dist/docs/` before writing code against a framework API.

---

## 12. Pointers to Authoritative Memory

- `MEMORY.md` — Charmlink one-liner under `### Projects`
- `memory/archive-2026-05-10.md` — Phase 1–3 ship history
- `memory/2026-05-09.md` — Phase 1 + 2 + Phase 3.3 BFM gating
- `memory/2026-05-11.md` — Phase 4 ship + 3 hotfix saga + IG WebView lessons +
  Phase 5 decoy cloaking + CF firewall-rules teardown that fixed empty link
  previews
- `docs/PHASE-3-CLOUDFLARE.md` — canonical CF wiring deep-dive
- `docs/CharmLink-Admin-SOP.pdf` — admin-side SOP for KOPi (creating creators,
  attaching domains, managing links)
