import {
  allWorkflowRunNodes,
  groupWorkflowRuns,
  listedWorkflowRuns,
  withWorkflowRun,
  workflowBoardAction,
  workflowResultLines,
  workflowRunChildren,
  workflowRunState,
  workflowSaidStart,
  type WorkflowRunNode,
} from "@t3tools/client-runtime/workflows";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, type WorkflowRun } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, ListIcon, Maximize2Icon, XIcon } from "lucide-react";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { secondTick } from "@t3tools/client-runtime/clock";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { WorkflowBoardActions } from "./WorkflowBoardActions";
import { WorkflowChip } from "./WorkflowRunFeed";
import { WORKFLOW_TONE_TEXT } from "./WorkflowRunProgress";
import { useRoleLabel, useStageThread, WorkflowTaskStages } from "./WorkflowTaskStages";
import { WorkflowTaskUsage, type TaskThread } from "./WorkflowTaskUsage";
import WorkflowThreadPane, { useOpenThreadPage } from "./WorkflowThreadPane";
import {
  buildTaskDetail,
  pickWorkRun,
  type TaskDetail,
  type TaskRole,
  type TaskRoute,
  type TaskStage,
  type TaskStageConfig,
  type TaskToolSet,
} from "./workflowTaskDetail.logic";

const TEXT_SHOWN = 700;

const never = () => () => {};
const noTick = () => 0;

// A stage still running is told to the second; an ended run is told to the minute.
function useTaskNowMs(live: boolean): number {
  const minute = Date.parse(`${useNowMinute()}:00.000Z`);
  const second = useSyncExternalStore(
    live ? secondTick.subscribe : never,
    live ? secondTick.getSnapshot : noTick,
    live ? secondTick.getSnapshot : noTick,
  );
  return live ? second : minute;
}

/**
 * One piece of work, read in full: what was asked, the plan it is held to, which agent is on it
 * and with what, what each agent said, what it has used, and the settings it ran under. Everything
 * comes from the run and its agent threads as the server holds them; what is not recorded says so.
 */
