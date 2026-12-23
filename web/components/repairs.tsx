"use client";

import { ChartBars } from "@moritzbrantner/charts/plain";
import { Table, type TableColumnDef } from "@moritzbrantner/tables/table";
import { Badge } from "@moritzbrantner/ui/components/stable/badge";
import {
  DescriptionList,
  DescriptionListDetail,
  DescriptionListItem,
  DescriptionListTerm,
} from "@moritzbrantner/ui/components/stable/description-list";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@moritzbrantner/ui/components/stable/dialog";
import { PageContent, SectionGrid } from "@moritzbrantner/ui/shell";
import Link from "next/link";
import { type ReactNode, Suspense } from "react";

import { type Query, useQuery } from "../lib/query";
import type { Outcome, RepairTask, Repairs, Strategy, StrategyId } from "../lib/site";
import { count, plain, seconds, strategies } from "../lib/words";
import { SelectField } from "./fields";
import { Heading, Panel } from "./panel";
import { Chart, Choice, Source, Title, numeric } from "./shared";

type Props = { repairs: Repairs; signatures: Record<string, string> };

export function RepairsPage(props: Props) {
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

const costs = [
  { id: "time", label: "Time", of: (row: Strategy) => row.totals.wall_seconds, format: seconds },
  { id: "input", label: "Tokens read", of: (row: Strategy) => row.totals.input_tokens },
  { id: "output", label: "Tokens written", of: (row: Strategy) => row.totals.output_tokens },
  { id: "calls", label: "Tool calls", of: (row: Strategy) => row.totals.tool_calls },
];
const models: StrategyId[] = ["local-model", "local-model-iterative"];
const passed = (row: Strategy) => row.development.passed + row.held_out.passed;
const solved = (task: RepairTask) => models.some((id) => task.outcomes[id].status === "pass");

function View(props: Props & { query: URLSearchParams; setQuery(query: Query): void }) {
  const { repairs, signatures, query, setQuery } = props;
  const { tasks, budget } = repairs;
  const kinds = [...new Set(tasks.map((task) => task.category))].sort();

  const cost = costs.find(({ id }) => id === query.get("cost")) ?? costs[0]!;
  const kind = kinds.find((entry) => entry === query.get("kind")) ?? "";
  const result = ["solved", "failed"].find((entry) => entry === query.get("result")) ?? "";
  const chosen = tasks.find(({ id }) => id === query.get("task"));
  const state: Query = {
    cost: cost === costs[0] ? "" : cost.id,
    kind,
    result,
    task: chosen?.id,
  };
  const change = (next: Query) => setQuery({ ...state, ...next });

  const ordered = (Object.keys(strategies) as StrategyId[]).map((id) =>
    repairs.strategies.find((row) => row.id === id)!,
  );
  const attempt = ordered[0]!;
  const feedback = ordered[1]!;
  const bars = (value: (row: Strategy) => number) =>
    ordered.map((row) => ({ id: row.id, ...strategies[row.id], value: value(row) }));
  const shown = tasks.filter(
    (task) =>
      (!kind || task.category === kind) && (!result || solved(task) === (result === "solved")),
  );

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
          <Chart title="Cost of all bugs together">
            <Choice
              label="Cost"
              value={cost.id}
              options={costs}
              onValue={(id) => change({ cost: id === costs[0]!.id ? "" : id })}
            />
            <ChartBars ariaLabel={cost.label} bars={bars(cost.of)} formatValue={cost.format} />
          </Chart>
        </SectionGrid>
        <p className="max-w-prose">
          With feedback, every rejected edit and failed check goes back to the model, up to{" "}
          {budget.max_steps} steps. It then reads{" "}
          {count(feedback.totals.input_tokens / attempt.totals.input_tokens)} times as many tokens
          and fixes {passed(feedback)} bugs. Replaying the real fix through the same tools shows
          that every task can be solved.
        </p>
        <Source machine={repairs.machine} path="docs/corpus.md">
          {repairs.model}, one run per bug at temperature 0. The model may have seen the public
          history of Python in training.
        </Source>
      </Panel>
      <Panel name="Bugs" title="The bugs">
        <div className="grid gap-4 sm:max-w-xl sm:grid-cols-2">
          <SelectField
            label="Kind"
            value={kind}
            onValue={(next) => change({ kind: next })}
            options={[["", "All kinds"], ...kinds.map((id) => [id, plain(id)] as const)]}
          />
          <SelectField
            label="Result"
            value={result}
            onValue={(next) => change({ result: next })}
            options={[
              ["", "All results"],
              ["solved", "Fixed by the model"],
              ["failed", "Not fixed"],
            ]}
          />
        </div>
        <Table
          ariaLabel="Bugs"
          density="compact"
          columns={columns(state)}
          rows={shown}
          rowKey="id"
          emptyState="No bug of this kind has this result."
        />
      </Panel>
      <Dialog
        open={chosen !== undefined}
        onOpenChange={(open) => (open ? undefined : change({ task: "" }))}
      >
        {chosen ? <Task task={chosen} signatures={signatures} /> : null}
      </Dialog>
    </PageContent>
  );
}

