"use client";

import { PageShell, ShowcaseShell, labCatalog } from "@moritzbrantner/ui/shell";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const pages = [
  { label: "Repairs", href: "/" },
  { label: "Failures", href: "/failures/" },
  { label: "Experiments", href: "/experiments/" },
  { label: "Benchmarks", href: "/benchmarks/" },
];

export function SiteFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <ShowcaseShell
      projects={labCatalog}
      currentId="agent-lab"
      homeHref="/"
      linkComponent={Link}
      familyLabel="Labs"
      nav={pages.map((page) => ({ ...page, active: pathname === page.href }))}
      builtWith={[
        {
          label: "ui",
          href: "https://github.com/moritzbrantner/ui",
          description: "Components, theme and this page frame.",
        },
        {
          label: "charts",
          href: "https://github.com/moritzbrantner/charts",
          description: "Every chart on this site.",
        },
        {
          label: "tables",
          href: "https://github.com/moritzbrantner/tables",
          description: "The tables of bugs, failures, experiments and benchmarks.",
        },
      ]}
    >
      <PageShell background="none" maxWidth="wide">
        {children}
      </PageShell>
    </ShowcaseShell>
  );
}