export function WorkflowTaskDetail({
  environmentId,
  runId,
  onBack,
  onOpenRun,
  onOpenInRuns,
}: {
  readonly environmentId: EnvironmentId;
  readonly runId: string;
  readonly onBack: () => void;
  readonly onOpenRun: (runId: string) => void;
  readonly onOpenInRuns: (runId: string) => void;
}) {
  const gt = useGT();
  const live = useEnvironmentQuery(serverEnvironment.workflowsLive({ environmentId, input: {} }));
  const root = useEnvironmentQuery(
    serverEnvironment.workflowRun({ environmentId, input: { runId } }),
  );
  const snapshot =
    live.data === null || root.data === null ? null : withWorkflowRun(live.data, root.data);
  const listed =
    snapshot === null
      ? null
      : allWorkflowRunNodes(
          groupWorkflowRuns(
            snapshot.workflows,
            listedWorkflowRuns(snapshot.runs, true).runs,
            snapshot.questions,
          ),
        ).find((candidate) => candidate.run.runId === runId);
  const node: WorkflowRunNode | null =
    listed ??
    (root.data === null
      ? null
      : { run: root.data.run, children: [], questions: root.data.questions ?? [] });
  const children = node === null ? [] : workflowRunChildren(node, root.data);
  const workId = root.data === null ? null : pickWorkRun(root.data, children);
  const workDetail = useEnvironmentQuery(
    workId === null || workId === runId
      ? null
      : serverEnvironment.workflowRun({ environmentId, input: { runId: workId } }),
  );
  const work = workId === runId ? root.data : workDetail.data;
  const [openThread, setOpenThread] = useState<TaskStage["thread"]>(null);
  const nowMs = useTaskNowMs(node !== null && node.run.endedAt === null);

  if (root.data === null || node === null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DetailBar title={null} onBack={onBack} />
        <p
          className={cn("p-6 text-sm", root.error === null && "text-muted-foreground")}
          role="status"
        >
          {root.error ?? gt`Loading the task…`}
        </p>
      </div>
    );
  }

  const detail = buildTaskDetail({ root: root.data, work });
  const requested = (role: TaskRole | null): TaskRoute | null => {
    const asked = detail.settings.roles.find((entry) => entry.role === role);
    return asked === undefined ? null : { instanceId: asked.instanceId, model: asked.model };
  };
  const toggleThread = (stage: TaskStage) =>
    setOpenThread(
      stage.thread === null || openThread?.threadId === stage.thread.threadId ? null : stage.thread,
    );
  const threads = taskThreads(environmentId, detail);
  const otherRuns = children.filter((child) => child.runId !== workId);
  const action = workflowBoardAction(node);

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <DetailBar title={node} onBack={onBack} onOpenInRuns={() => onOpenInRuns(runId)} />
        <div
          data-task-detail={runId}
          className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4 scrollbar-gutter-both"
        >
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
            <NowCard
              environmentId={environmentId}
              node={node}
              detail={detail}
              nowMs={nowMs}
              requested={requested}
              action={action}
              onOpenRun={() => onOpenInRuns(runId)}
              onToggleThread={toggleThread}
              openThreadId={openThread?.threadId ?? null}
            />
            <Section title={gt`Request`}>
              <Brief detail={detail} />
            </Section>
            <Section title={gt`Plan and acceptance criteria`}>
              <Plan detail={detail} />
            </Section>
            <Section title={gt`Stages`}>
              <WorkflowTaskStages
                environmentId={environmentId}
                stages={detail.stages}
                requested={requested}
                nowMs={nowMs}
                ended={root.data.run.endedAt !== null}
                openThreadId={openThread?.threadId ?? null}
                onToggleThread={toggleThread}
              />
            </Section>
            <Outcome run={root.data.run} />
            <Section title={gt`Usage and cost`}>
              <WorkflowTaskUsage threads={threads} ended={root.data.run.endedAt !== null} />
            </Section>
            <Section title={gt`Settings`}>
              <Settings detail={detail} threads={threads} />
            </Section>
            {otherRuns.length === 0 ? null : (
              <Section title={gt`Other runs of this task`}>
                <OtherRuns runs={otherRuns} nowMs={nowMs} onOpenRun={onOpenRun} />
              </Section>
            )}
          </div>
        </div>
      </div>
      {openThread === null ? null : (
        <TranscriptPane
          environmentId={environmentId}
          thread={openThread}
          onClose={() => setOpenThread(null)}
        />
      )}
    </div>
  );
}

function DetailBar({
  title,
  onBack,
  onOpenInRuns,
}: {
  readonly title: WorkflowRunNode | null;
  readonly onBack: () => void;
  readonly onOpenInRuns?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const state = title === null ? null : workflowRunState(title, m);
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-2 py-1.5">
      <Button size="compact" variant="ghost" onClick={onBack}>
        <ArrowLeftIcon aria-hidden />
        {gt`Board`}
      </Button>
      {title === null || state === null ? null : (
        <>
          <WorkflowChip name={title.run.workflow} />
          <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{title.run.title}</h2>
          <span className={cn("shrink-0 text-xs", WORKFLOW_TONE_TEXT[state.tone])}>
            {state.word}
          </span>
        </>
      )}
      {onOpenInRuns === undefined ? null : (
        <Button size="compact" variant="outline" onClick={onOpenInRuns}>
          <ListIcon aria-hidden />
          {gt`Open in All runs`}
        </Button>
      )}
    </div>
  );
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  );
}

function Markdown({ text }: { readonly text: string }) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const start = workflowSaidStart(text, TEXT_SHOWN);
  return (
    <div>
      <ChatMarkdown
        text={start !== null && !all ? start : text}
        cwd={undefined}
        className="text-sm"
      />
      {start === null ? null : (
        <button
          type="button"
          aria-expanded={all}
          className="mt-1 cursor-pointer text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
          onClick={() => setAll(!all)}
        >
          {all ? gt`Show less` : gt`Show more`}
        </button>
      )}
    </div>
  );
}

