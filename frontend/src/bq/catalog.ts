import { useMemo } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../controllers/api";
import type { Catalog, Connection, TableRow } from "./model";

export const catalogKey = (project: string) => ["bigquery", "connect", project];

export function useConnection(project: string, enabled: boolean) {
  return useQuery({
    queryKey: catalogKey(project),
    queryFn: async ({ signal }) => {
      const data = await api<Omit<Catalog, "project">>(
        "bigquery/connect",
        { project },
        signal,
      );
      return { ...data, project };
    },
    enabled: enabled && !!project,
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

// Group by connection, not just project: a reconnect can change Google permissions.
const tableKey = (connection: string, dataset: string) => [
  "bigquery",
  "tables",
  connection,
  dataset,
];

function tableLoader(project: string, connection: string) {
  const pending: (() => void)[] = [];
  let active = 0;
  return async (dataset: string, signal: AbortSignal) => {
    if (active >= 4)
      await new Promise<void>((resolve) => pending.push(resolve));
    active++;
    try {
      signal.throwIfAborted();
      const tables = await api<Omit<TableRow, "dataset">[]>(
        "bigquery/tables",
        { project, connection, dataset },
        signal,
      );
      return tables.map((row) => ({ ...row, dataset }));
    } finally {
      active--;
      pending.shift()?.();
    }
  };
}

export function useTables(
  { project, connection }: Connection,
  names: string[],
) {
  const client = useQueryClient();
  const load = useMemo(
    () => tableLoader(project, connection),
    [project, connection],
  );
  const results = useQueries({
    queries: names.map((dataset) => ({
      queryKey: tableKey(connection, dataset),
      queryFn: ({ signal }: { signal: AbortSignal }) => load(dataset, signal),
      staleTime: 60_000,
      retry: false,
      refetchOnWindowFocus: false,
    })),
  });
  const failures = results.flatMap((result, index) =>
    result.error ? [`${names[index]}：${result.error.message}`] : [],
  );
  const loading = results.filter((result) => result.isFetching).length;
  function refresh(datasets: string[]) {
    for (const name of new Set(datasets)) {
      void client.invalidateQueries({ queryKey: tableKey(connection, name) });
    }
  }
  return {
    tables: results.flatMap((result) => result.data ?? []),
    loading,
    failures,
    refresh,
  };
}
