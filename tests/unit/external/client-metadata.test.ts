import { describe, expect, it } from "vitest";

import { fetchClientMetadata, parseClientId } from "@/infrastructure/oauth/client-metadata";

/** ADR-142: Client ID Metadata Documents, adversarial inputs included. */
const HOSTS = ["chatgpt.com", "claude.ai"];
const ID = "https://chatgpt.com/oauth/client.json";

const serve = (body: unknown, status = 200) =>
  (async (_url: unknown, init?: RequestInit) => {
    expect(init?.redirect).toBe("error");
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as typeof fetch;

describe("client_id", () => {
  it.each([
    ["http://chatgpt.com/oauth/client.json", "not https"],
    ["https://evil.example/oauth/client.json", "not allowlisted"],
    ["https://chatgpt.com.evil.example/c.json", "suffix trick"],
    ["https://127.0.0.1/c.json", "IP literal"],
    ["https://chatgpt.com:8443/c.json", "custom port"],
    ["https://chatgpt.com/", "no path"],
    ["https://user:pw@chatgpt.com/c.json", "credentials"],
    ["https://chatgpt.com/c.json#x", "fragment"],
    ["not a url", "garbage"],
  ])("rejects %s (%s) before fetching anything", (id) => {
    expect(() => parseClientId(id, HOSTS)).toThrow();
  });

  it("accepts an allowlisted https document URL", () => {
    expect(parseClientId(ID, HOSTS).hostname).toBe("chatgpt.com");
  });
});

describe("client metadata document", () => {
  it("returns the name and only https redirect URIs", async () => {
    const meta = await fetchClientMetadata(
      ID,
      HOSTS,
      serve({
        client_id: ID,
        client_name: "ChatGPT",
        redirect_uris: [
          "https://chatgpt.com/connector_platform_oauth_redirect",
          "http://chatgpt.com/insecure",
          "javascript:alert(1)",
        ],
      }),
    );
    expect(meta).toEqual({
      clientId: ID,
      name: "ChatGPT",
      host: "chatgpt.com",
      redirectUris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
    });
  });

  it("rejects a document that claims another client_id", async () => {
    await expect(
      fetchClientMetadata(
        ID,
        HOSTS,
        serve({ client_id: "https://claude.ai/x", redirect_uris: ["https://a.b/c"] }),
      ),
    ).rejects.toThrow(/another client/);
  });

  it("rejects oversized, invalid or unreachable documents", async () => {
    await expect(fetchClientMetadata(ID, HOSTS, serve("x".repeat(20_000)))).rejects.toThrow();
    await expect(fetchClientMetadata(ID, HOSTS, serve("{nope"))).rejects.toThrow();
    await expect(fetchClientMetadata(ID, HOSTS, serve({}, 500))).rejects.toThrow();
    await expect(
      fetchClientMetadata(ID, HOSTS, serve({ client_id: ID, redirect_uris: ["http://x.y/z"] })),
    ).rejects.toThrow(/redirect/);
  });
});
