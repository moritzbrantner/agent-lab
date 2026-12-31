"use client";

import { ChartBars } from "@moritzbrantner/charts/plain";
import { PageContent, SectionGrid } from "@moritzbrantner/ui/shell";
import Link from "next/link";
import { Suspense } from "react";

import {
  type Measure,
  ideas,
  measures,
  outcome,
  solved,
  total,
  variants,
  verdicts,
} from "../lib/experiments";
import { type Query, useQuery } from "../lib/query";
import type { Experiment, TaskResult, Variant } from "../lib/site";
import { count, modelName, taskName } from "../lib/words";
import { SelectField } from "./fields";
import { Heading, Panel } from "./panel";
import { Chart, Choice, type Column, Source, StackedTable, numeric } from "./shared";

type Props = { experiments: Experiment[] };

export function ExperimentsPage(props: Props) {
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

const title = ({ id }: Experiment) => ideas[id]!.title;
/** The setups an idea adds. The replayed real fix is a control, not an idea. */
const tried = (experiment: Experiment) =>
  experiment.variants.filter(({ id, verdict }) => verdict && id !== "reference-patch");

function View(
  props: Props & { query: URLSearchParams; setQuery: ((query: Query) => void) | undefined },
) {
  const { experiments, query, setQuery } = props;
  const first = experiments[0]!;
  const experiment = experiments.find(({ id }) => id === query.get("experiment")) ?? first;
  const measure = measures.find(({ id }) => id === query.get("measure")) ?? measures[0]!;
  const show =
    setQuery &&
    ((id: string, by: Measure) =>
      setQuery({
        experiment: id === first.id ? "" : id,
        measure: by === measures[0]!.id ? "" : by,
      }));
  const more = experiments.filter((entry) =>
    tried(entry).some((variant) => solved(variant) > solved(entry.variants[0]!)),
  ).length;
  const cheaper = experiments.filter((entry) =>
    tried(entry).some(
      (variant) =>
        solved(variant) === solved(entry.variants[0]!) &&
        Object.values(variant.verdict!).every((verdict) => verdict === "candidate_dominates"),
    ),
  ).length;
  const most = Math.max(...experiment.variants.map((variant) => variant.tasks.length));
  const used = new Set(experiment.variants.map((variant) => variant.model));
  // Named once below the table when every setup uses it.
  const model = used.size === 1 ? experiment.variants[0]!.model : null;
  const bars = (value: (variant: Variant) => number) =>
    experiment.variants.map((variant) => ({
      id: variant.id,
      label: variants[variant.id]!,
      value: value(variant),
    }));

  return (
    <PageContent>
      <Heading
        title="What makes a local agent better"
        description="Ten ideas, each measured against the setup without it. Ideas that made things worse are listed too."
      />
      <Panel name="Experiment">
        <div className="grid gap-4 sm:max-w-sm">
          <SelectField
            label="Idea"
            value={experiment.id}
            onValue={show && ((id) => show(id, measure.id))}
            options={experiments.map((entry) => [entry.id, title(entry)] as const)}
          />
        </div>
        <p className="max-w-prose">{ideas[experiment.id]!.tried}</p>
        <Outcome experiment={experiment} />
        <SectionGrid columns="two">
          <Chart title={`Tasks solved, of ${most}`}>
            <ChartBars ariaLabel="Tasks solved" bars={bars(solved)} maximum={most} />
          </Chart>
          <Chart title={most > 1 ? "Cost of one run of every task" : "Cost of one run"}>
            <Choice
              label="Cost"
              value={measure.id}
              options={measures}
              onValue={show && ((id: Measure) => show(experiment.id, id))}
            />
            <ChartBars
              ariaLabel={measure.label}
              bars={bars((variant) => total(variant, measure.id))}
              formatValue={measure.format}
            />
          </Chart>
        </SectionGrid>
        <StackedTable
          ariaLabel="Results by task"
          columns={model ? resultColumns.filter(({ id }) => id !== "model") : resultColumns}
          rows={experiment.variants.flatMap((variant) =>
            variant.tasks.map((task) => ({ ...task, variant })),
          )}
          rowKey={(row) => `${row.variant.id} ${row.task}`}
        />
        <Source
          machine={experiment.machine}
          path={experiment.source}
          recorded={experiment.recorded}
        >
          {model ? `${modelName(model)}. ` : null}Five runs per task at temperature 0 give the same
          reply, so they are one observation. Runs that end in an error have no result to compare.
        </Source>
      </Panel>
      <Panel
        name="All ideas"
        title={`${more} of ${experiments.length} ideas solve more tasks, ${cheaper} solve the same for less`}
        description="Better means at least as much solved at no more cost, worse means the opposite. A trade-off costs less but solves less. An error in the runs makes them not comparable."
      >
        <StackedTable
          ariaLabel="All ideas"
          columns={overview}
          rows={experiments.flatMap((entry) =>
            tried(entry).map((variant) => ({ experiment: entry, variant })),
          )}
          rowKey={({ experiment: entry, variant }) => `${entry.id} ${variant.id}`}
        />
      </Panel>
    </PageContent>
  );
}

type Result = TaskResult & { variant: Variant };
const resultColumns: Column<Result>[] = [
  {
    id: "variant",
    header: "Setup",
    accessor: ({ variant }) => variants[variant.id],
    minWidth: "10rem",
  },
  {
    id: "model",
    header: "Model",
    accessor: ({ variant }) => (variant.model ? modelName(variant.model) : "None"),
    minWidth: "12rem",
  },
  { id: "task", header: "Task", accessor: ({ task }) => taskName(task), minWidth: "9rem" },
  {
    id: "passed",
    header: "Runs solved",
    align: "end",
    accessor: (row) => `${row.passed} of ${row.samples}`,
  },
  numeric("errors", "Errors", (row) => row.errors, count),
  ...measures.map(({ id, label, format }) => numeric<Result>(id, label, (row) => row[id], format)),
  numeric("read", "Tokens read", (row) => row.input_tokens, count),
];

type Row = { experiment: Experiment; variant: Variant };
const judged = (id: Measure, header: string): Column<Row> => ({
  id,
  header,
  accessor: ({ variant }) => verdicts[variant.verdict![id]],
  minWidth: "8rem",
  short: true,
});
const of = (id: string, header: string, variant: (row: Row) => Variant): Column<Row> => ({
  id,
  header,
  align: "end",
  accessor: (row) => `${solved(variant(row))} of ${variant(row).tasks.length}`,
});
const overview: Column<Row>[] = [
  {
    id: "idea",
    header: "Idea",
    accessor: ({ experiment }) => title(experiment),
    minWidth: "14rem",
    cell: ({ row: { experiment } }) => (
      <Link
        className="inline-block py-2.5 underline underline-offset-4"
        href={`/experiments/?experiment=${experiment.id}`}
      >
        {title(experiment)}
      </Link>
    ),
  },
  {
    id: "variant",
    header: "Setup",
    accessor: ({ variant }) => variants[variant.id],
    minWidth: "11rem",
  },

  of("before", "Solved before", ({ experiment }) => experiment.variants[0]!),
  of("after", "Solved after", ({ variant }) => variant),
  judged("wall_seconds", "Judged by time"),
  judged("generated_tokens", "Judged by tokens"),
  judged("peak_ram_bytes", "Judged by memory"),
];

/** The result in words, and how far it can be trusted. */
function Outcome({ experiment }: { experiment: Experiment }) {
  const [reference, ...others] = experiment.variants;
  const tasks = reference!.tasks.length;
  return (
    <div className="grid gap-2">
      <ul className="grid max-w-prose gap-2">
        {others.map((variant) => (
          <li key={variant.id}>
            <strong className="font-medium">{variants[variant.id]}</strong>{" "}
            {outcome(reference!, variant)}
          </li>
        ))}
      </ul>
      <Decision experiment={experiment} />
      <p className="max-w-prose text-muted-foreground">
        {tasks > 1
          ? `Measured on ${tasks} tasks, which is too few for a rate.`
          : "Measured on one task, so it shows what can happen, not how often."}
      </p>
    </div>
  );
}

function Decision({ experiment: { decision } }: { experiment: Experiment }) {
  if (!decision) return null;
  return (
    <p className="max-w-prose">
      The lab {decision.status === "reject" ? "rejected" : "accepted"} this change
      {decision.unknown_correctness
        ? ", because some runs ended in an error and a loss could not be ruled out."
        : "."}
    </p>
  );
}
