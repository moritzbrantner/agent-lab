"use client";

import { ChartBars } from "@moritzbrantner/charts/plain";
import { Table, type TableColumnDef } from "@moritzbrantner/tables/table";
import { PageContent, SectionGrid } from "@moritzbrantner/ui/shell";
import { Suspense } from "react";

import { useQuery } from "../lib/query";
import type { FailureReport, Failures, Machine, Signature, StrategyId } from "../lib/site";
import { count, plain, strategies, taskName } from "../lib/words";
import { Heading, Panel } from "./panel";
import { Chart, Choice, Source, numeric } from "./shared";

type Props = { failures: Failures; machine: Machine; model: string };
type On = "repairs" | "tasks";

export function FailuresPage(props: Props) {
  return (
    <Suspense fallback={<View {...props} on="repairs" show={() => {}} />}>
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

function View(props: Props & { on: On; show(on: On): void }) {
  const { failures, on, show } = props;
  const report = failures[on];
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
      {on === "repairs" ? <Strategies report={report} /> : null}
      <Panel
        name="Failures"
        title={
          on === "repairs"
            ? "What went wrong"
            : `${report.signatures.length} small tasks fail, each in its own way`
        }
      >
        <Table
          ariaLabel="Failures"
          density="compact"
          columns={columns(report, on)}
          rows={report.signatures}
          rowKey="id"
        />
        <Source machine={props.machine} path={report.source}>
          {props.model}. {count(report.failed)} failed runs, {count(report.unclassified)} without a
          known cause.
          {on === "tasks" ? " Each task ran five times and always failed the same way." : null}
        </Source>
      </Panel>
    </PageContent>
  );
}

/** The two strategies fail differently, so each has its own chart on the same scale. */
function Strategies({ report }: { report: FailureReport }) {
  const ids: StrategyId[] = ["local-model", "local-model-iterative"];
  const maximum = Math.max(...report.signatures.map((entry) => entry.samples));
  return (
    <Panel name="Strategies" title="Most runs fail at an edit that does not match the file">
      <SectionGrid columns="two">
        {ids.map((id) => (
          <Chart key={id} title={strategies[id].label}>
            <ChartBars
              ariaLabel={`Failed bugs, ${strategies[id].label}`}
              maximum={maximum}
              bars={report.signatures.map((entry) => ({
                id: entry.id,
                label: plain(entry.id),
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

/** Starts with a capital, except for the name of a tool or file. */
const sentence = (text: string) =>
  /^\S*_/.test(text) ? text : text.charAt(0).toUpperCase() + text.slice(1);

function columns(report: FailureReport, on: On): TableColumnDef<Signature>[] {
  return [
    { id: "name", header: "Failure", accessor: ({ id }) => plain(id), minWidth: "10rem" },
    ...(on === "tasks"
      ? [
          {
            id: "task",
            header: "Task",
            accessor: ({ tasks }: Signature) => tasks.map(taskName).join(", "),
            minWidth: "9rem",
          },
        ]
      : [numeric<Signature>("runs", "Runs", (row) => row.samples, count)]),
    { id: "what", header: "What happened", accessor: "description", minWidth: "15rem" },
    {
      id: "kind",
      header: "Kind",
      accessor: (row) => plain(row.class),
      minWidth: "15rem",
      cell: ({ row }) => (
        <>
          <strong className="font-medium">{plain(row.class)}</strong>
          <br />
          {report.classes[row.class]}
        </>
      ),
    },
    {
      id: "check",
      header: "Noticed by",
      accessor: ({ check }) => (check ? sentence(check) : "No check during the run"),
      minWidth: "12rem",
    },
    {
      id: "handling",
      header: "What the agent does then",
      accessor: ({ handling }) => sentence(handling),
      minWidth: "14rem",
    },
  ];
}
