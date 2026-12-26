"use client";

import { ChartBars, ChartLines } from "@moritzbrantner/charts/plain";
import { Table } from "@moritzbrantner/tables/table";
import { Badge } from "@moritzbrantner/ui/components/stable/badge";
import { PageContent, SectionGrid } from "@moritzbrantner/ui/shell";

import { type LoopRow, loopName, loops } from "../lib/loop";
import type { Models, Release, Target } from "../lib/site";
import { count, gibibytes, modelName, seconds, taskName } from "../lib/words";
import { Heading, Panel } from "./panel";
import { Chart, type Column, Source, StackedTable, Status, numeric } from "./shared";

export function BenchmarksPage({ models, release }: { models: Models; release: Release }) {
  return (
    <PageContent>
      <Heading
        title="What a local agent needs"
        description="Which model solves the small tasks, whether the agent is ready to use, and how the cost of a run grows with its length."
      />
      <SmallTasks models={models} />
      <Loop />
      <Targets release={release} />
    </PageContent>
  );
}

type Profile = Models["profiles"][number];
const profileName = ({ model, placement }: Profile) =>
  `${modelName(model).replace("Qwen2.5 Coder ", "").replace(" per weight", "")}, ${placement}`;
const solved = ({ tasks }: Profile) => tasks.filter((task) => task.passed === task.samples).length;
const peak = ({ tasks }: Profile) => Math.max(...tasks.map((task) => task.peak_vram_bytes));

function SmallTasks({ models }: { models: Models }) {
  const { profiles } = models;
  const tasks = profiles[0]!.tasks.map(({ task }) => task);
  const bars = (value: (profile: Profile) => number) =>
    profiles.map((profile) => ({
      id: profile.id,
      label: profileName(profile),
      value: value(profile),
    }));
  return (
    <Panel
      name="Models"
      title="Only the large model solves any small task"
      description="7B has 7 billion weights and 0.5B half a billion. With 4 bits per weight a model needs less memory than with 8, but is less exact."
    >
      <SectionGrid columns="two">
        <Chart title={`Tasks solved, of ${tasks.length}`}>
          <ChartBars ariaLabel="Tasks solved" bars={bars(solved)} maximum={tasks.length} />
        </Chart>
        <Chart title="Most graphics memory in use">
          <ChartBars ariaLabel="Graphics memory" bars={bars(peak)} formatValue={gibibytes} />
        </Chart>
      </SectionGrid>
      <StackedTable
        ariaLabel="Small tasks by model"
        rows={tasks}
        rowKey={(task: string) => task}
        columns={[
          { id: "task", header: "Task", accessor: taskName, minWidth: "9rem" },
          ...profiles.map((profile): Column<string> => ({
            id: profile.id,
            header: profileName(profile),
            align: "end",
            minWidth: "9rem",
            accessor: (task) => {
              const { passed, samples, wall_seconds } = profile.tasks.find(
                (entry) => entry.task === task,
              )!;
              return `${passed} of ${samples} in ${seconds(wall_seconds)}`;
            },
          })),
        ]}
      />
      <Source machine={models.machine} path={models.source} recorded={models.recorded}>
        All models are Qwen2.5 Coder. The table has the runs solved and the average time of a run.
        Five runs of a task at temperature 0 are one observation.
      </Source>
    </Panel>
  );
}

function Loop() {
  const rows = loops.flatMap(({ id, results }) =>
    results.map((row) => ({ ...row, name: loopName(id, row.policy) })),
  );
  const names = [...new Set(rows.map(({ name }) => name))];
  return (
    <Panel
      name="Run length"
      title="Twice as many steps can cost almost four times as much"
      description="Every request repeats what happened before. A compact record of finished tool calls helps most when the answers are short."
    >
      <Chart title="Bytes sent to the model in one run">
        <ChartLines
          ariaLabel="Bytes sent by number of steps. The table has every value."
          series={names.map((name) => ({
            id: name,
            label: name,
            points: rows
              .filter((row) => row.name === name)
              .map((row) => ({ x: row.steps, y: row.request_bytes })),
          }))}
          xLabel="Steps"
          xScale="even"
          yScale="log"
        />
      </Chart>
      {/* Short numbers are easier to compare in columns, so this one scrolls on a phone. */}
      <Table
        ariaLabel="All run lengths"
        density="compact"
        rows={rows}
        rowKey={(row) => `${row.name} ${row.steps}`}
        columns={[
          { id: "name", header: "Run", accessor: "name", minWidth: "8rem" },
          numeric<LoopRow>("steps", "Steps", (row) => row.steps, count),
          numeric<LoopRow>("calls", "Model calls", (row) => row.model_calls, count),
          numeric<LoopRow>("bytes", "Bytes sent", (row) => row.request_bytes, count),
          numeric<LoopRow>("last", "Last request", (row) => row.last_request_bytes, count),
        ]}
      />
      <Source path="agent_lab/performance.py">
        Exact counts of the real agent loop with a scripted model, not timings. Every change to the
        code must reproduce them.
      </Source>
    </Panel>
  );
}

