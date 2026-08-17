export const GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1";

/**
 * Minimal Gmail REST client. It deliberately exposes no send or delete call:
 * every campaign lands in Drafts and a human presses send.
 */
export class GmailClient {
  constructor({
    auth,
    baseUrl = GMAIL_API_BASE,
    fetchImpl = globalThis.fetch,
    userId = "me",
    sleep = (milliseconds) =>
      new Promise((resolve) => setTimeout(resolve, milliseconds)),
  } = {}) {
    if (!auth?.getAccessToken) {
      throw new Error("A Google OAuth client is required.");
    }

    this.auth = auth;
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.fetchImpl = fetchImpl;
    this.userId = userId;
    this.sleep = sleep;
  }

  async request(path, { method = "GET", body, searchParams } = {}) {
    const url = new URL(`${this.baseUrl}/users/${this.userId}${path}`);
    for (const [key, value] of Object.entries(searchParams ?? {})) {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }

    let response;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const accessToken = await this.auth.getAccessToken();
      response = await this.fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      if (response.status !== 429 && response.status < 500) break;
      if (attempt === 3) break;
      const retryAfter = Number(response.headers?.get?.("retry-after") ?? "0");
      await this.sleep(
        retryAfter > 0 ? retryAfter * 1000 : attempt * 1000,
      );
    }

    if (!response.ok) {
      const text = await response.text();
      throw new Error(
        `Gmail request failed (${response.status}) on ${method} ${path}: ${text.slice(0, 300)}`,
      );
    }

    if (response.status === 204) return null;
    return response.json();
  }

  async getProfile() {
    return this.request("/profile");
  }

  async createDraft({ raw, threadId }) {
    return this.request("/drafts", {
      method: "POST",
      body: { message: { raw, ...(threadId ? { threadId } : {}) } },
    });
  }

  async updateDraft(draftId, { raw, threadId }) {
    if (!draftId) throw new Error("A draft ID is required.");
    return this.request(`/drafts/${draftId}`, {
      method: "PUT",
      body: { message: { raw, ...(threadId ? { threadId } : {}) } },
    });
  }

  async listDrafts({ maxResults = 100, query } = {}) {
    const data = await this.request("/drafts", {
      searchParams: { maxResults, q: query },
    });
    return data?.drafts ?? [];
  }
}
