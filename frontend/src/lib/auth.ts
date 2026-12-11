import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type Me = { person: string | null; people: string[] };

export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: () => api<Me>("/auth/me"),
  retry: false,
  staleTime: Infinity,
});

export const login = (password: string) =>
  api<Me>("/auth/login", { method: "POST", body: JSON.stringify({ password }) });

export const choosePerson = (person: string) =>
  api<Me>("/auth/person", { method: "POST", body: JSON.stringify({ person }) });

export const logout = () => api<void>("/auth/logout", { method: "POST" });

/** Stable accent per person (by position in the configured list). */
const PERSON_STYLES = ["bg-primary text-primary-foreground", "bg-emerald-700 text-white"] as const;

export function personStyle(person: string, people: string[]): string {
  const i = Math.max(0, people.indexOf(person));
  return PERSON_STYLES[i % PERSON_STYLES.length];
}
