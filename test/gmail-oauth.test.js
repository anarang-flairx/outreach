import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  GMAIL_SCOPES,
  GoogleOAuthClient,
  buildConsentUrl,
  exchangeCodeForTokens,
} from "../src/gmail/oauth.js";
import { GmailClient } from "../src/gmail/client.js";
import { updateEnvFile } from "../src/gmail/env-file.js";

function jsonResponse(body, status = 200) {
  return {
    ok: status < 400,
    status,
    async json() {
      return body;
    },
    async text() {
      return JSON.stringify(body);
    },
    headers: { get: () => null },
  };
}

test("the consent URL requests offline access and only the compose scope", () => {
  const url = new URL(
    buildConsentUrl({ clientId: "id.apps", redirectUri: "http://localhost:53682", state: "s" }),
  );
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("state"), "s");
  assert.deepEqual(url.searchParams.get("scope").split(" "), GMAIL_SCOPES);
  assert.ok(!url.searchParams.get("scope").includes("gmail.send"));
});

test("a code exchange without a refresh token is an error", async () => {
  await assert.rejects(
    exchangeCodeForTokens({
      clientId: "id",
      clientSecret: "secret",
      code: "c",
      redirectUri: "http://localhost",
      fetchImpl: async () => jsonResponse({ access_token: "at" }),
    }),
    /did not return a refresh token/,
  );
});

test("access tokens are cached until they near expiry", async () => {
  let calls = 0;
  let clock = 0;
  const client = new GoogleOAuthClient({
    clientId: "id",
    clientSecret: "secret",
    refreshToken: "rt",
    now: () => clock,
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse({ access_token: `token-${calls}`, expires_in: 3600 });
    },
  });

  assert.equal(await client.getAccessToken(), "token-1");
  assert.equal(await client.getAccessToken(), "token-1");
  assert.equal(calls, 1);

  clock = 3_600_000;
  assert.equal(await client.getAccessToken(), "token-2");
  assert.equal(calls, 2);
});

test("concurrent callers share one refresh request", async () => {
  let calls = 0;
  const client = new GoogleOAuthClient({
    clientId: "id",
    clientSecret: "secret",
    refreshToken: "rt",
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse({ access_token: "token", expires_in: 3600 });
    },
  });

  await Promise.all([client.getAccessToken(), client.getAccessToken(), client.getAccessToken()]);
  assert.equal(calls, 1);
});

test("a missing refresh token points at the setup script", () => {
  assert.throws(
    () => new GoogleOAuthClient({ clientId: "id", clientSecret: "secret" }),
    /npm run gmail:auth/,
  );
});

test("the Gmail client authorizes requests and exposes no send call", async () => {
  const requests = [];
  const client = new GmailClient({
    auth: { getAccessToken: async () => "access-token" },
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      return jsonResponse({ id: "draft-1", message: { id: "m1", threadId: "t1" } });
    },
  });

  const draft = await client.createDraft({ raw: "cmF3" });
  assert.equal(draft.id, "draft-1");
  assert.equal(requests[0].url, "https://gmail.googleapis.com/gmail/v1/users/me/drafts");
  assert.equal(requests[0].init.method, "POST");
  assert.equal(requests[0].init.headers.Authorization, "Bearer access-token");
  assert.deepEqual(JSON.parse(requests[0].init.body), { message: { raw: "cmF3" } });

  assert.equal(typeof client.send, "undefined");
  assert.equal(typeof client.deleteDraft, "undefined");
});

test("the Gmail client retries rate limits and surfaces final errors", async () => {
  let calls = 0;
  const client = new GmailClient({
    auth: { getAccessToken: async () => "token" },
    sleep: async () => {},
    fetchImpl: async () => {
      calls += 1;
      if (calls < 3) {
        return { ok: false, status: 429, headers: { get: () => "0" }, async text() { return "slow down"; } };
      }
      return jsonResponse({ id: "draft-9", message: {} });
    },
  });

  assert.equal((await client.createDraft({ raw: "x" })).id, "draft-9");
  assert.equal(calls, 3);

  const failing = new GmailClient({
    auth: { getAccessToken: async () => "token" },
    sleep: async () => {},
    fetchImpl: async () => ({
      ok: false,
      status: 403,
      headers: { get: () => null },
      async text() {
        return "insufficient scope";
      },
    }),
  });
  await assert.rejects(failing.createDraft({ raw: "x" }), /403.*insufficient scope/s);
});

test("env updates replace one key and keep the rest of the file", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "flairx-env-"));
  const envPath = path.join(directory, ".env");
  await fs.writeFile(envPath, "# comment\nSLACK_BOT_TOKEN=xoxb-1\nGMAIL_REFRESH_TOKEN=old\n");

  await updateEnvFile({ GMAIL_REFRESH_TOKEN: "new", GMAIL_SENDER: "anarang@flairx.ai" }, { envPath });

  const contents = await fs.readFile(envPath, "utf8");
  assert.match(contents, /^# comment\n/);
  assert.match(contents, /SLACK_BOT_TOKEN=xoxb-1\n/);
  assert.match(contents, /GMAIL_REFRESH_TOKEN=new\n/);
  assert.match(contents, /GMAIL_SENDER=anarang@flairx\.ai\n/);
  assert.ok(!contents.includes("GMAIL_REFRESH_TOKEN=old"));
  assert.equal((await fs.stat(envPath)).mode & 0o777, 0o600);
});
