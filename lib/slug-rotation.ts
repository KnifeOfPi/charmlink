// Daily slug rotation for shared-domain and custom-domain paths.
//
// The point is not vanity URLs. Instagram enforcement follows the URL: a path
// that has been reported stops working, and the account keeps linking to it.
// A new path every 24h means the bio is never pointing at a blocked one.
//
// Shape: model name, a separator, and a short number —
//   anna123, annax123, annaxx123, anna_123, anna-123, anna123x, anna12, anna4821
// Deliberately varied, because "same length, same separator, always three
// digits" is its own fingerprint — and a link that always ends in 3 digits is
// the one a visitor remembers.
//
// Hard rules enforced here:
//   • never reuse a digit group this site has used recently (the tell a visitor
//     would notice, and what makes a "random" link memorable)
//   • never return a slug already taken by anyone, live or retired
//   • never emit a dot — the slug validator is ^[a-z0-9][a-z0-9_-]{0,63}$ and
//     the same shape guards the decoy path logic
//
// Everything here is pure. The DB side lives in lib/db.ts; the scheduler in
// app/api/cron/rotate-slugs.

import { normalizeSlug, slugError } from "./slug";

const MAX_ATTEMPTS = 60;

/** Separators, weighted. "" keeps some plain anna123 in the mix. */
const SEPARATORS: Array<{ value: string; weight: number }> = [
  { value: "", weight: 28 },
  { value: "x", weight: 30 },
  { value: "xx", weight: 10 },
  { value: "_", weight: 16 },
  { value: "-", weight: 16 },
];

/** Digit runs, weighted toward 3 but not always 3. */
const TAIL_LENGTHS: Array<{ len: number; weight: number }> = [
  { len: 2, weight: 25 },
  { len: 3, weight: 50 },
  { len: 4, weight: 25 },
];

function weightedPick<T extends { weight: number }>(items: T[], rng: () => number): T {
  const total = items.reduce((sum, i) => sum + i.weight, 0);
  let roll = rng() * total;
  for (const item of items) {
    roll -= item.weight;
    if (roll <= 0) return item;
  }
  return items[items.length - 1];
}

/** Numbers this site has already used — the thing we must not repeat. */
export function recentTails(recentSlugs: string[]): Set<string> {
  const tails = new Set<string>();
  for (const slug of recentSlugs) {
    for (const m of slug.matchAll(/\d+/g)) tails.add(m[0]);
  }
  return tails;
}

/** "Anna XO" -> "annaxo". Falls back to "link" so we never generate "" + tail. */
export function slugBase(raw: string): string {
  const compact = normalizeSlug(raw).replace(/-/g, "");
  // Room for separator + 4 digits + a trailing x inside the 64-char limit.
  return compact.slice(0, 40) || "link";
}

export function randomTail(rng: () => number = Math.random): string {
  const { len } = weightedPick(TAIL_LENGTHS, rng);
  let out = String(1 + Math.floor(rng() * 9)); // never a leading zero
  for (let i = 1; i < len; i++) out += String(Math.floor(rng() * 10));
  return out;
}

/** One draw, returning the slug and the digit group it used. */
export function candidateSlug(
  base: string,
  rng: () => number = Math.random
): { slug: string; tail: string } {
  const { value: sep } = weightedPick(SEPARATORS, rng);
  const tail = randomTail(rng);
  // Occasionally hang the x on the end instead of the middle: anna123x.
  const suffix = rng() < 0.15 ? "x" : "";
  return { slug: `${base}${sep}${tail}${suffix}`, tail };
}

/**
 * Pick a slug that is valid, unused, not recently used by this site, and
 * different from the current one.
 *
 * `taken` must contain live slugs AND retired ones: reusing a retired slug
 * would silently point old bookmarks at the wrong day's page.
 * `recentSlugs` is this creator's own trail — its digit groups are banned.
 * Returns null when the space is exhausted, so the caller logs and skips
 * rather than shipping a predictable link.
 */
export function pickRotatedSlug(
  name: string,
  currentSlug: string,
  taken: Set<string>,
  recentSlugs: string[] = [],
  rng: () => number = Math.random
): string | null {
  const base = slugBase(name);
  const banned = recentTails([currentSlug, ...recentSlugs]);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const { slug, tail } = candidateSlug(base, rng);
    if (banned.has(tail)) continue;
    if (slug === currentSlug) continue;
    if (taken.has(slug)) continue;
    if (slugError(slug)) continue;
    return slug;
  }
  return null;
}

/** Public URL a VA should paste into the bio (shared-domain form). */
export function publicUrl(slug: string, appUrl: string): string {
  return `${appUrl.replace(/\/+$/, "")}/${slug}`;
}

/** Bio URL for a creator on their own domain: annax.com/anna132 */
export function domainUrl(domain: string, slug: string): string {
  return `https://${domain.replace(/^https?:\/\//, "").replace(/\/+$/, "")}/${slug}`;
}
