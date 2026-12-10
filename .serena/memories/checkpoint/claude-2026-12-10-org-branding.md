# Checkpoint: claude — 2026-12-10 (org name + logo in the LAAM header)

## What was done
- Spec `docs/superpowers/specs/2026-12-10-org-branding-design.md`, plan `docs/superpowers/plans/2026-12-10-org-branding.md`. Built by SDD (Sonnet implements, Opus reviews each task, Opus whole-branch review + one fix wave). Commits f960a1ea..8ac1930c, final verdict "ready to merge".
- Owner decision: the name and logo show only inside LAAM, and are not written back to Admin.
  - New columns `organization.displayName` and `organization.logoUrl` (migration 0063). The Admin sync (`saveEntitlement`) never overwrites them; an integration test pins this.
  - Defaults: billing name, then `/logo.svg`; "LAAM" when the user has no org.
- Settings → Organization profile (`/settings/organization`, owner/admin): display name (max 80) and logo upload (PNG/JPG/WebP, 2 MB, resized to WebP h64/w≤256 keeping alpha). Logos are stored in private S3 at `media/laam/org-logos/<orgId>/<uuid>.webp` (`ORG_LOGO_S3_PREFIX`) and served at `/api/org-logo/<orgId>/<file>`, same org only.
- Header shows the org brand. The bottom bar (app and portal) shows the LAAM logo and the display name. The restricted header always uses the LAAM logo, because statusGate blocks `/api/org-logo` for those users. The portal header is unchanged.
- Verified: unit 10261 pass. Integration: only 2 known unrelated reds (presets locale string, org-connection DAAB). Build OK. E2E on :3900 against the real dev bucket: set name and logo, header and bottom bar updated, mobile 375px has no overflow, reset back to the defaults.

## Footer follow-up (owner, same day)
- The bottom bar of LAAM and DAAB has one layout: "[product logo] LAAM|DAAB · <billing name>". It always shows the billing name, never the display name; only the LAAM header uses the display name.
- The Portal / LAAM / DAAB items use the same set in both apps: Home icon, LAAM logo, DAAB logo. Each repo holds a copy of the other's logo: `LAAM/public/daab-logo.svg` and `ennam.kg.next/public/laam-logo.svg`. Update both copies if a logo changes.
- Pushed: LAAM 723c1f5e, ennam.kg.next 8e73cc2, both on task/improve_by_feedback_19112026.

## Deployed to dev (2026-12-10)
- LAAM: main=723c1f5e, deploy-dev=ca7bd61e. Includes avatar S3, chat attachments S3 (migration 0062), org branding (0063), footer changes.
- DAAB dashboard (ennam.kg.next): main=8e73cc2, deploy-dev=b734d94.
- DevOps uploaded the updated `envfiles/envfiles/laam-app.env` (LAAM_S3_BUCKET/REGION; still uses the shared DAAB AWS key, owner's choice). Pipeline status not checked: no `aws` CLI on this machine.
- Before customers: move LAAM to its own ECS task role scoped to `media/laam/*` and drop the keys from the env file.

## Current state
- Not pushed yet; the owner decides. The local image has been rebuilt; the demo org is back on its defaults.

## Next steps
- DevOps IAM: Put and Get on `media/laam/org-logos/*` (documented in DEPLOYMENT.md §2), alongside the avatar and chat grants.
- Deferred minors:
  - old logo objects are not deleted;
  - a chunked body is buffered before the 2 MB check;
  - the old logo flashes briefly after save;
  - AccountCard has the same partial-failure flaw that OrgBrandingForm fixed;
  - nothing asserts `min-w-0` on the restricted header.

## Blockers / Risks
- Admin org ids must match `[A-Za-z0-9_-]{1,64}` (they are UUIDs today); otherwise the logo would 404, which fails safe.