function Brief({ detail }: { readonly detail: TaskDetail }) {
  const gt = useGT();
  return (
    <div className="flex flex-col gap-1">
      <p className="rounded-md border bg-card p-3 text-sm break-words whitespace-pre-wrap">
        {detail.brief.text}
      </p>
      {detail.brief.source === "title" ? (
        <p className="text-xs text-muted-foreground">
          {gt`The original request is not recorded for this run, so this is its title.`}
        </p>
      ) : null}
    </div>
  );
}

function Plan({ detail }: { readonly detail: TaskDetail }) {
  const gt = useGT();
  const { plan } = detail;
  if (plan === null) {
    const planner = detail.stages.find((stage) => stage.role === "planner");
    return (
      <p className="text-xs text-muted-foreground">
        {planner === undefined
          ? gt`No plan has been recorded for this task.`
          : planner.status === "running"
            ? gt`The planner is still working.`
            : gt`The planner's reply is not in the plan format. Its output is under Stages.`}
      </p>
    );
  }
  const fields: ReadonlyArray<readonly [string, string]> = [
    [gt`Scope`, plan.scope],
    [gt`Acceptance criteria`, plan.criteria],
    [gt`End-to-end scenario`, plan.e2e],
    [gt`Code pointers`, plan.pointers],
  ];
  return (
    <div className="flex flex-col gap-3 rounded-md border bg-card p-3">
      {fields.map(([label, text]) => (
        <div key={label}>
          <h4 className="mb-1 text-xs font-medium text-muted-foreground">{label}</h4>
          {text.trim() === "" ? (
            <p className="text-xs text-muted-foreground">
              {plan.truncated ? gt`Cut off.` : gt`Not stated.`}
            </p>
          ) : (
            <Markdown text={text} />
          )}
        </div>
      ))}
      {plan.truncated ? (
        <p className="border-t pt-2 text-xs text-muted-foreground">
          {gt`The run keeps only the start of a step's result, so the end of this plan is cut off. The planner's transcript has all of it.`}
        </p>
      ) : null}
    </div>
  );
}

