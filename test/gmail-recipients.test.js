import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { dedupeByEmail, loadRecipients, parseCsv } from "../src/gmail/recipients.js";

async function writeTemp(name, contents) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "flairx-contacts-"));
  const filePath = path.join(directory, name);
  await fs.writeFile(filePath, contents);
  return filePath;
}

test("parses quoted fields, embedded commas, and escaped quotes", () => {
  const rows = parseCsv('a,b\n"x,1","he said ""hi"""\n');
  assert.deepEqual(rows, [
    ["a", "b"],
    ["x,1", 'he said "hi"'],
  ]);
});

test("skips blank lines and keeps a trailing row without a newline", () => {
  assert.deepEqual(parseCsv("a,b\n\n1,2"), [
    ["a", "b"],
    ["1", "2"],
  ]);
});

test("normalizes headers and derives name tokens", async () => {
  const filePath = await writeTemp(
    "contacts.csv",
    'Email,Full Name,Company\njordan@example.com,Jordan Reyes,"Northwind, Inc."\n',
  );
  const [contact] = await loadRecipients(filePath);

  assert.equal(contact.email, "jordan@example.com");
  assert.equal(contact.first_name, "Jordan");
  assert.equal(contact.last_name, "Reyes");
  assert.equal(contact.company, "Northwind, Inc.");
});

test("accepts a JSON contact list", async () => {
  const filePath = await writeTemp(
    "contacts.json",
    JSON.stringify([{ email: "sam@example.org", first_name: "Sam" }]),
  );
  const [contact] = await loadRecipients(filePath);
  assert.equal(contact.first_name, "Sam");
});

test("rejects missing and malformed email addresses", async () => {
  const missing = await writeTemp("missing.csv", "name\nJordan\n");
  await assert.rejects(loadRecipients(missing), /no email column/);

  const malformed = await writeTemp("bad.csv", "email\nnot-an-email\n");
  await assert.rejects(loadRecipients(malformed), /Invalid email address/);
});

test("dedupes case-insensitively, keeping the first row", () => {
  const unique = dedupeByEmail([
    { email: "a@b.com", first_name: "First" },
    { email: "A@B.com", first_name: "Second" },
  ]);
  assert.equal(unique.length, 1);
  assert.equal(unique[0].first_name, "First");
});

test("the example contact file loads", async () => {
  const contacts = await loadRecipients("templates/contacts.example.csv");
  assert.equal(contacts.length, 2);
  assert.equal(contacts[0].company, "Northwind");
});
