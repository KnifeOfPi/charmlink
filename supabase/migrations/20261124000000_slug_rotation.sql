-- ============================================================================
-- Migration: daily slug rotation for shared-domain links
-- Date: 2026-11-24
--
-- WHY. Instagram enforcement lands on URLs, not people: once a path has been
-- reported it gets blocked, and the account keeps pointing at a dead link. A
-- daily new path gives the bio a fresh URL each morning, and a Slack message
-- tells the VA which one to paste in.
--
-- SCOPE. This only changes the SHARED-domain form (charmlink.vercel.app/<slug>).
-- A creator with a custom domain is resolved domain -> creator in middleware
-- and then rewritten to /<slug> internally, so rotating the slug of a
-- domain-based site changes nothing a visitor or Instagram can see. The
-- per-creator toggle exists precisely so this can be switched on for the sites
-- where it does something.
--
-- OLD LINKS. Retired slugs go to charmlink_slug_history so yesterday's link
-- 307s to today's instead of 404ing when the VA hasn't updated the bio yet.
-- They also stay in the table so a generator can't hand out a slug somebody
-- still has bookmarked.
-- ============================================================================

ALTER TABLE charmlink_creators
  ADD COLUMN IF NOT EXISTS slug_rotation_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS slug_rotation_last_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS charmlink_slug_history (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id  UUID NOT NULL REFERENCES charmlink_creators(id) ON DELETE CASCADE,
  slug        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- When the slug stopped being the live one. NULL = currently live.
  retired_at  TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_slug_history_slug ON charmlink_slug_history (slug);
CREATE INDEX IF NOT EXISTS idx_slug_history_creator ON charmlink_slug_history (creator_id, retired_at DESC NULLS LAST);

ALTER TABLE charmlink_slug_history ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE charmlink_slug_history IS
  'Every slug a creator has had. Retired rows back the old-link redirect and stop a rotating generator from reusing a slug someone may still have bookmarked.';
