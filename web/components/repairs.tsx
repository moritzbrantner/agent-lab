"use client";

import { ChartBars } from "@moritzbrantner/charts/plain";
import { Button } from "@moritzbrantner/ui/components/stable/button";
import {
  DescriptionList,
  DescriptionListDetail,
  DescriptionListItem,
  DescriptionListTerm,
} from "@moritzbrantner/ui/components/stable/description-list";
import { Dialog } from "@moritzbrantner/ui/components/stable/dialog";
import { PageContent, SectionGrid } from "@moritzbrantner/ui/shell";
import Link from "next/link";
import { type ReactNode, Suspense } from "react";

import { failureName } from "../lib/failures";
import { type Query, useQuery } from "../lib/query";
import type { Outcome, RepairTask, Repairs, Strategy, StrategyId } from "../lib/site";
import { count, day, gibibytes, modelName, plain, seconds, strategies, times } from "../lib/words";
import { Bug } from "./bug";
import { SelectField } from "./fields";
import { Heading, Panel } from "./panel";
import {
  Chart,
  Choice,
  type Column,
  External,
  StackedTable,
  Status,
  Title,
  fileLink,
  folderLink,
  machineName,
  numeric,
} from "./shared";

type Props = { repairs: Repairs };

export function RepairsPage(props: Props) {
  // The exported page is the fallback. Nothing keeps a choice there, so it gets no way to take one.
  return (
    <Suspense fallback={<View {...props} query={new URLSearchParams()} setQuery={undefined} />}>
      <Linked {...props} />
    </Suspense>
  );
}

function Linked(props: Props) {
  const [query, setQuery] = useQuery();
  return <View {...props} query={query} setQuery={(next) => setQuery(next, "push")} />;
}

const inputTokens = (row: Strategy) => row.totals.input_tokens;
const costs = [
  {
    id: "time",
    label: "Time",
    title: "Time for all bugs",
    of: (row: Strategy) => row.totals.wall_seconds,
    format: seconds,
    compared: (ratio: string) => `takes ${ratio} as long as`,
    note: "The real fix needs no model. Its time goes into running the tests.",
  },
  {
    id: "input",
    label: "Tokens read",
    title: "Tokens read for all bugs",
    of: inputTokens,
    compared: (ratio: string) => `reads ${ratio} as many tokens as`,
    note: "A token is a piece of a word. Every step reads the whole conversation again.",
  },
  {
    id: "output",
    label: "Tokens written",
    title: "Tokens written for all bugs",
    of: (row: Strategy) => row.totals.output_tokens,
    compared: (ratio: string) => `writes ${ratio} as many tokens as`,
    note: "A token is a piece of a word.",
  },
  {
    id: "calls",
    label: "Tool calls",
    title: "Tool calls for all bugs",
    of: (row: Strategy) => row.totals.tool_calls,
    compared: (ratio: string) => `makes ${ratio} as many tool calls as`,
    note: "A tool searches the source, reads it, edits it or runs the tests.",
  },
];
const models: StrategyId[] = ["local-model", "local-model-iterative"];
const passed = (row: Strategy) => row.development.passed + row.held_out.passed;
const solves = (task: RepairTask, id: StrategyId) => task.outcomes[id].status === "pass";
const solved = (task: RepairTask) => models.some((id) => solves(task, id));
const results: { id: string; label: string; has(task: RepairTask): boolean }[] = [
  { id: "solved", label: "Fixed by the model", has: solved },
  { id: "failed", label: "Not fixed", has: (task) => !solved(task) },
  {
    id: "changed",
    label: "Not fixed, but code changed",
    has: (task) => !solved(task) && models.some((id) => task.outcomes[id].changed),
  },
];

