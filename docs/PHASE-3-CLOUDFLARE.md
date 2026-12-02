# Phase 3: Cloudflare Orange-Cloud + Turnstile Escalation + Origin Lock

## What This Phase Does and Why

Phase 3 hardens CharmLink's custom-domain infrastructure against scrapers, headless browsers, and
data-harvesting bots that were previously able to bypass per-creator link protections.

| Area | Change | Reason |
|---|---|---|
| CF DNS | CNAME → `cname.vercel-dns.com`, **proxied=true** (orange cloud) | Routes traffic through CF WAF/CDN before it hits Vercel origin |
| CF WAF | 5 custom rules (`WAF_RULES` in `lib/cloudflare.ts`) written to the zone's `http_request_firewall_custom` entrypoint via the **Rulesets API**. The ACME bypass is rule 1. The legacy `/firewall/rules` API was shut down by Cloudflare in Oct 2026 (error 10020) — see [How WAF Rules Are Applied](#how-waf-rules-are-applied-idempotency). **The Free plan caps a zone at 5 custom rules** | Blocks/challenges low-quality traffic at the edge — Free-plan compatible |
| CF request header | `charmlink:inject-asn` rule in the `http_request_late_transform` phase sets `x-client-asn: ip.src.asnum` on every request (`applyAsnTransform`) | Vercel does not emit a client-ASN header; this is how the app learns the visitor's network |
| CF Bot Fight Mode | **OFF** unless `CHARMLINK_ENABLE_BFM=1`. Free-tier BFM challenges real Chrome users. `enableAdvancedBotProtection` sends `fight_mode` explicitly on every provision/backfill, so a zone that had it switched on is switched back off | Disabled deliberately. Until 2026-10-07 the ABP step sent `fight_mode: true` unconditionally, which re-enabled BFM on every provision/Heal |
| CF Advanced Bot Protection | `ai_bots_protection: "block"` + `content_bots_protection: "block"` | Blocks GPTBot/ClaudeBot/Bytespider and content scrapers (Free plan) |
| Turnstile escalation | `/api/links/[creator]` returns `turnstile_required` when bot confidence is low | Gives benefit-of-doubt to suspicious-but-unconfirmed visitors rather than blocking them |
| Origin lock | `middleware.ts` returns 403 for creator slug paths on `*.vercel.app` (enforced). Custom-domain requests that did not arrive from a Cloudflare IP are logged as `[origin-lock] shadow` but still served | Forces real traffic through CF-proxied custom domain. The custom-domain lock stays in shadow until the logs show no real traffic reaching the origin directly |

---

## Required Environment Variables

Set these in **Vercel → Settings → Environment Variables** (production + preview):

| Variable | Required | Description |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Optional* | Account-owned CF token (`cfat_…`) with the permissions below on all CharmLink zones. If unset, CF provisioning is skipped silently. |
| `CLOUDFLARE_ACCOUNT_ID` | Optional* | Needed for Turnstile widget sync and to verify an account-owned token. |
| `CHARMLINK_ENABLE_BFM` | No | `1` turns Bot Fight Mode on for provisioned zones. **Leave unset.** |
| `TURNSTILE_SECRET_KEY` | Optional* | Server-side Turnstile verification secret. Get from CF Dashboard → Turnstile. If unset, Turnstile gate is skipped safely. |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Optional* | Public site key for the frontend Turnstile widget. If unset, Turnstile gate is skipped. |

*Optional means the code degrades gracefully — domains still get added to Vercel, Turnstile just
isn't shown. Set both Turnstile keys together or neither.

### Cloudflare API Token Permissions

The production token is an **account-owned** token (prefix `cfat_`), created under
CF Dashboard → Manage Account → Account API Tokens. It needs these permissions on every
CharmLink zone:

| Permission | Why |
|---|---|
| Zone:DNS:Edit | Manage proxied CNAME records |
| Zone:Settings:Edit | Apply SSL/HTTPS/TLS standard settings |
| Zone:Zone WAF:Edit | Write the custom-rules entrypoint (`http_request_firewall_custom`) |
| Zone:Transform Rules:Edit | Write the `x-client-asn` rule (`http_request_late_transform`) |
| Zone:Bot Management:Edit | Set Bot Fight Mode off + AI/content bot protections |
| Zone:Zone:Read | Look up zones by domain name |
| Account:Turnstile:Edit | Sync the widget's hostname allow-list |

