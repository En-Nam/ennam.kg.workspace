# Checkpoint: claude — 2026-12-10 (avatar upload + chat attachments on S3)

## What was done
- **Avatar upload to S3.** Commits 0801e7ad and 6917df0b; the header now shows the custom avatar. Verified with the real dev bucket.
- **Chat attachments on S3.** Spec `docs/superpowers/specs/2026-12-10-chat-attachments-s3-design.md`, plan `docs/superpowers/plans/2026-12-10-chat-attachments-s3.md`. Built by SDD: Sonnet implemented each task, Opus reviewed that task's diff, at most 3 fix rounds, then an Opus whole-branch review plus one fix wave. Commits b780ad3d..f3e58861, 13 commits, verdict "OK to merge". Decision: `mem:decisions/laam-chat-attachment-retention`.
- **What it does:**
  - Originals and 256px WebP thumbnails are stored privately at `media/laam/chat/<orgId>/<id>/`.
  - `POST /api/chat/attachments` uploads. The type is sniffed from the bytes. Rate limit `chatUploadLimiter` 120/min, separate from chat.
  - `/api/chat` claims and links files to the message in one transaction.
  - `GET /api/chat/attachments/[id]` (+`/thumb`) serves owner-only, linked files.
  - Conversation delete removes the objects at once (retention 0).
  - A cleaner loop runs every 10 min (advisory lock `LACF`): never-sent files go after 24 h; removed files go after `CHAT_FILES_RETENTION_DAYS`.
- **Env:** `LAAM_S3_BUCKET` / `LAAM_S3_REGION` (replaces `AVATAR_S3_*`, which was never deployed), `AVATAR_S3_PREFIX`, `CHAT_FILES_S3_PREFIX`, `CHAT_FILES_RETENTION_DAYS`. Migration 0062 (`chat_attachment`).
- **E2E on :3900 against the real dev bucket:**
  - Uploaded a pdf, a png and a docx; downloads are byte-identical with the right headers; thumbnails survive a reload.
  - Deleting the conversation removed all 5 objects (HeadObject NotFound) and every row.
  - The avatar still works.

## Current state
- Unit tests: 10191 pass. Known flake: BuilderClient "moves focus to the step heading" (passes alone).
- Integration tests: all pass except 2 pre-existing reds the branch does not touch: the presets fallback author-name locale, and org-connection (expects a DAAB tool that is absent locally).
- Nothing pushed or deployed. The local docker image has been rebuilt with the final code.

## Next steps
- Owner decides on push and deploy.
- **DevOps, before relying on the feature in dev:**
  - Set `LAAM_S3_BUCKET=devshared-ap-southeast-1-public-storage` and `LAAM_S3_REGION=ap-southeast-1`.
  - Give the ECS task role Put/Get on `media/laam/avatars/*` and Put/Get/Delete on `media/laam/chat/*`.
  - If the bucket is versioned, add a NoncurrentVersionExpiration rule on `media/laam/`.
  - The handoff text is in `docs/DEPLOYMENT.md` §2.
- **Deferred minors (from the final-review triage, all "later"):**
  - avatar helpers ignore `cfg.bucket`;
  - sniffing checks metadata only (no full decode);
  - `.docm` files count as docx;
  - no streaming size cap without Content-Length (bounded by the 36 MB proxy limit);
  - no ASCII filename fallback;
  - the race test relies on `setTimeout(400)`;
  - an upload is not aborted when its chip is removed;
  - `hasThumb:false` files lose their preview after a reload;
  - the orgId predicate is not tested on its own.
- While testing, the model said it could not read the attached PDF and PNG, although the images were sent. Image forwarding is untouched by this branch, and the test images had no readable content. Re-check with a real receipt image if needed.

## Blockers / Risks
- The prod RDS timezone is assumed to be UTC; the sweep's 24 h cutoff depends on it.
