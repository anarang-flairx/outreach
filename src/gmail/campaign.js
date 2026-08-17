import { buildMimeMessage, formatPreview } from "./mime.js";
import { renderTemplate } from "./templates.js";

/**
 * Renders and (unless `dryRun`) creates one Gmail draft per contact/template
 * pair. Nothing here can send mail — `client` has no send method.
 */
export async function draftCampaign({
  pairs,
  client,
  sender,
  replyTo,
  cc,
  bcc,
  campaign,
  log,
  dryRun = false,
  skipExisting = true,
  onProgress = () => {},
  sleep = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds)),
  pauseMs = 250,
}) {
  const created = [];
  const skipped = [];
  const failed = [];

  for (const [index, { contact, template }] of pairs.entries()) {
    const context = { ...contact, sender_name: sender?.name ?? "" };
    const rendered = renderTemplate(template, context);

    if (rendered.missing.length > 0) {
      skipped.push({
        email: contact.email,
        templateId: template.id,
        reason: `missing placeholders: ${rendered.missing.join(", ")}`,
      });
      onProgress({ status: "skipped", contact, template });
      continue;
    }

    if (
      skipExisting &&
      log?.hasDraft({
        email: contact.email,
        templateId: template.id,
        campaign: campaign ?? template.campaign,
      })
    ) {
      skipped.push({
        email: contact.email,
        templateId: template.id,
        reason: "already drafted in an earlier run",
      });
      onProgress({ status: "duplicate", contact, template });
      continue;
    }

    const envelope = {
      from: sender,
      to: { name: contact.name, email: contact.email },
      cc,
      bcc,
      replyTo,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    };
    const { raw } = buildMimeMessage(envelope);

    const record = {
      email: contact.email,
      name: contact.name ?? "",
      company: contact.company ?? "",
      templateId: template.id,
      variant: template.variant,
      campaign: campaign ?? template.campaign,
      subject: rendered.subject,
    };

    if (dryRun) {
      const preview = formatPreview(envelope);
      created.push({ ...record, draftId: null, preview });
      onProgress({ status: "preview", contact, template, rendered, preview });
      continue;
    }

    try {
      const draft = await client.createDraft({ raw });
      const entry = {
        ...record,
        draftId: draft?.id ?? null,
        messageId: draft?.message?.id ?? null,
        threadId: draft?.message?.threadId ?? null,
      };
      created.push(entry);
      await log?.record(entry);
      onProgress({ status: "created", contact, template, draft });
    } catch (error) {
      failed.push({ ...record, error: error.message });
      onProgress({ status: "failed", contact, template, error });
    }

    // Gmail allows bursts, but a short pause keeps a long list well under the
    // per-user rate limit.
    if (index < pairs.length - 1 && pauseMs > 0) await sleep(pauseMs);
  }

  return { created, skipped, failed };
}
