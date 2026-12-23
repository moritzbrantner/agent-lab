import type { TableColumnDef } from "@moritzbrantner/tables/table";
import { Button } from "@moritzbrantner/ui/components/stable/button";
import type { ReactNode } from "react";

import type { Machine } from "../lib/site";

const repository = "https://github.com/moritzbrantner/agent-lab";

export function Choice<Id extends string>(props: {
  label: string;
  value: Id;
  options: readonly { id: Id; label: string }[];
  onValue(id: Id): void;
}) {
  return (
    <div role="group" aria-label={props.label} className="flex flex-wrap gap-2">
      {props.options.map(({ id, label }) => (
        <Button
          key={id}
          size="sm"
          variant={id === props.value ? "default" : "outline"}
          aria-pressed={id === props.value}
          onClick={() => props.onValue(id)}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}

export function Chart(props: { title: string; children: ReactNode }) {
  return (
    <figure aria-label={props.title} className="grid min-w-0 content-start gap-3">
      <h3 className="font-medium">{props.title}</h3>
      {props.children}
    </figure>
  );
}

/** Which machine and files the numbers come from. */
export function Source(props: { machine?: Machine; path: string; children?: ReactNode }) {
  const { machine, path, children } = props;
  return (
    <p className="max-w-prose text-sm text-muted-foreground">
      {children}
      {machine
        ? ` Measured on an ${machine.cpu} with ${machine.ram_gib} GiB of memory and an ${machine.gpu}.`
        : null}{" "}
      <a className="underline" href={`${repository}/blob/main/${path}`}>
        Open the evidence
      </a>
    </p>
  );
}

/** Issue titles mark code with backticks. */
export function Title({ children }: { children: string }) {
  return children
    .split("`")
    .map((part, index) => (index % 2 ? <code key={index}>{part}</code> : part));
}

export const numeric = <Row,>(
  id: string,
  header: string,
  accessor: (row: Row) => number,
  format: (value: number) => string,
): TableColumnDef<Row> => ({
  id,
  header,
  accessor,
  align: "end",
  cell: ({ value }) => format(value as number),
});
