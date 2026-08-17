# aj_outreach

Drafts FlairX outreach emails in Gmail. Every email lands in **Drafts** — the
tooling has no send capability at all — so you read each one before it goes out.

The point is comparison: you write several formats of the same message, the
script spreads them deterministically across your contact list, and the log
tells you which format each person received. After a few weeks of replies you
know which format works, not which one you liked writing.

## What you need

| Value | Where it comes from |
| --- | --- |
| `GMAIL_CLIENT_ID` | Google Cloud OAuth client (Desktop app) |
| `GMAIL_CLIENT_SECRET` | same OAuth client |
| `GMAIL_REFRESH_TOKEN` | written for you by `npm run gmail:auth` |
| `GMAIL_SENDER` | the mailbox that owns the drafts, e.g. `anarang@flairx.ai` |
| `GMAIL_SENDER_NAME` | the display name on the From line |
| `GMAIL_REPLY_TO` | optional, if replies should go elsewhere |
| `GMAIL_BCC` | optional, e.g. a CRM drop box address |
| `GMAIL_OAUTH_PORT` | optional, default `53682` |

Copy `.env.example` to `.env` and fill in the first two. The rest of the flow
fills in the refresh token for you.

```bash
cp .env.example .env
```

## Google OAuth setup

You are creating a private OAuth client for your own mailbox. Ten minutes, once.

