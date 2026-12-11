import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  workflowAgentSummary,
  workflowAnswer,
  workflowSaidStart,
} from "@t3tools/client-runtime/workflows";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleDashedIcon,
  MessageCircleQuestionIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { useQuietThreadShell } from "../../state/entities";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { useWorkflowThreadOpen } from "./useWorkflowThreadOpen";
import {
  structuredResult,
  type TaskRole,
  type TaskRoute,
  type TaskStage,
} from "./workflowTaskDetail.logic";

const OUTPUT_SHOWN = 600;

export function useRoleLabel() {
  const gt = useGT();
  return (role: TaskRole | null) => {
    switch (role) {
      case "planner":
        return gt({ context: "agent role in a software task" })`Planner`;
      case "builder":
        return gt({ context: "agent role in a software task" })`Builder`;
      case "verifier":
        return gt({ context: "agent role in a software task" })`Verifier`;
      case "reviewer":
        return gt({ context: "agent role in a software task" })`Reviewer`;
      case null:
        return null;
    }
  };
}

/** The thread a stage ran in, as this client can reach it. */
export function useStageThread(environmentId: EnvironmentId, thread: TaskStage["thread"]) {
  const threadEnvironmentId =
    thread?.environmentId == null ? environmentId : EnvironmentId.make(thread.environmentId);
  const reach = useWorkflowThreadOpen(environmentId, threadEnvironmentId);
  const ref =
    thread === null ? null : scopeThreadRef(threadEnvironmentId, ThreadId.make(thread.threadId));
  return { ref, reach, environmentLabel: reach.label ?? threadEnvironmentId };
}

/** The model a stage actually runs on: the thread's own, else what the run asked for. */
export function useActualModel(
  environmentId: EnvironmentId,
  stage: TaskStage,
  requested: TaskRoute | null,
): string | null {
  const { ref } = useStageThread(environmentId, stage.thread);
  const shell = useQuietThreadShell(ref);
  const model = shell?.modelSelection.model ?? requested?.model ?? null;
  return model === null ? null : formatModelSlugName(model);
}

export function WorkflowTaskStages({
  environmentId,
  stages,
  requested,
  nowMs,
  ended,
  openThreadId,
  onToggleThread,
}: {
  readonly environmentId: EnvironmentId;
  readonly stages: ReadonlyArray<TaskStage>;
  /** The run has ended, so no stage is still to come. */
  readonly ended: boolean;
  readonly requested: (role: TaskRole | null) => TaskRoute | null;
  readonly nowMs: number;
  readonly openThreadId: string | null;
  readonly onToggleThread: (stage: TaskStage) => void;
}) {
  const gt = useGT();
  if (stages.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        {ended ? gt`No agent stage ran in this task.` : gt`No stage has started yet.`}
      </p>
    );
  }
  return (
    <ol className="flex flex-col gap-2">
      {stages.map((stage) => (
        <li key={stage.name}>
          <StageRow
            environmentId={environmentId}
            stage={stage}
            requested={requested(stage.role)}
            nowMs={nowMs}
            open={stage.thread !== null && stage.thread.threadId === openThreadId}
            onToggleThread={() => onToggleThread(stage)}
          />
        </li>
      ))}
    </ol>
  );
}

