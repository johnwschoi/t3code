// What a workflow can ask of an agent's tools before it starts one, for inside a step.
import * as Effect from "effect/Effect";

import { checkOptions } from "./options.ts";
import { checkToolSelection } from "./stageTools.ts";
import { WorkflowAgents } from "./WorkflowAgents.ts";

export const agentTools = {
  /**
   * Whether `agent`'s `tools` would be accepted for this model in this project, and what would be
   * enforced. Fails with the reason `agent` would refuse with, so a bad selection is found before
   * any stage has run.
   */
  check: (input: Parameters<WorkflowAgents["Service"]["checkTools"]>[0]) => {
    checkOptions("agentTools.check", input, ["project", "model", "tools"]);
    checkToolSelection("agentTools.check", input.tools);
    return Effect.flatMap(WorkflowAgents, (agents) => agents.checkTools(input));
  },
};
