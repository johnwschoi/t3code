import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { WorkflowBoardAction } from "@t3tools/client-runtime/workflows";
import type { EnvironmentId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";

/**
 * What a card's person can do without leaving the board, with the run's own semantics: a question
 * is answered by one of its choices, a paused run is resumed. A choice that needs a reason opens
 * the run, where the reason is written.
 */
export function WorkflowBoardActions({
  environmentId,
  action,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly action: WorkflowBoardAction;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const canAnswer = useAtomValue(
    serverEnvironment.answerWorkflowQuestion.permissionAtom(environmentId),
  );
  const canResume = useAtomValue(serverEnvironment.resumeWorkflowRun.permissionAtom(environmentId));
  const answer = useAtomCommand(serverEnvironment.answerWorkflowQuestion, {
    label: "workflow answer",
    reportFailure: false,
  });
  const resume = useAtomCommand(serverEnvironment.resumeWorkflowRun, {
    label: "workflow resume",
    reportFailure: false,
  });
  // Held from the click until the card's action changes, so an accepted answer cannot be sent
  // again while the board still shows the old question; a failed one is released to retry.
  const actionKey =
    action.kind === "resume"
      ? `resume:${action.runId}:${action.pause}`
      : `answer:${action.runId}:${action.name}`;
  const held = useRef<string | null>(null);
  const [heldKey, setHeldKey] = useState<string | null>(null);
  const busy = heldKey === actionKey;
  const allowed = action.kind === "answer" ? canAnswer : canResume;

  const act = async (title: string, run: () => ReturnType<typeof resume>) => {
    if (held.current === actionKey) return;
    held.current = actionKey;
    setHeldKey(actionKey);
    const result = await run();
    if (result._tag === "Success") return;
    held.current = null;
    setHeldKey(null);
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title,
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
        }),
      );
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      {action.kind === "resume" && action.reason !== null ? (
        <p className="line-clamp-3 break-words text-xs text-destructive-foreground">
          {action.reason}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        {action.kind === "resume" ? (
          <Button
            size="xs"
            disabled={busy || !allowed}
            title={
              allowed
                ? gt`Run the step that failed again`
                : gt`Your connection cannot operate workflows`
            }
            onClick={() =>
              void act(gt`Could not resume the run`, () =>
                resume({ environmentId, input: { runId: action.runId } }),
              )
            }
          >
            {gt({ context: "workflow run: run its failed step again" })`Resume`}
          </Button>
        ) : (
          action.choices.map((choice, index) =>
            choice.requireReason ? (
              <Button
                key={choice.value}
                size="xs"
                variant="outline"
                title={gt`Needs a reason: opens the run`}
                onClick={onOpen}
              >
                {choice.value}…
              </Button>
            ) : (
              <Button
                key={choice.value}
                size="xs"
                variant={index === 0 ? "default" : "outline"}
                disabled={busy || !allowed}
                title={
                  allowed
                    ? (choice.description ?? action.title)
                    : gt`Your connection cannot operate workflows`
                }
                onClick={() =>
                  void act(gt`Could not send the answer`, () =>
                    answer({
                      environmentId,
                      input: { runId: action.runId, name: action.name, choice: choice.value },
                    }),
                  )
                }
              >
                {choice.value}
              </Button>
            ),
          )
        )}
      </div>
    </div>
  );
}
