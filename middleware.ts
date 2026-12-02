import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { signInternal } from "./lib/internal-token";
import { viaCloudflare } from "./lib/client-ip";
import { detectBot } from "./lib/bot-detect";
import { isLinkPreviewScraper } from "./lib/scraper-detect";
import { decoyHtml } from "./lib/decoy/themes";
import type { DecoyContext } from "./lib/decoy/themes";
import { getCreatorMeta } from "./lib/decoy/cloak";

// ── Custom domain cache (edge-compatible, in-process) ────────────────────────
interface DomainCacheEntry {
  slug: string | null;
  /** Paths this domain may legally carry: the live slug plus retired ones. */
  tokens: string[];
  expiresAt: number;
}

const domainCache = new Map<string, DomainCacheEntry>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const ERROR_CACHE_TTL_MS = 30 * 1000; // 30 seconds — don't cache failures long

async function resolveCustomDomain(
  hostname: string,
  request: NextRequest
): Promise<{ slug: string | null; tokens: string[] }> {
  const now = Date.now();
  const cached = domainCache.get(hostname);
  if (cached && cached.expiresAt > now) {
    return { slug: cached.slug, tokens: cached.tokens };
  }

  try {
    // Call internal API route to resolve domain → slug.
    // IMPORTANT: prefer the Vercel canonical hostname (VERCEL_URL) so the
    // request stays inside the platform and skips Cloudflare → public DNS
    // → origin (which can hang, hit Bot Fight Mode, or get blocked by the
    // origin lock on non-root paths). request.nextUrl.origin on a custom
    // domain points back at hannazuki.com, defeating the purpose.
    const internalHost =
      process.env.VERCEL_URL ?? request.nextUrl.host;
    const internalOrigin = internalHost.startsWith("http")
      ? internalHost
      : `https://${internalHost}`;
    const url = new URL("/api/resolve-domain", internalOrigin);
    url.searchParams.set("domain", hostname);

    // HMAC for the internal resolver route (CHARMLINK_LINK_TOKEN_SECRET).
    // Web Crypto via lib/internal-token — this file runs on the edge runtime.
    const internalToken = await signInternal(`resolve-domain|${hostname}`);

    const res = await fetch(url.toString(), {
      headers: {
        "x-internal-resolve": "1",
        "x-internal-token": internalToken,
      },
      // 3s budget: middleware must not block real users on a slow DB.
      signal: AbortSignal.timeout(3000),
    });

    if (res.ok) {
      const data = (await res.json()) as { slug: string | null; tokens?: string[] };
      // A successful lookup — hit or confirmed miss — is cached 5 min.
      // Only resolver failures (below) get the short TTL, so a transient DB
      // blip can't serve the generic app root (brand leak) for 5 minutes.
      const tokens = Array.isArray(data.tokens) ? data.tokens : [];
      domainCache.set(hostname, { slug: data.slug, tokens, expiresAt: now + CACHE_TTL_MS });
      return { slug: data.slug, tokens };
    }
  } catch {
    // Silently fail — fall through to normal routing
  }

  // Cache failures with a short TTL so we don't hammer the DB on every
  // request during an outage, but recover quickly when it comes back.
  domainCache.set(hostname, { slug: null, tokens: [], expiresAt: now + ERROR_CACHE_TTL_MS });
  return { slug: null, tokens: [] };
}

// ── Known app hostnames (don't treat as custom domains) ──────────────────────
const APP_HOSTS = new Set([
  "localhost",
  "charmlink.vercel.app",
  // Add any other known app domains here
]);

function isAppHost(hostname: string): boolean {
  if (APP_HOSTS.has(hostname)) return true;
  if (hostname.endsWith(".vercel.app")) return true;
  if (hostname === "127.0.0.1") return true;
  return false;
}

