import type { WorkflowStartField } from "@t3tools/contracts";

const STAGE_ROLES = ["planner", "builder", "verifier", "reviewer"] as const;
export type StageRole = (typeof STAGE_ROLES)[number];

export type StageSetting = "model" | "instructions" | "skills" | "mcpServers";

const SETTING_BY_SUFFIX: Readonly<Record<string, StageSetting>> = {
  Model: "model",
  Instructions: "instructions",
  Skills: "skills",
  McpServers: "mcpServers",
};

export interface StageGroup {
  readonly role: StageRole;
  readonly fields: Readonly<Partial<Record<StageSetting, WorkflowStartField>>>;
}

export interface GroupedStartFields {
  /** Everything that is not a stage's own setting, in the form's order. */
  readonly plain: ReadonlyArray<WorkflowStartField>;
  readonly stages: ReadonlyArray<StageGroup>;
}

function stageSetting(field: WorkflowStartField): readonly [StageRole, StageSetting] | null {
  if (field.required) return null;
  const role = STAGE_ROLES.find((candidate) => field.name.startsWith(candidate));
  if (role === undefined) return null;
  const setting = SETTING_BY_SUFFIX[field.name.slice(role.length)];
  if (setting === undefined) return null;
  return field.kind === (setting === "model" ? "choice" : "text") ? [role, setting] : null;
}

/**
 * Pulls the optional `<role>Model|Instructions|Skills|McpServers` inputs out of a start form so
 * they can be shown per stage. A form without them comes back as plain fields only.
 */
export function groupStartFields(fields: ReadonlyArray<WorkflowStartField>): GroupedStartFields {
  const plain: WorkflowStartField[] = [];
  const found = new Map<StageRole, Partial<Record<StageSetting, WorkflowStartField>>>();
  for (const field of fields) {
    const match = stageSetting(field);
    if (match === null) {
      plain.push(field);
      continue;
    }
    const [role, setting] = match;
    found.set(role, { ...found.get(role), [setting]: field });
  }
  return {
    plain,
    stages: STAGE_ROLES.flatMap((role) => {
      const group = found.get(role);
      return group === undefined ? [] : [{ role, fields: group }];
    }),
  };
}

const NONE = "none";

/** The names a comma or line separated list holds; `none` alone is an explicit empty selection. */
export function listedNames(value: string): ReadonlyArray<string> {
  return value
    .split(/[,\n]/)
    .map((name) => name.trim())
    .filter((name) => name !== "");
}

export function isNoneList(value: string): boolean {
  const names = listedNames(value);
  return names.length === 1 && names[0]?.toLowerCase() === NONE;
}

/** Adds or removes one name; choosing a name drops `none`, and removing the last name leaves it blank. */
export function toggleListedName(value: string, name: string): string {
  const names = isNoneList(value) ? [] : listedNames(value);
  return (names.includes(name) ? names.filter((entry) => entry !== name) : [...names, name]).join(
    ", ",
  );
}

export function toggleNoneList(value: string): string {
  return isNoneList(value) ? "" : NONE;
}

/** How a collapsed stage says what it holds: the settings given, never the text itself. */
export function stageSettingsCount(
  group: StageGroup,
  values: Readonly<Record<string, string | boolean>>,
): number {
  return Object.values(group.fields).filter((field) => {
    const value = values[field.name];
    return typeof value === "string" && value.trim() !== "";
  }).length;
}

export interface ToolCatalog {
  readonly mcpServers: ReadonlyArray<string>;
  readonly skills: ReadonlyArray<string>;
}

/** The names settings and the listed providers already offer; only suggestions, the server still checks them. */
export function toolCatalog(
  mcpServers: Readonly<Record<string, { readonly enabled: boolean }>> | null | undefined,
  providers: ReadonlyArray<{
    readonly skills: ReadonlyArray<{ readonly name: string; readonly enabled: boolean }>;
  }> | null,
): ToolCatalog {
  const sorted = (names: Iterable<string>) =>
    [...new Set(names)].toSorted((a, b) => a.localeCompare(b));
  return {
    mcpServers: sorted(
      Object.entries(mcpServers ?? {}).flatMap(([name, config]) => (config.enabled ? [name] : [])),
    ),
    skills: sorted(
      (providers ?? []).flatMap((provider) =>
        provider.skills.flatMap((skill) => (skill.enabled ? [skill.name] : [])),
      ),
    ),
  };
}
