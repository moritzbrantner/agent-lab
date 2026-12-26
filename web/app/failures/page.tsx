import type { Metadata } from "next";

import { FailuresPage } from "../../components/failures";
import { site } from "../../lib/data";

export const metadata: Metadata = {
  title: "Failures",
  description: "The first step that went wrong in every failed run of a local coding agent.",
};

const { model, machine, tasks } = site.repairs;
const bugs = Object.fromEntries(tasks.map(({ id, title }) => [id, title]));
const runs = tasks.flatMap(({ outcomes }) => Object.values(outcomes));
const unmatched = {
  refused: runs.filter((run) => run.refused_tool === "replace_text").length,
  missed: runs.filter((run) => run.signature === "edit-target-not-found").length,
};

export default function Page() {
  return (
    <FailuresPage
      bugs={bugs}
      failures={site.failures}
      machine={machine}
      model={model}
      unmatched={unmatched}
    />
  );
}