const targets: Record<string, string> = {
  "chat-reasoning": "Adds numbers correctly",
  coding: "Repairs code, checked by tests",
  "tool-reliability": "Uses its tools and answers correctly",
  "held-out": "Solves tasks held out from development",
  "context-retention": "Finds a fact in a short text",
  "requested-context": "Room for text, as configured",
  "effective-context": "Finds a fact in a long text",
  "interactive-latency": "Time of a small task",
  "coding-latency": "Time of a code repair",
  "peak-ram": "Memory",
  "peak-vram": "Graphics memory",
  energy: "Energy of the processor",
  recovery: "Continues after an interruption without repeating work",
  "bounded-resume": "Cancelling does not give extra attempts",
  "ambiguous-action": "Does not repeat an action that may have happened",
  "durable-memory": "Memory survives a restart and can be cleared",
  offline: "Works without the internet",
};
const results = { pass: "Reached", fail: "Missed", unavailable: "Not measured" };

/** A limit in the unit of its field. */
function limit({ aggregation, field, operator, limit: value }: Target) {
  const side = operator === ">=" ? "At least" : "At most";
  if (aggregation === "success_rate") return `${side} ${value * 100}% of runs`;
  if (field.endsWith("bytes")) return `${side} ${gibibytes(value)}`;
  if (field.endsWith("seconds")) return `${side} ${value} s`;
  if (field.endsWith("joules")) return `${side} ${count(value)} J`;
  if (/context/.test(field)) return `${side} ${count(value)} tokens`;
  return "Must hold";
}

function Targets({ release }: { release: Release }) {
  const required = release.targets.filter((target) => target.required);
  const reached = required.filter((target) => target.status === "pass").length;
  const missed = required.filter((target) => target.status === "fail");
  const onlySolving = missed.every((target) => target.aggregation === "success_rate");
  return (
    <Panel
      name="Targets"
      title={`The agent reaches ${reached} of ${required.length} targets for everyday use`}
      description={`${onlySolving ? `The ${missed.length} missed targets are all about solving tasks, not about time, memory or safety. ` : ""}A target counts only when every task it covers reaches it. Missing measurements never count as reached.`}
    >
      <StackedTable
        ariaLabel="Targets"
        rows={release.targets}
        rowKey="id"
        columns={[
          {
            id: "target",
            header: "Target",
            accessor: ({ id }) => targets[id] ?? id,
            minWidth: "16rem",
          },
          { id: "limit", header: "Limit", accessor: limit, minWidth: "10rem", short: true },
          {
            id: "tasks",
            header: "Tasks that reach it",
            align: "end",
            accessor: (row) => `${row.met} of ${row.checked}`,
          },
          {
            id: "result",
            header: "Result",
            minWidth: "8rem",
            accessor: ({ status }) => results[status],
            cell: ({ row }) => (
              <>
                {row.status === "unavailable" ? (
                  <Badge variant="outline">{results.unavailable}</Badge>
                ) : (
                  <Status good={row.status === "pass"}>{results[row.status]}</Status>
                )}
                {row.required ? null : " optional"}
              </>
            ),
          },
        ]}
      />
      <Source machine={release.machine} path="docs/releases.md" recorded={release.recorded}>
        {modelName("qwen2.5-coder:7b Q4_K_M")}. {release.samples} runs, five per task.
      </Source>
    </Panel>
  );
}
