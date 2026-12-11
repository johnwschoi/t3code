import {
  EnvironmentId,
  type WorkflowRun,
  type WorkflowRunsSnapshot,
  type WorkflowSummary,
} from "@t3tools/contracts";
import { Cause } from "effect";
import { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { WorkflowBoard } from "./WorkflowBoard";

const environmentId = EnvironmentId.make("laptop");
const at = (minute: number) => new Date(Date.UTC(2026, 10, 1, 0, minute)).toISOString();
const run = (runId: string, fields: Partial<WorkflowRun>): WorkflowRun => ({
  runId,
  workflow: "issue-triage",
  version: 1,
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

const state = vi.hoisted(() => ({
  live: { query: "live" },
  snapshot: null as unknown,
  denied: false,
  failing: false,
  commands: [] as unknown[],
}));
const allowed = Atom.make(true);
const refused = Atom.make(false);

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      workflowsLive: (() => state.live) as never,
      startWorkflowRun: {
        ...actual.serverEnvironment.startWorkflowRun,
        permissionAtom: () => (state.denied ? refused : allowed),
      },
      resumeWorkflowRun: {
        ...actual.serverEnvironment.resumeWorkflowRun,
        permissionAtom: () => (state.denied ? refused : allowed),
      },
      answerWorkflowQuestion: {
        ...actual.serverEnvironment.answerWorkflowQuestion,
        permissionAtom: () => (state.denied ? refused : allowed),
      },
    },
  };
});
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => async (value: { readonly input: unknown }) => {
    state.commands.push(value.input);
    return state.failing
      ? { _tag: "Failure", cause: Cause.fail(new Error("Refused")) }
      : { _tag: "Success", value: { runId: "started" } };
  }) as never,
}));
vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({
    data: state.snapshot,
    error: null,
    isPending: false,
    refresh: vi.fn(),
  })) as never,
}));

