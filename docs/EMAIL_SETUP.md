# Email Setup — Mail-in-a-Box IMAP + Gmail Forwarding

Jobber uses a **dedicated mailbox on a private Mail-in-a-Box server** accessed over read-only IMAP (`imapflow` + `mailparser`) for ATS confirmations, assessments, interview invites, rejections, recruiter replies, and ATS verification codes. Legacy Gmail accounts (LinkedIn/Indeed/Dice) stay isolated behind selective Gmail forwarding rules — **no Gmail credentials are ever stored in Jobber**.

## 1. Dedicated Mail-in-a-Box mailbox (per workspace)

Each Jobber workspace (`workspaces/<id>/`) gets its own mailbox on your Mail-in-a-Box instance, e.g.:

| Workspace | Region | Mailbox |
|-----------|--------|---------|
| `us`      | US     | `jobber-us@yourdomain.com` |
| `eu`      | EU     | `jobber-eu@yourdomain.com` |

Create one mailbox per workspace in the Mail-in-a-Box admin panel, then note the IMAP credentials:

- **Host:** `mail.yourdomain.com` (or your MiB MX host)
- **Port:** `993` (IMAPS/TLS)
- **User:** the full mailbox address
- **Password:** the mailbox password (from MiB admin → Email → Users)

Jobber connects read-only; it never sends mail and never deletes messages.

## 2. Environment variables

Set one of the following in your `.env` (or per-workspace env file):

### Single workspace (default names)
```
IMAP_HOST=mail.yourdomain.com
IMAP_PORT=993
IMAP_USER=jobber-us@yourdomain.com
IMAP_PASSWORD=**********
```

### Two workspaces (US vs EU) — recommended
Use the per-workspace override names and point `preferences.imap` at them:

```
IMAP_US_HOST=mail.yourdomain.com
IMAP_US_PORT=993
IMAP_US_USER=jobber-us@yourdomain.com
IMAP_US_PASSWORD=**********

IMAP_EU_HOST=mail.yourdomain.com
IMAP_EU_PORT=993
IMAP_EU_USER=jobber-eu@yourdomain.com
IMAP_EU_PASSWORD=**********
```

## 3. Workspace preferences (`workspaces/<id>/preferences.yaml`)

The `imap` block names the env vars Jobber reads for that workspace. Defaults are `IMAP_HOST` / `IMAP_PORT` / `IMAP_USER` / `IMAP_PASSWORD`.

### US workspace (`workspaces/us/preferences.yaml`)
```yaml
imap:
  hostEnv: "IMAP_US_HOST"
  portEnv: "IMAP_US_PORT"
  userEnv: "IMAP_US_USER"
  passwordEnv: "IMAP_US_PASSWORD"
```

### EU workspace (`workspaces/eu/preferences.yaml`)
```yaml
imap:
  hostEnv: "IMAP_EU_HOST"
  portEnv: "IMAP_EU_PORT"
  userEnv: "IMAP_EU_USER"
  passwordEnv: "IMAP_EU_PASSWORD"
```

The committed examples (`workspaces/example-us/`, `workspaces/example-eu/`) already include these `imap` blocks. Copy an example to a real workspace and fill in the `.env` values.

> Privacy: never commit `workspaces/<real>/`, `.env`, or real credentials. Only `workspaces/example-us/` and `workspaces/example-eu/` are committed, with anonymized values.

## 4. Gmail selective forwarding (legacy accounts)

If you still receive ATS mail on legacy Gmail accounts (LinkedIn, Indeed, Dice), do **not** add those credentials to Jobber. Instead configure **selective Gmail forwarding** so only job-related mail is forwarded to your dedicated Mail-in-a-Box mailbox, then Jobber polls that mailbox.

### Step A — Create a Gmail filter
1. Open Gmail → Settings → See all settings → Filters and Blocked Addresses → Create a new filter.
2. Match job-related mail. Recommended criteria (combine with `OR`):
   - From: `noreply@greenhouse.io`, `notifications@lever.co`, `jobs@ashbyhq.com`, `recruiting@workable.com`, `no-reply@indeed.com`, `linkedin.com`
   - Subject contains: `application`, `interview`, `assessment`, `offer`, `rejection`, `verification code`
3. Click **Create filter** → check **Forward it to** → add your Mail-in-a-Box mailbox (`jobber-us@yourdomain.com`) as a forwarding address (you must verify it first in Gmail → Settings → Forwarding and POP/IMAP).
4. Also check **Mark as read** and **Apply the label `Jobber`** (optional, keeps your inbox clean).
5. Save.

### Step B — Forward only, never forward everything
Do **not** enable "Forward all new mail." Forward only the job-specific filter above so Jobber's mailbox contains ATS traffic only. This keeps the IMAP poll small and avoids forwarding personal mail to Jobber.

### Step C — Verify
Send a test application-related email (or BCC your Gmail on an application) and confirm it arrives in the Mail-in-a-Box mailbox. Then run:
```
jobber sync-mail --workspace us
```

## 5. Running mail sync

```
# Sync one workspace
jobber sync-mail --workspace us
jobber sync-mail --workspace eu
```

What `sync-mail` does:
1. Connects to the workspace's IMAP mailbox (read-only).
2. Fetches messages newer than the last synced UID.
3. Parses each message (imapflow + mailparser).
4. Classifies via the workspace's fast LLM model into `confirmation | assessment | interview_invite | rejection | recruiter_reply | otp | other`.
5. Matches the email to an existing application (company/title heuristics on From/Subject/body).
6. Upserts the email into the `emails` table and logs an `email_received` event (source `email_sync`).
7. Auto-transitions the application status when the classification implies it:
   - `confirmation`: `applying → applied`
   - `interview_invite`: `applied → interviewing`
   - `rejection`: `applied → rejected` / `interviewing → rejected`

Only valid state-machine transitions are applied; unmatched emails are stored for later review (`emailsRepo.findUnmatched`).

## 6. OTP reader (ATS verification codes)

`src/tracker/otp-reader.ts` polls the same IMAP mailbox for recent 6-digit ATS verification codes:

```
readOTP(ctx)   // -> string | null  (most recent 6-digit code, last 30 min)
fetchRecentOTP(ctx)  // -> OtpCode | null  (code + meta)
```

It scans messages from the last N minutes (default 30) for OTP keywords (`otp`, `verification code`, `verify`, `sign in`, `login`, `2fa`, …) and extracts the first `\d{6}` code. Intended for use during autonomous apply when an ATS prompts for a verification code.
