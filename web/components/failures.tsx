"use client";

import { ChartBars } from "@moritzbrantner/charts/plain";
import { PageContent, SectionGrid } from "@moritzbrantner/ui/shell";
import Link from "next/link";
import { Suspense } from "react";

import { failureName, failureWords } from "../lib/failures";
import { useQuery } from "../lib/query";
import type { FailureReport, Failures, Machine, Signature, StrategyId } from "../lib/site";
import { count, modelName, strategies, taskName } from "../lib/words";
import { Heading, Panel } from "./panel";
import { Chart, Choice, type Column, Source, StackedTable, Title, numeric } from "./shared";

type Props = {
  failures: Failures;
  machine: Machine;
  model: string;
  /** Titles of the real bugs by their id. */
  bugs: Record<string, string>;
  /** Failed runs on real bugs in which no edit went through because its text did not match. */
  unmatched: Record<"refused" | "missed", number>;
};
type On = "repairs" | "tasks";

export function FailuresPage(props: Props) {
  // The exported page is the fallback. Nothing keeps a choice there, so it gets no way to take one.
  return (
    <Suspense fallback={<View {...props} on="repairs" show={undefined} />}>
      <Linked {...props} />
    </Suspense>
  );
}

function Linked(props: Props) {
  const [query, setQuery] = useQuery();
  const on = query.get("on") === "tasks" ? "tasks" : "repairs";
  const show = (next: On) => setQuery({ on: next === "tasks" ? next : "" }, "push");
  return <View {...props} on={on} show={show} />;
}

function View(props: Props & { on: On; show: ((on: On) => void) | undefined }) {
  const { failures, on, show, bugs, unmatched } = props;
  const report = failures[on];
  const rows = [...report.signatures].sort((left, right) => right.samples - left.samples);
  return (
    <PageContent>
      <Heading
        title="Where the agent fails"
        description="Every failed run is sorted by the first step that visibly went wrong. That says where to help the model, not that it cannot do the task."
      >
        <Choice
          label="Tasks"
          value={on}
          options={[
            { id: "repairs", label: "Real bugs" },
            { id: "tasks", label: "Small tasks" },
          ]}
          onValue={show}
        />
      </Heading>
      {on === "repairs" ? (
        <Strategies failed={report.failed} rows={rows} unmatched={unmatched} />
      ) : null}
      <Panel
        name="Failures"
        title={
          on === "repairs"
            ? "What went wrong"
            : `${report.signatures.length} small tasks fail, each in its own way`
        }
      >
        <StackedTable
          ariaLabel="Failures"
          columns={columns(on, bugs)}
          rows={rows}
          rowKey="id"
          emptyState="No run failed."
        />
        <Source machine={props.machine} path={report.source}>
          {modelName(props.model)}. {count(report.failed)} failed runs, {count(report.unclassified)}{" "}
          without a known cause.
          {on === "tasks" ? " Each task ran five times and always failed the same way." : null}
        </Source>
      </Panel>
    </PageContent>
  );
}

/** The two strategies fail differently, so each has its own chart on the same scale. */
function Strategies(props: {
  failed: number;
  rows: FailureReport["signatures"];
  unmatched: Record<"refused" | "missed", number>;
}) {
  const { failed, rows, unmatched } = props;
  const ids: StrategyId[] = ["local-model", "local-model-iterative"];
  const maximum = Math.max(...rows.map((entry) => entry.samples));
  return (
    <Panel
      name="Strategies"
      title={`In ${unmatched.refused + unmatched.missed} of ${failed} failed runs, no edit matched the file`}
      description={`To change a file, the model has to quote the old text exactly. It mostly quotes text that is not there. In one attempt, that is the refused request in ${unmatched.refused} runs. With feedback, the model is told and still misses in ${unmatched.missed}.`}
    >
      <SectionGrid columns="two">
        {ids.map((id) => (
          <Chart key={id} title={`${strategies[id].label}, failed runs`}>
            <ChartBars
              ariaLabel={`Failed bugs, ${strategies[id].label}`}
              maximum={maximum}
              bars={rows.map((entry) => ({
                id: entry.id,
                label: failureName(entry.id),
                value: entry.by_strategy[id] ?? 0,
                color: strategies[id].color,
              }))}
            />
          </Chart>
        ))}
      </SectionGrid>
    </Panel>
  );
}

function columns(on: On, bugs: Record<string, string>): Column<Signature>[] {
  return [
    {
      id: "name",
      header: "Failure",
      accessor: ({ id }) => failureName(id),
      minWidth: "11rem",
    },
    ...(on === "tasks"
      ? [
          {
            id: "task",
            header: "Task",
            accessor: ({ tasks }: Signature) => tasks.map(taskName).join(", "),
            minWidth: "9rem",
            short: true,
          },
        ]
      : [numeric<Signature>("runs", "Runs", (row) => row.samples, count)]),
    {
      id: "what",
      header: "What happened",
      accessor: ({ id }) => failureWords[id]!.happened,
      minWidth: "16rem",
    },
    {
      id: "response",
      header: "What the agent does then",
      accessor: ({ id }) => failureWords[id]!.response,
      minWidth: "13rem",
    },
    ...(on === "repairs"
      ? [
          {
            id: "example",
            header: "Example",
            accessor: ({ tasks }: Signature) => tasks[0],
            minWidth: "13rem",
            cell: ({ row: { tasks } }: { row: Signature }) => (
              <Link
                className="inline-block py-2.5 underline underline-offset-4"
                href={`/?task=${tasks[0]}`}
              >
                <Title>{bugs[tasks[0]!]!}</Title>
              </Link>
            ),
          },
        ]
      : []),
  ];
}
