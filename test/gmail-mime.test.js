import test from "node:test";
import assert from "node:assert/strict";
import {
  base64Url,
  buildMimeMessage,
  formatAddress,
  htmlToPlainText,
} from "../src/gmail/mime.js";

function decode(raw) {
  return Buffer.from(raw.replaceAll("-", "+").replaceAll("_", "/"), "base64").toString(
    "utf8",
  );
}

test("base64url output is URL safe and unpadded", () => {
  const encoded = base64Url("subjects??>>");
  assert.ok(!/[+/=]/.test(encoded));
  assert.equal(decode(encoded), "subjects??>>");
});

test("formats addresses and encodes non-ASCII names", () => {
  assert.equal(formatAddress("a@b.com"), "a@b.com");
  assert.equal(formatAddress({ name: "Ada", email: "a@b.com" }), "Ada <a@b.com>");
  assert.equal(formatAddress("Ada <a@b.com>"), "Ada <a@b.com>");
  assert.match(formatAddress({ name: "Zoë", email: "z@b.com" }), /^=\?UTF-8\?B\?.+\?= <z@b\.com>$/);
});

test("builds a plain-text message with base64 body", () => {
  const { message, raw } = buildMimeMessage({
    from: { name: "Aayush", email: "anarang@flairx.ai" },
    to: { name: "Jordan", email: "jordan@example.com" },
    subject: "Northwind + FlairX",
    text: "Hi Jordan,\n\nWorth 15 minutes?\n",
  });

  assert.match(message, /^From: Aayush <anarang@flairx\.ai>\r\n/);
  assert.match(message, /\r\nTo: Jordan <jordan@example\.com>\r\n/);
  assert.match(message, /\r\nSubject: Northwind \+ FlairX\r\n/);
  assert.match(message, /Content-Type: text\/plain; charset="UTF-8"/);
  assert.equal(decode(raw), message);

  const body = message.split("\r\n\r\n").slice(1).join("\r\n\r\n");
  assert.match(Buffer.from(body, "base64").toString("utf8"), /Worth 15 minutes\?/);
});

test("encodes a non-ASCII subject as an RFC 2047 word", () => {
  const { message } = buildMimeMessage({
    to: "a@b.com",
    subject: "Café sync",
    text: "hi",
  });
  assert.match(message, /\r\nSubject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=\r\n/);
});

test("HTML messages carry a plain-text alternative part", () => {
  const { message } = buildMimeMessage({
    to: "a@b.com",
    subject: "Three things",
    html: "<p>Hi Jordan,</p><ul><li>One</li><li>Two</li></ul>",
    boundary: "BOUND",
  });

  assert.match(message, /Content-Type: multipart\/alternative; boundary="BOUND"/);
  assert.equal(message.split("--BOUND").length - 1, 3);
  assert.match(message, /Content-Type: text\/plain; charset="UTF-8"/);
  assert.match(message, /Content-Type: text\/html; charset="UTF-8"/);
  assert.ok(message.trimEnd().endsWith("--BOUND--"));

  const plainPart = message.split("--BOUND")[1].split("\r\n\r\n")[1];
  const plain = Buffer.from(plainPart, "base64").toString("utf8");
  assert.match(plain, /Hi Jordan,/);
  assert.match(plain, /- One/);
});

test("omits empty headers and requires a recipient and a body", () => {
  const { message } = buildMimeMessage({ to: "a@b.com", subject: "x", text: "y" });
  assert.ok(!message.includes("Cc:"));
  assert.ok(!message.includes("Bcc:"));
  assert.ok(!message.includes("Reply-To:"));

  assert.throws(() => buildMimeMessage({ to: "", text: "y" }), /recipient is required/);
  assert.throws(() => buildMimeMessage({ to: "a@b.com" }), /text or HTML body/);
});

test("long body lines are folded to 76 characters", () => {
  const { message } = buildMimeMessage({
    to: "a@b.com",
    subject: "x",
    text: "y".repeat(500),
  });
  const bodyLines = message.split("\r\n\r\n")[1].split("\r\n");
  assert.ok(bodyLines.length > 1);
  assert.ok(bodyLines.every((line) => line.length <= 76));
});

test("renders list items one per line without blank lines between them", () => {
  const plain = htmlToPlainText(
    "<p>Intro:</p>\n<ul>\n  <li>One</li>\n  <li>Two</li>\n  <li>Three</li>\n</ul>\n<p>Outro</p>",
  );
  assert.equal(plain, "Intro:\n\n- One\n- Two\n- Three\n\nOutro");
});

test("keeps link URLs when deriving plain text", () => {
  const plain = htmlToPlainText(
    '<p>See the <a href="https://ex.com/a?x=1&amp;y=2" style="color:blue">Avatar Demo</a>.</p>' +
      '<p><a href="https://www.flairx.ai">www.flairx.ai</a></p>',
  );
  assert.equal(
    plain,
    "See the Avatar Demo (https://ex.com/a?x=1&y=2).\n\nhttps://www.flairx.ai",
  );
});

test("numbers ordered list items and dashes unordered ones", () => {
  const plain = htmlToPlainText(
    "<ol><li>First</li><li>Second</li></ol><ul><li>Bullet</li></ul>",
  );
  assert.equal(plain, "1. First\n2. Second\n\n- Bullet");
});

test("strips scripts and styles when deriving plain text", () => {
  const plain = htmlToPlainText(
    "<style>p{color:red}</style><p>Hello</p><script>alert(1)</script><p>World</p>",
  );
  assert.equal(plain, "Hello\n\nWorld");
});