// ── Security headers ──────────────────────────────────────────────────────────
// ipapi.co is used client-side in LocationPill; include in connect-src.
// blob.vercel-storage.com + *.public.blob.vercel-storage.com are required for
// the admin client-direct avatar upload (the browser PUTs straight to Blob);
// without them CSP silently blocks the upload and the UI hangs on "Uploading…".
const CSP =
  "default-src 'self'; " +
  "img-src 'self' data: https:; " +
  "style-src 'self' 'unsafe-inline'; " +
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://va.vercel-scripts.com; " +
  "connect-src 'self' https://*.supabase.co https://va.vercel-scripts.com https://ipapi.co https://vercel.com https://blob.vercel-storage.com https://*.public.blob.vercel-storage.com; " +
  "font-src 'self' data:; " +
  "frame-ancestors 'none'";

function applySecurityHeaders(response: NextResponse, isApiRoute: boolean): void {
  response.headers.set("Content-Security-Policy", CSP);
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("X-Content-Type-Options", "nosniff");
  if (isApiRoute) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
}

// ── Strip Vercel infrastructure headers from every response ───────────────────
const VERCEL_HEADERS_TO_STRIP = [
  "x-vercel-id",
  "x-vercel-cache",
  "x-matched-path",
  "x-nextjs-prerender",
  "x-nextjs-stale-time",
  "x-powered-by",
  "server",
];

function stripVercelHeaders(response: NextResponse): void {
  for (const h of VERCEL_HEADERS_TO_STRIP) {
    response.headers.delete(h);
  }
  response.headers.set("server", "nginx");
}

// ── Decoy response builder (bot-only) ─────────────────────────────────────────
// Returns an inline HTML response with NO Charmlink/Vercel/Next.js fingerprints.
// Caller is responsible for deciding whether to invoke this; we just build the
// response and scrub every header we can.
function buildDecoyResponse(ctx: DecoyContext, status = 200): Response {
  const html = decoyHtml(ctx);
  const res = new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow, noarchive",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "server": "nginx",
    },
  });
  // Best-effort: remove any framework headers the runtime may have attached.
  for (const h of VERCEL_HEADERS_TO_STRIP) {
    res.headers.delete(h);
  }
  res.headers.set("server", "nginx");
  return res;
}

// ── Custom-domain path allowlist ──────────────────────────────────────────────
// A creator's domain only ever serves its landing page ("/"), the sensitive-
// link interstitial (/r/…), API calls and framework/static files. Anything
// else used to fall through to Next.js, which (a) rendered the stock 404 —
// /_next scripts and data-dpl-id, i.e. "this is a Next.js app on Vercel" —
// and (b) rendered OTHER creators' pages: aussieprincess.com/<slug> served
// that creator's page under her domain. app/not-found.tsx tried to fix (a)
// but renders inside the root layout, so the scripts were still there.
function isCustomDomainPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "" ||
    pathname.startsWith("/r/") ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/_next/") ||
    pathname.startsWith("/.well-known/acme-challenge/") ||
    pathname === "/favicon.ico" ||
    pathname === "/robots.txt"
  );
}

// ── Page-route detection for decoy bypass ─────────────────────────────────────
// We only serve the decoy on top-level creator page routes. Static assets, API
// endpoints, admin, the /r/[linkId] interstitial, and root-level utility paths
// stay on the normal pipeline.
function extractDecoyCandidateSlug(
  hostname: string,
  pathname: string,
  customDomainSlug: string | null
): string | null {
  if (pathname.startsWith("/api/")) return null;
  if (pathname.startsWith("/_next/")) return null;
  if (pathname.startsWith("/admin")) return null;
  if (pathname.startsWith("/r/")) return null;
  if (pathname === "/favicon.ico") return null;
  if (pathname === "/robots.txt") return null;
  if (pathname === "/sitemap.xml") return null;

  // Custom domain root → slug already resolved.
  if (!isAppHost(hostname) && (pathname === "/" || pathname === "")) {
    return customDomainSlug;
  }

  // /[slug] on the app host: slug is the first path segment, only if there's
  // exactly one segment (no nested /admin, /api etc., already filtered above).
  if (pathname === "/" || pathname === "") return null;
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length !== 1) return null;
  const slug = parts[0];
  // Slug shape: lowercase alphanumeric + dashes/underscores. Anything else is
  // probably a Next.js system path we don't want to cloak.
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(slug)) return null;
  return slug;
}