function NowCard({
  environmentId,
  node,
  detail,
  nowMs,
  requested,
  action,
  onOpenRun,
  onToggleThread,
  openThreadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly node: WorkflowRunNode;
  readonly detail: TaskDetail;
  readonly nowMs: number;
  readonly requested: (role: TaskRole | null) => TaskRoute | null;
  readonly action: ReturnType<typeof workflowBoardAction>;
  readonly onOpenRun: () => void;
  readonly onToggleThread: (stage: TaskStage) => void;
  readonly openThreadId: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const roleLabel = useRoleLabel();
  const { active } = detail;
  const state = workflowRunState(node, m);
  const agent = active?.thread == null ? null : active;
  return (
    <section
      aria-label={gt`Now`}
      className="flex flex-col gap-2 rounded-md border bg-card p-3 text-sm"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={cn("font-medium", WORKFLOW_TONE_TEXT[state.tone])}>{state.word}</span>
        {active === null ? null : (
          <span className="text-muted-foreground">
            {[active.name, roleLabel(active.role)].filter((part) => part !== null).join(" · ")}
          </span>
        )}
        <span className="ms-auto text-xs text-muted-foreground tabular-nums">
          {gt`started ${{ when: formatRelativeTimeLabel(node.run.startedAt, nowMs) }}`}
        </span>
      </div>
      {agent === null ? null : (
        <AgentNow
          environmentId={environmentId}
          stage={agent}
          requested={requested(agent.role)}
          open={agent.thread?.threadId === openThreadId}
          onToggle={() => onToggleThread(agent)}
        />
      )}
      {action === null ? null : (
        <div className="border-t pt-2">
          {action.kind === "answer" ? (
            <p className="mb-1.5 text-xs text-muted-foreground">{action.title}</p>
          ) : null}
          <WorkflowBoardActions environmentId={environmentId} action={action} onOpen={onOpenRun} />
        </div>
      )}
    </section>
  );
}

function AgentNow({
  environmentId,
  stage,
  requested,
  open,
  onToggle,
}: {
  readonly environmentId: EnvironmentId;
  readonly stage: TaskStage;
  readonly requested: TaskRoute | null;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const { ref, reach, environmentLabel } = useStageThread(environmentId, stage.thread);
  const shell = useQuietThreadShell(ref);
  const selection = shell?.modelSelection;
  const running = stage.status === "running";
  const model = selection?.model ?? requested?.model ?? null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span>
        {model === null
          ? gt`Model not recorded`
          : gt`Model ${{ model: formatModelSlugName(model) }}`}
        {selection === undefined ? null : ` · ${selection.instanceId}`}
      </span>
      {shell?.hasPendingUserInput === true ? (
        <span className="text-warning-foreground">{gt`asking you a question`}</span>
      ) : shell?.hasPendingApprovals === true ? (
        <span className="text-warning-foreground">{gt`waiting for your approval`}</span>
      ) : null}
      {reach.open === "unavailable" ? (
        <span>{gt`Its thread is on ${{ environment: environmentLabel }}, which this client cannot open.`}</span>
      ) : (
        <Button
          size="compact"
          variant={open ? "secondary" : running ? "default" : "outline"}
          aria-pressed={open}
          className="ms-auto"
          onClick={onToggle}
        >
          {running
            ? gt`Watch live`
            : gt({ context: "button that opens an agent's thread" })`Transcript`}
        </Button>
      )}
    </div>
  );
}

function Outcome({ run }: { readonly run: WorkflowRun }) {
  const gt = useGT();
  const { result } = run;
  const lines = workflowResultLines(result);
  const why = run.detail?.trim() ?? "";
  const endedBadly =
    run.status === "paused" ||
    run.status === "stopped" ||
    run.status === "cancelled" ||
    run.status === "skipped";
  if (lines.length === 0 && !(endedBadly && why !== "")) return null;
  return (
    <Section title={run.status === "completed" ? gt`Result` : gt`Outcome`}>
      <div className="flex flex-col gap-2 rounded-md border bg-card p-3">
        {endedBadly && why !== "" ? (
          <p className="text-sm break-words whitespace-pre-wrap">{why}</p>
        ) : null}
        {typeof result === "string" ? (
          <Markdown text={result} />
        ) : lines.length === 0 ? null : (
          <dl className="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs">
            {lines.map((line) => (
              <div key={`${line.label}:${line.value}`} className="contents">
                <dt className="truncate text-muted-foreground">{line.label}</dt>
                <dd className="break-words whitespace-pre-wrap">{line.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </Section>
  );
}

function taskThreads(
  environmentId: EnvironmentId,
  detail: TaskDetail,
): ReadonlyArray<TaskThread & { readonly stages: ReadonlyArray<TaskStage> }> {
  const byThread = new Map<string, TaskStage[]>();
  for (const stage of detail.stages) {
    if (stage.thread === null) continue;
    const key = `${stage.thread.environmentId ?? ""}\u0000${stage.thread.threadId}`;
    byThread.set(key, [...(byThread.get(key) ?? []), stage]);
  }
  return [...byThread.values()].flatMap((stages) => {
    const thread = stages[0]?.thread;
    if (thread === null || thread === undefined) return [];
    return [
      {
        ref: scopeThreadRef(
          thread.environmentId === null ? environmentId : EnvironmentId.make(thread.environmentId),
          ThreadId.make(thread.threadId),
        ),
        label: stages.map((stage) => stage.name).join(", "),
        stages,
      },
    ];
  });
}

function Settings({
  detail,
  threads,
}: {
  readonly detail: TaskDetail;
  readonly threads: ReturnType<typeof taskThreads>;
}) {
  const gt = useGT();
  const { settings } = detail;
  const rows: ReadonlyArray<readonly [string, string | null]> = [
    [
      gt({ context: "task setting: build or research" })`Mode`,
      detail.mode === null
        ? null
        : detail.mode === "research"
          ? gt`Research: plan only, no code changes`
          : gt`Build: plan, implement, verify, review`,
    ],
    [gt`Project`, settings.project],
    [
      gt`Base branch`,
      settings.base === null
        ? null
        : settings.remote === null
          ? settings.base
          : `${settings.remote}/${settings.base}`,
    ],
    [gt`Delivery`, settings.finish],
    [gt`Checks`, settings.verify === null ? null : settings.verify.join(" ")],
  ];
  const known = rows.filter((row): row is readonly [string, string] => row[1] !== null);
  return (
    <div className="flex flex-col gap-3">
      {known.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {gt`This server did not record the settings this task started with.`}
        </p>
      ) : (
        <dl className="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs">
          {known.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-mono break-words">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {settings.stageConfig?.profile == null ? null : (
        <p className="text-xs text-muted-foreground">
          {gt`Stage profile ${{ profile: settings.stageConfig.profile }}`}
        </p>
      )}
      {threads.length === 0 ? null : (
        <ul className="flex flex-col gap-2">
          {threads.map((thread) => (
            <li key={thread.label}>
              <AgentSettings
                thread={thread}
                requested={
                  detail.settings.roles.find((entry) => entry.role === thread.stages[0]?.role) ??
                  null
                }
                config={
                  settings.stageConfig?.stages.find(
                    (entry) => entry.role === thread.stages[0]?.role,
                  ) ?? null
                }
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AgentSettings({
  thread,
  requested,
  config,
}: {
  readonly thread: TaskThread & { readonly stages: ReadonlyArray<TaskStage> };
  readonly requested: TaskRoute | null;
  readonly config: TaskStageConfig | null;
}) {
  const gt = useGT();
  const roleLabel = useRoleLabel();
  const first = thread.stages[0];
  const shell = useQuietThreadShell(thread.ref);
  const recorded = config?.model ?? null;
  const facts: ReadonlyArray<
    readonly [string, string | null] | readonly [string, string | null, string | null]
  > = [
    [
      gt`Model`,
      shell !== null
        ? `${formatModelSlugName(shell.modelSelection.model)} · ${shell.modelSelection.instanceId}`
        : recorded !== null
          ? gt`${{ model: formatModelSlugName(recorded.model) }} (recorded; thread not loaded)`
          : requested === null
            ? null
            : gt`${{ model: formatModelSlugName(requested.model) }} (as asked; thread not loaded)`,
    ],
    [gt`Model source`, modelSourceText(config?.modelSource ?? null, gt)],
    [
      gt`Asked for`,
      requested === null || shell === null || requested.model === shell.modelSelection.model
        ? null
        : formatModelSlugName(requested.model),
    ],
    [
      gt({ context: "agent setting: plan or default interaction mode" })`Interaction`,
      shell?.interactionMode ?? null,
    ],
    [gt`Access`, shell?.runtimeMode ?? null],
    [gt`Worktree`, shell?.worktreePath ?? null],
    [
      gt`Instructions`,
      config?.instructions == null
        ? null
        : config.instructions.bytes === null
          ? config.instructions.source
          : gt`${{ source: config.instructions.source }}, ${{ bytes: config.instructions.bytes }} bytes`,
    ],
    [
      gt`MCP servers`,
      toolLimitText(config?.mcpServers ?? null, gt),
      config?.mcpServers?.note ?? null,
    ],
    [gt`Skills`, toolLimitText(config?.skills ?? null, gt), config?.skills?.note ?? null],
  ];
  const known = facts.filter(
    (row): row is readonly [string, string] | readonly [string, string, string | null] =>
      row[1] !== null,
  );
  return (
    <div className="rounded-md border bg-card p-2.5 text-xs">
      <p className="mb-1 font-medium">
        {[roleLabel(first?.role ?? null), thread.label].filter((part) => part !== null).join(" · ")}
      </p>
      {known.length === 0 ? (
        <p className="text-muted-foreground">{gt`Nothing recorded.`}</p>
      ) : (
        <dl className="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-4 gap-y-0.5">
          {known.map(([label, value, note]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-words">
                <span>{value}</span>
                {note == null ? null : <span className="block text-muted-foreground">{note}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function toolLimitText(tools: TaskToolSet | null, gt: ReturnType<typeof useGT>): string | null {
  if (tools === null) return null;
  if (tools.names === null) return gt`Inherited: as configured in settings`;
  const limit = tools.names.length === 0 ? gt`None` : gt`Only ${{ names: tools.names.join(", ") }}`;
  return tools.enforcement === "enforced" ? limit : gt`${{ limit }} (not enforced)`;
}

function modelSourceText(source: string | null, gt: ReturnType<typeof useGT>): string | null {
  if (source === null) return null;
  if (source === "task") return gt`Chosen for this task`;
  if (source === "default") return gt`Workflow default`;
  if (source === "project") return gt`Project default`;
  return source.startsWith("profile:")
    ? gt`Profile ${{ profile: source.slice("profile:".length) }}`
    : source;
}

function OtherRuns({
  runs,
  nowMs,
  onOpenRun,
}: {
  readonly runs: ReadonlyArray<WorkflowRun>;
  readonly nowMs: number;
  readonly onOpenRun: (runId: string) => void;
}) {
  const m = useMessages();
  return (
    <ul className="flex flex-col gap-1">
      {runs.map((run) => {
        const state = workflowRunState({ run, children: [], questions: [] }, m);
        return (
          <li key={run.runId}>
            <button
              type="button"
              className="flex w-full cursor-pointer items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-start text-xs hover:bg-accent/50"
              onClick={() => onOpenRun(run.runId)}
            >
              <span className="min-w-0 flex-1 truncate">{run.title}</span>
              <span className={cn("shrink-0", WORKFLOW_TONE_TEXT[state.tone])}>{state.word}</span>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {formatRelativeTimeLabel(run.startedAt, nowMs)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function TranscriptPane({
  environmentId,
  thread,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly thread: NonNullable<TaskStage["thread"]>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const openThreadPage = useOpenThreadPage();
  const threadEnvironmentId =
    thread.environmentId === null ? environmentId : EnvironmentId.make(thread.environmentId);
  const threadRef = scopeThreadRef(threadEnvironmentId, ThreadId.make(thread.threadId));
  const { reach, environmentLabel } = useStageThread(environmentId, thread);
  return (
    <aside
      aria-label={gt`Agent transcript`}
      className="absolute inset-0 z-20 flex min-h-0 flex-col border-l bg-background md:static md:inset-auto md:w-[48%] md:max-w-[720px] md:min-w-[360px]"
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b px-2">
        <Button size="compact" variant="ghost" onClick={onClose}>
          <XIcon aria-hidden />
          {gt`Close`}
        </Button>
        <span className="flex-1" />
        {reach.open === "linked" ? null : (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Open as a full thread`}
            onClick={() => openThreadPage(threadRef)}
          >
            <Maximize2Icon />
          </Button>
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {reach.open === "unavailable" ? (
          <p className="p-4 text-xs text-muted-foreground">
            {gt`This agent runs on ${{ environment: environmentLabel }}, which this client cannot open.`}
          </p>
        ) : (
          <WorkflowThreadPane
            key={thread.threadId}
            viaEnvironmentId={environmentId}
            threadRef={threadRef}
          />
        )}
      </div>
    </aside>
  );
}
