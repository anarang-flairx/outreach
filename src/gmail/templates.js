import fs from "node:fs/promises";
import path from "node:path";

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const PLACEHOLDER = /\{\{\s*([\w.]+)\s*(?:\|\s*([^}]*?)\s*)?\}\}/g;

function unquote(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Parses a template file: a small `key: value` front-matter block followed by
 * the body. Front matter is intentionally not YAML — no dependency, and the
 * fields a template needs are flat.
 */
export function parseTemplate(source, { id } = {}) {
  const text = String(source ?? "").replace(/^﻿/, "");
  const match = text.match(FRONT_MATTER);
  if (!match) {
    throw new Error(
      `Template ${id ?? "(unknown)"} is missing its --- front matter block.`,
    );
  }

  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const separator = line.indexOf(":");
    if (separator < 1) {
      throw new Error(`Template ${id} has an invalid front-matter line: ${line}`);
    }
    fields[line.slice(0, separator).trim()] = unquote(line.slice(separator + 1));
  }

  const body = text.slice(match[0].length).trim();
  if (!fields.subject) throw new Error(`Template ${id} needs a subject.`);
  if (!body) throw new Error(`Template ${id} has an empty body.`);

  const format = (fields.format ?? "text").toLowerCase();
  if (!["text", "html"].includes(format)) {
    throw new Error(`Template ${id} has an unsupported format: ${format}`);
  }

  return {
    id: fields.id || id,
    variant: fields.variant || fields.id || id,
    campaign: fields.campaign || "default",
    label: fields.label || fields.id || id,
    hypothesis: fields.hypothesis || "",
    format,
    subject: fields.subject,
    preheader: fields.preheader || "",
    body,
  };
}

export function placeholdersIn(template) {
  const found = new Set();
  for (const text of [template.subject, template.body, template.preheader]) {
    for (const [, token] of String(text ?? "").matchAll(PLACEHOLDER)) {
      found.add(token);
    }
  }
  return [...found];
}

function fill(text, context, missing) {
  return String(text ?? "").replace(
    PLACEHOLDER,
    (_match, token, fallback = "") => {
      const value = context[token];
      if (value !== undefined && value !== null && String(value).trim() !== "") {
        return String(value).trim();
      }
      if (fallback) return fallback;
      missing.add(token);
      return "";
    },
  );
}

/**
 * Renders a template against one contact. Unresolved placeholders are reported
 * rather than silently emptied, so no draft goes out saying "Hi ,".
 */
export function renderTemplate(template, context = {}) {
  const missing = new Set();
  const subject = fill(template.subject, context, missing).trim();
  const rendered = fill(template.body, context, missing);
  const preheader = fill(template.preheader, context, missing).trim();

  const isHtml = template.format === "html";
  return {
    templateId: template.id,
    variant: template.variant,
    campaign: template.campaign,
    subject,
    text: isHtml ? undefined : rendered,
    html: isHtml
      ? preheader
        ? `<div style="display:none;max-height:0;overflow:hidden">${preheader}</div>\n${rendered}`
        : rendered
      : undefined,
    missing: [...missing],
  };
}

export async function loadTemplates(directory) {
  const resolved = path.resolve(directory);
  let entries;
  try {
    entries = await fs.readdir(resolved);
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error(`Template directory not found: ${resolved}`);
    }
    throw error;
  }

  const templates = [];
  for (const entry of entries.sort()) {
    if (!/\.(md|txt|html)$/i.test(entry)) continue;
    const source = await fs.readFile(path.join(resolved, entry), "utf8");
    templates.push(
      parseTemplate(source, { id: entry.replace(/\.(md|txt|html)$/i, "") }),
    );
  }

  const ids = new Set();
  for (const template of templates) {
    if (ids.has(template.id)) {
      throw new Error(`Duplicate template id: ${template.id}`);
    }
    ids.add(template.id);
  }

  if (templates.length === 0) {
    throw new Error(`No templates found in ${resolved}`);
  }
  return templates;
}
