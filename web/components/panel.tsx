import {
  PageDescription,
  PageHeader,
  PageTitle,
  Surface,
  SurfaceContent,
  SurfaceDescription,
  SurfaceHeader,
  SurfaceTitle,
} from "@moritzbrantner/ui/shell";
import type { ReactNode } from "react";

export function Heading(props: { title: string; description: string; children?: ReactNode }) {
  return (
    <PageHeader>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <PageTitle>{props.title}</PageTitle>
          <PageDescription>{props.description}</PageDescription>
        </div>
        {props.children}
      </div>
    </PageHeader>
  );
}

/** A surface named after its title. Without a visible title it still has its name for readers. */
export function Panel(props: {
  name: string;
  title?: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  const { name, title, description, children } = props;
  return (
    <Surface aria-label={name} className="min-w-0">
      {title ? (
        <SurfaceHeader>
          <SurfaceTitle>{title}</SurfaceTitle>
          {description ? <SurfaceDescription>{description}</SurfaceDescription> : null}
        </SurfaceHeader>
      ) : null}
      <SurfaceContent className={`grid min-w-0 gap-4 ${title ? "pt-4" : ""}`}>
        {children}
      </SurfaceContent>
    </Surface>
  );
}
