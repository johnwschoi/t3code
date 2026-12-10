import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { workflowStartInput } from "@t3tools/client-runtime/workflows";
import type { EnvironmentId, WorkflowStartField, WorkflowSummary } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useId, useRef, useState } from "react";

import { randomUUID } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";

type Values = Readonly<Record<string, string | boolean>>;

/** What starts a run by hand, named for the button: its form's title, else the workflow's name. */
export const workflowStartTitle = (workflow: WorkflowSummary) =>
  workflow.start?.title ?? workflow.name;

/**
 * A workflow's start form: the first thing it needs as a text box, what else it needs beside it,
 * and everything it can do without under Options, so the usual run is a description and Start.
 */
export function WorkflowStartDialog({
  environmentId,
  workflow,
  onClose,
  onStarted,
}: {
  readonly environmentId: EnvironmentId;
  readonly workflow: WorkflowSummary;
  readonly onClose: () => void;
  readonly onStarted: (runId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const form = workflow.start;
  const start = useAtomCommand(serverEnvironment.startWorkflowRun, {
    label: "workflow start",
    reportFailure: false,
  });
  const [values, setValues] = useState<Values>({});
  const [showOptions, setShowOptions] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // A retry of the same form is the same run; editing it makes another.
  const attempt = useRef<{ readonly input: string; readonly key: string } | null>(null);
  if (form === undefined) return null;

  const required = form.fields.filter((field) => field.required);
  const optional = form.fields.filter((field) => !field.required);
  const lead = required.find((field) => field.kind === "text");
  const set = (name: string, value: string | boolean) => {
    setValues({ ...values, [name]: value });
    setProblem(null);
  };

  const submit = async () => {
    if (busy) return;
    const made = workflowStartInput(form, values);
    if (!made.ok) {
      const names = [...made.missing, ...made.invalid].map(
        (name) => form.fields.find((field) => field.name === name)?.label ?? name,
      );
      setProblem(
        made.missing.length > 0
          ? gt`Fill in ${{ names: names.join(", ") }}.`
          : gt`${{ names: names.join(", ") }} must be a number.`,
      );
      return;
    }
    const input = JSON.stringify(made.input);
    if (attempt.current?.input !== input) {
      attempt.current = { input, key: randomUUID() };
    }
    setBusy(true);
    const result = await start({
      environmentId,
      input: { workflow: workflow.name, input: made.input, idempotencyKey: attempt.current.key },
    });
    setBusy(false);
    if (result._tag === "Success") {
      onStarted(result.value.runId);
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      setProblem(
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Could not start the run.`,
      );
    }
  };

  const renderField = (field: WorkflowStartField) => {
    const fieldId = `${id}-${field.name}`;
    const value = values[field.name];
    const hint =
      field.description === undefined ? null : (
        <p className="text-xs text-muted-foreground">{field.description}</p>
      );
    if (field.kind === "flag") {
      return (
        <div key={field.name} className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <Checkbox
              id={fieldId}
              checked={value === true}
              onCheckedChange={(checked) => set(field.name, checked === true)}
            />
            <Label htmlFor={fieldId}>{field.label}</Label>
          </div>
          {hint}
        </div>
      );
    }
    return (
      <div key={field.name} className="flex flex-col gap-1.5">
        <Label htmlFor={fieldId}>{field.label}</Label>
        {field.kind === "choice" ? (
          <Select
            value={typeof value === "string" ? value : ""}
            onValueChange={(next) => set(field.name, next ?? "")}
          >
            <SelectTrigger id={fieldId}>
              <SelectValue>
                {typeof value === "string" && value !== "" ? value : gt`Default`}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {field.required ? null : <SelectItem value="">{gt`Default`}</SelectItem>}
              {(field.options ?? []).map((option) => (
                <SelectItem key={option} value={option}>
                  {option}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : field === lead ? (
          <Textarea
            id={fieldId}
            autoFocus
            rows={4}
            value={typeof value === "string" ? value : ""}
            aria-required
            onChange={(event) => set(field.name, event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void submit();
            }}
          />
        ) : (
          <Input
            id={fieldId}
            inputMode={field.kind === "number" ? "decimal" : undefined}
            value={typeof value === "string" ? value : ""}
            aria-required={field.required}
            onChange={(event) => set(field.name, event.currentTarget.value)}
          />
        )}
        {hint}
      </div>
    );
  };

  return (
    <Dialog open onOpenChange={(open) => (open || busy ? undefined : onClose())}>
      <DialogPopup className="sm:max-w-lg">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{workflowStartTitle(workflow)}</DialogTitle>
            {form.description === undefined ? null : (
              <p className="text-sm text-muted-foreground">{form.description}</p>
            )}
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              {required.map(renderField)}
              {optional.length === 0 ? null : (
                <>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="self-start"
                    aria-expanded={showOptions}
                    onClick={() => setShowOptions(!showOptions)}
                  >
                    {showOptions ? gt`Hide options` : gt`Options`}
                  </Button>
                  {showOptions ? optional.map(renderField) : null}
                </>
              )}
              {problem === null ? null : (
                <p role="alert" className="text-sm text-destructive-foreground">
                  {problem}
                </p>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              {gt`Cancel`}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? gt`Starting…` : gt`Start`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