function View(
  props: Props & { query: URLSearchParams; setQuery: ((query: Query) => void) | undefined },
) {
  const { repairs, query, setQuery } = props;
  const { tasks, budget, machine } = repairs;
  const kinds = [...new Set(tasks.map((task) => task.category))].sort();

  const cost = costs.find(({ id }) => id === query.get("cost")) ?? costs[0]!;
  const kind = kinds.find((entry) => entry === query.get("kind")) ?? "";
  const result = results.find(({ id }) => id === query.get("result"));
  const chosen = tasks.find(({ id }) => id === query.get("task"));
  const state: Query = {
    cost: cost === costs[0] ? "" : cost.id,
    kind,
    result: result?.id,
    task: chosen?.id,
  };
  // Values the page does not know, as in a broken link, leave the address with the next change.
  const unknown = Object.keys(state).filter((key) => query.get(key) && !state[key]);
  const change =
    setQuery &&
    ((next: Query) =>
      setQuery({ ...Object.fromEntries(unknown.map((key) => [key, ""])), ...next }));

  const ordered = (Object.keys(strategies) as StrategyId[]).map((id) =>
    repairs.strategies.find((row) => row.id === id)!,
  );
  const attempt = ordered[0]!;
  const feedback = ordered[1]!;
  const bars = (value: (row: Strategy) => number) =>
    ordered.map((row) => ({ id: row.id, ...strategies[row.id], value: value(row) }));
  const shown = tasks.filter(
    (task) => (!kind || task.category === kind) && (!result || result.has(task)),
  );
  const failedRuns = tasks.flatMap((task) =>
    models.filter((id) => !solves(task, id)).map((id) => task.outcomes[id]),
  );
  const sameBugs = tasks.every((task) => solves(task, models[0]!) === solves(task, models[1]!));

  const modes: [StrategyId, string][] = [
    [
      "local-model",
      "The model gets the bug report and may search, read and edit the source and run the tests. The first request that a tool refuses ends the run.",
    ],
    [
      "local-model-iterative",
      `The same, but every refused request and failed check goes back to the model, for up to ${budget.max_steps} steps.`,
    ],
    [
      "reference-patch",
      "Python's own fix, applied with the same tools. It shows that every bug can be fixed here and that the tests notice it.",
    ],
  ];
  const facts: [string, ReactNode][] = [
    [
      "Model",
      `${modelName(repairs.model)} (${repairs.model}). It took up to ${gibibytes(repairs.model_vram_bytes)} of graphics memory and could see ${count(budget.context_size)} tokens at a time.`,
    ],
    ["Machine", `${machineName(machine).replace(/^an /, "")}.`],
    [
      "Runs",
      `One per bug and way of working, at temperature 0, where a repeat gives the same reply. With ${passed(attempt)} of ${tasks.length} fixed, read this as "rarely", not as an exact rate.`,
    ],
    ["Results added on", `${day(repairs.recorded)}.`],
    [
      "Keep in mind",
      "The model may have seen these fixes in training, since the history of Python is public.",
    ],
  ];

  return (
    <PageContent>
      <Heading
        title={`A local model fixes ${passed(attempt)} of ${tasks.length} real bugs`}
        description="Each task is a bug from the Python standard library. A fix counts when the tests of the real fix pass."
      />
      <Panel name="Result">
        <SectionGrid columns="two">
          <Chart title={`Bugs fixed, of ${tasks.length}`}>
            <ChartBars ariaLabel="Bugs fixed" bars={bars(passed)} maximum={tasks.length} />
          </Chart>
          <Chart title={cost.title}>
            <Choice
              label="Cost"
              value={cost.id}
              options={costs}
              onValue={change && ((id) => change({ cost: id === costs[0]!.id ? "" : id }))}
            />
            <ChartBars ariaLabel={cost.label} bars={bars(cost.of)} formatValue={cost.format} />
            <p className="max-w-prose">
              With feedback, the model {cost.compared(times(cost.of(feedback), cost.of(attempt)))}{" "}
              in one attempt, and fixes {sameBugs ? "the same" : "other"} {passed(feedback)} bugs.{" "}
              {cost.note}
            </p>
          </Chart>
        </SectionGrid>
        <Facts
          facts={modes.map(([id, text]) => [strategies[id].label, text] as [string, ReactNode])}
        />
      </Panel>
      <Panel
        name="Bugs"
        title={`The ${tasks.length} bugs`}
        description={`In ${failedRuns.filter((run) => !run.changed).length} of ${failedRuns.length} failed runs, the model did not change a single line. Open a bug to see how its runs went.`}
      >
        <div className="grid gap-4 sm:max-w-xl sm:grid-cols-2">
          <SelectField
            label="Kind"
            value={kind}
            onValue={change && ((next) => change({ kind: next }))}
            options={[["", "All kinds"], ...kinds.map((id) => [id, plain(id)] as const)]}
          />
          <SelectField
            label="Result"
            value={result?.id ?? ""}
            onValue={change && ((next) => change({ result: next }))}
            options={[["", "All results"], ...results.map(({ id, label }) => [id, label] as const)]}
          />
        </div>
        <p role="status" className="text-sm text-muted-foreground">
          {shown.length === tasks.length
            ? `All ${tasks.length} bugs`
            : `${shown.length} of ${tasks.length} bugs`}
        </p>
        <StackedTable
          ariaLabel="Bugs"
          columns={columns(state)}
          rows={shown}
          rowKey="id"
          emptyState={
            <div className="grid justify-items-center gap-3 py-4">
              <p>No bug of this kind has this result.</p>
              <Button
                className="min-h-10"
                variant="outline"
                disabled={!change}
                onClick={change && (() => change({ kind: "", result: "" }))}
              >
                Show all bugs
              </Button>
            </div>
          }
        />
      </Panel>
      <Panel name="Method" title="How it was measured">
        <Facts facts={facts} />
        <p className="flex flex-wrap gap-x-6">
          <External href={fileLink("docs/corpus.md")}>How the bugs were chosen and tested</External>
          <External href={folderLink(repairs.source)}>All results and runs</External>
        </p>
      </Panel>
      <Dialog
        open={chosen !== undefined}
        onOpenChange={change && ((open) => (open ? undefined : change({ task: "" })))}
      >
        {chosen ? <Bug task={chosen} /> : null}
      </Dialog>
    </PageContent>
  );
}