/** The plain-HTML 404 every unknown path on a creator domain gets. */
function plainNotFound() {
  return buildDecoyResponse(
    {
      slug: "not-found",
      name: "Page Not Found",
      tagline: "This page does not exist.",
      avatarUrl: "data:,",
      theme: { bgColor: "#1a1a2e", accentColor: "#888", textColor: "#ccc" },
      links: [],
    },
    404
  );
}

export async function middleware(request: NextRequest) {
  const host = request.headers.get("host") ?? "";
  const hostname = host.split(":")[0]; // strip port
  const pathname = request.nextUrl.pathname;
  const isApiRoute = pathname.startsWith("/api/");

  // ── Origin protection: block *.vercel.app for creator slug paths ──────────
  // Real traffic must arrive via a CF-proxied custom domain or the canonical
  // charmlink.vercel.app root. Direct hits to *.vercel.app on non-admin paths
  // are rejected to prevent domain-shopping scrapers from bypassing CF WAF.
  if (hostname.endsWith(".vercel.app")) {
    const isExempt =
      pathname.startsWith("/admin") ||
      pathname.startsWith("/api") ||
      pathname.startsWith("/_next") ||
      pathname === "/" ||
      pathname === "/robots.txt" ||
      pathname === "/favicon.ico";

    if (!isExempt) {
      return new NextResponse("Forbidden", { status: 403 });
    }
  }

  // ── Origin lock (shadow) ───────────────────────────────────────────────────
  // Every live custom domain is orange-clouded, so a real visitor always
  // arrives from a Cloudflare edge address. A request for a custom domain
  // that did NOT come through Cloudflare reached the Vercel origin directly,
  // skipping the WAF. Logged only for now: a zone left gray-cloud (it has
  // happened — six for two months) would otherwise go dark instead of merely
  // exposed. Enforce once the logs show no real traffic here.
  if (!isAppHost(hostname) && !pathname.startsWith("/.well-known/") && !viaCloudflare(request.headers)) {
    console.info(`[origin-lock] shadow: direct hit host=${hostname} path=${pathname}`);
  }

  // ── Unknown path on a creator domain → plain-HTML decoy 404 ───────────────
  // Before bot detection and DB lookups: nothing legitimate lives here.
  // A single path segment is allowed through, because it may be a rotated slug
  // — but it is only accepted after the domain's own token list is checked
  // below. Anything else is still an immediate decoy 404.
  const pathSegments = pathname.split("/").filter(Boolean);
  const singleSegment = pathSegments.length === 1 ? pathSegments[0].toLowerCase() : null;
  if (!isAppHost(hostname) && !isCustomDomainPath(pathname) && !singleSegment) {
    return plainNotFound();
  }

  // ── Bot detection ──────────────────────────────────────────────────────────
  // Only flip the SSR cloaking flag (x-is-bot=true) for HIGH confidence
  // signals. Low-confidence heuristics (e.g. missing Sec-Fetch-* on page
  // routes) misfire on real iOS in-app WebViews (Instagram/Facebook),
  // older mobile browsers, and any client that doesn't send those headers —
  // which previously rendered the hidden bot-decoy page for real humans.
  const ua = request.headers.get("user-agent") ?? "";
  const { isBot: isBotResult, reason, confidence } = await detectBot(request);
  const isBotFinal = isBotResult && confidence === "high";
  // Explicit link-preview scrapers (FB, Twitter, Slack, Telegram, Discord, ...)
  // always get the decoy regardless of detectBot() confidence — these are the
  // exact UAs Meta uses for the OG fingerprint sweep.
  const isLinkPreview = isLinkPreviewScraper(ua);
  const shouldCloak = isBotFinal || isLinkPreview;

  // Inject bot signals on REQUEST headers only — never expose on response
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-is-bot", isBotFinal ? "true" : "false");
  requestHeaders.set("x-bot-reason", reason);
  requestHeaders.set("x-bot-confidence", confidence);

  // ── Custom domain resolution (needed for both decoy + normal routing) ─────
  // Resolved for every path on a creator domain, not just the root: a rotated
  // slug arrives as /<token> and can only be judged against this domain's own
  // token list.
  let customDomainSlug: string | null = null;
  let customDomainTokens: string[] = [];
  let customDomainToken: string | null = null;
  if (!isAppHost(hostname) && !isApiRoute) {
    const resolved = await resolveCustomDomain(hostname, request);
    customDomainSlug = resolved.slug;
    customDomainTokens = resolved.tokens;

    if (singleSegment) {
      customDomainToken = customDomainTokens.includes(singleSegment) ? singleSegment : null;
      // A path that isn't this creator's current or retired slug is exactly
      // what this 404 exists for — including another creator's slug.
      if (!customDomainToken) return plainNotFound();
    }
  }

  // ── Bot decoy bypass ──────────────────────────────────────────────────────
  // For confirmed scrapers/bots, short-circuit with an inline HTML response
  // that has none of the Next.js/Vercel/Charmlink fingerprints. Per-creator
  // kill switch: `cloak_enabled = false` falls through to normal rendering.
  if (shouldCloak) {
    const candidateSlug = extractDecoyCandidateSlug(
      hostname,
      // A rotated path is treated as the domain root: the decoy has to mirror
      // the creator's live page, and a retired token has no page of its own.
      customDomainToken ? "/" : pathname,
      customDomainSlug
    );
    if (candidateSlug) {
      const meta = await getCreatorMeta("slug", candidateSlug, request);
      // Serve decoy only when the creator exists AND cloak_enabled is true.
      // If lookup fails (meta === null) we fall through to normal rendering
      // rather than risk decoying a real user.
      if (meta && meta.exists && meta.cloakEnabled) {
        return buildDecoyResponse({
          slug: meta.slug ?? candidateSlug,
          name: meta.name ?? candidateSlug,
          tagline: meta.tagline ?? "",
          avatarUrl: meta.avatar_url ?? "data:,",
          theme: {
            bgColor: meta.theme_bg ?? "#1a1a2e",
            accentColor: meta.theme_accent ?? "#c45bff",
            textColor: meta.theme_text ?? "#f5eefc",
            bgType: meta.bg_type,
            bgColor2: meta.bg_color_2,
            bgColor3: meta.bg_color_3,
          },
          links: (meta.decoy_links ?? []).map(l => ({ label: l.label, url: l.url, icon: l.icon })),
        });
      }
    }
  }

  // ── Custom domain routing ──────────────────────────────────────────────────
  if (!isAppHost(hostname) && !isApiRoute) {
    if (pathname === "/" || pathname === "" || customDomainToken) {
      if (customDomainSlug) {
        const url = request.nextUrl.clone();
        // Rewrite, not redirect: the bio URL the VA pasted has to stay in the
        // address bar, and a retired token has to keep working after rotation.
        url.pathname = `/${customDomainSlug}`;
        // Pass custom domain via request headers only
        requestHeaders.set("x-custom-domain", hostname);
        const response = NextResponse.rewrite(url, { request: { headers: requestHeaders } });
        applySecurityHeaders(response, false);
        stripVercelHeaders(response);
        return response;
      }
    }
  }

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  applySecurityHeaders(response, isApiRoute);
  stripVercelHeaders(response);
  return response;
}

export const config = {
  // Run on all routes including /api/ so we can apply security headers.
  // Still excludes static assets and image optimizer.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
