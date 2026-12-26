import { Button } from "@moritzbrantner/ui/components/stable/button";
import { PageContent } from "@moritzbrantner/ui/shell";
import type { Metadata } from "next";
import Link from "next/link";

import { Heading } from "../components/panel";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <PageContent>
      <Heading title="Page not found" description="There is no page at this address.">
        <Button asChild className="min-h-10">
          <Link href="/">Open the bug repairs</Link>
        </Button>
      </Heading>
    </PageContent>
  );
}
