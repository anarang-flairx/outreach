import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { DraftLog, assignVariant, planCampaign } from "../src/gmail/experiments.js";
import { draftCampaign } from "../src/gmail/campaign.js";
import { parseTemplate } from "../src/gmail/templates.js";

const templates = ["A", "B", "C"].map((variant) =>
  parseTemplate(
    `---\nid: variant-${variant.toLowerCase()}\nvariant: ${variant}\ncampaign: intro\nsubject: Subject ${variant}\n---\nHi {{first_name|there}}, this is ${variant}.\n`,
    { id: `variant-${variant.toLowerCase()}` },
  ),
);

const contacts = Array.from({ length: 60 }, (_, index) => ({
  email: `person${index}@example.com`,
  first_name: `Person${index}`,
  name: `Person ${index}`,
}));

async function temporaryLog() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "flairx-log-"));
  return new DraftLog({ filePath: path.join(directory, ".email-drafts.json") });
}

test("variant assignment is deterministic and spreads across templates", () => {
  const first = contacts.map((contact) => assignVariant(templates, contact.email).id);
  const second = contacts.map((contact) => assignVariant(templates, contact.email).id);
  assert.deepEqual(first, second);
  assert.equal(new Set(first).size, 3);
});

test("split mode gives each contact one variant, all mode gives every variant", () => {
  const split = planCampaign({ contacts, templates, mode: "split", campaign: "intro" });
  assert.equal(split.length, contacts.length);

  const all = planCampaign({ contacts, templates, mode: "all" });
  assert.equal(all.length, contacts.length * templates.length);

  assert.throws(
    () => planCampaign({ contacts, templates, mode: "random" }),
    /Unknown mode/,
  );
});

test("creates one draft per pair and records it", async () => {
  const requests = [];
  const client = {
    async createDraft(body) {
      requests.push(body);
      return {
        id: `draft-${requests.length}`,
        message: { id: `msg-${requests.length}`, threadId: `thread-${requests.length}` },
      };
    },
  };
  const log = await temporaryLog();

  const result = await draftCampaign({
    pairs: planCampaign({ contacts: contacts.slice(0, 3), templates, campaign: "intro" }),
    client,
    sender: { name: "Aayush Narang", email: "anarang@flairx.ai" },
    campaign: "intro",
    log,
    pauseMs: 0,
  });

  assert.equal(result.created.length, 3);
  assert.equal(result.failed.length, 0);
  assert.equal(requests.length, 3);

  const decoded = Buffer.from(
    requests[0].raw.replaceAll("-", "+").replaceAll("_", "/"),
    "base64",
  ).toString("utf8");
  assert.match(decoded, /From: Aayush Narang <anarang@flairx\.ai>/);
  assert.match(decoded, /To: Person 0 <person0@example\.com>/);

  const entries = await new DraftLog({ filePath: log.filePath }).load();
  assert.equal(entries.length, 3);
  assert.ok(entries.every((entry) => entry.draftId && entry.campaign === "intro"));
});

test("skips contacts already drafted for the same variant", async () => {
  const client = { async createDraft() { return { id: "draft-1", message: {} }; } };
  const log = await temporaryLog();
  const pairs = planCampaign({ contacts: contacts.slice(0, 2), templates, campaign: "intro" });

  const first = await draftCampaign({ pairs, client, campaign: "intro", log, pauseMs: 0 });
  assert.equal(first.created.length, 2);

  const second = await draftCampaign({ pairs, client, campaign: "intro", log, pauseMs: 0 });
  assert.equal(second.created.length, 0);
  assert.equal(second.skipped.length, 2);
  assert.match(second.skipped[0].reason, /already drafted/);

  const forced = await draftCampaign({
    pairs,
    client,
    campaign: "intro",
    log,
    skipExisting: false,
    pauseMs: 0,
  });
  assert.equal(forced.created.length, 2);
});

test("skips a contact whose template placeholders cannot be filled", async () => {
  const strict = [
    parseTemplate(
      "---\nid: strict\nvariant: S\ncampaign: intro\nsubject: Hi {{company}}\n---\nHello {{first_name}}\n",
      { id: "strict" },
    ),
  ];
  const client = {
    async createDraft() {
      throw new Error("should not be called");
    },
  };

  const result = await draftCampaign({
    pairs: [{ contact: { email: "a@b.com", first_name: "A" }, template: strict[0] }],
    client,
    campaign: "intro",
    pauseMs: 0,
  });

  assert.equal(result.created.length, 0);
  assert.deepEqual(result.skipped[0].reason, "missing placeholders: company");
});

test("dry runs create nothing and log nothing", async () => {
  const log = await temporaryLog();
  const client = {
    async createDraft() {
      throw new Error("dry run must not call Gmail");
    },
  };

  const result = await draftCampaign({
    pairs: planCampaign({ contacts: contacts.slice(0, 2), templates, campaign: "intro" }),
    client,
    sender: { email: "anarang@flairx.ai" },
    campaign: "intro",
    log,
    dryRun: true,
    pauseMs: 0,
  });

  assert.equal(result.created.length, 2);
  assert.ok(result.created.every((entry) => entry.draftId === null));
  assert.match(result.created[0].preview, /^From: anarang@flairx\.ai/);
  assert.equal((await new DraftLog({ filePath: log.filePath }).load()).length, 0);
});

test("a failed draft is reported without stopping the run", async () => {
  let calls = 0;
  const client = {
    async createDraft() {
      calls += 1;
      if (calls === 1) throw new Error("Gmail request failed (403)");
      return { id: `draft-${calls}`, message: {} };
    },
  };

  const result = await draftCampaign({
    pairs: planCampaign({ contacts: contacts.slice(0, 3), templates, campaign: "intro" }),
    client,
    campaign: "intro",
    pauseMs: 0,
  });

  assert.equal(result.failed.length, 1);
  assert.equal(result.created.length, 2);
  assert.match(result.failed[0].error, /403/);
});

test("summarize counts drafts per campaign and variant", async () => {
  const log = await temporaryLog();
  await log.record({ email: "a@b.com", templateId: "variant-a", variant: "A", campaign: "intro" });
  await log.record({ email: "c@d.com", templateId: "variant-a", variant: "A", campaign: "intro" });
  await log.record({ email: "e@f.com", templateId: "variant-b", variant: "B", campaign: "intro" });

  const summary = log.summarize();
  assert.deepEqual(
    summary.map((row) => [row.templateId, row.drafts]),
    [
      ["variant-a", 2],
      ["variant-b", 1],
    ],
  );
});
