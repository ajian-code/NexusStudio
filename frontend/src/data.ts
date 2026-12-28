import { validProject } from "./project";
import { queryOptions, useQueries, useQuery } from "@tanstack/react-query";
import { api, selectAccount } from "./controllers/api";
import type { Home, Run, HistoryItem } from "./types";

export interface Directory {
  accounts: { id: string; name: string }[];
  default: string;
  authorized: string;
  project: string;
  canLogin: boolean;
}
export interface Session {
  identity: string;
  directory: Directory;
  token: string;
}
const accountKey = "nexus.google.account";
export async function initialize(): Promise<Session> {
  const { token } = await api<Home>("home");
  selectAccount("", token);
  const directory = await api<Directory>("google/accounts", {});
  const preferred = localStorage.getItem(accountKey) ?? directory.default;
  const identity = directory.accounts.some((a) => a.id === preferred)
    ? preferred
    : "";
  selectAccount(identity, token);
  return { directory, identity, token };
}
export function switchAccount({ identity, token }: Session) {
  selectAccount(identity, token);
  localStorage.setItem(accountKey, identity);
}
export const homeQuery = queryOptions({
  queryKey: ["home"],
  queryFn: ({ signal }) => api<Home>("home", undefined, signal),
  refetchInterval: (q) =>
    q.state.data?.history.some((item) => item.active) ? 5000 : false,
});
export const runQuery = (id: string) =>
  queryOptions({
    queryKey: ["run", id],
    queryFn: ({ signal }) => api<Run>("runs/" + id, undefined, signal),
    refetchInterval: (q) => (q.state.data?.execution ? 3500 : false),
  });
export function useRuns(items: HistoryItem[]) {
  const queries = useQueries({
    queries: items.map((item) => runQuery(item.id)),
  });
  return {
    runs: queries.flatMap((q) => (q.data ? [q.data] : [])),
    failed: items
      .filter((_, i) => queries[i].isError)
      .map((item) => item.title),
    loading: queries.some((q) => q.isPending),
  };
}
export function useProjects(identity: string) {
  return useQuery({
    queryKey: ["projects"],
    enabled: !!identity,
    staleTime: 60000,
    queryFn: ({ signal }) =>
      api<{ projects: Record<string, string>; via: string }>(
        "google/projects",
        {},
        signal,
      ),
  });
}
export function useChecks(identity: string, project: string, region: string) {
  return useQuery({
    queryKey: ["checks", project, region],
    enabled:
      !!identity &&
      validProject(project) &&
      /^[a-z][a-z0-9-]{1,39}$/.test(region),
    staleTime: 60000,
    queryFn: ({ signal }) =>
      api<{ service: string; ok: boolean; detail: string }[]>(
        "google/check",
        { project, location: region },
        signal,
      ),
  });
}
