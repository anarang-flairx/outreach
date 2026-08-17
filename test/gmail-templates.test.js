import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  loadTemplates,
  parseTemplate,
  placeholdersIn,
  renderTemplate,
} from "../src/gmail/templates.js";

const SAMPLE = `---
id: a-short
variant: A
campaign: flairx-intro
label: Short and direct
format: text
subject: "{{company}} + FlairX"
---
Hi {{first_name|there}},

We help {{segment|teams}} move faster.

{{sender_name}}
`;

test("parses front matter and body", () => {
  const template = parseTemplate(SAMPLE, { id: "fallback" });
  assert.equal(template.id, "a-short");
  assert.equal(template.variant, "A");
  assert.equal(template.campaign, "flairx-intro");
  assert.equal(template.format, "text");
  assert.equal(template.subject, "{{company}} + FlairX");
  assert.match(template.body, /^Hi \{\{first_name\|there\}\},/);
});

test("rejects malformed templates", () => {
  assert.throws(() => parseTemplate("no front matter", { id: "x" }), /front matter/);
  assert.throws(
    () => parseTemplate("---\nid: x\n---\nbody", { id: "x" }),
    /needs a subject/,
  );
  assert.throws(
    () => parseTemplate("---\nsubject: hi\n---\n", { id: "x" }),
    /empty body/,
  );
  assert.throws(
    () => parseTemplate("---\nsubject: hi\nformat: pdf\n---\nbody", { id: "x" }),
    /unsupported format/,
  );
});

test("lists every placeholder in a template", () => {
  const found = placeholdersIn(parseTemplate(SAMPLE, { id: "x" })).sort();
  assert.deepEqual(found, ["company", "first_name", "segment", "sender_name"]);
});

test("renders values, applies defaults, and reports missing tokens", () => {
  const template = parseTemplate(SAMPLE, { id: "x" });

  const complete = renderTemplate(template, {
    company: "Northwind",
    first_name: "Jordan",
    sender_name: "Aayush",
  });
  assert.equal(complete.subject, "Northwind + FlairX");
  assert.match(complete.text, /Hi Jordan,/);
  assert.match(complete.text, /We help teams move faster\./);
  assert.deepEqual(complete.missing, []);

  const incomplete = renderTemplate(template, { first_name: "Jordan" });
  assert.deepEqual(incomplete.missing.sort(), ["company", "sender_name"]);
});

test("treats blank and whitespace values as missing", () => {
  const template = parseTemplate(SAMPLE, { id: "x" });
  const rendered = renderTemplate(template, {
    company: "   ",
    first_name: "",
    sender_name: "Aayush",
  });
  assert.deepEqual(rendered.missing, ["company"]);
  assert.match(rendered.text, /Hi there,/);
});

test("HTML templates render an HTML body with a hidden preheader", () => {
  const template = parseTemplate(
    `---
id: d
format: html
preheader: Three things
subject: Three things for {{company}}
---
<p>Hi {{first_name|there}},</p>
`,
    { id: "d" },
  );
  const rendered = renderTemplate(template, { company: "Northwind" });
  assert.equal(rendered.text, undefined);
  assert.match(rendered.html, /display:none/);
  assert.match(rendered.html, /<p>Hi there,<\/p>/);
});

test("loads a directory of templates and rejects duplicate ids", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "flairx-templates-"));
  await fs.writeFile(path.join(directory, "a-short.md"), SAMPLE);
  await fs.writeFile(path.join(directory, "notes.json"), "{}");

  const templates = await loadTemplates(directory);
  assert.equal(templates.length, 1);
  assert.equal(templates[0].id, "a-short");

  await fs.writeFile(path.join(directory, "duplicate.md"), SAMPLE);
  await assert.rejects(loadTemplates(directory), /Duplicate template id/);

  await fs.rm(directory, { recursive: true, force: true });
});

test("the checked-in templates all parse", async () => {
  const templates = await loadTemplates("templates");
  assert.ok(templates.length >= 4);
  for (const template of templates) {
    assert.ok(template.subject.length > 0, `${template.id} needs a subject`);
    assert.ok(template.hypothesis.length > 0, `${template.id} needs a hypothesis`);
  }
});
