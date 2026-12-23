import type { Metadata } from "next";

import { FailuresPage } from "../../components/failures";
import { site } from "../../lib/data";

export const metadata: Metadata = {
  title: "Failures",
  description: "The first step that went wrong in every failed run of a local coding agent.",
};

export default function Page() {
  const { model, machine } = site.repairs;
  return <FailuresPage failures={site.failures} machine={machine} model={model} />;
}
