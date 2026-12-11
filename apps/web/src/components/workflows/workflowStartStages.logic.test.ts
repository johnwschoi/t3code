import type { WorkflowStartField } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  groupStartFields,
  isNoneList,
  stageSettingsCount,
  toggleListedName,
  toggleNoneList,
  toolCatalog,
} from "./workflowStartStages.logic";

const field = (
  name: string,
  kind: WorkflowStartField["kind"] = "text",
  required = false,
): WorkflowStartField => ({ name, label: name, kind, required });

describe("groupStartFields", () => {
  it("leaves a generic form alone", () => {
    const fields = [field("task", "text", true), field("mode", "choice"), field("count", "number")];
    expect(groupStartFields(fields)).toEqual({ plain: fields, stages: [] });
  });

  it("collects each role's optional settings in role order", () => {
    const fields = [
      field("task", "text", true),
      field("model", "choice"),
      field("reviewerInstructions"),
      field("builderModel", "choice"),
      field("builderMcpServers"),
      field("plannerSkills"),
    ];
    const { plain, stages } = groupStartFields(fields);
    expect(plain.map((entry) => entry.name)).toEqual(["task", "model"]);
    expect(stages.map((group) => group.role)).toEqual(["planner", "builder", "reviewer"]);
    expect(Object.keys(stages[1]?.fields ?? {})).toEqual(["model", "mcpServers"]);
  });

  it("keeps a look-alike with the wrong kind or a required one as a plain field", () => {
    const fields = [field("builderModel", "text"), field("plannerSkills", "text", true)];
    expect(groupStartFields(fields)).toEqual({ plain: fields, stages: [] });
  });
});

describe("tool lists", () => {
  it("toggles names, and none replaces them", () => {
    expect(toggleListedName("", "docs")).toBe("docs");
    expect(toggleListedName("docs", "git")).toBe("docs, git");
    expect(toggleListedName("docs, git", "docs")).toBe("git");
    expect(toggleListedName("none", "docs")).toBe("docs");
    expect(isNoneList(" None ")).toBe(true);
    expect(toggleNoneList("docs")).toBe("none");
    expect(toggleNoneList("none")).toBe("");
  });

  it("counts only the settings given", () => {
    const { stages } = groupStartFields([field("builderModel", "choice"), field("builderSkills")]);
    expect(stageSettingsCount(stages[0]!, { builderSkills: " a " })).toBe(1);
    expect(stageSettingsCount(stages[0]!, { builderSkills: "  " })).toBe(0);
  });
});

describe("toolCatalog", () => {
  it("offers enabled, de-duplicated, sorted names", () => {
    expect(
      toolCatalog({ b: { enabled: true }, a: { enabled: true }, off: { enabled: false } }, [
        {
          skills: [
            { name: "z", enabled: true },
            { name: "x", enabled: false },
          ],
        },
        {
          skills: [
            { name: "z", enabled: true },
            { name: "y", enabled: true },
          ],
        },
      ]),
    ).toEqual({ mcpServers: ["a", "b"], skills: ["y", "z"] });
    expect(toolCatalog(undefined, null)).toEqual({ mcpServers: [], skills: [] });
  });
});
