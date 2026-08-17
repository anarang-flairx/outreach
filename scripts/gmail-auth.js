import http from "node:http";
import process from "node:process";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import "dotenv/config";

import {
  GMAIL_SCOPES,
  buildConsentUrl,
  exchangeCodeForTokens,
} from "../src/gmail/oauth.js";
import { updateEnvFile } from "../src/gmail/env-file.js";

const clientId = process.env.GMAIL_CLIENT_ID?.trim();
const clientSecret = process.env.GMAIL_CLIENT_SECRET?.trim();
const port = Number(process.env.GMAIL_OAUTH_PORT ?? 53682);

if (!clientId || !clientSecret) {
  console.error(
    "Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in .env first.\n" +
      "Create them in Google Cloud Console → APIs & Services → Credentials →\n" +
      "Create credentials → OAuth client ID → Desktop app.",
  );
  process.exit(1);
}

const redirectUri = `http://localhost:${port}`;
const state = randomUUID();
const consentUrl = buildConsentUrl({
  clientId,
  redirectUri,
  scopes: GMAIL_SCOPES,
  state,
});

function respond(response, status, message) {
  response.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  response.end(
    `<!doctype html><meta charset="utf-8"><title>FlairX Gmail</title>` +
      `<body style="font-family:system-ui;padding:3rem;max-width:34rem">` +
      `<h1>${message}</h1><p>You can close this tab and return to the terminal.</p>`,
  );
}

const code = await new Promise((resolve, reject) => {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, redirectUri);
    if (url.pathname !== "/") {
      respond(response, 404, "Not found");
      return;
    }

    const error = url.searchParams.get("error");
    if (error) {
      respond(response, 400, `Authorization failed: ${error}`);
      server.close();
      reject(new Error(`Google returned an error: ${error}`));
      return;
    }

    if (url.searchParams.get("state") !== state) {
      respond(response, 400, "State mismatch. Start the flow again.");
      server.close();
      reject(new Error("OAuth state mismatch — the callback was not ours."));
      return;
    }

    respond(response, 200, "FlairX Gmail drafting is authorized ✅");
    server.close();
    resolve(url.searchParams.get("code"));
  });

  server.on("error", reject);
  server.listen(port, "127.0.0.1", () => {
    console.log(`Listening on ${redirectUri} for the Google callback.\n`);
    console.log("Open this URL and approve access:\n");
    console.log(`${consentUrl}\n`);
    if (process.platform === "darwin") {
      spawn("open", [consentUrl], { stdio: "ignore", detached: true }).unref();
    }
  });
});

const tokens = await exchangeCodeForTokens({
  clientId,
  clientSecret,
  code,
  redirectUri,
});

const envPath = await updateEnvFile({ GMAIL_REFRESH_TOKEN: tokens.refresh_token });
console.log(`\nRefresh token stored in ${envPath} (owner-only, git-ignored).`);
console.log(`Granted scopes: ${tokens.scope ?? GMAIL_SCOPES.join(" ")}`);
console.log("\nNext: npm run drafts -- --recipients=... --dry-run");
