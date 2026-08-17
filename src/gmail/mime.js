import { randomUUID } from "node:crypto";

const ASCII_PRINTABLE = /^[\x20-\x7E]*$/;

export function base64Url(value) {
  return Buffer.from(value)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function encodeHeaderText(value) {
  const text = String(value ?? "");
  if (ASCII_PRINTABLE.test(text)) return text;
  return `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`;
}

function foldBase64(value) {
  return Buffer.from(String(value), "utf8")
    .toString("base64")
    .replace(/.{1,76}/g, "$&\r\n")
    .trimEnd();
}

export function formatAddress(address) {
  if (!address) return "";
  if (typeof address === "string") {
    const match = address.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
    if (!match) return address.trim();
    return formatAddress({ name: match[1].replace(/^"|"$/g, ""), email: match[2] });
  }

  const email = String(address.email ?? "").trim();
  const name = String(address.name ?? "").trim();
  if (!name) return email;
  return `${encodeHeaderText(name)} <${email}>`;
}

function formatAddressList(value) {
  const list = Array.isArray(value) ? value : [value];
  return list.filter(Boolean).map(formatAddress).filter(Boolean).join(", ");
}

export function htmlToPlainText(html) {
  return String(html ?? "")
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/li>\s*/gi, "\n")
    .replace(/<\/(p|div|tr|ul|ol|h[1-6])>/gi, "\n\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "")
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function bodyPart({ contentType, content }) {
  return [
    `Content-Type: ${contentType}; charset="UTF-8"`,
    "Content-Transfer-Encoding: base64",
    "",
    foldBase64(content),
  ].join("\r\n");
}

/**
 * Builds an RFC 5322 message. Gmail's drafts API wants it base64url encoded,
 * which `raw` provides; `message` is returned for tests and dry runs.
 */
export function buildMimeMessage({
  from,
  to,
  cc,
  bcc,
  replyTo,
  subject,
  text,
  html,
  date = new Date(),
  headers = {},
  boundary = `flairx-${randomUUID()}`,
}) {
  const recipients = formatAddressList(to);
  if (!recipients) throw new Error("At least one recipient is required.");
  if (!text && !html) throw new Error("An email needs a text or HTML body.");

  const plainText = text ?? htmlToPlainText(html);
  const messageHeaders = [
    ["From", formatAddressList(from)],
    ["To", recipients],
    ["Cc", formatAddressList(cc)],
    ["Bcc", formatAddressList(bcc)],
    ["Reply-To", formatAddressList(replyTo)],
    ["Subject", encodeHeaderText(subject ?? "")],
    ["Date", date.toUTCString()],
    ["MIME-Version", "1.0"],
    ...Object.entries(headers),
  ].filter(([, value]) => value !== undefined && value !== null && value !== "");

  let body;
  if (html) {
    messageHeaders.push([
      "Content-Type",
      `multipart/alternative; boundary="${boundary}"`,
    ]);
    body = [
      `--${boundary}`,
      bodyPart({ contentType: "text/plain", content: plainText }),
      `--${boundary}`,
      bodyPart({ contentType: "text/html", content: html }),
      `--${boundary}--`,
      "",
    ].join("\r\n");
  } else {
    messageHeaders.push(["Content-Type", 'text/plain; charset="UTF-8"']);
    messageHeaders.push(["Content-Transfer-Encoding", "base64"]);
    body = `${foldBase64(plainText)}\r\n`;
  }

  const headerBlock = messageHeaders
    .map(([key, value]) => `${key}: ${value}`)
    .join("\r\n");
  const message = `${headerBlock}\r\n\r\n${body}`;
  return { message, raw: base64Url(message) };
}

/**
 * The same message with a readable body instead of base64 — what a dry run
 * prints, since the point of a dry run is to read the copy.
 */
export function formatPreview({ from, to, cc, bcc, replyTo, subject, text, html }) {
  const headers = [
    ["From", formatAddressList(from)],
    ["To", formatAddressList(to)],
    ["Cc", formatAddressList(cc)],
    ["Bcc", formatAddressList(bcc)],
    ["Reply-To", formatAddressList(replyTo)],
    ["Subject", subject ?? ""],
  ].filter(([, value]) => value !== undefined && value !== null && value !== "");

  const body = html
    ? `${htmlToPlainText(html)}\n\n--- HTML source ---\n${html.trim()}`
    : (text ?? "");
  return `${headers.map(([key, value]) => `${key}: ${value}`).join("\n")}\n\n${body.trim()}\n`;
}
