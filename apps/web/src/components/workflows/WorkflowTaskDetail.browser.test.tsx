import {
  EnvironmentId,
  type WorkflowRun,
  type WorkflowRunDetail,
  type WorkflowRunsSnapshot,
  type WorkflowStep,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { WorkflowTaskDetail } from "./WorkflowTaskDetail";

const environmentId = EnvironmentId.make("laptop");
const at = (minute: number) => new Date(Date.UTC(2026, 10, 1, 0, minute)).toISOString();
const run = (runId: string, fields: Partial<WorkflowRun>): WorkflowRun => ({
  runId,
  workflow: "swe-factory",
  version: 4,
  title: runId,
  status: "running",
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: at(0),
  updatedAt: at(1),
  endedAt: null,
  ...fields,
});
const step = (name: string, fields: Partial<WorkflowStep>): WorkflowStep => ({
  name,
  kind: "agent",
  status: "completed",
  attempts: 1,
  detail: null,
  threadId: null,
  environmentId: null,
  result: null,
  said: null,
  startedAt: at(0),
  endedAt: at(1),
  ...fields,
});

const state = vi.hoisted(() => ({
  details: new Map<string, unknown>(),
  snapshot: null as unknown,
  usage: new Map<string, unknown>(),
}));
const allowed = Atom.make(true);

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      workflowsLive: (() => ({ query: "live" })) as never,
      workflowRun: ((arg: { input: { runId: string } }) => ({
        query: "run",
        runId: arg.input.runId,
      })) as never,
      resumeWorkflowRun: {
        ...actual.serverEnvironment.resumeWorkflowRun,
        permissionAtom: () => allowed,
      },
      answerWorkflowQuestion: {
        ...actual.serverEnvironment.answerWorkflowQuestion,
        permissionAtom: () => allowed,
      },
    },
  };
});
vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((atom: { query: string; runId?: string } | null) => ({
    data:
      atom === null
        ? null
        : atom.query === "live"
          ? state.snapshot
          : (state.details.get(atom.runId ?? "") ?? null),
    error: null,
    isPending: false,
    refresh: vi.fn(),
  })) as never,
}));
vi.mock(import("../../state/threads"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentThreadDetails: {
      ...actual.environmentThreadDetails,
      quietThreadAtom: ((ref: { threadId: string }) =>
        Atom.make(
          state.usage.has(ref.threadId)
            ? { environmentId, projection: state.usage.get(ref.threadId) }
            : null,
        )) as never,
    },
  };
});
vi.mock(import("./WorkflowThreadPane"), async (original) => ({
  ...(await original()),
  default: (({ threadRef }: { threadRef: { threadId: string } }) => (
    <p>transcript of {threadRef.threadId}</p>
  )) as never,
}));

const complete = {
  usageScope: "main_agent",
  usageStatus: "complete",
  hasSubagents: false,
  inputTokens: 980585,
  outputTokens: 7522,
  cachedInputTokens: 877621,
} as const;
const projection = (contextUsage: unknown = null) => ({
  runs: [],
  attempts: [],
  providerThreads: [{ contextUsage }],
  providerTurns: [{ runAttemptId: null, model: "claude-sonnet-5-5", turnTokenUsage: complete }],
});

const plan = JSON.stringify({
  scope: "Share the dev preview with another machine",
  pointers: "apps/web/src/components/preview",
  criteria: "1. The link opens from a phone on the same network",
  e2e: "Open the link from a second device",
});
const task = "Find an easy way to view localhost UI in the browser from a different machine";

function seedGolden(prefix = "") {
  const parent = run("parent", { workflow: "swe-task", title: task });
  const child = run("child", { parentRunId: "parent", title: task });
  state.snapshot = {
    workflows: [],
    runs: [parent, child],
    questions: [],
  } satisfies WorkflowRunsSnapshot;
  state.details = new Map<string, WorkflowRunDetail>([
    [
      "parent",
      {
        run: parent,
        steps: [step("execute", { kind: "wait", status: "running" })],
        references: [],
        children: [child],
        input: { task },
      },
    ],
    [
      "child",
      {
        run: child,
        references: [],
        input: {
          input: {
            project: "/repo",
            task,
            base: "feat/workflows-board-view",
            remote: "fork",
            verify: ["sh", "-c", "vp run check:changed"],
            finish: "local",
            roles: {
              planner: { instanceId: "claudeAgent", model: "claude-sonnet-5-5" },
              builder: { instanceId: "claudeAgent", model: "claude-sonnet-5-5" },
            },
          },
        },
        steps: [
          step("pin-base", { kind: "step", result: "28e8599ff2" }),
          step("plan", {
            threadId: `workflow:${prefix}planner`,
            result: plan,
            said: "Planned: a share link.",
          }),
          step("accept-plan", {
            kind: "ask",
            result: { choice: "Build", answeredBy: "laptop-board" },
          }),
          step("build", {
            threadId: `workflow:${prefix}builder`,
            status: "running",
            endedAt: null,
          }),
        ],
      },
    ],
  ]);
  state.usage = new Map([
    [`workflow:${prefix}planner`, projection()],
    [`workflow:${prefix}builder`, projection()],
  ]);
}

