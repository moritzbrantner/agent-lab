"use client";

import { ChartBars, ChartLines } from "@moritzbrantner/charts/plain";
import { Table, type TableColumnDef } from "@moritzbrantner/tables/table";
import { Badge } from "@moritzbrantner/ui/components/stable/badge";
import { PageContent, SectionGrid } from "@moritzbrantner/ui/shell";

import { type LoopRow, loopName, loops } from "../lib/loop";
import type { Models, Release, Target } from "../lib/site";
import { count, gibibytes, seconds, taskName } from "../lib/words";
import { Heading, Panel } from "./panel";
import { Chart, Source, numeric } from "./shared";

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
  `${model.replace("qwen2.5-coder:", "")}, ${placement}`;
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
    <Panel name="Models" title="Only the large model solves any small task">
      <SectionGrid columns="two">
        <Chart title={`Tasks solved, of ${tasks.length}`}>
          <ChartBars ariaLabel="Tasks solved" bars={bars(solved)} maximum={tasks.length} />
        </Chart>
        <Chart title="Graphics memory">
          <ChartBars ariaLabel="Graphics memory" bars={bars(peak)} formatValue={gibibytes} />
        </Chart>
      </SectionGrid>
      <Table
        ariaLabel="Small tasks by model"
        density="compact"
        rows={tasks}
        rowKey={(task: string) => task}
        columns={[
          { id: "task", header: "Task", accessor: taskName, minWidth: "9rem" },
          ...profiles.map((profile): TableColumnDef<string> => ({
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
      <Source machine={models.machine} path={models.source}>
        All models are Qwen2.5 Coder. The table has the runs solved and the average time of a run.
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
      <Table
        ariaLabel="All run lengths"
        density="compact"
        rows={rows}
        rowKey={(row) => `${row.name} ${row.steps}`}
        columns={[
          { id: "name", header: "Run", accessor: "name", minWidth: "14rem" },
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
  return (
    <Panel
      name="Targets"
      title={`The agent reaches ${reached} of ${required.length} targets for everyday use`}
      description="A target counts only when every task it covers reaches it. Missing measurements never count as reached."
    >
      <Table
        ariaLabel="Targets"
        density="compact"
        rows={release.targets}
        rowKey="id"
        columns={[
          {
            id: "target",
            header: "Target",
            accessor: ({ id }) => targets[id] ?? id,
            minWidth: "16rem",
          },
          { id: "limit", header: "Limit", accessor: limit, minWidth: "10rem" },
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
                <Badge variant={row.status === "pass" ? "default" : "outline"}>
                  {results[row.status]}
                </Badge>
                {row.required ? null : " optional"}
              </>
            ),
          },
        ]}
      />
      <Source machine={release.machine} path="docs/releases.md">
        qwen2.5-coder:7b Q4_K_M, {release.samples} runs, five per task.
      </Source>
    </Panel>
  );
}
