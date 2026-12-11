import type { WorkflowRun, WorkflowRunDetail, WorkflowStep } from "@t3tools/contracts";

export type TaskRole = "planner" | "builder" | "verifier" | "reviewer";
const ROLES: ReadonlyArray<TaskRole> = ["planner", "builder", "verifier", "reviewer"];

const ROLE_OF_STEP: ReadonlyArray<readonly [RegExp, TaskRole]> = [
  [/^plan$/, "planner"],
  [/^(?:build|repair-\d+)$/, "builder"],
  [/^verify-\d+$/, "verifier"],
  [/^review-\d+$/, "reviewer"],
];

/** The role a factory step runs as, or null for a step that is not one of the four. */
export function stageRole(stepName: string): TaskRole | null {
  return ROLE_OF_STEP.find(([pattern]) => pattern.test(stepName))?.[1] ?? null;
}

type Fields = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const textOf = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

const textsOf = (value: unknown): ReadonlyArray<string> | null =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string")
    ? (value as ReadonlyArray<string>)
    : null;

/** A run's input, with the `{ input }` wrapper the factory's payload puts around its fields. */
function payloadOf(input: unknown): Fields | null {
  if (!isRecord(input)) return null;
  return isRecord(input.input) ? input.input : input;
}

const hasAgentSteps = (detail: WorkflowRunDetail) =>
  detail.steps.some((step) => step.kind === "agent");

/**
 * The run whose steps are the work: the run itself when agents ran in it, else the newest run it
 * invoked (a task that hands its request to a factory). Null while it has invoked nothing.
 */
export function pickWorkRun(
  root: WorkflowRunDetail,
  children: ReadonlyArray<WorkflowRun>,
): string | null {
  if (hasAgentSteps(root)) return root.run.runId;
  const newest = children
    .toSorted((left, right) => (left.startedAt < right.startedAt ? 1 : -1))
    .at(0);
  return newest?.runId ?? null;
}

export interface TaskStage {
  readonly name: string;
  readonly role: TaskRole | null;
  readonly kind: WorkflowStep["kind"];
  readonly status: WorkflowStep["status"];
  readonly attempts: number;
  readonly detail: string | null;
  readonly thread: { readonly threadId: string; readonly environmentId: string | null } | null;
  readonly result: WorkflowStep["result"];
  readonly said: string | null;
  readonly startedAt: string;
  readonly endedAt: string | null;
}

export interface TaskPlan {
  readonly scope: string;
  readonly pointers: string;
  readonly criteria: string;
  readonly e2e: string;
  /** The run keeps only the start of a step's result, and the plan ran past it. */
  readonly truncated: boolean;
}

export interface TaskRoute {
  readonly instanceId: string;
  readonly model: string;
}

export interface TaskStageConfig {
  readonly role: TaskRole;
  readonly model: TaskRoute | null;
  /** Where the model came from: task, profile:<name>, default or project. */
  readonly modelSource: string | null;
  readonly instructions: { readonly source: string; readonly bytes: number | null } | null;
  readonly mcpServers: TaskToolSet | null;
  readonly skills: TaskToolSet | null;
}

export interface TaskToolSet {
  /** Null: whatever the harness inherits. */
  readonly names: ReadonlyArray<string> | null;
  readonly enforcement: string | null;
  /** What the limit does not cover, as the runtime recorded it. */
  readonly note: string | null;
}

export interface TaskSettings {
  readonly project: string | null;
  readonly base: string | null;
  readonly remote: string | null;
  readonly finish: string | null;
  readonly verify: ReadonlyArray<string> | null;
  /** What the run was asked to use per role. The thread's own model is the ground truth. */
  readonly roles: ReadonlyArray<TaskRoute & { readonly role: TaskRole }>;
  /** What the runtime says it applied, when it journals that. Absent for older runs. */
  readonly stageConfig: {
    readonly profile: string | null;
    readonly stages: ReadonlyArray<TaskStageConfig>;
  } | null;
}

export interface TaskDetail {
  readonly brief: { readonly text: string; readonly source: "input" | "title" };
  readonly mode: "build" | "research" | null;
  readonly plan: TaskPlan | null;
  readonly stages: ReadonlyArray<TaskStage>;
  /** The step running now, else the last one that ran. */
  readonly active: TaskStage | null;
  readonly settings: TaskSettings;
}

const routeOf = (value: unknown): TaskRoute | null =>
  isRecord(value) && textOf(value.instanceId) !== null && textOf(value.model) !== null
    ? { instanceId: value.instanceId as string, model: value.model as string }
    : null;

