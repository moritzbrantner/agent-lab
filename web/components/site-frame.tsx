"use client";

import { Button } from "@moritzbrantner/ui/components/stable/button";
import { PageShell, ShowcaseShell, labCatalog } from "@moritzbrantner/ui/shell";
import { ArrowLeft, ArrowRight } from "lucide-react";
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
        <Neighbours at={pages.findIndex((page) => page.href === pathname)} />
      </PageShell>
    </ShowcaseShell>
  );
}

function Neighbours({ at }: { at: number }) {
  if (at < 0) return null;
  const previous = pages[at - 1];
  const next = pages[at + 1];
  return (
    <nav aria-label="Previous and next page" className="mt-6 flex flex-wrap justify-between gap-3">
      {previous ? (
        <Button asChild className="min-h-10" variant="outline">
          <Link href={previous.href}>
            <ArrowLeft aria-hidden="true" /> Previous: {previous.label}
          </Link>
        </Button>
      ) : null}
      {next ? (
        <Button asChild className="ms-auto min-h-10" variant="outline">
          <Link href={next.href}>
            Next: {next.label} <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
      ) : null}
    </nav>
  );
}
