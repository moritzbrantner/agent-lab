import type { Metadata } from "next";

import { RepairsPage } from "../components/repairs";
import { site } from "../lib/data";

export const metadata: Metadata = {
  title: { absolute: "Agent Lab" },
  description: "Which real bugs a local language model can fix, and what each attempt costs.",
};

const signatures = Object.fromEntries(
  site.failures.repairs.signatures.map(({ id, description }) => [id, description]),
);

export default function Page() {
  return <RepairsPage repairs={site.repairs} signatures={signatures} />;
}
