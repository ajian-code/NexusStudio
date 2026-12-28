import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../controllers/api";
import { validProject } from "../project";
import { useConnection, useTables } from "../bq/catalog";
import { canChoose, systemDataset, tableId } from "../bq/model";

type RegionPage = {
  locations?: { location_id?: string; name: string }[];
  next_page_token?: string;
};

async function regions(project: string, signal: AbortSignal) {
  const result: string[] = [];
  let page_token: string | undefined;
  do {
    const page: RegionPage = await api(
      "sdk",
      {
        project,
        method: "list_locations",
        parameters: { name: `projects/${project}`, page_size: 100, page_token },
      },
      signal,
    );
    for (const region of page.locations || [])
      result.push(
        region.location_id ||
          region.name.slice(region.name.lastIndexOf("/") + 1),
      );
    page_token = page.next_page_token;
  } while (page_token);
  return result.sort();
}
export function useCatalog(
  identity: string,
  project: string,
  location: string,
  local: boolean,
) {
  const [settled, setSettled] = useState(project);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(project), 400);
    return () => clearTimeout(timer);
  }, [project]);
  const options = {
    enabled: !!identity && project === settled && validProject(project),
    retry: false,
    staleTime: 60000,
  };
  const key = ["model-sources", identity, project];
  const locations = useQuery({
    ...options,
    queryKey: [...key, "locations"],
    queryFn: ({ signal }) => regions(project, signal),
  });
  const catalog = useConnection(project, options.enabled);
  const datasets = Object.entries(catalog.data?.datasets ?? {})
    .filter(
      ([name, region]) =>
        !systemDataset(name) && region.toLowerCase() === location.toLowerCase(),
    )
    .map(([name]) => name)
    .sort();
  const { tables, failures, loading } = useTables(
    { project, connection: catalog.data?.connection ?? "" },
    options.enabled && !local && catalog.data ? datasets : [],
  );
  const note = !identity
    ? "请先在顶部选择 Google 账号"
    : catalog.error?.message ||
      locations.error?.message ||
      (catalog.isFetching || loading
        ? "正在读取可用的数据源…"
        : failures.length
          ? `${failures.length} 个数据集未能读取，请检查权限`
          : catalog.data?.unreachable?.length
            ? "部分区域暂时无法读取"
            : catalog.data && location && !datasets.length
              ? "该区域没有业务数据集，请切换区域或新建数据集"
              : "");
  return {
    locations: locations.data || [],
    options: local ? datasets : tables.filter(canChoose).map(tableId).sort(),
    note,
  };
}
