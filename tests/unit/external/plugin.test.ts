import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { EXTERNAL_DOMAINS } from "@/core/external/scopes";

const read = (path: string) => readFileSync(resolve("plugins/elise", path), "utf8");
const json = (path: string) => JSON.parse(read(path));

/** ADR-150: two manifests over one skill must not drift apart, nor from what ELISE exposes. */
describe("ELISE plugin", () => {
  it("Claude and ChatGPT get the same plugin, version and server", () => {
    const claude = json(".claude-plugin/plugin.json");
    const chatgpt = json("plugin.json");
    expect([chatgpt.name, chatgpt.version]).toEqual([claude.name, claude.version]);
    expect(json("mcp.json").mcpServers.elise.url).toBe(json(".mcp.json").mcpServers.elise.url);
  });

  it("ChatGPT's onboarding skill exists and the tour covers exactly the exposed domains", () => {
    const skill = read(json("plugin.json").extensions["com.openai"].onboardingSkill);
    const domains = [...skill.matchAll(/^\s*\| `(\w+)`/gm)].map((m) => m[1]);
    expect(domains).toEqual([...EXTERNAL_DOMAINS]);
  });
});
