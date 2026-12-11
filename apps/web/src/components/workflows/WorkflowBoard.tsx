import { useAtom, useAtomValue } from "@effect/atom-react";
import {
  workflowBoardAction,
  workflowRunNow,
  workflowRunState,
  type WorkflowBoardColumn,
  type WorkflowRunNode,
} from "@t3tools/client-runtime/workflows";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import {
  BanIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  PlusIcon,
} from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { WorkflowBoardActions } from "./WorkflowBoardActions";
import { workflowStartTitle, WorkflowStartDialog } from "./WorkflowStartDialog";
import { WorkflowChip } from "./WorkflowRunFeed";
import { useWorkflowRunPhase, WORKFLOW_TONE_TEXT, WorkflowRunTrack } from "./WorkflowRunProgress";
import {
  EMPTY_WORKFLOW_BOARD_FILTER,
  workflowBoard,
  type WorkflowBoardFilter,
} from "./workflowBoard.logic";

// The filter outlives the board, which unmounts while a run is open, so Back finds it as left.
const workflowBoardFilterAtom = Atom.family((_environmentId: EnvironmentId) =>
  Atom.make<WorkflowBoardFilter>(EMPTY_WORKFLOW_BOARD_FILTER).pipe(Atom.keepAlive),
);

const EVERY_WORKFLOW = "";

/**
 * The runs of All runs as three columns by where they stand: under way, waiting on a person, and
 * ended. A card is one piece of work, and opens that run where the other views do.
 */
