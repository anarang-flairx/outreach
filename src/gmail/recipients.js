import fs from "node:fs/promises";
import path from "node:path";

const EMAIL_PATTERN = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

function normalizeKey(header) {
  return String(header ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** RFC 4180 style parser: handles quoted fields, embedded commas and newlines. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const source = String(text ?? "").replace(/\r\n?/g, "\n");

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"') quoted = true;
    else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += character;
  }

  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((entry) => entry.some((value) => value.trim() !== ""));
}

function toContact(record, source) {
  const contact = {};
  for (const [key, value] of Object.entries(record)) {
    contact[normalizeKey(key)] = typeof value === "string" ? value.trim() : value;
  }

  const email = contact.email ?? contact.email_address ?? contact.work_email;
  if (!email) {
    throw new Error(`A row in ${source} has no email column.`);
  }
  if (!EMAIL_PATTERN.test(email)) {
    throw new Error(`Invalid email address in ${source}: ${email}`);
  }
  contact.email = email;

  // Convenience tokens so templates can use {{first_name}} with a "Name" column.
  const fullName = contact.name ?? contact.full_name ?? "";
  if (!contact.first_name && fullName) {
    contact.first_name = fullName.split(/\s+/)[0];
  }
  if (!contact.first_name && contact.firstname) contact.first_name = contact.firstname;
  if (!contact.last_name && fullName.includes(" ")) {
    contact.last_name = fullName.split(/\s+/).slice(1).join(" ");
  }
  if (!contact.name && contact.first_name) {
    contact.name = [contact.first_name, contact.last_name].filter(Boolean).join(" ");
  }

  return contact;
}

export async function loadRecipients(filePath) {
  const resolved = path.resolve(filePath);
  const raw = await fs.readFile(resolved, "utf8");

  if (/\.json$/i.test(resolved)) {
    const parsed = JSON.parse(raw);
    const records = Array.isArray(parsed) ? parsed : (parsed.contacts ?? []);
    return records.map((record) => toContact(record, resolved));
  }

  const rows = parseCsv(raw);
  if (rows.length < 2) {
    throw new Error(`${resolved} needs a header row and at least one contact.`);
  }

  const headers = rows[0].map(normalizeKey);
  return rows.slice(1).map((row) => {
    const record = {};
    headers.forEach((header, index) => {
      if (header) record[header] = row[index] ?? "";
    });
    return toContact(record, resolved);
  });
}

export function dedupeByEmail(contacts) {
  const seen = new Set();
  const unique = [];
  for (const contact of contacts) {
    const key = contact.email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(contact);
  }
  return unique;
}
