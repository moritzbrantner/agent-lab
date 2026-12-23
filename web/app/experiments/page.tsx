import type { Metadata } from "next";

import { ExperimentsPage } from "../../components/experiments";
import { site } from "../../lib/data";

export const metadata: Metadata = {
  title: "Experiments",
  description: "Ten ideas for better local agents, with what they solved and what they cost.",
};

export default function Page() {
  return <ExperimentsPage experiments={site.experiments} />;
}