function Result({ outcome }: { outcome: Outcome }) {
  if (outcome.status === "pass") return <Badge>Fixed</Badge>;
  return <>{outcome.signature ? plain(outcome.signature) : "Failed"}</>;
}

function columns(state: Query): TableColumnDef<RepairTask>[] {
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
        <Link className="underline" href={href(row.id)} scroll={false}>
          <Title>{row.title}</Title>
        </Link>
      ),
    },
    ...models.map((id): TableColumnDef<RepairTask> => ({
      id,
      header: strategies[id].label,
      accessor: ({ outcomes }) => outcomes[id].status,
      minWidth: "11rem",
      cell: ({ row }) => <Result outcome={row.outcomes[id]} />,
    })),
    {
      id: "kind",
      header: "Kind",
      accessor: ({ category }) => plain(category),
      minWidth: "9rem",
    },
    numeric("lines", "Changed lines", (row) => row.changed_lines, count),
  ];
}

const outside = (href: string, text: string) => (
  <a className="underline" href={href}>
    {text}
  </a>
);

function Task({ task, signatures }: { task: RepairTask; signatures: Record<string, string> }) {
  const python = "https://github.com/python/cpython";
  const facts: [string, ReactNode][] = [
    ["Kind", plain(task.category)],
    ["Fixed in Python on", task.fixed_on],
    [
      "File",
      <code key="file">{task.files.map((file) => file.replace("src/", "")).join(", ")}</code>,
    ],
    ["Lines changed by the real fix", count(task.changed_lines)],
    ["Tests that the fix must turn green", count(task.tests.fail_to_pass)],
    ["Tests that must stay green", count(task.tests.pass_to_pass)],
    [
      "In Python's repository",
      <span key="links" className="flex flex-wrap gap-3">
        {outside(`${python}/issues/${task.issue.replace("gh-", "")}`, "Issue")}
        {outside(`${python}/commit/${task.fix_commit}`, "Real fix")}
      </span>,
    ],
  ];
  const reasons = models.flatMap((id) => {
    const { signature } = task.outcomes[id];
    return signature ? [{ id, label: strategies[id].label, text: signatures[signature] }] : [];
  });
  return (
    <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader className="pr-8">
        <DialogTitle className="wrap-anywhere">
          <Title>{task.title}</Title>
        </DialogTitle>
        <DialogDescription>
          {task.split === "held-out"
            ? "Held out from the development of the agent."
            : "Open to the development of the agent."}
        </DialogDescription>
      </DialogHeader>
      <Table
        ariaLabel="Results of this bug"
        className="min-w-0"
        density="compact"
        rowKey="id"
        rows={(Object.keys(strategies) as StrategyId[]).map((id) => ({
          id,
          ...task.outcomes[id],
        }))}
        columns={[
          {
            id: "strategy",
            header: "",
            accessor: ({ id }) => strategies[id].label,
            minWidth: "8rem",
          },
          {
            id: "result",
            header: "Result",
            accessor: "status",
            cell: ({ row }) => <Result outcome={row} />,
          },
          numeric<Outcome>("time", "Time", (row) => row.wall_seconds, seconds),
          numeric<Outcome>("input", "Tokens read", (row) => row.input_tokens, count),
          numeric<Outcome>("output", "Tokens written", (row) => row.generated_tokens, count),
          numeric<Outcome>("tools", "Tool calls", (row) => row.tool_calls, count),
        ]}
      />
      {reasons.map(({ id, label, text }) => (
        <p key={id}>
          {label}: {text}
        </p>
      ))}
      <DescriptionList>
        {facts.map(([term, detail]) => (
          <DescriptionListItem key={term}>
            <DescriptionListTerm>{term}</DescriptionListTerm>
            <DescriptionListDetail className="wrap-anywhere">{detail}</DescriptionListDetail>
          </DescriptionListItem>
        ))}
      </DescriptionList>
    </DialogContent>
  );
}