/** An agent's structured reply reaches the run as the JSON text it wrote: its fields, or null. */
export function structuredResult(
  result: WorkflowStep["result"],
): { readonly [key: string]: WorkflowStep["result"] } | null {
  let value: unknown = result;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  return isRecord(value) ? (value as { readonly [key: string]: WorkflowStep["result"] }) : null;
}

const PLAN_KEYS = ["scope", "pointers", "criteria", "e2e"] as const;

/**
 * The string fields at the start of JSON text that may be cut off anywhere. A field still open at
 * the end is kept as far as it goes, and `cut` says so.
 */
function readCutObject(text: string): { fields: Record<string, string>; cut: boolean } {
  const fields: Record<string, string> = {};
  const escapes: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" };
  let at = text.indexOf("{") + 1;
  // Reads a string from its opening quote; `ended` is false when the text ran out inside it.
  const readString = (): { value: string; ended: boolean } => {
    let value = "";
    for (at += 1; at < text.length; at += 1) {
      const char = text[at]!;
      if (char === '"') {
        at += 1;
        return { value, ended: true };
      }
      if (char !== "\\") {
        value += char;
        continue;
      }
      const next = text[at + 1];
      if (next === "u" && /^[0-9a-fA-F]{4}$/.test(text.slice(at + 2, at + 6))) {
        value += String.fromCharCode(Number.parseInt(text.slice(at + 2, at + 6), 16));
        at += 5;
      } else if (next !== undefined) {
        value += escapes[next] ?? next;
        at += 1;
      }
    }
    return { value, ended: false };
  };
  const skip = () => {
    while (at < text.length && /[\s,]/.test(text[at]!)) at += 1;
  };
  for (skip(); text[at] === '"'; skip()) {
    const key = readString();
    if (!key.ended) return { fields, cut: true };
    skip();
    if (text[at] !== ":") return { fields, cut: at >= text.length };
    at += 1;
    skip();
    if (text[at] !== '"') return { fields, cut: at >= text.length };
    const value = readString();
    // The server marks a cut result with a trailing ellipsis.
    fields[key.value] = value.ended ? value.value : value.value.replace(/…$/, "");
    if (!value.ended) return { fields, cut: true };
  }
  return { fields, cut: false };
}

function planOf(step: WorkflowStep | undefined): TaskPlan | null {
  if (step === undefined) return null;
  const whole = structuredResult(step.result);
  if (whole !== null) {
    const { scope, pointers, criteria, e2e } = whole;
    return typeof scope === "string" &&
      typeof pointers === "string" &&
      typeof criteria === "string" &&
      typeof e2e === "string"
      ? { scope, pointers, criteria, e2e, truncated: false }
      : null;
  }
  if (typeof step.result !== "string") return null;
  const { fields, cut } = readCutObject(step.result);
  if (fields.scope === undefined && fields.criteria === undefined) return null;
  const plan = {
    scope: fields.scope ?? "",
    pointers: fields.pointers ?? "",
    criteria: fields.criteria ?? "",
    e2e: fields.e2e ?? "",
  };
  // A result that does not parse and was not cut is not a plan at all.
  return cut || PLAN_KEYS.every((key) => fields[key] !== undefined)
    ? { ...plan, truncated: cut }
    : null;
}

function toolSetOf(value: unknown): TaskToolSet | null {
  if (!isRecord(value)) return null;
  return {
    names: textsOf(value.names),
    enforcement: textOf(value.enforcement),
    note: textOf(value.note),
  };
}

function stageConfigOf(steps: ReadonlyArray<WorkflowStep>): TaskSettings["stageConfig"] {
  const result = steps.find((step) => step.name === "stage-config")?.result;
  if (!isRecord(result) || !isRecord(result.stages)) return null;
  const stages = result.stages;
  return {
    profile: textOf(result.profile),
    stages: ROLES.flatMap((role) => {
      const entry = stages[role];
      if (!isRecord(entry)) return [];
      const instructions = isRecord(entry.instructions) ? entry.instructions : null;
      return [
        {
          role,
          model: routeOf(entry.model),
          modelSource: textOf(entry.modelSource),
          instructions:
            instructions === null || textOf(instructions.source) === null
              ? null
              : {
                  source: instructions.source as string,
                  bytes: typeof instructions.bytes === "number" ? instructions.bytes : null,
                },
          mcpServers: toolSetOf(entry.mcpServers),
          skills: toolSetOf(entry.skills),
        },
      ];
    }),
  };
}