export function WorkflowBoard({
  environmentId,
  onOpenRun,
  onOpenInRuns = onOpenRun,
}: {
  readonly environmentId: EnvironmentId;
  /** A card was picked: show that task. */
  readonly onOpenRun: (runId: string) => void;
  /** A card's choice needs a reason, which is written in the run itself. */
  readonly onOpenInRuns?: (runId: string) => void;
}) {
  const gt = useGT();
  const live = useEnvironmentQuery(serverEnvironment.workflowsLive({ environmentId, input: {} }));
  const [filter, setFilter] = useAtom(workflowBoardFilterAtom(environmentId));
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const canStart = useAtomValue(serverEnvironment.startWorkflowRun.permissionAtom(environmentId));
  const startable = live.data?.workflows.filter((workflow) => workflow.start !== undefined) ?? [];
  const [starting, setStarting] = useState<string | null>(null);
  const starts = startable.find((workflow) => workflow.name === starting) ?? null;
  const board = live.data === null ? null : workflowBoard(live.data, filter);
  const columns: ReadonlyArray<{
    readonly id: WorkflowBoardColumn;
    readonly title: string;
    readonly empty: string;
  }> = [
    {
      id: "working",
      title: gt({ context: "workflow board column: runs under way" })`Working`,
      empty: gt`Nothing is running.`,
    },
    {
      id: "attention",
      title: gt({ context: "workflow board column: runs that wait on a person" })`Needs attention`,
      empty: gt`Nothing waits on you.`,
    },
    {
      id: "done",
      title: gt({ context: "workflow board column: runs that have ended" })`Done`,
      empty: gt`Nothing has ended.`,
    },
  ];

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-2 py-1.5">
        <Input
          size="sm"
          type="search"
          className="min-w-36 flex-1"
          value={filter.text}
          placeholder={gt`Filter`}
          aria-label={gt`Filter runs`}
          onChange={(event) => setFilter({ ...filter, text: event.currentTarget.value })}
        />
        {board !== null && board.workflows.length > 1 ? (
          <Select
            value={filter.workflow}
            onValueChange={(value) => setFilter({ ...filter, workflow: value ?? EVERY_WORKFLOW })}
          >
            <SelectTrigger
              size="sm"
              className="w-auto"
              aria-label={gt({ context: "picker that filters runs by workflow" })`Workflow`}
            >
              <SelectValue>
                {board.workflows.includes(filter.workflow) ? filter.workflow : gt`All workflows`}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value={EVERY_WORKFLOW}>{gt`All workflows`}</SelectItem>
              {board.workflows.map((name) => (
                <SelectItem key={name} value={name}>
                  <span className="flex items-center gap-2">
                    <WorkflowChip name={name} />
                    {name}
                  </span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : null}
        {board !== null && board.skipped > 0 ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setFilter({ ...filter, showSkipped: !filter.showSkipped })}
          >
            {filter.showSkipped ? gt`Hide skipped` : gt`Show ${{ count: board.skipped }} skipped`}
          </Button>
        ) : null}
        {startable.map((workflow, index) => (
          <Button
            key={workflow.name}
            size="sm"
            className={index === 0 ? "ms-auto" : undefined}
            disabled={!canStart}
            title={canStart ? undefined : gt`Your connection cannot operate workflows`}
            onClick={() => setStarting(workflow.name)}
          >
            <PlusIcon />
            {workflowStartTitle(workflow)}
          </Button>
        ))}
      </div>
      {starts === null ? null : (
        <WorkflowStartDialog
          environmentId={environmentId}
          workflow={starts}
          onClose={() => setStarting(null)}
          onStarted={() => setStarting(null)}
        />
      )}
      {board === null ? (
        <p className="p-6 text-sm text-muted-foreground" role="status">
          {gt`Loading workflow runs…`}
        </p>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-3 md:grid-cols-3 md:overflow-hidden">
          {columns.map((column) => {
            const nodes = board.columns[column.id];
            return (
              <section
                key={column.id}
                aria-label={column.title}
                className="flex min-h-0 min-w-0 flex-col rounded-lg border bg-muted/30"
              >
                <h2 className="flex shrink-0 items-center gap-2 px-3 py-2 text-sm font-medium">
                  {column.title}
                  <span className="text-xs font-normal text-muted-foreground tabular-nums">
                    {nodes.length}
                  </span>
                </h2>
                {nodes.length === 0 ? (
                  <p className="px-3 pb-4 text-center text-xs text-muted-foreground">
                    {column.empty}
                  </p>
                ) : (
                  <ul className="flex min-h-0 flex-col gap-2 px-2 pb-2 md:overflow-y-auto">
                    {nodes.map((node) => (
                      <li key={node.run.runId}>
                        <BoardCard
                          node={node}
                          column={column.id}
                          nowMs={nowMs}
                          environmentId={environmentId}
                          onOpen={() => onOpenRun(node.run.runId)}
                          onOpenInRuns={() => onOpenInRuns(node.run.runId)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function BoardCard({
  node,
  column,
  nowMs,
  environmentId,
  onOpen,
  onOpenInRuns,
}: {
  readonly node: WorkflowRunNode;
  readonly column: WorkflowBoardColumn;
  readonly nowMs: number;
  readonly environmentId: EnvironmentId;
  readonly onOpen: () => void;
  readonly onOpenInRuns: () => void;
}) {
  const m = useMessages();
  const phase = useWorkflowRunPhase(node, nowMs);
  const state = workflowRunState(node, m);
  const succeeded = node.run.status === "completed";
  // A run under way names its step; one that waits or ended says where it stands.
  const label = column === "working" ? phase.text : state.word;
  const tone = column === "working" ? phase.tone : state.tone;
  const since = node.questions[0]?.askedAt ?? phase.since;
  const Icon =
    column === "attention"
      ? CircleAlertIcon
      : column === "working"
        ? CircleDashedIcon
        : succeeded
          ? CircleCheckIcon
          : BanIcon;
  const action = column === "attention" ? workflowBoardAction(node) : null;
  return (
    <div className="flex flex-col gap-2 rounded-md border bg-card p-2.5 text-sm shadow-xs/5 transition-colors hover:bg-accent/50">
      <button
        type="button"
        data-board-card={node.run.runId}
        className="flex w-full cursor-pointer flex-col gap-1.5 rounded-sm text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={onOpen}
      >
        <span className="flex items-start gap-2">
          <WorkflowChip name={node.run.workflow} />
          <span className="min-w-0 flex-1 break-words font-medium">{node.run.title}</span>
        </span>
        <span className="flex items-center gap-1.5 text-xs">
          <Icon
            aria-hidden
            className={cn(
              "size-3.5 shrink-0",
              column === "done" && succeeded ? "text-success" : WORKFLOW_TONE_TEXT[tone],
            )}
          />
          <span
            className={cn(
              "min-w-0 truncate",
              column === "done" && !succeeded ? "text-muted-foreground" : WORKFLOW_TONE_TEXT[tone],
            )}
          >
            {label}
          </span>
          <span className="ms-auto shrink-0 text-muted-foreground tabular-nums">
            {formatRelativeTimeLabel(since, nowMs)}
          </span>
        </span>
        {action?.kind === "resume" && action.reason !== null ? null : (
          <span className="line-clamp-2 text-xs text-muted-foreground">
            {workflowRunNow(node, m)}
          </span>
        )}
        <WorkflowRunTrack node={node} />
      </button>
      {action === null ? null : (
        <WorkflowBoardActions environmentId={environmentId} action={action} onOpen={onOpenInRuns} />
      )}
    </div>
  );
}
