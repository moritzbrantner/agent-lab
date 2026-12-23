"use client";

import { ChartBars } from "@moritzbrantner/charts/plain";
import { Table, type TableColumnDef } from "@moritzbrantner/tables/table";
import { PageContent, SectionGrid } from "@moritzbrantner/ui/shell";
import Link from "next/link";
import { Suspense } from "react";

import {
  type Measure,
  ideas,
  measures,
  solved,
  total,
  variants,
  verdicts,
} from "../lib/experiments";
import { type Query, useQuery } from "../lib/query";
import type { Experiment, TaskResult, Variant } from "../lib/site";
import { count, taskName } from "../lib/words";
import { SelectField } from "./fields";
import { Heading, Panel } from "./panel";
import { Chart, Choice, Source, numeric } from "./shared";

type Props = { experiments: Experiment[] };

export function ExperimentsPage(props: Props) {
  return (
    <Suspense fallback={<View {...props} query={new URLSearchParams()} setQuery={() => {}} />}>
      <Linked {...props} />
    </Suspense>
  );
}

function Linked(props: Props) {
  const [query, setQuery] = useQuery();
  return <View {...props} query={query} setQuery={(next) => setQuery(next, "push")} />;
}

const title = ({ id }: Experiment) => ideas[id]!.title;

function View(props: Props & { query: URLSearchParams; setQuery(query: Query): void }) {
  const { experiments, query, setQuery } = props;
  const first = experiments[0]!;
  const experiment = experiments.find(({ id }) => id === query.get("experiment")) ?? first;
  const measure = measures.find(({ id }) => id === query.get("measure")) ?? measures[0]!;
  const show = (id: string, by: Measure) =>
    setQuery({
      experiment: id === first.id ? "" : id,
      measure: by === measures[0]!.id ? "" : by,
    });
  const most = Math.max(...experiment.variants.map((variant) => variant.tasks.length));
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
            onValue={(id) => show(id, measure.id)}
            options={experiments.map((entry) => [entry.id, title(entry)] as const)}
          />
        </div>
        <p className="max-w-prose">{ideas[experiment.id]!.tried}</p>
        <SectionGrid columns="two">
          <Chart title={`Tasks solved, of ${most}`}>
            <ChartBars ariaLabel="Tasks solved" bars={bars(solved)} maximum={most} />
          </Chart>
          <Chart title={most > 1 ? "Cost of one run of every task" : "Cost of one run"}>
            <Choice
              label="Cost"
              value={measure.id}
              options={measures}
              onValue={(id) => show(experiment.id, id)}
            />
            <ChartBars
              ariaLabel={measure.label}
              bars={bars((variant) => total(variant, measure.id))}
              formatValue={measure.format}
            />
          </Chart>
        </SectionGrid>
        <Table
          ariaLabel="Results by task"
          density="compact"
          columns={resultColumns}
          rows={experiment.variants.flatMap((variant) =>
            variant.tasks.map((task) => ({ ...task, variant })),
          )}
          rowKey={(row) => `${row.variant.id} ${row.task}`}
        />
        <Decision experiment={experiment} />
        <Source machine={experiment.machine} path={experiment.source}>
          Five runs per task at temperature 0 give the same reply, so they are one observation. Runs
          that end in an error have no result to compare.
        </Source>
      </Panel>
      <Panel name="All ideas" title="All ideas">
        <Table
          ariaLabel="All ideas"
          density="compact"
          columns={overview}
          rows={experiments.flatMap((entry) =>
            entry.variants
              // The replayed real fix is a control, not an idea.
              .filter(({ id, verdict }) => verdict && id !== "reference-patch")
              .map((variant) => ({ experiment: entry, variant })),
          )}
          rowKey={({ experiment: entry, variant }) => `${entry.id} ${variant.id}`}
        />
      </Panel>
    </PageContent>
  );
}

type Result = TaskResult & { variant: Variant };
const resultColumns: TableColumnDef<Result>[] = [
  {
    id: "variant",
    header: "Setup",
    accessor: ({ variant }) => variants[variant.id],
    minWidth: "10rem",
  },
  {
    id: "model",
    header: "Model",
    accessor: ({ variant }) => variant.model ?? "None",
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
const judged = (id: Measure, header: string): TableColumnDef<Row> => ({
  id,
  header,
  accessor: ({ variant }) => verdicts[variant.verdict![id]],
  minWidth: "8rem",
});
const overview: TableColumnDef<Row>[] = [
  {
    id: "idea",
    header: "Idea",
    accessor: ({ experiment }) => title(experiment),
    minWidth: "14rem",
    cell: ({ row: { experiment } }) => (
      <Link className="underline" href={`/experiments/?experiment=${experiment.id}`}>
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
  numeric("tasks", "Tasks", ({ variant }) => variant.tasks.length, count),
  numeric("before", "Solved before", ({ experiment }) => solved(experiment.variants[0]!), count),
  numeric("after", "Solved after", ({ variant }) => solved(variant), count),
  judged("wall_seconds", "Judged by time"),
  judged("generated_tokens", "Judged by tokens"),
  judged("peak_ram_bytes", "Judged by memory"),
];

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
