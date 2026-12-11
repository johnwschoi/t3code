import type { AgentToolsList } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";

import { checkToolSelection, resolveStageTools } from "./stageTools.ts";

const catalog = {
  mcpServers: [
    {
      name: "docs",
      summary: "docs-mcp",
      definedBy: "settings",
      settingsEnabled: true,
      enabled: true,
    },
    { name: "browser", summary: "b", definedBy: "settings", settingsEnabled: true, enabled: true },
    { name: "off", summary: "o", definedBy: "settings", settingsEnabled: false, enabled: false },
  ],
  skills: [
    { name: "review", providers: ["claudeAgent"], settingsEnabled: true, enabled: true },
    { name: "deploy", providers: ["claudeAgent", "codex"], settingsEnabled: true, enabled: true },
    { name: "banned", providers: ["claudeAgent"], settingsEnabled: false, enabled: false },
    { name: "codexOnly", providers: ["codex"], settingsEnabled: true, enabled: true },
  ],
} as unknown as AgentToolsList;

const resolve = (tools: Parameters<typeof resolveStageTools>[0]["tools"], driver = "claudeAgent") =>
  resolveStageTools({ tools, driver, instanceId: driver, catalog });

it("no selection changes nothing and says settings decide", () => {
  const result = resolve(undefined);
  assert.deepStrictEqual(result.ok && result.overrides, undefined);
  assert.deepStrictEqual(result.ok && result.report.mcpServers, {
    names: null,
    enforcement: "inherited",
  });
});

it("an allow-list switches every other enabled server and skill off, and nothing on", () => {
  const result = resolve({ mcpServers: ["docs"], skills: ["review"] });
  assert.isTrue(result.ok);
  if (!result.ok) return;
  assert.deepStrictEqual(result.overrides, {
    mcpServers: { browser: false },
    skills: { deploy: false },
  });
  assert.deepStrictEqual(
    [result.report.mcpServers.names, result.report.mcpServers.enforcement],
    [["docs"], "enforced"],
  );
  assert.deepStrictEqual(result.report.skills.names, ["review"]);
  // The report says what the switches leave available, so a selection is not read as more than it is.
  assert.include(result.report.mcpServers.note, "built-in tools stay available");
  assert.include(result.report.skills.note, "Slash commands");
});

it("an empty list means none", () => {
  const result = resolve({ mcpServers: [], skills: [] });
  assert.isTrue(result.ok);
  if (!result.ok) return;
  assert.deepStrictEqual(result.overrides, {
    mcpServers: { docs: false, browser: false },
    skills: { review: false, deploy: false },
  });
});

it("only the part that was named is restricted", () => {
  const result = resolve({ skills: ["deploy"] });
  assert.isTrue(result.ok);
  if (!result.ok) return;
  assert.deepStrictEqual(Object.keys(result.overrides ?? {}), ["skills"]);
  assert.equal(result.report.mcpServers.enforcement, "inherited");
});

it("refuses a name that is unknown, or off in settings, instead of dropping or enabling it", () => {
  for (const [tools, reason] of [
    [{ mcpServers: ["nope"] }, 'MCP server "nope" is not configured'],
    [{ mcpServers: ["off"] }, "switched off in settings"],
    [{ skills: ["banned"] }, "switched off in settings"],
    [{ skills: ["codexOnly"] }, "not available to claudeAgent"],
    [{ skills: ["missing"] }, "not available"],
  ] as const) {
    const result = resolve(tools);
    assert.isFalse(result.ok);
    if (!result.ok) assert.include(result.reason, reason);
  }
});

it("refuses a harness that cannot isolate rather than pass the selection off as enforced", () => {
  const result = resolve({ mcpServers: ["docs"] }, "pi");
  assert.isFalse(result.ok);
  if (!result.ok) assert.include(result.reason, "cannot restrict");
});

it("reads skill names without regard to case", () => {
  const result = resolve({ skills: ["REVIEW"] });
  assert.isTrue(result.ok);
  if (result.ok) assert.deepStrictEqual(result.report.skills.names, ["review"]);
});

it("rejects a selection shaped wrongly", () => {
  assert.throws(() => checkToolSelection("agent", { mcp: [] }), "takes `tools`");
  assert.throws(() => checkToolSelection("agent", { skills: "review" }), "list of names");
  assert.throws(() => checkToolSelection("agent", { skills: [""] }), "list of names");
  checkToolSelection("agent", { mcpServers: [], skills: ["a"] });
});
