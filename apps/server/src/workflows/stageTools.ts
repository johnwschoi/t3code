import type { AgentToolsList, ThreadToolOverrides } from "@t3tools/contracts";

/** The MCP servers and skills an agent step may use. A list is an allow-list; absent follows settings. */
export interface StageTools {
  readonly mcpServers?: ReadonlyArray<string> | undefined;
  readonly skills?: ReadonlyArray<string> | undefined;
}

/** What a step's selection came to: the names left on, or null where settings still decide. */
// Type aliases, not interfaces: a step can return a report as it is, which needs it to be Json.
export type StageToolsReport = {
  readonly mcpServers: ToolReport;
  readonly skills: ToolReport;
};
export type ToolReport = {
  readonly names: ReadonlyArray<string> | null;
  readonly enforcement: "enforced" | "inherited";
  /** What the switches do not cover, which stays available to the agent. */
  readonly note?: string;
};

const MCP_NOTE =
  "Covers the MCP servers configured in T3 settings. T3's own agent tools and the harness's built-in tools stay available.";
const SKILLS_NOTE =
  "Covers the skills T3 lists for this provider in the project folder. Slash commands, skills the harness bundles, and skills only the task worktree adds stay available.";

/** Refuses a selection that is not `{ mcpServers?, skills? }` of name lists, which a file cannot type-check. */
export const checkToolSelection = (what: string, tools: unknown) => {
  const isNames = (value: unknown) =>
    Array.isArray(value) && value.every((name) => typeof name === "string" && name.trim() !== "");
  if (
    typeof tools !== "object" ||
    tools === null ||
    Array.isArray(tools) ||
    Object.keys(tools).some((key) => key !== "mcpServers" && key !== "skills")
  ) {
    throw new Error(`${what} takes \`tools\` as { mcpServers?: string[], skills?: string[] }.`);
  }
  const { mcpServers, skills } = tools as Record<string, unknown>;
  for (const [key, value] of [
    ["mcpServers", mcpServers],
    ["skills", skills],
  ] as const) {
    if (value !== undefined && !isNames(value)) {
      throw new Error(`${what} takes \`tools.${key}\` as a list of names.`);
    }
  }
};

// Only these adapters hand a thread's switched-off servers and skills to the harness.
const ISOLATING_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent", "codex"]);

export type ResolvedStageTools =
  | {
      readonly ok: true;
      readonly overrides: ThreadToolOverrides | undefined;
      readonly report: StageToolsReport;
    }
  | { readonly ok: false; readonly reason: string };

const sorted = (names: Iterable<string>) =>
  [...new Set(names)].toSorted((a, b) => a.localeCompare(b));
const list = (names: ReadonlyArray<string>) => (names.length === 0 ? "none" : names.join(", "));

/**
 * Turns a step's allow-list into thread switches. It only ever switches things off: a name the
 * settings have off, or that the catalog does not know, is refused instead of being switched on
 * or dropped, so a step cannot get more than the environment already offers.
 */
export const resolveStageTools = (input: {
  readonly tools: StageTools | undefined;
  readonly driver: string;
  readonly instanceId: string;
  readonly catalog: AgentToolsList;
}): ResolvedStageTools => {
  const { tools, catalog } = input;
  const asked = tools?.mcpServers !== undefined || tools?.skills !== undefined;
  if (!asked) {
    return {
      ok: true,
      overrides: undefined,
      report: {
        mcpServers: { names: null, enforcement: "inherited" },
        skills: { names: null, enforcement: "inherited" },
      },
    };
  }
  if (!ISOLATING_DRIVERS.has(input.driver)) {
    return {
      ok: false,
      reason: `The ${input.driver} harness cannot restrict a thread's MCP servers or skills, so \`tools\` would not be enforced. Name them in the instructions instead, or use a Claude or Codex model.`,
    };
  }
  const mcpOverrides: Record<string, boolean> = {};
  const skillOverrides: Record<string, boolean> = {};
  const report: { mcpServers: ToolReport; skills: ToolReport } = {
    mcpServers: { names: null, enforcement: "inherited" },
    skills: { names: null, enforcement: "inherited" },
  };

  if (tools?.mcpServers !== undefined) {
    const enabled = catalog.mcpServers.filter((server) => server.settingsEnabled);
    const byName = new Map(catalog.mcpServers.map((server) => [server.name, server]));
    for (const name of tools.mcpServers) {
      const server = byName.get(name);
      if (server === undefined) {
        return {
          ok: false,
          reason: `MCP server "${name}" is not configured here. Configured and enabled: ${list(enabled.map((entry) => entry.name))}.`,
        };
      }
      if (!server.settingsEnabled) {
        return {
          ok: false,
          reason: `MCP server "${name}" is switched off in settings, and a workflow step cannot switch it on. Enabled: ${list(enabled.map((entry) => entry.name))}.`,
        };
      }
    }
    const keep = new Set(tools.mcpServers);
    for (const server of enabled) if (!keep.has(server.name)) mcpOverrides[server.name] = false;
    report.mcpServers = {
      names: sorted(tools.mcpServers),
      enforcement: "enforced",
      note: MCP_NOTE,
    };
  }

  if (tools?.skills !== undefined) {
    const available = catalog.skills.filter((skill) =>
      skill.providers.some((id) => id === input.instanceId),
    );
    const byName = new Map(available.map((skill) => [skill.name.toLowerCase(), skill]));
    const usable = available.filter((skill) => skill.settingsEnabled).map((skill) => skill.name);
    const keep = new Set<string>();
    for (const name of tools.skills) {
      const skill = byName.get(name.toLowerCase());
      if (skill === undefined) {
        return {
          ok: false,
          reason: `Skill "${name}" is not available to ${input.instanceId} in this project. Available: ${list(usable)}.`,
        };
      }
      if (!skill.settingsEnabled) {
        return {
          ok: false,
          reason: `Skill "${name}" is switched off in settings, and a workflow step cannot switch it on. Available: ${list(usable)}.`,
        };
      }
      keep.add(skill.name.toLowerCase());
    }
    for (const skill of available) {
      if (skill.settingsEnabled && !keep.has(skill.name.toLowerCase()))
        skillOverrides[skill.name] = false;
    }
    report.skills = {
      names: sorted(tools.skills.map((name) => byName.get(name.toLowerCase())!.name)),
      enforcement: "enforced",
      note: SKILLS_NOTE,
    };
  }

  return {
    ok: true,
    overrides: {
      ...(tools?.mcpServers === undefined ? {} : { mcpServers: mcpOverrides }),
      ...(tools?.skills === undefined ? {} : { skills: skillOverrides }),
    },
    report,
  };
};
