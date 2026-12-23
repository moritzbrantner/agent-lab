import type { Metadata } from "next";

import { BenchmarksPage } from "../../components/benchmarks";
import { site } from "../../lib/data";

export const metadata: Metadata = {
  title: "Benchmarks",
  description:
    "Which local model solves the small tasks, which targets the agent reaches, and what long runs cost.",
};

export default function Page() {
  return <BenchmarksPage models={site.models} release={site.release} />;
}
