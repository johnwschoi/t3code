import type { WorkflowStartField, WorkflowStartForm } from "@t3tools/contracts";
import type * as Schema from "effect/Schema";

import { jsonSchemaOf, type WorkflowDefinition } from "./workflow.ts";

type JsonObject = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const textOf = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);

/** An optional input is `T | null` in JSON Schema: the null is the form leaving it empty. */
const withoutNull = (schema: JsonObject): JsonObject | undefined => {
  if (!Array.isArray(schema.anyOf)) return schema;
  const rest = schema.anyOf.filter((member) => !(isObject(member) && member.type === "null"));
  const [only] = rest;
  return rest.length === 1 && isObject(only) ? { ...schema, ...only, anyOf: undefined } : undefined;
};

const labelOf = (name: string) => {
  const spaced = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

const fieldOf = (
  name: string,
  property: JsonObject,
  required: boolean,
): WorkflowStartField | undefined => {
  const schema = withoutNull(property);
  if (schema === undefined) return undefined;
  const base = {
    name,
    label: textOf(schema.title) ?? labelOf(name),
    ...(textOf(schema.description) === undefined
      ? {}
      : { description: textOf(schema.description) }),
    required,
  };
  if (schema.type === "boolean") return { ...base, kind: "flag" };
  if (schema.type === "number" || schema.type === "integer") return { ...base, kind: "number" };
  if (schema.type !== "string") return undefined;
  const options = schema.enum;
  if (options === undefined) return { ...base, kind: "text" };
  return Array.isArray(options) && options.every((option) => typeof option === "string")
    ? { ...base, kind: "choice", options: options as ReadonlyArray<string> }
    : undefined;
};

/**
 * What a person fills in to start a run by hand, read from its payload: one input for each simple
 * entry of a flat object. An optional entry the form cannot ask for is left to the workflow's own
 * default; a required one means there is no form. Undefined too for a workflow that starts by
 * itself, which a person does not start, and for one that has not opted in with `startFromBoard`.
 */
export const workflowStartForm = (
  definition: Pick<WorkflowDefinition, "payload" | "triggers" | "startFromBoard">,
): WorkflowStartForm | undefined => {
  if (!definition.startFromBoard || definition.triggers.length > 0) return undefined;
  const root = jsonSchemaOf(definition.payload as Schema.Top);
  if (root.type !== "object" || !isObject(root.properties)) return undefined;
  const required = new Set(Array.isArray(root.required) ? root.required : []);
  const fields: WorkflowStartField[] = [];
  for (const [name, property] of Object.entries(root.properties)) {
    const field = isObject(property) ? fieldOf(name, property, required.has(name)) : undefined;
    if (field !== undefined) fields.push(field);
    else if (required.has(name)) return undefined;
  }
  if (fields.length === 0) return undefined;
  return {
    ...(textOf(root.title) === undefined ? {} : { title: textOf(root.title) }),
    ...(textOf(root.description) === undefined ? {} : { description: textOf(root.description) }),
    fields,
  };
};
