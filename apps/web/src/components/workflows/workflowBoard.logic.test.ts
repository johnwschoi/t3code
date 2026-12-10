import type { WorkflowRun, WorkflowRunsSnapshot } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { EMPTY_WORKFLOW_BOARD_FILTER, workflowBoard } from "./workflowBoard.logic";

const at = (minute: number) => new Date(Date.UTC(2026, 10, 1, 0, minute)).toISOString();
const run = (runId: string, fields: Partial<WorkflowRun> = {}): WorkflowRun => ({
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
  updatedAt: at(0),
  endedAt: null,
  ...fields,
});
const snapshot: WorkflowRunsSnapshot = {
  workflows: [],
  runs: [
    run("building", { updatedAt: at(5) }),
    run("sleeping", { status: "waiting", detail: "sleep night", updatedAt: at(4) }),
    run("asking", { status: "waiting", detail: "approve", updatedAt: at(3) }),
    run("stuck", { status: "paused", updatedAt: at(2) }),
    run("shipped", { status: "completed", endedAt: at(6), updatedAt: at(6) }),
    run("dropped", { status: "cancelled", endedAt: at(1), updatedAt: at(1) }),
    run("ignored", { status: "skipped", endedAt: at(1), updatedAt: at(1) }),
    run("review", { workflow: "pr-review", updatedAt: at(7) }),
  ],
  questions: [
    {
      runId: "asking",
      name: "approve",
      request: { title: "Ship it?", choices: ["Yes", "No"] },
      askedAt: at(3),
      thread: null,
    },
  ],
};
const ids = (nodes: ReadonlyArray<{ readonly run: WorkflowRun }>) =>
  nodes.map((node) => node.run.runId);

describe("workflowBoard", () => {
  it("shows each piece of work once, newest change first, with skipped runs left out", () => {
    const { columns, skipped } = workflowBoard(snapshot, EMPTY_WORKFLOW_BOARD_FILTER);
    expect(ids(columns.working)).toEqual(["review", "building", "sleeping"]);
    expect(ids(columns.attention)).toEqual(["asking", "stuck"]);
    expect(ids(columns.done)).toEqual(["shipped", "dropped"]);
    expect(skipped).toBe(1);
  });

  it("narrows by workflow, by text and by showing skipped runs, as All runs does", () => {
    const board = (filter: Partial<typeof EMPTY_WORKFLOW_BOARD_FILTER>) =>
      workflowBoard(snapshot, { ...EMPTY_WORKFLOW_BOARD_FILTER, ...filter });
    const ofReview = board({ workflow: "pr-review" }).columns;
    expect([ids(ofReview.working), ids(ofReview.attention), ids(ofReview.done)]).toEqual([
      ["review"],
      [],
      [],
    ]);
    // A question's own title is searched too.
    expect(ids(board({ text: "ship" }).columns.attention)).toEqual(["asking"]);
    expect(ids(board({ text: "ship" }).columns.done)).toEqual(["shipped"]);
    expect(ids(board({ showSkipped: true }).columns.done)).toEqual([
      "shipped",
      "dropped",
      "ignored",
    ]);
  });
});