function Facts({ facts }: { facts: readonly (readonly [string, ReactNode])[] }) {
  return (
    <DescriptionList>
      {facts.map(([term, detail]) => (
        <DescriptionListItem key={term}>
          <DescriptionListTerm>{term}</DescriptionListTerm>
          <DescriptionListDetail className="max-w-prose">{detail}</DescriptionListDetail>
        </DescriptionListItem>
      ))}
    </DescriptionList>
  );
}

function Result({ outcome }: { outcome: Outcome }) {
  if (outcome.status === "pass") return <Status good>Fixed</Status>;
  return (
    <div className="grid justify-items-start gap-1">
      <Status good={false}>Not fixed</Status>
      <span className="text-xs text-muted-foreground">
        {outcome.signature ? failureName(outcome.signature) : "Failed"}
      </span>
    </div>
  );
}

function columns(state: Query): Column<RepairTask>[] {
  const href = (task: string) => {
    const entries = Object.entries({ ...state, task }).filter(([, value]) => value);
    return `/?${new URLSearchParams(entries as [string, string][])}`;
  };
  return [
    {
      id: "title",
      header: "Bug",
      accessor: "title",
      minWidth: "13rem",
      cell: ({ row }) => (
        <Link
          className="inline-block py-2.5 underline underline-offset-4"
          href={href(row.id)}
          scroll={false}
        >
          <Title>{row.title}</Title>
        </Link>
      ),
    },
    ...models.map((id): Column<RepairTask> => ({
      id,
      header: strategies[id].label,
      accessor: ({ outcomes }) => outcomes[id].status,
      minWidth: "11rem",
      short: true,
      cell: ({ row }) => <Result outcome={row.outcomes[id]} />,
    })),
    {
      id: "kind",
      header: "Kind",
      accessor: ({ category }) => plain(category),
      minWidth: "9rem",
      short: true,
    },
    numeric("lines", "Lines in the real fix", (row) => row.changed_lines, count),
  ];
}