1. **Create a project.** [Google Cloud Console](https://console.cloud.google.com/)
   → project dropdown → **New project** → name it `flairx-outreach` → Create.
2. **Enable the Gmail API.** APIs & Services → **Library** → search "Gmail API"
   → **Enable**.
3. **Configure the consent screen.** APIs & Services → **OAuth consent screen**.
   - User type: **Internal** if flairx.ai is a Google Workspace domain — this is
     the easy path, no verification and no test-user list.
   - If Internal is greyed out, choose **External** and leave the app in
     **Testing**. Then add `anarang@flairx.ai` under **Test users**. Testing mode
     is fine forever for personal use; the only cost is that the refresh token
     expires every 7 days and you re-run `npm run gmail:auth`.
   - App name `FlairX Outreach`, support email and developer email: your address.
4. **Add the scope.** On the **Scopes** step, add
   `https://www.googleapis.com/auth/gmail.compose` and nothing else. That scope
   creates and edits drafts. It cannot send mail and cannot read your inbox.
5. **Create the client.** APIs & Services → **Credentials** → **Create
   credentials** → **OAuth client ID** → Application type **Desktop app** →
   name it `aj-outreach cli` → Create. Copy the client ID and client secret into
   `.env`.
6. **Authorize.**

   ```bash
   npm run gmail:auth
   ```

   It starts a local listener on `http://localhost:53682`, opens the Google
   consent page, and writes `GMAIL_REFRESH_TOKEN` into `.env` with owner-only
   permissions. Google shows an "unverified app" warning — that is expected for
   a private client; choose **Advanced → Go to FlairX Outreach**.

Desktop-app clients accept the `http://localhost` redirect with no extra
configuration, which is why this needs no hosted callback URL.

If you ever need to start over, remove the app at
[myaccount.google.com/permissions](https://myaccount.google.com/permissions)
and run `npm run gmail:auth` again.

## Contacts

A CSV with an `email` column. Every other column becomes a template
placeholder, so the columns you add are the personalization you can use.
`templates/contacts.example.csv` shows the shape:

```csv
email,first_name,company,segment,pain,reason
jordan@example.com,Jordan,Northwind,ops teams,manual handoffs,you just opened a second ops hub
```

Headers are normalized (`Full Name` → `full_name`), `first_name` and
`last_name` are derived from a `name` column when absent, and duplicate
addresses are dropped. A JSON array of objects works too. Real contact files
are git-ignored.

## Templates

One file per format in `templates/`. Front matter, then the body:

```markdown
---
id: a-short-direct
variant: A
campaign: flairx-intro
label: Short and direct
hypothesis: Under 90 words with one concrete ask beats any longer format.
format: text
subject: "{{company|your team}} + FlairX"
---
Hi {{first_name|there}},

...
```

- `{{token}}` pulls from the contact's columns.
- `{{token|fallback}}` supplies a default when the column is empty.
- A `{{token}}` with no value **and** no fallback skips that contact rather than
  emailing them "Hi ,". The run tells you which column was missing.
- `format: html` sends a multipart message — Gmail shows the HTML, plain-text
  clients get a generated text version. `preheader:` sets the inbox preview line.
- `hypothesis:` is for you. Write down what the format is testing before you
  send it, so the result means something afterward.

Four starter formats ship here (short/direct, problem-then-proof, one-question,
structured HTML). The copy is placeholder — replace it with yours. Keep the
*structural* differences, since that is the variable you are testing.

## Drafting

Always dry-run first. It prints the full rendered email and calls no API:

```bash
npm run drafts -- --recipients=contacts.csv --dry-run
```

Then create the drafts:

```bash
npm run drafts -- --recipients=contacts.csv --campaign=flairx-intro
```

| Option | Effect |
| --- | --- |
| `--recipients=PATH` | CSV or JSON contact list |
| `--to=EMAIL` | single address instead of a file |
| `--templates=DIR` | template directory, default `templates` |
| `--template=ID` | one format for everyone |
| `--campaign=NAME` | restrict to templates with that campaign |
| `--mode=split` | one variant per contact, evenly bucketed (default) |
| `--mode=all` | every variant for every contact |
| `--limit=N` | draft at most N |
| `--dry-run` | print, create nothing |
| `--redraft` | allow re-drafting contacts already in the log |

Two habits worth keeping:

```bash
# See all four formats in your own inbox before anyone else does.
npm run drafts -- --to=anarang@flairx.ai --mode=all

# Start with 10 while the copy is still settling.
npm run drafts -- --recipients=contacts.csv --limit=10
```

Variant assignment is a hash of campaign + email address, so the split is even
and a contact never flips formats between runs. Re-running skips anyone already
drafted for that campaign and variant, so an interrupted run resumes cleanly.

## Reading the results

```bash
npm run drafts:report
```

`.email-drafts.json` records every draft: address, template, variant, campaign,
subject, and Gmail's draft/message/thread IDs. The report shows drafts per
variant — mostly to confirm each format got comparable exposure, since an
uneven split makes the reply rates meaningless.

Reply counts come from your inbox; this tool never reads mail. Search Gmail for
a variant's subject line, or match reply threads against the `threadId` values
in the log. Give each format at least ~30 sends before drawing a conclusion,
and change one thing at a time — if variant B has a different length *and* a
different call to action, a win tells you nothing about which one caused it.

## Safety

- The only scope requested is `gmail.compose`. No send, no inbox read.
- `GmailClient` exposes `createDraft`, `updateDraft`, `listDrafts`, and
  `getProfile`. There is no send or delete method to call by accident.
- The run aborts if the authorized account is not `GMAIL_SENDER`, so drafts
  cannot land in the wrong mailbox.
- Secrets live in `.env` (mode 600, git-ignored). Contact lists are git-ignored.

## Tests

```bash
npm test
```

Covers MIME construction and encoding, template parsing and rendering, CSV
parsing, variant assignment, OAuth token caching, retry behavior, and the
campaign runner. No test touches the network.

## Layout

```text
aj_outreach/
├── scripts/
│   ├── gmail-auth.js      one-time OAuth, writes the refresh token
│   ├── draft-emails.js    the campaign CLI
│   └── draft-report.js    variant exposure summary
├── src/gmail/
│   ├── oauth.js           consent URL, code exchange, token refresh
│   ├── client.js          Gmail REST calls (drafts only)
│   ├── mime.js            RFC 5322 message building
│   ├── templates.js       front matter + placeholder rendering
│   ├── recipients.js      CSV/JSON contact loading
│   ├── experiments.js     variant assignment + draft log
│   ├── campaign.js        the per-contact draft loop
│   └── env-file.js        safe .env merging
├── templates/             your email formats + example contacts
└── test/
```