function settingsOf(work: WorkflowRunDetail | null): TaskSettings {
  const payload = payloadOf(work?.input);
  const roles = isRecord(payload?.roles) ? payload.roles : {};
  return {
    project: textOf(payload?.project),
    base: textOf(payload?.base),
    remote: textOf(payload?.remote),
    finish: textOf(payload?.finish),
    verify: textsOf(payload?.verify),
    roles: ROLES.flatMap((role) => {
      const route = routeOf(roles[role]);
      return route === null ? [] : [{ role, ...route }];
    }),
    stageConfig: work === null ? null : stageConfigOf(work.steps),
  };
}

/** What a person reads about a task, from the run it was asked in and the run that did the work. */
export function buildTaskDetail(runs: {
  readonly root: WorkflowRunDetail;
  readonly work: WorkflowRunDetail | null;
}): TaskDetail {
  const { root, work } = runs;
  const asked = textOf(payloadOf(root.input)?.task) ?? textOf(payloadOf(work?.input)?.task);
  const settings = settingsOf(work);
  const stages: ReadonlyArray<TaskStage> = (work?.steps ?? [])
    .filter((step) => step.kind === "agent" || step.kind === "ask")
    .map((step) => ({
      name: step.name,
      role: stageRole(step.name),
      kind: step.kind,
      status: step.status,
      attempts: step.attempts,
      detail: step.detail,
      thread:
        step.threadId === null
          ? null
          : { threadId: step.threadId, environmentId: step.environmentId },
      result: step.result,
      said: step.said,
      startedAt: step.startedAt,
      endedAt: step.endedAt,
    }));
  const payload = payloadOf(work?.input) ?? payloadOf(root.input);
  return {
    brief:
      asked === null ? { text: root.run.title, source: "title" } : { text: asked, source: "input" },
    mode:
      settings.finish === "research" || payload?.mode === "research"
        ? "research"
        : settings.finish !== null || payload?.mode === "build"
          ? "build"
          : null,
    plan: planOf(work?.steps.find((step) => step.name === "plan")),
    stages,
    active: stages.findLast((stage) => stage.status === "running") ?? stages.at(-1) ?? null,
    settings,
  };
}

export interface ThreadUsage {
  readonly turns: number;
  /** Includes cache reads and writes, as the provider counts them. */
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
  /** Every turn reported its usage completely. */
  readonly complete: boolean;
  readonly models: ReadonlyArray<string>;
  /** What the provider itself reported. Null when it reported none: it is never estimated. */
  readonly cost: {
    readonly amount: number;
    readonly currency: string;
    readonly complete: boolean;
  } | null;
}

interface UsageTurn {
  readonly model?: string | undefined;
  readonly turnTokenUsage?:
    | {
        readonly usageStatus: "complete" | "partial" | "unavailable";
        readonly inputTokens?: number | undefined;
        readonly outputTokens?: number | undefined;
        readonly cachedInputTokens?: number | undefined;
      }
    | undefined;
}

interface UsageProviderThread {
  readonly contextUsage?:
    | { readonly cost?: { readonly amount: number; readonly currency: string } | undefined }
    | null
    | undefined;
}

/** One agent thread's usage from the turns it ran and what its provider reported for it. */
export function summarizeThreadUsage(
  turns: ReadonlyArray<UsageTurn>,
  providerThreads: ReadonlyArray<UsageProviderThread>,
): ThreadUsage {
  const models = new Set<string>();
  let inputTokens = 0;
  let outputTokens = 0;
  let cachedInputTokens = 0;
  let complete = turns.length > 0;
  for (const turn of turns) {
    if (turn.model !== undefined) models.add(turn.model);
    const usage = turn.turnTokenUsage;
    if (usage === undefined || usage.usageStatus !== "complete") complete = false;
    inputTokens += usage?.inputTokens ?? 0;
    outputTokens += usage?.outputTokens ?? 0;
    cachedInputTokens += usage?.cachedInputTokens ?? 0;
  }
  const priced = providerThreads.flatMap((thread) => {
    const cost = thread.contextUsage?.cost;
    return cost === undefined ? [] : [cost];
  });
  const currency = priced[0]?.currency;
  const sameCurrency = priced.every((cost) => cost.currency === currency);
  return {
    turns: turns.length,
    inputTokens,
    outputTokens,
    cachedInputTokens,
    complete,
    models: [...models],
    cost:
      priced.length === 0 || currency === undefined || !sameCurrency
        ? null
        : {
            amount: priced.reduce((sum, cost) => sum + cost.amount, 0),
            currency,
            complete: priced.length === providerThreads.length,
          },
  };
}
