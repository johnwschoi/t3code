import {
  allWorkflowRunNodes,
  groupWorkflowRuns,
  listedWorkflowRuns,
  workflowBoardColumn,
  workflowRunInvolves,
  workflowRunLists,
  type WorkflowBoardColumn,
  type WorkflowRunNode,
} from "@t3tools/client-runtime/workflows";
import type { WorkflowRunsSnapshot } from "@t3tools/contracts";

import { workflowInboxRunList, workflowInboxRunRows } from "./workflowInbox.logic";

export interface WorkflowBoardFilter {
  readonly text: string;
  /** "" for every workflow. */
  readonly workflow: string;
  readonly showSkipped: boolean;
}

export const EMPTY_WORKFLOW_BOARD_FILTER: WorkflowBoardFilter = {
  text: "",
  workflow: "",
  showSkipped: false,
};

export interface WorkflowBoard {
  /** One card per piece of work, newest change first in each column. */
  readonly columns: Readonly<Record<WorkflowBoardColumn, ReadonlyArray<WorkflowRunNode>>>;
  /** Workflows that have run, to filter by. */
  readonly workflows: ReadonlyArray<string>;
  /** Skipped runs the board leaves out unless asked. */
  readonly skipped: number;
}

/** The same pieces of work All runs lists, narrowed the same way, sorted into three columns. */
export function workflowBoard(
  snapshot: WorkflowRunsSnapshot,
  filter: WorkflowBoardFilter,
): WorkflowBoard {
  const groups = groupWorkflowRuns(
    snapshot.workflows,
    listedWorkflowRuns(snapshot.runs, true).runs,
    snapshot.questions,
  );
  const workflows = groups.workflows.filter((section) => !section.neverRan);
  const section = workflows.find((candidate) => candidate.name === filter.workflow) ?? null;
  const nodes = workflowRunLists(groups).all.filter(
    (node) =>
      (section === null || workflowRunInvolves(node, section.name)) &&
      (filter.showSkipped || node.run.status !== "skipped"),
  );
  const byRun = new Map(allWorkflowRunNodes(groups).map((node) => [node.run.runId, node]));
  const columns: Record<WorkflowBoardColumn, WorkflowRunNode[]> = {
    working: [],
    attention: [],
    done: [],
  };
  for (const row of workflowInboxRunList(workflowInboxRunRows(nodes), filter.text)) {
    const node = byRun.get(row.runId);
    if (node !== undefined) columns[workflowBoardColumn(node)].push(node);
  }
  return {
    columns,
    workflows: workflows.map((candidate) => candidate.name),
    skipped: listedWorkflowRuns(snapshot.runs, false).skipped,
  };
}