describe("WorkflowTaskDetail", () => {
  it("shows the request, plan, active stage, usage without invented cost, and settings of a real task", async () => {
    seedGolden();
    const onBack = vi.fn();
    const onOpenInRuns = vi.fn();
    await using screen = await render(
      <WorkflowTaskDetail
        environmentId={environmentId}
        runId="parent"
        onBack={onBack}
        onOpenRun={vi.fn()}
        onOpenInRuns={onOpenInRuns}
      />,
    );

    const section = (name: string) => screen.getByRole("region", { name });
    await expect.element(section("Request").getByText(task)).toBeVisible();
    await expect
      .element(section("Plan and acceptance criteria").getByText(/phone on the same network/))
      .toBeVisible();
    await expect
      .element(section("Plan and acceptance criteria").getByText(/second device/))
      .toBeVisible();
    // The active stage is named with who runs it and on which model.
    await expect.element(section("Now").getByText("build · Builder")).toBeVisible();
    await expect.element(section("Now").getByText(/Sonnet 5\.5/)).toBeVisible();
    await expect.element(section("Now").getByRole("button", { name: "Watch live" })).toBeVisible();
    // Every stage that ran is listed, and the planner's closing words are its output.
    await expect.element(section("Stages").getByText("Planned: a share link.")).toBeVisible();
    await expect
      .element(section("Stages").getByText(/Answered Build by laptop-board/))
      .toBeVisible();
    // Tokens are the provider's; no cost was reported, so none is shown.
    const usage = section("Usage and cost");
    await expect.element(usage.getByText("1.96M")).toBeVisible();
    await expect.element(usage.getByText(/reported no cost/)).toBeVisible();
    await expect.element(usage.getByText("$")).not.toBeInTheDocument();
    const settings = section("Settings");
    await expect.element(settings.getByText("/repo")).toBeVisible();
    await expect.element(settings.getByText("fork/feat/workflows-board-view")).toBeVisible();
    await expect.element(settings.getByText("sh -c vp run check:changed")).toBeVisible();

    await page.getByRole("button", { name: "Board" }).click();
    expect(onBack).toHaveBeenCalled();
    await page.getByRole("button", { name: "Open in All runs" }).click();
    expect(onOpenInRuns).toHaveBeenCalledWith("parent");
  });

  it("says in words what each stage was limited to, where its model came from, and what the limit leaves out", async () => {
    seedGolden();
    const child = state.details.get("child") as WorkflowRunDetail;
    state.details.set("child", {
      ...child,
      steps: [
        step("stage-config", {
          kind: "step",
          result: {
            profile: "strict",
            stages: {
              planner: {
                model: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
                modelSource: "profile:strict",
                instructions: null,
                mcpServers: {
                  names: ["docs"],
                  enforcement: "enforced",
                  note: "T3's own agent tools stay available.",
                },
                skills: { names: [], enforcement: "enforced" },
              },
              builder: {
                model: { instanceId: "claudeAgent", model: "claude-sonnet-5-5" },
                modelSource: "task",
                mcpServers: { names: null, enforcement: "inherited" },
                skills: { names: null, enforcement: "inherited" },
              },
            },
          },
        }),
        ...child.steps,
      ],
    });
    await using screen = await render(
      <WorkflowTaskDetail
        environmentId={environmentId}
        runId="parent"
        onBack={vi.fn()}
        onOpenRun={vi.fn()}
        onOpenInRuns={vi.fn()}
      />,
    );

    const settings = screen.getByRole("region", { name: "Settings" });
    await expect.element(settings.getByText("Only docs")).toBeVisible();
    await expect.element(settings.getByText("None", { exact: true })).toBeVisible();
    await expect.element(settings.getByText("T3's own agent tools stay available.")).toBeVisible();
    await expect.element(settings.getByText("Profile strict")).toBeVisible();
    await expect.element(settings.getByText("Chosen for this task")).toBeVisible();
    await expect
      .element(settings.getByText(/Opus 5\.5 \(recorded; thread not loaded\)/))
      .toBeVisible();
    await expect
      .element(settings.getByText("Inherited: as configured in settings").first())
      .toBeVisible();
  });

  it("opens the live transcript of the active stage and closes it again", async () => {
    seedGolden();
    await using screen = await render(
      <WorkflowTaskDetail
        environmentId={environmentId}
        runId="parent"
        onBack={vi.fn()}
        onOpenRun={vi.fn()}
        onOpenInRuns={vi.fn()}
      />,
    );
    await screen
      .getByRole("region", { name: "Now" })
      .getByRole("button", { name: "Watch live" })
      .click();
    await expect.element(screen.getByText("transcript of workflow:builder")).toBeVisible();
    await screen.getByRole("button", { name: "Close" }).click();
    await expect
      .element(screen.getByText("transcript of workflow:builder"))
      .not.toBeInTheDocument();
  });

  it("shows a cost only when the provider reported one", async () => {
    seedGolden("priced-");
    state.usage = new Map([
      [
        "workflow:priced-planner",
        projection({ usedTokens: 1, cost: { amount: 0.5, currency: "USD" } }),
      ],
      [
        "workflow:priced-builder",
        projection({ usedTokens: 1, cost: { amount: 1.25, currency: "USD" } }),
      ],
    ]);
    await using screen = await render(
      <WorkflowTaskDetail
        environmentId={environmentId}
        runId="parent"
        onBack={vi.fn()}
        onOpenRun={vi.fn()}
        onOpenInRuns={vi.fn()}
      />,
    );
    const usage = screen.getByRole("region", { name: "Usage and cost" });
    await expect.element(usage.getByText("$1.75")).toBeVisible();
    await expect.element(usage.getByText(/reported no cost/)).not.toBeInTheDocument();
  });

  it("says what a server without the original input or any steps did not record", async () => {
    const lone = run("old", { workflow: "swe-task", title: "Fix the thing", status: "waiting" });
    state.snapshot = { workflows: [], runs: [lone], questions: [] } satisfies WorkflowRunsSnapshot;
    state.details = new Map([["old", { run: lone, steps: [], references: [] }]]);
    state.usage = new Map();
    await using screen = await render(
      <WorkflowTaskDetail
        environmentId={environmentId}
        runId="old"
        onBack={vi.fn()}
        onOpenRun={vi.fn()}
        onOpenInRuns={vi.fn()}
      />,
    );
    const section = (name: string) => screen.getByRole("region", { name });
    await expect.element(section("Request").getByText("Fix the thing")).toBeVisible();
    await expect
      .element(section("Request").getByText(/original request is not recorded/))
      .toBeVisible();
    await expect
      .element(section("Plan and acceptance criteria").getByText(/No plan has been recorded/))
      .toBeVisible();
    await expect.element(section("Stages").getByText("No stage has started yet.")).toBeVisible();
    await expect
      .element(section("Usage and cost").getByText("No agent has run yet."))
      .toBeVisible();
    await expect
      .element(section("Settings").getByText(/did not record the settings/))
      .toBeVisible();
  });

  it("does not say an ended run with no agents is still to start", async () => {
    const done = run("walk", { workflow: "swe-factory", status: "completed", endedAt: at(2) });
    state.snapshot = { workflows: [], runs: [done], questions: [] } satisfies WorkflowRunsSnapshot;
    state.details = new Map([["walk", { run: done, steps: [], references: [], input: {} }]]);
    state.usage = new Map();
    await using screen = await render(
      <WorkflowTaskDetail
        environmentId={environmentId}
        runId="walk"
        onBack={vi.fn()}
        onOpenRun={vi.fn()}
        onOpenInRuns={vi.fn()}
      />,
    );
    await expect
      .element(
        screen
          .getByRole("region", { name: "Stages" })
          .getByText("No agent stage ran in this task."),
      )
      .toBeVisible();
    await expect
      .element(
        screen
          .getByRole("region", { name: "Usage and cost" })
          .getByText("No agent ran in this task."),
      )
      .toBeVisible();
  });

  it("lists other runs of the task, and opens one", async () => {
    seedGolden();
    const earlier = run("earlier", {
      parentRunId: "parent",
      title: "Earlier attempt",
      status: "cancelled",
      endedAt: at(1),
      startedAt: at(-30),
    });
    const parent = state.details.get("parent") as WorkflowRunDetail;
    state.details.set("parent", { ...parent, children: [earlier, ...(parent.children ?? [])] });
    const onOpenRun = vi.fn();
    await using screen = await render(
      <WorkflowTaskDetail
        environmentId={environmentId}
        runId="parent"
        onBack={vi.fn()}
        onOpenRun={onOpenRun}
        onOpenInRuns={vi.fn()}
      />,
    );
    await screen
      .getByRole("region", { name: "Other runs of this task" })
      .getByRole("button", { name: /Earlier attempt/ })
      .click();
    expect(onOpenRun).toHaveBeenCalledWith("earlier");
  });
});
