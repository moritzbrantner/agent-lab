import { Table, type TableColumnDef, type TableProps } from "@moritzbrantner/tables/table";
import { Badge } from "@moritzbrantner/ui/components/stable/badge";
import { Button } from "@moritzbrantner/ui/components/stable/button";
import { Check, X } from "lucide-react";
import type { ReactNode } from "react";

import type { Machine } from "../lib/site";
import { day } from "../lib/words";

const repository = "https://github.com/moritzbrantner/agent-lab";
export const fileLink = (path: string) => `${repository}/blob/main/${path}`;
export const folderLink = (path: string) => `${repository}/tree/main/${path}`;

export function Choice<Id extends string>(props: {
  label: string;
  value: Id;
  options: readonly { id: Id; label: string }[];
  /** Undefined while nothing could keep a choice: the buttons are then disabled. */
  onValue: ((id: Id) => void) | undefined;
}) {
  const { onValue } = props;
  return (
    <div role="group" aria-label={props.label} className="flex flex-wrap gap-2">
      {props.options.map(({ id, label }) => (
        <Button
          key={id}
          className="min-h-10"
          size="sm"
          variant={id === props.value ? "default" : "outline"}
          aria-pressed={id === props.value}
          disabled={!onValue}
          onClick={onValue && (() => onValue(id))}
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

export function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="inline-block py-2.5 underline underline-offset-4" href={href}>
      {children}
    </a>
  );
}

/** Which machine and files the numbers come from, and since when. */
export function Source(props: {
  machine?: Machine;
  recorded?: string;
  path: string;
  children?: ReactNode;
}) {
  const { machine, recorded, path, children } = props;
  return (
    <p className="max-w-prose text-sm text-muted-foreground">
      {children}
      {machine ? ` Measured on ${machineName(machine)}.` : null}
      {recorded ? ` Added on ${day(recorded)}.` : null}{" "}
      <External href={fileLink(path)}>Open the evidence</External>
    </p>
  );
}

export const machineName = ({ cpu, gpu, ram_gib }: Machine) =>
  `an ${cpu} with ${ram_gib} GiB of memory and an ${gpu}`;

/** Says the result with a word and a sign, so it reads without color. */
export function Status({ good, children }: { good: boolean; children: ReactNode }) {
  const Sign = good ? Check : X;
  return (
    <Badge variant={good ? "default" : "outline"}>
      <Sign aria-hidden="true" className="size-3" />
      {children}
    </Badge>
  );
}

/** Issue titles mark code with backticks. */
export function Title({ children }: { children: string }) {
  return children
    .split("`")
    .map((part, index) => (index % 2 ? <code key={index}>{part}</code> : part));
}

export type Column<Row> = TableColumnDef<Row> & {
  /** On a phone, share the line with the next short value. Numbers always do. */
  short?: boolean;
};

/**
 * A table that becomes a list on a phone: the first column is the name of an entry, and every
 * other value stands below its column title.
 */
export function StackedTable<Row>({
  columns,
  ...props
}: Omit<TableProps<Row>, "columns"> & { columns: readonly Column<Row>[] }) {
  return (
    <Table<Row>
      density="compact"
      {...props}
      tableClassName="stacked"
      columns={columns.map(({ short, cell, ...column }, index) => ({
        ...column,
        cellClassName: index === 0 ? "stacked-name" : short ? "stacked-short" : undefined,
        cell: (context) => (
          <div data-label={index === 0 ? undefined : column.header}>
            {cell ? cell(context) : (context.value as ReactNode)}
          </div>
        ),
      }))}
    />
  );
}

export const numeric = <Row,>(
  id: string,
  header: string,
  accessor: (row: Row) => number,
  format: (value: number) => string,
): Column<Row> => ({
  id,
  header,
  accessor,
  align: "end",
  cell: ({ value }) => format(value as number),
});
