import type { WorkflowRun, WorkflowRunDetail, WorkflowStep } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildTaskDetail,
  pickWorkRun,
  stageRole,
  summarizeThreadUsage,
} from "./workflowTaskDetail.logic";

const run = (overrides: Partial<WorkflowRun> = {}): WorkflowRun => ({
  runId: "run",
  workflow: "swe-factory",
  version: 4,
  title: "Fix checkout",
  status: "running",
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: "2026-12-10T10:00:00.000Z",
  updatedAt: "2026-12-10T10:00:00.000Z",
  endedAt: null,
  ...overrides,
});

const step = (name: string, overrides: Partial<WorkflowStep> = {}): WorkflowStep => ({
  name,
  kind: "agent",
  status: "completed",
  attempts: 1,
  detail: null,
  threadId: `workflow:${name}`,
  environmentId: null,
  result: null,
  said: null,
  startedAt: "2026-12-10T10:00:00.000Z",
  endedAt: null,
  ...overrides,
});

const detail = (
  runOverrides: Partial<WorkflowRun>,
  steps: ReadonlyArray<WorkflowStep>,
  input?: unknown,
): WorkflowRunDetail =>
  ({
    run: run(runOverrides),
    steps,
    references: [],
    ...(input === undefined ? {} : { input }),
  }) as WorkflowRunDetail;

describe("stageRole", () => {
  it("maps the factory's step names to the role that runs them", () => {
    expect(stageRole("plan")).toBe("planner");
    expect(stageRole("build")).toBe("builder");
    expect(stageRole("repair-2")).toBe("builder");
    expect(stageRole("verify-1")).toBe("verifier");
    expect(stageRole("review-3")).toBe("reviewer");
    expect(stageRole("checks-1")).toBeNull();
    expect(stageRole("pin-base")).toBeNull();
  });
});

describe("pickWorkRun", () => {
  it("is the run itself when it has agent steps", () => {
    const own = detail({}, [step("plan")]);
    expect(pickWorkRun(own, [])).toBe("run");
  });

  it("is the newest child of a run that only invokes another", () => {
    const parent = detail({ workflow: "swe-task" }, [
      step("execute", { kind: "wait", threadId: null }),
    ]);
    const older = run({ runId: "old", startedAt: "2026-12-10T09:00:00.000Z" });
    const newer = run({ runId: "new", startedAt: "2026-12-10T11:00:00.000Z" });
    expect(pickWorkRun(parent, [older, newer])).toBe("new");
  });

  it("is null while a parent has no child yet", () => {
    expect(pickWorkRun(detail({ workflow: "swe-task" }, []), [])).toBeNull();
  });
});

