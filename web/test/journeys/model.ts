import { type SnapshotFrom, setup } from "xstate";

/**
 * What a visitor can do and what they must then see, written by hand. It imports
 * nothing from the site, so a wrong page cannot make its own expectation wrong.
 */
type Shown = {
  heading: string;
  /** Text inside a named region, or inside the open dialog. */
  texts: [region: string, text: string][];
  pressed?: string;
  dialog?: string;
  rows?: [table: string, count: number];
};

const repairs = "A local model fixes 2 of 35 real bugs";
const failures = "Where the agent fails";
const experiments = "What makes a local agent better";
const task = "bdb-clear-shared-line-breaks";
const example = "ast-unparse-format-spec-braces";

/** Every address in the site. */
export const addresses: Record<string, Shown> = {
  "/": {
    heading: repairs,
    pressed: "Time",
    texts: [["Result", "671 s"]],
    rows: ["Bugs", 35],
  },
  "/?cost=input": {
    heading: repairs,
    pressed: "Tokens read",
    texts: [["Result", "834,259"]],
  },
  "/?result=solved": {
    heading: repairs,
    texts: [["Bugs", "_colorize.can_colorize() raises"]],
    rows: ["Bugs", 2],
  },
  [`/?result=solved&task=${task}`]: {
    heading: repairs,
    dialog: "bdb.clear_all_file_breaks skips breakpoints when multiple breakpoints share a line",
    texts: [["", "bdb.py"]],
  },
  "/?result=changed": {
    heading: repairs,
    texts: [["Bugs", "4 of 35 bugs"]],
    rows: ["Bugs", 4],
  },
  [`/?task=${example}`]: {
    heading: repairs,
    dialog: "ast.unparse can emit invalid syntax for literal braces in format specifiers",
    texts: [["", "The refusal ended the run."]],
  },
  "/failures/": {
    heading: failures,
    pressed: "Real bugs",
    texts: [
      ["Strategies", "In 57 of 66 failed runs"],
      ["Failures", "66 failed runs"],
    ],
    rows: ["Failures", 4],
  },
  "/failures/?on=tasks": {
    heading: failures,
    pressed: "Small tasks",
    texts: [["Failures", "35 failed runs"]],
    rows: ["Failures", 7],
  },
  "/experiments/": {
    heading: experiments,
    pressed: "Time",
    texts: [["Experiment", 'Only the needed fact solves the task, "Everything" does not.']],
  },
  "/experiments/?experiment=compact-context": {
    heading: experiments,
    pressed: "Time",
    texts: [["Experiment", "0 of 5"]],
  },
  "/experiments/?experiment=compact-context&measure=generated_tokens": {
    heading: experiments,
    pressed: "Generated tokens",
    texts: [["Experiment", "153"]],
  },
  "/benchmarks/": {
    heading: "What a local agent needs",
    texts: [
      ["Models", "4.6 GiB"],
      ["Targets", "Not measured"],
    ],
    rows: ["All run lengths", 20],
  },
};

type Move = { to: string; from?: string[] };
export type Event =
  | ({ type: "OPEN" | "PRESS" | "CLICK"; name: string } & Move)
  | ({ type: "SELECT"; field: string; name: string } & Move)
  | { type: "CLOSE"; to: string; from: string[] }
  | { type: "BACK" | "FORWARD" | "RELOAD" };

const compact = "/experiments/?experiment=compact-context";
/** A move without `from` works on every page that is not covered by a dialog. */
export const events: Event[] = [
  { type: "OPEN", name: "Repairs", to: "/" },
  { type: "OPEN", name: "Failures", to: "/failures/" },
  { type: "OPEN", name: "Experiments", to: "/experiments/" },
  { type: "OPEN", name: "Benchmarks", to: "/benchmarks/" },
  { type: "PRESS", name: "Tokens read", to: "/?cost=input", from: ["/"] },
  { type: "PRESS", name: "Time", to: "/", from: ["/?cost=input"] },
  {
    type: "SELECT",
    field: "Result",
    name: "Fixed by the model",
    to: "/?result=solved",
    from: ["/"],
  },
  {
    type: "SELECT",
    field: "Result",
    name: "Not fixed, but code changed",
    to: "/?result=changed",
    from: ["/", "/?result=solved"],
  },
  {
    type: "SELECT",
    field: "Result",
    name: "All results",
    to: "/",
    from: ["/?result=solved", "/?result=changed"],
  },
  {
    type: "CLICK",
    name: "ast.unparse can emit invalid syntax",
    to: `/?task=${example}`,
    from: ["/failures/", "/"],
  },
  { type: "CLOSE", to: "/", from: [`/?task=${example}`] },
  {
    type: "CLICK",
    name: "bdb.clear_all_file_breaks",
    to: `/?result=solved&task=${task}`,
    from: ["/?result=solved"],
  },
  { type: "CLOSE", to: "/?result=solved", from: [`/?result=solved&task=${task}`] },
  { type: "PRESS", name: "Small tasks", to: "/failures/?on=tasks", from: ["/failures/"] },
  { type: "PRESS", name: "Real bugs", to: "/failures/", from: ["/failures/?on=tasks"] },
  {
    type: "SELECT",
    field: "Idea",
    name: "Shorten the history",
    to: compact,
    from: ["/experiments/"],
  },
  { type: "CLICK", name: "Shorten the history", to: compact, from: ["/experiments/"] },
  {
    type: "PRESS",
    name: "Generated tokens",
    to: `${compact}&measure=generated_tokens`,
    from: [compact],
  },
  { type: "BACK" },
  { type: "FORWARD" },
  { type: "RELOAD" },
];

/** Longest history the model follows. Four let every page be left and entered again. */
const depth = 4;

type Context = { history: string[]; at: number };
const address = ({ history, at }: Context) => history[at]!;

function allowed(context: Context, event: Event) {
  if (!("to" in event)) return false;
  const here = address(context);
  const possible = event.from ? event.from.includes(here) : !addresses[here]!.dialog;
  return possible && (event.to === here || context.at + 1 < depth);
}

const site = setup({ types: { context: {} as Context, events: {} as Event } });
const visit = {
  guard: ({ context, event }: { context: Context; event: Event }) => allowed(context, event),
  actions: site.assign(({ context, event }) => {
    if (!("to" in event) || event.to === address(context)) return context;
    const history = [...context.history.slice(0, context.at + 1), event.to];
    return { history, at: history.length - 1 };
  }),
};

export const machine = site.createMachine({
  context: { history: ["/"], at: 0 },
  on: {
    OPEN: visit,
    PRESS: visit,
    CLICK: visit,
    SELECT: visit,
    CLOSE: visit,
    BACK: {
      guard: ({ context }) => context.at > 0,
      actions: site.assign(({ context }) => ({ ...context, at: context.at - 1 })),
    },
    FORWARD: {
      guard: ({ context }) => context.at + 1 < context.history.length,
      actions: site.assign(({ context }) => ({ ...context, at: context.at + 1 })),
    },
    RELOAD: { actions: site.assign(({ context }) => ({ ...context })) },
  },
});

export type State = SnapshotFrom<typeof machine>;
/** What the visitor sees, without the history behind it. */
export const screenOf = (state: State) => address(state.context);
