import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { workflowStartForm } from "./startForm.ts";

const form = (payload: Schema.Top, triggers: ReadonlyArray<unknown> = [], startFromBoard = true) =>
  workflowStartForm({
    payload: payload as Schema.Codec<unknown, unknown>,
    triggers: triggers as never,
    startFromBoard,
  });

describe("workflowStartForm", () => {
  it("asks for the simple inputs of a flat payload, required first as declared", () => {
    expect(
      form(
        Schema.Struct({
          task: Schema.String.annotate({ title: "Task", description: "What to change." }),
          mode: Schema.optional(Schema.Literals(["build", "research"])),
          draft: Schema.optional(Schema.Boolean),
          rounds: Schema.optional(Schema.Number),
        }).annotate({ title: "New task", description: "Describe it." }),
      ),
    ).toEqual({
      title: "New task",
      description: "Describe it.",
      fields: [
        {
          name: "task",
          label: "Task",
          description: "What to change.",
          kind: "text",
          required: true,
        },
        {
          name: "mode",
          label: "Mode",
          kind: "choice",
          required: false,
          options: ["build", "research"],
        },
        { name: "draft", label: "Draft", kind: "flag", required: false },
        { name: "rounds", label: "Rounds", kind: "number", required: false },
      ],
    });
  });

  it("leaves out an optional input a form cannot ask for", () => {
    expect(
      form(
        Schema.Struct({
          name: Schema.String,
          input: Schema.optional(Schema.Struct({ nested: Schema.String })),
        }),
      )?.fields.map((field) => field.name),
    ).toEqual(["name"]);
  });

  it("offers nothing when a required input cannot be asked for", () => {
    expect(form(Schema.Struct({ argv: Schema.Array(Schema.String) }))).toBeUndefined();
  });

  it("offers nothing when no input is left", () => {
    expect(form(Schema.Struct({}))).toBeUndefined();
    expect(
      form(Schema.Struct({ input: Schema.optional(Schema.Struct({ task: Schema.String })) })),
    ).toBeUndefined();
  });

  it("offers nothing for a workflow that starts by itself", () => {
    expect(form(Schema.Struct({ task: Schema.String }), [{ kind: "schedule" }])).toBeUndefined();
  });

  it("offers nothing for a workflow that has not opted in", () => {
    expect(form(Schema.Struct({ task: Schema.String }), [], false)).toBeUndefined();
  });
});
