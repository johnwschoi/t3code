import { assert, it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { WorkflowRunStartInput } from "./workflow.ts";

const decode = Schema.decodeUnknownEffect(WorkflowRunStartInput);
const start = (idempotencyKey: string) => ({ workflow: "swe-task", input: {}, idempotencyKey });

effectIt.effect("a start needs a non-blank idempotency key of bounded length", () =>
  Effect.gen(function* () {
    assert.strictEqual((yield* decode(start("a".repeat(128)))).idempotencyKey.length, 128);
    for (const key of ["", "   ", "a".repeat(129)]) {
      assert.isTrue((yield* Effect.flip(decode(start(key)))) !== undefined, JSON.stringify(key));
    }
  }),
);
