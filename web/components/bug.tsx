import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@moritzbrantner/ui/components/stable/dialog";
import type { ReactNode } from "react";

import { failureWords } from "../lib/failures";
import type { Outcome, RepairTask, StrategyId } from "../lib/site";
import { count, day, plain, seconds, strategies } from "../lib/words";
import { External, StackedTable, Status, Title, fileLink, folderLink, numeric } from "./shared";

const python = "https://github.com/python/cpython";
const order = Object.keys(strategies) as StrategyId[];

/** One bug: what the model was given, how each run went and which tests decide. */
export function Bug({ task }: { task: RepairTask }) {
  const files = task.files.map((file) => file.replace("src/", "")).join(", ");
  return (
    <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader className="pr-8 text-start">
        <DialogTitle className="leading-snug wrap-anywhere">
          <Title>{task.title}</Title>
        </DialogTitle>
        <DialogDescription>
          {plain(task.category)} in <code>{files}</code>, fixed in Python on {day(task.fixed_on)}.
        </DialogDescription>
      </DialogHeader>
      <Part title="What the model was given">
        <p>
          The report as it was filed, the source from before the fix, and tools to search it, read
          it, replace text in it and run its existing tests.{" "}
          {task.split === "held-out"
            ? "This bug was held out while the agent was developed."
            : "This bug was open while the agent was developed."}
        </p>
        <Links>
          <External href={`${python}/issues/${task.issue.replace("gh-", "")}`}>
            Report in Python's issues
          </External>
          <External href={fileLink(`benchmarks/repositories/corpus-v1/${task.id}/manifest.json`)}>
            The task as given
          </External>
        </Links>
      </Part>
      {(["local-model", "local-model-iterative"] as const).map((id) => (
        <Run key={id} label={strategies[id].label} task={task} outcome={task.outcomes[id]} />
      ))}
      <Part title={strategies["reference-patch"].label}>
        <p>
          <Status good={task.outcomes["reference-patch"].status === "pass"}>
            {task.outcomes["reference-patch"].status === "pass" ? "Fixed" : "Not fixed"}
          </Status>{" "}
          Python's own fix changes {count(task.changed_lines)}{" "}
          {task.changed_lines === 1 ? "line" : "lines"}.
        </p>
        <Links>
          <External href={`${python}/commit/${task.fix_commit}`}>Real fix</External>
        </Links>
      </Part>
      <Part title="Tests that must turn green">
        <ul className="max-h-48 list-disc overflow-y-auto ps-5 text-sm wrap-anywhere">
          {task.failing_tests.map((name) => (
            <li key={name}>
              <code>{name}</code>
            </li>
          ))}
        </ul>
        <p>
          {count(task.tests.pass_to_pass)} other tests pass before the fix and must still pass after
          it.
        </p>
      </Part>
      <Part title="Cost of each run">
        <StackedTable
          ariaLabel="Results of this bug"
          rowKey="id"
          rows={order.map((id) => ({ id, ...task.outcomes[id] }))}
          columns={[
            {
              id: "strategy",
              header: "Run",
              accessor: ({ id }) => strategies[id].label,
              minWidth: "8rem",
            },
            numeric<Outcome>("time", "Time", (row) => row.wall_seconds, seconds),
            numeric<Outcome>("input", "Tokens read", (row) => row.input_tokens, count),
            numeric<Outcome>("output", "Tokens written", (row) => row.generated_tokens, count),
            numeric<Outcome>("tools", "Tool calls", (row) => row.tool_calls, count),
          ]}
        />
      </Part>
    </DialogContent>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="grid min-w-0 gap-2">
      <h3 className="font-medium">{title}</h3>
      {children}
    </section>
  );
}

const Links = ({ children }: { children: ReactNode }) => (
  <p className="flex flex-wrap gap-x-6">{children}</p>
);

function Run(props: { label: string; task: RepairTask; outcome: Outcome }) {
  const { label, task, outcome } = props;
  const fixed = outcome.status === "pass";
  return (
    <Part title={label}>
      <p>
        <Status good={fixed}>{fixed ? "Fixed" : "Not fixed"}</Status> {reason(outcome)}
      </p>
      <p>{ending(task, outcome)}</p>
      {outcome.failed_tests.length ? (
        <ul className="list-disc ps-5 text-sm wrap-anywhere">
          {outcome.failed_tests.map((name) => (
            <li key={name}>
              <code>{name}</code> fails
              {task.failing_tests.includes(name) ? ", as before" : " and passed before the change"}
            </li>
          ))}
        </ul>
      ) : null}
      <Links>
        {outcome.changed ? (
          <External href={fileLink(`${outcome.run}/patch.diff`)}>What the model changed</External>
        ) : null}
        <External href={folderLink(outcome.run)}>Files of this run</External>
      </Links>
    </Part>
  );
}

const refused: Record<string, string> = {
  replace_text: "The model wanted to replace text that is not in the file exactly once.",
  read_source: "The model asked to read the source in a way the tool does not accept.",
  search_source: "The model searched the source in a way the tool does not accept.",
};

/** What stopped the run. */
function reason({ refused_tool, signature }: Outcome) {
  if (refused_tool) return `${refused[refused_tool]} The refusal ended the run.`;
  return signature ? failureWords[signature]!.happened : null;
}

/** What the run left behind, from the check that decided it. */
function ending({ tests }: RepairTask, outcome: Outcome) {
  if (!outcome.changed) return "The source was not changed, so the bug is still there.";
  if (outcome.problem) {
    return `The change does not run: ${outcome.problem.replace("src/", "")}.`;
  }
  return `After the change, ${outcome.fail_to_pass} of ${tests.fail_to_pass} tests for the bug pass, and ${outcome.pass_to_pass} of the ${tests.pass_to_pass} other tests.`;
}
