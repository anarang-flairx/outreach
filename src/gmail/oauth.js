export const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";

// gmail.compose can create and update drafts. It cannot send mail on its own,
// so a bug in this repo can never deliver an experiment to a real prospect.
export const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.compose"];

const EXPIRY_SKEW_MS = 60_000;

export function buildConsentUrl({ clientId, redirectUri, scopes = GMAIL_SCOPES, state }) {
  if (!clientId) throw new Error("A Google OAuth client ID is required.");
  if (!redirectUri) throw new Error("A redirect URI is required.");

  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", scopes.join(" "));
  // offline + consent guarantees Google returns a refresh token, even when the
  // account already granted this client before.
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  if (state) url.searchParams.set("state", state);
  return url.toString();
}

async function postForm(fetchImpl, fields) {
  const response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });

  const body = await response.text();
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    payload = {};
  }

  if (!response.ok) {
    const detail = payload.error_description ?? payload.error ?? body.slice(0, 300);
    throw new Error(`Google token request failed (${response.status}): ${detail}`);
  }

  return payload;
}

export async function exchangeCodeForTokens({
  clientId,
  clientSecret,
  code,
  redirectUri,
  fetchImpl = globalThis.fetch,
}) {
  const payload = await postForm(fetchImpl, {
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });

  if (!payload.refresh_token) {
    throw new Error(
      "Google did not return a refresh token. Remove this app at " +
        "https://myaccount.google.com/permissions and authorize again.",
    );
  }

  return payload;
}

export class GoogleOAuthClient {
  constructor({
    clientId,
    clientSecret,
    refreshToken,
    fetchImpl = globalThis.fetch,
    now = () => Date.now(),
  } = {}) {
    if (!clientId || !clientSecret) {
      throw new Error("GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET are required.");
    }
    if (!refreshToken) {
      throw new Error(
        "GMAIL_REFRESH_TOKEN is required. Run: npm run gmail:auth",
      );
    }

    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.refreshToken = refreshToken;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.accessToken = null;
    this.expiresAt = 0;
    this.pending = null;
  }

  async getAccessToken() {
    if (this.accessToken && this.now() < this.expiresAt - EXPIRY_SKEW_MS) {
      return this.accessToken;
    }
    // Collapse concurrent refreshes into one token request.
    this.pending ??= this.refreshAccessToken().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  async refreshAccessToken() {
    const payload = await postForm(this.fetchImpl, {
      client_id: this.clientId,
      client_secret: this.clientSecret,
      refresh_token: this.refreshToken,
      grant_type: "refresh_token",
    });

    this.accessToken = payload.access_token;
    this.expiresAt = this.now() + Number(payload.expires_in ?? 3600) * 1000;
    return this.accessToken;
  }
}

export function oauthClientFromEnv(env = process.env) {
  return new GoogleOAuthClient({
    clientId: env.GMAIL_CLIENT_ID?.trim(),
    clientSecret: env.GMAIL_CLIENT_SECRET?.trim(),
    refreshToken: env.GMAIL_REFRESH_TOKEN?.trim(),
  });
}