function StageRow({
  environmentId,
  stage,
  requested,
  nowMs,
  open,
  onToggleThread,
}: {
  readonly environmentId: EnvironmentId;
  readonly stage: TaskStage;
  readonly requested: TaskRoute | null;
  readonly nowMs: number;
  readonly open: boolean;
  readonly onToggleThread: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const roleLabel = useRoleLabel()(stage.role);
  const [all, setAll] = useState(false);
  const { reach, environmentLabel } = useStageThread(environmentId, stage.thread);
  const model = useActualModel(environmentId, stage, requested);
  const running = stage.status === "running";
  const endMs = stage.endedAt === null ? nowMs : Date.parse(stage.endedAt);
  const length = formatDuration(Math.max(0, endMs - Date.parse(stage.startedAt)), m);
  const answer = stage.kind === "ask" ? workflowAnswer(stage.result) : null;
  // A plan or other structured reply reads as such elsewhere; here only what the agent said, and
  // the short facts of its result.
  const structured = structuredResult(stage.result);
  // An answered question is told in one line above; its fields are not repeated.
  const summary = workflowAgentSummary({
    result:
      stage.kind === "ask" ||
      (stage.role === "planner" &&
        (structured !== null ||
          (typeof stage.result === "string" && stage.result.trimStart().startsWith("{"))))
        ? null
        : (structured ?? stage.result),
    said: stage.said,
  });
  const start = summary.said === null ? null : workflowSaidStart(summary.said, OUTPUT_SHOWN);
  const Icon =
    stage.status === "failed"
      ? CircleAlertIcon
      : stage.kind === "ask"
        ? MessageCircleQuestionIcon
        : running
          ? CircleDashedIcon
          : CheckIcon;
  return (
    <div
      data-task-stage={stage.name}
      className={cn("rounded-md border bg-card p-2.5 text-sm", open && "ring-1 ring-ring")}
    >
      <div className="flex items-start gap-2">
        <Icon
          aria-hidden
          className={cn(
            "mt-0.5 size-4 shrink-0",
            stage.status === "failed"
              ? "text-destructive"
              : running
                ? "text-info-foreground"
                : "text-muted-foreground",
          )}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium">{stage.name}</span>
            {roleLabel === null ? null : (
              <span className="text-xs text-muted-foreground">{roleLabel}</span>
            )}
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            {model === null ? null : <span>{model}</span>}
            <span className="tabular-nums">{length}</span>
            {stage.attempts > 1 ? <span>{gt`attempt ${{ count: stage.attempts }}`}</span> : null}
            {running ? <span>{gt`running`}</span> : null}
          </p>
        </div>
        {stage.thread === null ? null : reach.open === "unavailable" ? (
          <span className="shrink-0 text-xs text-muted-foreground">
            {gt`Thread on ${{ environment: environmentLabel }}`}
          </span>
        ) : (
          <Button
            size="compact"
            variant={open ? "secondary" : "ghost-muted"}
            aria-pressed={open}
            onClick={onToggleThread}
          >
            {running
              ? gt`Watch live`
              : gt({ context: "button that opens an agent's thread" })`Transcript`}
            <ArrowUpRightIcon />
          </Button>
        )}
      </div>
      {answer === null ? null : (
        <p className="mt-2 text-xs">
          {answer.answeredBy === null
            ? gt`Answered: ${{ choice: answer.choice }}`
            : gt`Answered ${{ choice: answer.choice }} by ${{ by: answer.answeredBy }}`}
          {answer.reason === null ? null : (
            <span className="text-muted-foreground"> · {answer.reason}</span>
          )}
        </p>
      )}
      {stage.status === "failed" && stage.detail ? (
        <p className="mt-2 flex gap-1.5 text-xs text-destructive">
          <CircleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span className="break-words whitespace-pre-wrap">{stage.detail}</span>
        </p>
      ) : null}
      {summary.said === null ? null : (
        <div className="mt-2 border-t border-border/60 pt-2">
          <ChatMarkdown
            text={start !== null && !all ? start : summary.said}
            cwd={undefined}
            className="text-sm"
          />
          {start !== null ? (
            <button
              type="button"
              aria-expanded={all}
              className="mt-1 cursor-pointer text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
              onClick={() => setAll(!all)}
            >
              {all ? gt`Show less` : gt`Show more`}
            </button>
          ) : null}
        </div>
      )}
      {summary.facts.length === 0 ? null : (
        <dl className="mt-2 grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs">
          {summary.facts.map((fact) => (
            <div key={fact.label} className="contents">
              <dt className="truncate text-muted-foreground">{fact.label}</dt>
              <dd className="break-words whitespace-pre-wrap">{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