describe("buildTaskDetail", () => {
  const planResult = JSON.stringify({
    scope: "Add a share link",
    pointers: "apps/web/src/x.tsx",
    criteria: "Link opens on another device",
    e2e: "Open the link from a phone",
  });
  const input = {
    input: {
      project: "/repo",
      task: "Make localhost viewable from a phone.\nSecond line.",
      base: "main",
      remote: "fork",
      verify: ["sh", "-c", "vp run check:changed"],
      finish: "local",
      roles: {
        planner: { instanceId: "claudeAgent", model: "claude-sonnet-5-5" },
        builder: { instanceId: "codex", model: "gpt-6.2-sol" },
      },
    },
  };

  it("reads the full brief, plan, stages and settings from real run data", () => {
    const parent = detail({ runId: "p", workflow: "swe-task" }, [], {
      task: "Make localhost viewable from a phone.\nSecond line.",
    });
    const work = detail(
      { runId: "w", parentRunId: "p" },
      [
        step("pin-base", { kind: "step", threadId: null, result: "abc" }),
        step("plan", { result: planResult, said: "Planned." }),
        step("accept-plan", { kind: "ask", threadId: null, result: { choice: "Build" } }),
        step("build", { status: "running", threadId: "workflow:b" }),
      ],
      input,
    );
    const model = buildTaskDetail({ root: parent, work });
    expect(model.brief).toEqual({
      text: "Make localhost viewable from a phone.\nSecond line.",
      source: "input",
    });
    expect(model.mode).toBe("build");
    expect(model.plan).toEqual({
      scope: "Add a share link",
      pointers: "apps/web/src/x.tsx",
      criteria: "Link opens on another device",
      e2e: "Open the link from a phone",
      truncated: false,
    });
    expect(model.stages.map((stage) => [stage.name, stage.role])).toEqual([
      ["plan", "planner"],
      ["accept-plan", null],
      ["build", "builder"],
    ]);
    expect(model.active?.name).toBe("build");
    expect(model.settings).toMatchObject({
      project: "/repo",
      base: "main",
      remote: "fork",
      finish: "local",
      verify: ["sh", "-c", "vp run check:changed"],
    });
    expect(model.settings.roles).toEqual([
      { role: "planner", instanceId: "claudeAgent", model: "claude-sonnet-5-5" },
      { role: "builder", instanceId: "codex", model: "gpt-6.2-sol" },
    ]);
  });

  it("falls back to the title when the server sent no input, and says so", () => {
    const old = detail({ title: "Fix checkout" }, [step("plan", { result: "not json" })]);
    const model = buildTaskDetail({ root: old, work: old });
    expect(model.brief).toEqual({ text: "Fix checkout", source: "title" });
    expect(model.plan).toBeNull();
    expect(model.settings.roles).toEqual([]);
    expect(model.settings.project).toBeNull();
  });

  it("reads a plan stored as an object, and a research run's mode", () => {
    const work = detail(
      {},
      [step("plan", { result: { scope: "S", pointers: "P", criteria: "C", e2e: "E" } })],
      { input: { task: "T", finish: "research" } },
    );
    const model = buildTaskDetail({ root: work, work });
    expect(model.plan?.criteria).toBe("C");
    expect(model.mode).toBe("research");
  });

  it("reads the start of a plan the server cut off, and says it is cut", () => {
    const cutAt = planResult.indexOf("Open the link") + 8;
    const cut = `${planResult.slice(0, cutAt)}…`;
    const work = detail({}, [step("plan", { result: cut })]);
    const plan = buildTaskDetail({ root: work, work }).plan;
    expect(plan).toMatchObject({
      scope: "Add a share link",
      pointers: "apps/web/src/x.tsx",
      criteria: "Link opens on another device",
      truncated: true,
    });
    expect(plan?.e2e).toBe("Open the");
  });

  it("does not treat a half-formed plan as a plan", () => {
    const work = detail({}, [step("plan", { result: { scope: "S" } })]);
    expect(buildTaskDetail({ root: work, work }).plan).toBeNull();
    const text = detail({}, [step("plan", { result: "just some words" })]);
    expect(buildTaskDetail({ root: text, work: text }).plan).toBeNull();
  });

  it("is empty while the parent has not started a child", () => {
    const parent = detail({ workflow: "swe-task" }, [], { task: "T" });
    const model = buildTaskDetail({ root: parent, work: null });
    expect(model.stages).toEqual([]);
    expect(model.active).toBeNull();
    expect(model.brief.text).toBe("T");
  });

  it("reads the effective config the runtime journaled, tolerating missing fields", () => {
    const work = detail({}, [
      step("stage-config", {
        kind: "step",
        threadId: null,
        result: {
          profile: "strict",
          stages: {
            planner: {
              model: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
              modelSource: "profile:strict",
              instructions: { source: "profile:strict", bytes: 120 },
              mcpServers: { names: ["a"], enforcement: "enforced", note: "Covers settings only." },
              skills: { names: null, enforcement: "inherited" },
            },
            builder: {},
          },
        },
      }),
    ]);
    const { stageConfig } = buildTaskDetail({ root: work, work }).settings;
    expect(stageConfig?.profile).toBe("strict");
    expect(stageConfig?.stages[0]).toMatchObject({
      role: "planner",
      model: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
      modelSource: "profile:strict",
      instructions: { source: "profile:strict", bytes: 120 },
      mcpServers: { names: ["a"], enforcement: "enforced", note: "Covers settings only." },
      skills: { names: null, enforcement: "inherited", note: null },
    });
    expect(stageConfig?.stages[1]).toMatchObject({ role: "builder", model: null });
  });
});

describe("summarizeThreadUsage", () => {
  const complete = {
    usageScope: "main_agent" as const,
    usageStatus: "complete" as const,
    hasSubagents: false,
    inputTokens: 1000,
    outputTokens: 50,
    cachedInputTokens: 800,
  };

  it("adds up the turns and never invents a cost", () => {
    const usage = summarizeThreadUsage(
      [
        { turnTokenUsage: complete, model: "claude-sonnet-5-5" },
        { turnTokenUsage: { ...complete, inputTokens: 500, outputTokens: 25 } },
      ],
      [{ contextUsage: null }],
    );
    expect(usage).toEqual({
      turns: 2,
      inputTokens: 1500,
      outputTokens: 75,
      cachedInputTokens: 1600,
      complete: true,
      models: ["claude-sonnet-5-5"],
      cost: null,
    });
  });

  it("reports the provider's own cost, and flags a partial one", () => {
    const priced = { usedTokens: 1, cost: { amount: 0.5, currency: "USD" } };
    expect(
      summarizeThreadUsage([{ turnTokenUsage: complete }], [{ contextUsage: priced }]).cost,
    ).toEqual({ amount: 0.5, currency: "USD", complete: true });
    expect(
      summarizeThreadUsage(
        [{ turnTokenUsage: complete }],
        [{ contextUsage: priced }, { contextUsage: null }],
      ).cost,
    ).toEqual({ amount: 0.5, currency: "USD", complete: false });
  });

  it("is incomplete when a turn reports partial or no usage", () => {
    const partial = { ...complete, usageStatus: "partial" as const };
    expect(summarizeThreadUsage([{ turnTokenUsage: partial }], []).complete).toBe(false);
    expect(summarizeThreadUsage([{}], []).complete).toBe(false);
    expect(summarizeThreadUsage([], []).turns).toBe(0);
  });

  it("does not add costs in different currencies", () => {
    const usd = { usedTokens: 1, cost: { amount: 1, currency: "USD" } };
    const eur = { usedTokens: 1, cost: { amount: 1, currency: "EUR" } };
    expect(
      summarizeThreadUsage([], [{ contextUsage: usd }, { contextUsage: eur }]).cost,
    ).toBeNull();
  });
});