describe("WorkflowBoard", () => {
  it("sorts runs into three columns, tells ending from success, and opens the run a card is", async () => {
    state.snapshot = {
      workflows: [],
      runs: [
        run("Fix crash", { status: "waiting", detail: "agent review" }),
        run("Bump deps", { status: "waiting", detail: "approve" }),
        run("Cut release", { status: "completed", endedAt: at(2), result: { tag: "v1.2.0" } }),
        run("Old draft", { status: "cancelled", endedAt: at(2), detail: "superseded" }),
      ],
      questions: [
        {
          runId: "Bump deps",
          name: "approve",
          request: { title: "Merge the bump?", choices: ["Yes", "No"] },
          askedAt: at(1),
          thread: null,
        },
      ],
    } satisfies WorkflowRunsSnapshot;
    const onOpenRun = vi.fn();
    await using screen = await render(
      <WorkflowBoard environmentId={environmentId} onOpenRun={onOpenRun} />,
    );

    const column = (name: string) => screen.getByRole("region", { name });
    await expect.element(column("Working").getByText("Fix crash")).toBeVisible();
    await expect.element(column("Needs attention").getByText("Bump deps")).toBeVisible();
    await expect
      .element(column("Needs attention").getByText("Asks: Merge the bump?"))
      .toBeVisible();
    await expect.element(column("Done").getByText("Cut release")).toBeVisible();
    await expect.element(column("Done").getByText("Old draft")).toBeVisible();
    // A run that ended without succeeding says so, in words and not only in colour.
    const card = (title: RegExp) => column("Done").getByRole("button", { name: title });
    await expect.element(card(/Old draft/).getByText("Cancelled")).toBeVisible();
    await expect.element(card(/Cut release/).getByText("Done")).toBeVisible();
    await expect.element(card(/Cut release/).getByText("Cancelled")).not.toBeInTheDocument();

    await column("Needs attention")
      .getByRole("button", { name: /Bump deps/ })
      .click();
    expect(onOpenRun).toHaveBeenCalledWith("Bump deps");
  });

  const factory: WorkflowSummary = {
    name: "swe-task",
    version: 1,
    triggers: [],
    start: {
      title: "New task",
      fields: [
        { name: "task", label: "Task", kind: "text", required: true },
        {
          name: "mode",
          label: "Mode",
          kind: "choice",
          required: false,
          options: ["build", "research"],
        },
      ],
    },
  };

  it("starts a task from a description alone, and sends an option only when it is chosen", async () => {
    state.commands = [];
    state.denied = false;
    state.snapshot = {
      workflows: [factory],
      runs: [],
      questions: [],
    } satisfies WorkflowRunsSnapshot;
    await using screen = await render(
      <WorkflowBoard environmentId={environmentId} onOpenRun={vi.fn()} />,
    );

    await screen.getByRole("button", { name: "New task" }).click();
    // Nothing to fill in before the description.
    await page.getByRole("button", { name: "Start" }).click();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Fill in Task.");
    expect(state.commands).toEqual([]);

    await page.getByRole("textbox", { name: "Task" }).fill("  Fix the crash  ");
    await page.getByRole("button", { name: "Start" }).click();
    expect(state.commands).toEqual([
      {
        workflow: "swe-task",
        input: { task: "Fix the crash" },
        idempotencyKey: expect.any(String),
      },
    ]);
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

    await screen.getByRole("button", { name: "New task" }).click();
    await page.getByRole("textbox", { name: "Task" }).fill("Look into the crash");
    await page.getByRole("button", { name: "Options" }).click();
    await page.getByRole("combobox", { name: "Mode" }).click();
    await page.getByRole("option", { name: "research" }).click();
    await page.getByRole("button", { name: "Start" }).click();
    expect(state.commands.at(-1)).toEqual({
      workflow: "swe-task",
      input: { task: "Look into the crash", mode: "research" },
      idempotencyKey: expect.any(String),
    });
  });

  it("groups a task's per-stage settings by role and sends only what was set", async () => {
    state.commands = [];
    state.denied = false;
    const stage = (role: string) => [
      {
        name: `${role}Model`,
        label: `${role} · Model`,
        kind: "choice",
        required: false,
        options: ["Claude · Haiku 5.5"],
      },
      {
        name: `${role}Instructions`,
        label: `${role} · Instructions`,
        kind: "text",
        required: false,
      },
      { name: `${role}Skills`, label: `${role} · Skills`, kind: "text", required: false },
      { name: `${role}McpServers`, label: `${role} · MCP servers`, kind: "text", required: false },
    ];
    state.snapshot = {
      workflows: [
        {
          ...factory,
          version: 2,
          start: {
            title: "New task",
            fields: [
              { name: "task", label: "Task", kind: "text", required: true },
              { name: "profile", label: "Profile", kind: "text", required: false },
              ...["planner", "builder", "verifier", "reviewer"].flatMap(stage),
            ],
          },
        },
      ],
      runs: [],
      questions: [],
    } as WorkflowRunsSnapshot;
    await using screen = await render(
      <WorkflowBoard environmentId={environmentId} onOpenRun={vi.fn()} />,
    );

    await screen.getByRole("button", { name: "New task" }).click();
    await page.getByRole("textbox", { name: "Task" }).fill("Fix the crash");
    await page.getByRole("button", { name: "Options" }).click();
    // Four collapsed sections, not sixteen inputs.
    for (const role of ["Planner", "Builder", "Verifier", "Reviewer"]) {
      await expect.element(page.getByRole("button", { name: role })).toBeVisible();
    }
    await expect.element(page.getByLabelText("Instructions")).not.toBeInTheDocument();

    await page.getByRole("button", { name: "Builder" }).click();
    const instructions = page.getByLabelText("Instructions");
    await expect.element(instructions).toHaveProperty("tagName", "TEXTAREA");
    await instructions.fill("## Style\n\nKeep diffs small.");
    await page.getByRole("button", { name: "None" }).first().click();
    await expect.element(page.getByRole("button", { name: "Builder 2 set" })).toBeVisible();
    await page.getByRole("button", { name: "Start" }).click();
    expect(state.commands.at(-1)).toEqual({
      workflow: "swe-task",
      input: {
        task: "Fix the crash",
        builderInstructions: "## Style\n\nKeep diffs small.",
        builderSkills: "none",
      },
      idempotencyKey: expect.any(String),
    });
  });

  it("resumes a paused run and answers a question from its card, but sends a reason to the run", async () => {
    state.commands = [];
    state.denied = false;
    state.snapshot = {
      workflows: [],
      runs: [
        run("Stuck build", { status: "paused", detail: "build" }),
        run("Plan ready", { status: "waiting", detail: "accept-plan" }),
      ],
      questions: [
        {
          runId: "Plan ready",
          name: "accept-plan",
          request: {
            title: "Build this scope?",
            choices: ["Build", "Stop"],
            choiceDetails: [{ value: "Stop", requireReason: true }],
          },
          askedAt: at(1),
          thread: null,
        },
      ],
    } satisfies WorkflowRunsSnapshot;
    const onOpenRun = vi.fn();
    await using screen = await render(
      <WorkflowBoard environmentId={environmentId} onOpenRun={onOpenRun} />,
    );
    const attention = screen.getByRole("region", { name: "Needs attention" });

    await attention.getByRole("button", { name: "Resume" }).click();
    expect(state.commands).toEqual([{ runId: "Stuck build" }]);

    await attention.getByRole("button", { name: "Build" }).click();
    expect(state.commands.at(-1)).toEqual({
      runId: "Plan ready",
      name: "accept-plan",
      choice: "Build",
    });

    await attention.getByRole("button", { name: "Stop…" }).click();
    expect(onOpenRun).toHaveBeenCalledWith("Plan ready");
    expect(state.commands).toHaveLength(2);
  });

  it("lets Resume be pressed again when a run pauses again for the same reason, once per pause", async () => {
    state.commands = [];
    state.denied = false;
    state.failing = false;
    const pausedTwice = (pauses: number, minute: number) =>
      ({
        workflows: [],
        runs: [
          run("Stuck build", { status: "paused", detail: "build", pauses, updatedAt: at(minute) }),
        ],
        questions: [],
      }) satisfies WorkflowRunsSnapshot;
    const board = <WorkflowBoard environmentId={environmentId} onOpenRun={vi.fn()} />;
    state.snapshot = pausedTwice(1, 1);
    await using screen = await render(board);
    const resume = screen
      .getByRole("region", { name: "Needs attention" })
      .getByRole("button", { name: "Resume" });

    await resume.click();
    await expect.element(resume).toBeDisabled();
    (resume.element() as HTMLElement).click();
    expect(state.commands).toEqual([{ runId: "Stuck build" }]);

    // The same pause seen again, as on any refresh, stays held.
    await screen.rerender(<WorkflowBoard environmentId={environmentId} onOpenRun={vi.fn()} />);
    await expect.element(resume).toBeDisabled();

    // Paused again before the board ever saw it run: a new pause with the same words.
    state.snapshot = pausedTwice(2, 2);
    await screen.rerender(board);
    await expect.element(resume).toBeEnabled();
    await resume.click();
    await expect.element(resume).toBeDisabled();
    (resume.element() as HTMLElement).click();
    expect(state.commands).toEqual([{ runId: "Stuck build" }, { runId: "Stuck build" }]);
  });

  it("keeps an answered question from being answered again until the board changes, but lets a failed one retry", async () => {
    state.commands = [];
    state.denied = false;
    state.snapshot = {
      workflows: [],
      runs: [run("Plan ready", { status: "waiting", detail: "accept-plan" })],
      questions: [
        {
          runId: "Plan ready",
          name: "accept-plan",
          request: { title: "Build this scope?", choices: ["Build", "Stop"] },
          askedAt: at(1),
          thread: null,
        },
      ],
    } satisfies WorkflowRunsSnapshot;
    await using screen = await render(
      <WorkflowBoard environmentId={environmentId} onOpenRun={vi.fn()} />,
    );
    const build = screen.getByRole("region", { name: "Needs attention" }).getByRole("button", {
      name: "Build",
    });

    state.failing = true;
    await build.click();
    await expect.element(build).toBeEnabled();
    state.failing = false;
    await build.click();
    expect(state.commands).toHaveLength(2);
    await expect.element(build).toBeDisabled();
    expect(state.commands).toHaveLength(2);
  });

  it("leaves starting and deciding off when the connection cannot operate workflows", async () => {
    state.commands = [];
    state.denied = true;
    state.snapshot = {
      workflows: [factory],
      runs: [run("Stuck build", { status: "paused" })],
      questions: [],
    } satisfies WorkflowRunsSnapshot;
    await using screen = await render(
      <WorkflowBoard environmentId={environmentId} onOpenRun={vi.fn()} />,
    );
    await expect.element(screen.getByRole("button", { name: "New task" })).toBeDisabled();
    await expect.element(screen.getByRole("button", { name: "Resume" })).toBeDisabled();
  });
});
