import process from "node:process";
import "dotenv/config";

import { GmailClient } from "../src/gmail/client.js";
import { oauthClientFromEnv } from "../src/gmail/oauth.js";
import { loadTemplates } from "../src/gmail/templates.js";
import { loadRecipients, dedupeByEmail } from "../src/gmail/recipients.js";
import { DraftLog, planCampaign } from "../src/gmail/experiments.js";
import { draftCampaign } from "../src/gmail/campaign.js";

const USAGE = `
Draft FlairX outreach emails in Gmail. Drafts are never sent.

  npm run drafts -- --recipients=contacts.csv [options]

Options
  --recipients=PATH    CSV or JSON contact list (required). Needs an email column.
  --templates=DIR      Template directory (default: templates).
  --template=ID        Use only this template for everyone.
  --campaign=NAME      Only use templates with this campaign, and tag the log.
  --mode=split|all     split: one variant per contact (default).
                       all:   every variant for every contact, for self-tests.
  --to=EMAIL           Ignore the recipient file and draft to this address.
  --limit=N            Draft at most N emails.
  --dry-run            Print the full messages, create nothing.
  --redraft            Allow re-drafting contacts already in the log.
  --help
`;

function parseArguments(argv) {
  const options = { flags: new Set() };
  for (const argument of argv) {
    if (argument.startsWith("--")) {
      const [key, value] = argument.slice(2).split(/=(.*)/s);
      if (value === undefined) options.flags.add(key);
      else options[key] = value;
    }
  }
  return options;
}

const options = parseArguments(process.argv.slice(2));
if (options.flags.has("help")) {
  console.log(USAGE);
  process.exit(0);
}

const senderEmail = process.env.GMAIL_SENDER?.trim();
if (!senderEmail) {
  console.error("Set GMAIL_SENDER in .env to the address that owns the drafts.");
  process.exit(1);
}

const dryRun = options.flags.has("dry-run");
const campaign = options.campaign?.trim();

let templates = await loadTemplates(options.templates ?? "templates");
if (campaign) {
  templates = templates.filter((template) => template.campaign === campaign);
}
if (options.template) {
  templates = templates.filter((template) => template.id === options.template);
}
if (templates.length === 0) {
  console.error("No templates matched --campaign/--template.");
  process.exit(1);
}

let contacts;
if (options.to) {
  contacts = [{ email: options.to.trim(), first_name: "", name: "" }];
} else if (options.recipients) {
  contacts = dedupeByEmail(await loadRecipients(options.recipients));
} else {
  console.error("Pass --recipients=contacts.csv or --to=someone@example.com.");
  console.log(USAGE);
  process.exit(1);
}

const limit = Number(options.limit ?? 0);
const pairs = planCampaign({
  contacts,
  templates,
  mode: options.mode ?? "split",
  campaign,
});
const selected = limit > 0 ? pairs.slice(0, limit) : pairs;

const log = new DraftLog();
await log.load();

const client = dryRun
  ? null
  : new GmailClient({ auth: oauthClientFromEnv(process.env) });

if (client) {
  const profile = await client.getProfile();
  if (profile.emailAddress?.toLowerCase() !== senderEmail.toLowerCase()) {
    console.error(
      `The authorized account is ${profile.emailAddress}, but GMAIL_SENDER is ` +
        `${senderEmail}. Fix one of them, then re-run.`,
    );
    process.exit(1);
  }
  console.log(`Authorized as ${profile.emailAddress}.`);
}

console.log(
  `${dryRun ? "Previewing" : "Drafting"} ${selected.length} email(s) across ` +
    `${templates.length} template(s): ${templates.map((t) => t.id).join(", ")}\n`,
);

const result = await draftCampaign({
  pairs: selected,
  client,
  sender: { name: process.env.GMAIL_SENDER_NAME?.trim(), email: senderEmail },
  replyTo: process.env.GMAIL_REPLY_TO?.trim() || undefined,
  bcc: process.env.GMAIL_BCC?.trim() || undefined,
  campaign,
  log,
  dryRun,
  skipExisting: !options.flags.has("redraft"),
  onProgress: ({ status, contact, template, preview, error }) => {
    if (status === "preview") {
      console.log("─".repeat(72));
      console.log(`${template.id} (variant ${template.variant}) → ${contact.email}`);
      console.log("─".repeat(72));
      console.log(preview);
      return;
    }
    const symbol = { created: "✓", skipped: "–", duplicate: "–", failed: "✗" }[status];
    console.log(`${symbol} ${template.id} → ${contact.email}${error ? `: ${error.message}` : ""}`);
  },
});

console.log(
  `\n${dryRun ? "Previewed" : "Created"}: ${result.created.length}  ` +
    `Skipped: ${result.skipped.length}  Failed: ${result.failed.length}`,
);
for (const entry of result.skipped) {
  console.log(`  skipped ${entry.email} (${entry.templateId}): ${entry.reason}`);
}
for (const entry of result.failed) {
  console.log(`  failed  ${entry.email} (${entry.templateId}): ${entry.error}`);
}
if (!dryRun && result.created.length > 0) {
  console.log("\nReview and send them in Gmail → Drafts. Nothing was sent.");
}
process.exit(result.failed.length > 0 ? 1 : 0);