**Verifying the token.** An account-owned token reports `Invalid API Token` at
`/user/tokens/verify` even when it works. Verify it at the account endpoint instead:

```bash
curl -s "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/tokens/verify" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN"   # expect "status": "active"
```

---

## How to Provision Turnstile Site Key + Secret

1. Log in to [Cloudflare Dashboard](https://dash.cloudflare.com) → **Turnstile** (left sidebar)
2. Click **Add site**
3. Site name: `CharmLink`; Widget Mode: **Managed** (CF chooses challenge/pass automatically)
4. Add your domain(s) or use `*` for all
5. Copy:
   - **Site Key** → `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
   - **Secret Key** → `TURNSTILE_SECRET_KEY`
6. Add both to Vercel env vars and redeploy

---

## Adding a New Creator Domain (Normal Flow)

The admin API handles everything automatically:

```bash
curl -X POST https://charmlink.vercel.app/api/admin/domains \
  -H "Authorization: Bearer $CHARMLINK_ADMIN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"domain": "creatorname.com"}'
```

The endpoint:
1. Adds the domain to the Vercel project (triggers SSL cert provisioning)
2. Calls `provisionZone(domain)` which:
   - Finds the CF zone for the domain
   - Creates a **gray-cloud** (DNS-only) CNAME → `cname.vercel-dns.com` initially
   - Applies standard security settings (SSL strict, HTTPS-always, TLS 1.2+, etc.)
   - Sets AI/content bot protection (and Bot Fight Mode **off**, unless `CHARMLINK_ENABLE_BFM=1`)
   - Applies the 5 WAF custom rules (tagged `charmlink:`) and the `x-client-asn` request header
   - **Waits up to 180s** for Vercel to verify the domain and issue the TLS cert
   - Once verified, **flips the CNAME to orange-cloud** (proxied=true)

Response includes per-step status in `cloudflare.steps` so you can see what succeeded or failed.

What actually gets applied per zone (in order):

1. `findZone` — zone lookup by domain.
2. `ensureProxiedDnsRecord` — gray-cloud (DNS-only) CNAME → `cname.vercel-dns.com` initially (replaces conflicting A/AAAA/CNAME records). If an orange-cloud CNAME already exists (re-provision), it is left unchanged.
3. `applyStandardSettings` — SSL=strict, always_use_https, min_tls=1.2, opportunistic_encryption, browser_check, security_level=medium, automatic_https_rewrites.
4. `enableBotFightMode` — runs **only** when `CHARMLINK_ENABLE_BFM=1`; sends `{ fight_mode: true, enable_js: true }` (both required together by CF).
5. `enableAdvancedBotProtection` — `{ fight_mode: <CHARMLINK_ENABLE_BFM === "1">, ai_bots_protection: "block", content_bots_protection: "block" }`. Crawler protection is intentionally **NOT** enabled (it would block Google indexing).
6. `applyWafRules` — the 5 `WAF_RULES` via the Rulesets API, only if the zone has no `charmlink:` custom rule yet.
7. `applyAsnTransform` — adds `charmlink:inject-asn` to the late-transform phase if missing.
8. `waitForVercelCert` — polls `GET /v10/projects/$projectId/domains/$domain` every 5s up to 180s until `verified === true` and no ACME challenges are pending. Gray-cloud lets the ACME HTTP-01 challenge reach Vercel unproxied.
9. `flipToProxied` — PATCHes the CNAME record to `proxied=true` (orange-cloud) once the cert is confirmed. If step 8 times out, this step is skipped and the CNAME is left gray-cloud (see Troubleshooting below).

Response-header Transform Rules are not applied; see Orange-Cloud + Vercel Headers below.

#### Why gray-cloud first?

Cloudflare's orange-cloud proxy intercepts all HTTP traffic — including Vercel's ACME HTTP-01
challenge used to issue the Let's Encrypt cert. If CF is proxying before the cert exists, Vercel
can't complete the challenge and the domain stays unverified, causing a 525/526 SSL handshake
error. Starting gray-cloud lets the ACME challenge flow through directly to Vercel, then flipping
to orange-cloud after the cert is issued avoids the chicken-and-egg problem entirely.

---

## Adding a Domain Whose Zone Isn't in Cloudflare Yet

If `cloudflare.zoneFound: false` in the POST response, the zone isn't on the CF account.

Steps to fix:
1. **Add the zone to Cloudflare**: CF Dashboard → Add a Site → enter the domain → Free plan
2. **Update registrar nameservers**: CF will show you the NS records to set at your registrar
3. **Wait for zone to become active**: Usually 5–60 minutes; CF dashboard shows "Active" when done
4. **Re-run provisioning** (choose one):
   - Re-POST to `/api/admin/domains` with the same domain
   - Or run the backfill script: `npm run cf-backfill`

---

## Backfill Existing Creator Domains

Run this once after deploying Phase 3 to provision all existing custom domains:

> **Prerequisite the backfill cannot satisfy itself:** the domain must already
> be delegated to Cloudflare. Provisioning manages a *zone*, and a zone only
> exists for a domain whose nameservers point at Cloudflare. As of 2026-09-18
> (re-checked 2026-12-02, unchanged), 4 live domains (`gyozagirl.com`, `morefromhoney.com`, `moreofbella.com`,
> `seemorekawaii.com`) still answer from `*.domaincontrol.com` — GoDaddy —
> straight to Vercel's `76.76.21.21`. They serve fine and carry ~1,957 premium
> clicks a week, but they get no WAF, no bot rules and no edge cloaking, and
> neither `cf-heal` nor the Cloudflare API can reach them. Fixing that is a
> nameserver change at the registrar, not a backfill run.
>
> Check before assuming a domain is provisionable:
> ```bash
> dig +short NS yourdomain.com   # expect *.ns.cloudflare.com
> ```

```bash
# Pull production env (includes DATABASE_URL)
vercel env pull .env.local
source .env.local

# Dry run first to see what would happen
npm run cf-backfill -- --dry-run

# Run for real
npm run cf-backfill
```

To bring **only** the WAF rules, the `x-client-asn` header and (with `--abp`) bot
protection up to the current baseline across every live zone, without touching DNS or
certificates, use `scripts/cf-rules-backfill.ts`. It is a dry run unless `--apply` is passed,
and pages through every zone the token can see:

```bash
CLOUDFLARE_API_TOKEN=… npx tsx scripts/cf-rules-backfill.ts                  # dry run
CLOUDFLARE_API_TOKEN=… npx tsx scripts/cf-rules-backfill.ts --apply --only=a.com,b.com
CLOUDFLARE_API_TOKEN=… npx tsx scripts/cf-rules-backfill.ts --apply --abp
```

`cf-backfill` output:
- `✅ ok` — all critical steps succeeded for this domain
- `⚠️ zoneNotFound` — zone not in CF account (see above for fix)
- `❌ error` — CF API error (check CF token permissions, check CF zone status)

The script exits 0 even if some zones are not found (warnings). Exits 1 only on hard errors (auth
failure, DB failure).

---

## Troubleshooting

> **⚠️ For the recurring "new domain stuck on CF 525" symptom** (Kayla's report 2026-06-01), the one-command fix and full diagnostic flow live in **[NEW-DOMAIN-TROUBLESHOOTING.md](./NEW-DOMAIN-TROUBLESHOOTING.md)**. The rest of this section covers other failure modes.

### SSL/TLS Errors

| CF Error Code | Meaning | Fix |
|---|---|---|
| 525 | SSL handshake failed between CF and Vercel origin | Ensure SSL mode is "Full (Strict)" — this is set by `applyStandardSettings`. Check Vercel domain is verified. |
| 526 | Invalid SSL certificate at origin | Vercel cert SAN provisioning in progress — wait 5–15 min after adding domain |
| 1016 | Origin DNS error | CNAME record not found or not pointing to `cname.vercel-dns.com`. Re-run provisioning. |

### Cert SAN Limits

Vercel tops out around **100 SANs per cert**. If you have >100 custom domains, you'll need to split
them across multiple Vercel projects. Contact Vercel support if approaching this limit.

### SSL Provisioning Lag / Stuck Gray-Cloud

`provisionZone` waits up to 180s for Vercel to verify the cert before flipping to orange-cloud.
If the cert takes longer (unusual but possible), the `waitForVercelCert` step will show `ok: false`
and the CNAME is left gray-cloud. Fix options:

1. **Re-run provisioning** — re-POST to `/api/admin/domains` or run `npm run cf-backfill`. Both
   will attempt the cert-wait + orange-flip again. The backfill also does a quick 30s re-check
   after `provisionZone` returns, so a second run usually recovers.
2. **Manual flip** — once `verified: true` appears in Vercel dashboard, flip the CNAME to
   orange-cloud via CF Dashboard → DNS, or call `setRecordProxied(zoneId, domain, true)` directly.

### Orange-Cloud + Vercel Headers (Free-Tier Limitation)

Vercel injects infrastructure headers (`server`, `x-vercel-cache`, `x-vercel-id`,
`x-vercel-execution-region`, `x-nextjs-cache`, `x-nextjs-prerender`, `x-matched-path`) at the
origin layer, and they reach the client. Removing them would take a CF response-header
Transform Rule (`http_response_headers_transform` phase).

> **Correction (2026-10-07):** this section used to say Free-plan tokens cannot write to the
> Rulesets engine. That is wrong: the WAF rules and the `x-client-asn` header are both written
> through it with the production token. No response-header rule is applied today simply
> because none has been written, not because the plan forbids it. The old comment in
> `lib/cloudflare.ts` ("Transform rules — REMOVED") still carries the stale claim.

Stripping these headers via `next.config.headers` or `middleware.ts` does **not** work — Vercel
re-adds them after middleware runs.

To confirm what's leaking on a given creator domain:

```bash
curl -sI https://yourcreator.com | grep -iE "server|x-vercel|x-nextjs|x-matched-path"
```

---

## Free-Tier Limitations

This implementation targets CF Free plan zones. The following features are **NOT** available on
Free and have substitutes (or are accepted limitations):

| Feature | Free Limitation | Substitute / Status |
|---|---|---|
| Custom rules | 5 per zone on Free | `WAF_RULES` is exactly 5, ACME bypass included. Adding a rule means removing or merging one |
| Legacy `/firewall/rules` API | Shut down by Cloudflare (Oct 2026, error 10020) | All rule writes go through the Rulesets API |
| `cf.bot_management.ja3_hash` | Enterprise only | UA pattern matching + datacenter ASN list + Advanced Bot Protection (AI + content bot blocking) |
| Advanced Bot Score | Enterprise only | Same as above. Bot Fight Mode is available on Free but stays off (it challenges real Chrome) |
| Rate Limiting (advanced) | Paid | Server-side KV rate limiter in `lib/rate-limit.ts` |

---

## Rolling Back a Zone (Per-Domain)

To disable CF proxying for a specific zone without touching WAF or settings:

1. CF Dashboard → the zone → DNS → find the `CNAME` record for the creator domain
2. Click the orange cloud icon to toggle to grey (DNS-only)
3. Or via API: `removeProxiedDnsRecord(zoneId, domain)` from `lib/cloudflare.ts`

Full domain removal (also removes from Vercel):

```bash
curl -X DELETE https://charmlink.vercel.app/api/admin/domains \
  -H "Authorization: Bearer $CHARMLINK_ADMIN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"domain": "creatorname.com"}'
```

This removes the CNAME record but leaves WAF rules and zone settings intact (zone may be reused).

---

## Vercel Trusted IPs / Origin Protection Note

Vercel Pro plan does not include Trusted IPs (Enterprise feature). Origin protection is therefore
enforced by `middleware.ts` rejecting `*.vercel.app` for creator slug paths (HTTP 403).

For custom domains, `lib/client-ip.ts` decides whether a request came through Cloudflare: it
trusts `cf-connecting-ip` only when the connecting peer is inside Cloudflare's published IP
ranges (hardcoded in that file, so refresh them if Cloudflare changes its list). A request
that did not come through Cloudflare is currently **logged, not blocked** (`[origin-lock] shadow`
in Vercel logs).

Hostname-shopping attackers can still hit `charmlink.vercel.app/admin` etc. — the admin route is
`CHARMLINK_ADMIN_KEY`-gated, so this is acceptable.

For full origin lockdown (ensuring Vercel origin only accepts requests from CF IPs), Vercel
Enterprise "Trusted IPs" or a shared secret header (`CF-Worker-Token`) would be required. This is
a known limitation of the current plan tier.

---

## How WAF Rules Are Applied (Idempotency)

All WAF rules are prefixed with `charmlink:` in their `description` field. They live in CF
Dashboard → the zone → **Security → WAF → Custom rules**. The source of truth for their content
is `WAF_RULES` in `lib/cloudflare.ts`; this doc deliberately does not copy the list, because the
copy here went stale twice.

On each `provisionZone()` call, admin POST or `cf-rules-backfill --apply`:

1. `GET /zones/{id}/rulesets/phases/http_request_firewall_custom/entrypoint`
2. If **any** rule on the zone already has a `charmlink:` description, stop. An existing zone's
   policy is never changed as a side effect of provisioning.
3. Otherwise `PUT` the entrypoint with `WAF_RULES` first, followed by every rule already on the
   zone (non-charmlink rules are preserved).

The ACME bypass (`charmlink:acme-http01-bypass`) must stay rule 1. Custom rules evaluate in
order, and a challenge on `/.well-known/acme-challenge/` silently stops certificate renewal
(see below). The `x-client-asn` transform rule is applied the same way in the
`http_request_late_transform` phase, keyed on `charmlink:inject-asn`.

Zones provisioned before 2026-10-07 may still carry an older rule layout (up to six rules,
including `block-bad-uas` and `challenge-cf-bot`). `cf-rules-backfill` leaves those alone by design.

### These rules also challenge machines we WANT to reach us

Two consequences, both discovered the expensive way. Neither is a reason to drop
the rules — they work, and real visitors are never affected, which is precisely
why both went unnoticed for months.

**1. They broke certificate renewal on 12 domains for four months.**

Let's Encrypt validates from AWS and Google Cloud; Vercel's cert pretest comes
from the same ranges. `challenge-datacenter-asns` lists 16509/14618 (AWS) and
15169/396982 (GCP), so from 2026-05-10 every ACME HTTP-01 validation against a
zone carrying that rule was answered with a managed-challenge interstitial. A
validator does not run JavaScript, so validation failed silently and the certs
simply never renewed.

Nothing surfaced it until hannazuki.com became the first cert to come due
(3 Jul -> 1 Oct). A probe of all 73 active domains at
`/.well-known/acme-challenge/` from a datacenter IP on 2026-09-22 found 12
returning `403 cf-mitigated=challenge`; the correlation with real issuance was
exact — all 20 certs issued 3-22 Sep were unchallenged domains, and zero of the
12 renewed.

Fixed 2026-09-22 across 14 zones by exempting the ACME path. Three zones took a
dedicated skip rule at position 1; 11 had already hit the Free plan's 5-custom-
rule cap, so their existing challenge rules were narrowed in place with
`and not (http.request.uri.path contains "/.well-known/acme-challenge/")`.
Position matters: `POST /rulesets/{id}/rules` APPENDS, and custom rules evaluate
in order, so a skip rule added after the challenging rule never executes.

`charmlink:challenge-cf-bot` (`cf.client.bot`) challenges ACME validators
independently of the ASN rule, so narrowing only the ASN rule leaves a zone
broken. Both need the exemption.

**Verify with CT, not `cf-heal`.** Vercel's pretest fetches `/`, not the ACME
path, so `cf-heal --force` can still return 449
(`http_pretest_domain_not_resolving_to_vercel_error`) after a correct fix. That
is expected. The skip rule unblocks Let's Encrypt, which is what actually
renews; judge by a new `not_after` in `crt.sh`.

**2. Meta cannot fetch a landing page on these zones.**

ASN 32934 is Meta. `block-meta-asn` challenges it, `challenge-datacenter-asns`
challenges it again, and `block-bad-uas` blocks `facebookexternalhit` outright.
That is the intended anti-scraping posture and it is fine for organic traffic.

It is NOT fine for a **paid Facebook campaign**, because Meta crawls the
destination URL for ad review and policy compliance from that same ASN. A
reviewer — human or automated — sees a "Just a moment" interstitial rather than
the page. Before running paid traffic to a CharmLink domain, exempt Meta's
crawler on that zone, or expect review failures that look nothing like a WAF
problem from inside Ads Manager.

Not investigated further: hannazuki.com's Facebook campaign stopped dead at
~11:00 PDT on 18 Sep (1,452 -> 0 in-app pageviews/day, non-Facebook traffic
unaffected). The rules above were a candidate cause, but they predate the
campaign by three months and it ran for four weeks regardless, so the timing was
never explained. On 2026-09-24 the operator judged it a one-off and closed it.
If paid traffic is ever restarted, check Ads Manager for a disapproval first.

### Rotating rule content

Because a zone with any `charmlink:` rule is skipped entirely, editing `WAF_RULES` changes
**only zones provisioned afterwards**. To roll a change out to existing zones, update them on
purpose: edit the rule in the CF dashboard (or via the Rulesets API) zone by zone, or remove the
zone's `charmlink:` rules and re-run `cf-rules-backfill --apply --only=<domain>`. Check
`npm run domain-health` afterwards, since a rule ordered ahead of the ACME bypass breaks renewal.

---

## Turnstile Escalation Logic

The `/api/links/[creator]` endpoint now has a graduated response for bot detection:

```
isBot=true, confidence=high  →  decoy response (confirmed bot)
isBot=true, confidence=low   →  decoy response (probable bot, low certainty)
isBot=false, confidence=low  →  Turnstile challenge (suspicious, benefit of doubt)
isBot=false, confidence=high →  real payload (clean visitor)
```

The Turnstile path is currently inactive (bot-detect only returns `{isBot:false, confidence:"high"}`
for clean visitors) but is wired and ready for when bot-detect gains lower-confidence non-bot signals.

### Why we do NOT challenge every visitor with Turnstile/reCAPTCHA

This is a deliberate design decision, not an oversight. Turnstile is wired in but
gated to near-zero on purpose. Reasons:

1. **Conversion.** CharmLink is an IG → link-in-bio → OnlyFans funnel. Every
   friction step bleeds clicks. A CAPTCHA on page load would tank the one metric
   creators care about. The whole interaction-gate history (see
   `1458de8` — "load on mount, remove interaction gate") was about *removing*
   friction that was silently blanking real iOS users; a hard challenge wall
   re-introduces exactly that failure.

2. **It's the wrong tool for the actual threat.** The adversary is not a human
   solving a challenge — it's **IG's own link-preview crawlers + scrapers**
   scanning the URL. The winning move against those is **cloaking** (serve a
   wholesome decoy blog so they never see adult signal), not challenging them. A
   CAPTCHA wall *helps* a classifier: a blank challenge page is itself a
   suspicious fingerprint, and it hides nothing — the scraper just logs "this
   domain throws a CAPTCHA," which is precisely the pattern IG flags. Cloaking
   denies the signal; a challenge advertises it.

3. **Cheap bots are already blocked upstream, for free.** The CF WAF (6 rules:
   empty UA, bad-UA list, datacenter ASNs, Tor, Meta ASN) + Bot Fight Mode kill
   low-quality traffic at the edge before it reaches the app. No CAPTCHA needed
   for those.

4. **reCAPTCHA specifically is rejected:** it injects Google JS on every creator
   page (privacy + perf hit + an extra third-party fingerprint). Turnstile is the
   only challenge we'd ever use, and only as a *targeted* rung — never the front
   door.

**Design philosophy: hide from bots, don't challenge them.** Layered detection →
cloak the scrapers, block the junk at CF edge, serve real humans instantly.
Turnstile sits in reserve as the *benefit-of-the-doubt* rung for
suspicious-but-maybe-human cases (`isBot=false, confidence=low`) — the only place
a challenge makes sense without hurting conversion or tipping off IG. To actually
activate it, give `lib/bot-detect.ts` a low-confidence non-bot signal (odd-but-not-
blocked ASN, weird header combo); those edge cases then get Turnstile instead of
being waved through. The plumbing is ready; we just haven't needed it.

Frontend note: `CreatorPage.tsx` must handle `{ turnstile_required: true, site_key: "..." }` by
rendering the CF Turnstile widget and re-POSTing with the solved token in `x-turnstile-token` header.
This frontend wiring is a follow-up task.

---

## Phase 3.2 — Turnstile Widget Auto-Sync + Frontend Render

Phase 3.2 closes two gaps in the Turnstile escalation path so it actually works end-to-end
when bot-detect starts emitting low-confidence non-bot signals.

### Part A — Widget hostname auto-sync

Cloudflare Turnstile widgets only render on **explicitly allow-listed hostnames**
(`domains` field on the widget config). When a creator adds a custom domain via the admin UI
or the CF backfill script, that domain must also be added to the widget's allow-list — otherwise
the challenge would refuse to render and the user would be silently stuck.

**New module:** `lib/turnstile-admin.ts`

```ts
listTurnstileWidgets(): Promise<TurnstileWidget[]>
getTurnstileWidget(siteKey): Promise<TurnstileWidget>
addHostnameToWidget(siteKey, hostname): Promise<TurnstileWidget>      // idempotent
removeHostnameFromWidget(siteKey, hostname): Promise<TurnstileWidget> // idempotent
```

Endpoints (verified working with the project's "Account: Turnstile Edit" token):

```
GET  /accounts/{acct}/challenges/widgets
GET  /accounts/{acct}/challenges/widgets/{sitekey}
PUT  /accounts/{acct}/challenges/widgets/{sitekey}
```

The `PUT` is a **full-document replace** — `addHostnameToWidget` and `removeHostnameFromWidget`
fetch the widget first, mutate the `domains` array, then PUT the full body back. Idempotent
guards short-circuit when the hostname is already present / already absent.

> **Known limit:** a Free-plan Turnstile widget accepts at most **10 hostnames**, and the
> production widget is full. Adding an 11th fails, gets logged, and does not fail the admin
> request. New domains are therefore not on the allow-list, so the Turnstile challenge will not
> render on them if escalation ever fires there. Fixing that means a second widget (a site key
> chosen per domain) or a paid Turnstile plan.

**Wired into:**

- `app/api/admin/domains/route.ts` — POST and DELETE handlers call add/remove after Vercel + CF
  zone provisioning succeeds. Wrapped in try/catch — Turnstile sync failures are **logged but
  do not fail the admin request** (defense-in-depth: the WAF rules are the primary protection,
  the widget allow-list only matters if/when escalation actually fires).
- `scripts/cf-backfill.ts` — after WAF + bot protection for each domain, calls
  `addHostnameToWidget`. Idempotent (fetch-first-then-PUT guarantees no duplicate writes).

### Part B — Frontend Turnstile widget render

`/api/links/[creator]` already returns `{ turnstile_required: true, site_key: "..." }` when the
server-side gate decides escalation is warranted. Phase 3.2 wires the frontend to actually show
the widget when this happens.

- Added dependency: **`@marsidev/react-turnstile`** (lightweight React wrapper, lazy-loads CF JS).
- `app/[creator]/CreatorPage.tsx`:
  - New `turnstileChallenge` state — set when the API response includes `turnstile_required`.
  - When set, renders a `<Turnstile />` widget above the premium-links section.
  - On `onSuccess(token)`, re-calls `fetchPremiumLinks(token)`, which re-POSTs to
    `/api/links/[creator]` with the solved token in the `x-turnstile-token` header.
  - Server verifies via `verifyTurnstile(token, ip)` — on success, falls through to the real payload.

### Env required for sync

```
NEXT_PUBLIC_TURNSTILE_SITE_KEY  — public site key (already in Vercel)
TURNSTILE_SECRET_KEY            — server secret (already in Vercel, encrypted)
CLOUDFLARE_API_TOKEN            — needs Account: Turnstile Edit scope
CLOUDFLARE_ACCOUNT_ID           — required for widget endpoints
```

If any of `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `CLOUDFLARE_API_TOKEN`, or `CLOUDFLARE_ACCOUNT_ID`
are unset, widget sync is silently skipped (graceful degradation).
