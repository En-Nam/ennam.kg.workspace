# LAAM chat attachments: storage and retention (owner decision 2026-12-10)

- Original files of chat attachments move to S3, private, served through a LAAM route that checks the caller owns the conversation. Same pattern as avatars: `mem:checkpoint/claude-2026-12-10-finding-page-scroll`, commit 0801e7ad.
- Retention: a file lives as long as its conversation. When the conversation is deleted, its files are deleted at once.
- A retention window is an env setting, so it can change later without code. Default 0 = delete immediately on conversation delete. The owner asked for the env knob explicitly.
- Off-boarding does NOT delete files, correcting the first draft of this decision. In LAAM, off-boarding only disables a user and is reversible, and it keeps their data. Files follow conversations. LAAM has no user or org hard delete today; if one is added, `chat_attachment.userId` uses ON DELETE SET NULL, so the cleaner still removes the objects.
- Design: `docs/superpowers/specs/2026-12-10-chat-attachments-s3-design.md` (LAAM commit fa7d3731).
- Temporary chats never store originals.
- Industry reference (research 2026-12-10): ChatGPT and Microsoft 365 purge within 30 days of deletion. Claude Enterprise lets admins set a period, with 30 days as the minimum. VN Law 91/2025 and AU APP 11.2 require a defined period and real deletion, not a fixed number.
- Open: ask DevOps whether the shared bucket has versioning. If it does, add a lifecycle rule that expires noncurrent versions, or "deleted" files linger.
- Not built yet (as of 2026-12-10). The next step is a design doc for: originals + thumbnails to S3, a download link, and deletion on conversation delete or off-boarding.
