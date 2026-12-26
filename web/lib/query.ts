"use client";

import { useSearchParams } from "next/navigation";

export type Query = Record<string, string | undefined>;

/** The page's query, plus a setter that changes some of its values in a new or the current history entry. */
export function useQuery(): [URLSearchParams, (query: Query, mode: "push" | "replace") => void] {
  const current = useSearchParams();
  return [new URLSearchParams(current), writeQuery];
}

/**
 * Applies the given values to the address bar: an empty value removes its key, other keys stay.
 * It starts from the address bar and not from the last render, so that two changes in a row keep
 * both: the second one would otherwise be built from a query that does not hold the first yet.
 */
function writeQuery(query: Query, mode: "push" | "replace") {
  const next = new URLSearchParams(window.location.search);
  for (const [key, value] of Object.entries(query)) {
    if (value) next.set(key, value);
    else next.delete(key);
  }
  next.sort();
  const search = next.toString();
  const url = window.location.pathname + (search && `?${search}`);
  if (url === window.location.pathname + window.location.search) return;
  window.history[mode === "push" ? "pushState" : "replaceState"](null, "", url);
}
