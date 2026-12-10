import { EnvironmentId, type WorkflowRun, type WorkflowRunsSnapshot } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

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
}));

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, workflowsLive: (() => state.live) as never },
  };
});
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
});
