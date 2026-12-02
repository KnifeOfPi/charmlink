import { NextRequest, NextResponse } from "next/server";
import {
  getLiveSlugForRetiredSlug,
  getRecentSlugsForCreator,
  getReservedSlugs,
  getRotatingCreators,
  rotateCreatorSlug,
} from "../../../../lib/db";
import { domainUrl, pickRotatedSlug, publicUrl } from "../../../../lib/slug-rotation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Daily slug rotation.
 *
 * Why: Instagram enforcement targets the URL, not the account. Once a bio path
 * is reported it stops working, and the account keeps sending traffic to it.
 * A new path every morning keeps the bio pointing at one that isn't burned.
 *
 * What this does, per site with `slug_rotation_enabled`:
 *   1. builds a new slug from the model's name (anna123 / annax123 / annax132),
 *   2. moves the creator to it and retires the old one in one statement,
 *   3. posts the old -> new mapping to Slack so the VA can update the bio.
 *
 * Retired slugs still resolve: app/[creator]/page.tsx 307s them to the live
 * slug, so a late bio update costs nothing.
 *
 * Custom-domain sites are included for completeness but rotating their slug
 * changes nothing public — middleware resolves those by domain. The message
 * says so rather than implying the VA has work to do.
 *
 * Env: CRON_SECRET (Vercel sends it as a Bearer token), SLACK_ALERT_WEBHOOK_URL,
 * CHARMLINK_APP_URL (defaults to the production app domain).
 */

const APP_URL = process.env.CHARMLINK_APP_URL || "https://charmlink.vercel.app";

async function postSlack(text: string): Promise<boolean> {
  const url = process.env.SLACK_ALERT_WEBHOOK_URL;
  if (!url) return false;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

interface Rotation {
  creatorId: string;
  name: string;
  from: string;
  to: string;
  customDomain: string | null;
  /** Where the VA should point the bio, when the rotation changes it. */
  url: string | null;
  error?: string;
}

function isUniqueViolation(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /duplicate key|unique constraint|charmlink_creators_slug/i.test(msg);
}

function slackText(rotations: Rotation[]): string {
  const changed = rotations.filter((r) => !r.error && r.url);
  const unchanged = rotations.filter((r) => !r.error && !r.url);
  const failed = rotations.filter((r) => r.error);

  const lines: string[] = [`🔁 *Slug rotation* — ${new Date().toISOString().slice(0, 10)}`];

  if (changed.length) {
    lines.push("*Update these bio links:*");
    for (const r of changed) lines.push(`• ${r.name}: \`/${r.from}\` → ${r.url}`);
  }
  if (unchanged.length) {
    lines.push(
      `_Unchanged (custom domain — slug rotates internally only, no bio edit needed):_ ` +
        unchanged.map((r) => r.name).join(", ")
    );
  }
  if (failed.length) {
    lines.push(`⚠️ *Failed:* ` + failed.map((r) => `${r.name} (${r.error})`).join("; "));
  }
  if (!changed.length && !unchanged.length && !failed.length) {
    lines.push("_Nothing to rotate — no sites have slug rotation enabled._");
  }
  return lines.join("\n");
}

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 503 });
  }
  const auth = request.headers.get("authorization");
  if (auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const creators = await getRotatingCreators();
    if (creators.length === 0) {
      return NextResponse.json({ ok: true, rotated: 0, message: "no sites enabled" });
    }

    const taken = new Set(await getReservedSlugs());
    const rotations: Rotation[] = [];

    for (const creator of creators) {
      const currentSlug = creator.slug;
      // This site's own trail: the previous tails are what must not come back.
      const recentSlugs = await getRecentSlugsForCreator(creator.id);
      let next: string | null = null;
      let result = null;
      let lastErr: unknown = null;

      // Two attempts: the first pick can lose a race with another run, and a
      // unique violation is cheaper to retry than to pre-reserve a slug.
      for (let attempt = 0; attempt < 2 && !result; attempt++) {
        next = pickRotatedSlug(creator.base_name, currentSlug, taken, recentSlugs);
        if (!next) break;
        taken.add(next);
        try {
          result = await rotateCreatorSlug(creator.id, next);
        } catch (err) {
          lastErr = err;
          if (!isUniqueViolation(err)) break;
          taken.delete(next);
          next = null;
        }
      }

      if (!next) {
        rotations.push({
          creatorId: creator.id,
          name: creator.name,
          from: currentSlug,
          to: "",
          customDomain: creator.custom_domain,
          url: null,
          error: lastErr ? "slug collision" : "no free slug",
        });
        continue;
      }

      rotations.push({
        creatorId: creator.id,
        name: creator.base_name,
        from: currentSlug,
        to: next,
        customDomain: creator.custom_domain,
        // Both forms are now public: a custom-domain bio link is
        // domain.com/<token>, a shared-domain one is app.com/<token>.
        url: creator.custom_domain
          ? domainUrl(creator.custom_domain, next)
          : publicUrl(next, APP_URL),
      });
    }

    const slackPosted = await postSlack(slackText(rotations));

    return NextResponse.json({
      ok: true,
      rotated: rotations.filter((r) => !r.error).length,
      failed: rotations.filter((r) => r.error).length,
      slackConfigured: Boolean(process.env.SLACK_ALERT_WEBHOOK_URL),
      slackPosted,
      rotations,
    });
  } catch (err) {
    console.error("[cron:rotate-slugs]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "rotation failed" },
      { status: 500 }
    );
  }
}
