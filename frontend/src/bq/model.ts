import { api } from "../controllers/api";

export type Connection = { project: string; connection: string };
export type Catalog = Connection & {
  datasets: Record<string, string>;
  unreachable: string[];
  upload: boolean;
};
export type TableId = { dataset: string; table: string };
export type TableRef = Connection & TableId;
export type TableRow = TableId & {
  name: string;
  type: string;
  created: string | null;
};
export type Field = {
  name: string;
  type: string;
  mode?: string;
  description?: string;
  fields?: Field[];
};
export type Detail = TableRef & {
  type: string;
  name: string;
  description: string;
  modified: string | null;
  rows: string | null;
  bytes: string | null;
  editable: boolean;
  etag: string;
  fields: Field[];
  tasks: { title: string; status: string }[];
};

const kinds: Record<string, string> = {
  TABLE: "数据表",
  VIEW: "视图",
  MATERIALIZED_VIEW: "物化视图",
  EXTERNAL: "外部表",
  SNAPSHOT: "快照",
  CLONE: "克隆表",
};
export const kind = (type: string) => kinds[type] ?? type;
export const systemDataset = (name: string) => /^(?:_|msp_ms_ds_)/i.test(name);
export const validTable = (name: string) => /^[\w-]{1,1024}$/.test(name);
export const canChoose = (item: TableId & { type: string }) =>
  item.type === "TABLE" && validTable(item.table);
export const locked = (item: Detail) =>
  item.tasks.some(({ status }) => status === "running" || status === "sending");
export const tableId = ({ dataset, table }: TableId) => `${dataset}.${table}`;
export const reference = (
  { project, connection }: Connection,
  { dataset, table }: TableId,
): TableRef => ({ project, connection, dataset, table });
export const when = (ms: string | null) =>
  ms ? new Date(Number(ms)).toLocaleString("zh-CN", { hour12: false }) : "—";
export const count = (value: number | string | null) =>
  value === null ? "—" : BigInt(value).toLocaleString("zh-CN");
export function size(value: number | string | null) {
  if (value === null) return "—";
  let bytes = Number(value);
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let index = 0;
  while (bytes >= 1024 && index < units.length - 1) {
    bytes /= 1024;
    index++;
  }
  return `${bytes.toLocaleString("zh-CN", { maximumFractionDigits: 2 })} ${units[index]}`;
}
export const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export async function getDetail(
  ref: TableRef,
  signal?: AbortSignal,
): Promise<Detail> {
  const data = await api<Omit<Detail, keyof TableRef>>(
    "bigquery/detail",
    ref,
    signal,
  );
  return { ...ref, ...data };
}

export function removeTable(ref: TableRef, etag: string, confirmation: string) {
  return api("bigquery/delete", { ...ref, etag, confirmation });
}
