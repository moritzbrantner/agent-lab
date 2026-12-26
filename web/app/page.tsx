import type { Metadata } from "next";

import { RepairsPage } from "../components/repairs";
import { site } from "../lib/data";

export const metadata: Metadata = {
  // Next.js does not apply the layout's title template to the page beside it.
  title: { absolute: "Repairs · Agent Lab" },
  description: "Which real bugs a local language model can fix, and what each attempt costs.",
};

export default function Page() {
  return <RepairsPage repairs={site.repairs} />;
}
