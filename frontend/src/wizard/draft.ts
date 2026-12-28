import { validProject } from "../project.ts";
import type { DateInputProps } from "@astryxdesign/core/DateInput";
import type { Channel, DraftSeed, FieldMapping, Run } from "../types";
import type { ImportBundle, PlatformPlan, PreparedBundle } from "../imports";
import { csvPreview } from "../imports/csv.ts";
import { restoreOptions } from "./options.ts";

export interface Draft extends ReturnType<typeof restoreOptions> {
  local: boolean;
  title: string;
  suggested?: string;
  project: string;
  location: string;
  source: string;
  currency: string;
  columns: string[];
  mapping: FieldMapping;
  excluded: string[];
  first?: DateInputProps["value"];
  last?: DateInputProps["value"];
  invalid: string[];
  file?: Blob;
  original?: Blob;
  files: File[];
  fileLabel?: string;
  sample: string[][];
  sheets?: string[];
  sheet?: number;
  plan?: PlatformPlan;
  bundle?: PreparedBundle;
  dimension?: ImportBundle["dimension"] & { file?: File };
  prior?: ImportBundle["prior"] & { file?: File };
  usePrior: boolean;
  origin: string;
  useDimension?: boolean;
}
export type Update = (patch: Partial<Draft>) => void;
export type StageProps = { draft: Draft; update: Update; initial: DraftSeed };
export const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
export const emptyChannel = (): Channel => ({
  channel: "",
  impressions_column: "",
  spend_column: "",
});
export const isReach = (channel: Channel) => channel.reach_column != null;
export function metricKeys(channel: Channel) {
  return isReach(channel)
    ? (["reach_column", "frequency_column", "spend_column"] as const)
    : (["impressions_column", "spend_column"] as const);
}
export function usedColumns(mapping: FieldMapping) {
  return [
    mapping.time_column,
    mapping.kpi_column,
    ...mapping.controls,
    ...mapping.treatments,
    ...mapping.channels.flatMap((c) =>
      metricKeys(c).map((key) => c[key] || ""),
    ),
  ];
}
export function cleanMapping(mapping: FieldMapping): FieldMapping {
  const clean = (list: string[]) => list.map((v) => v.trim()).filter(Boolean);
  return {
    time_column: mapping.time_column.trim(),
    kpi_column: mapping.kpi_column.trim(),
    controls: clean(mapping.controls),
    treatments: clean(mapping.treatments || []),
    channels: mapping.channels.map((c) => ({
      channel: c.channel.trim(),
      spend_column: c.spend_column.trim(),
      ...(isReach(c)
        ? {
            reach_column: c.reach_column?.trim(),
            frequency_column: c.frequency_column?.trim(),
          }
        : { impressions_column: c.impressions_column?.trim() }),
    })),
  };
}
export function chosen(d: Draft) {
  return cleanMapping(d.mapping).channels.filter(
    (c) => !d.excluded.includes(c.channel),
  );
}
export function guessMapping(columns: string[]): FieldMapping {
  const lookup = new Map(columns.map((key) => [key.toLowerCase(), key]));
  const pick = (...names: string[]) =>
    names.map((name) => lookup.get(name.toLowerCase())).find(Boolean) || "";
  const channels: Channel[] = [];
  for (const spend_column of columns.filter((name) => /_spend$/i.test(name))) {
    const channel = spend_column.slice(0, -6);
    const reach_column = pick(channel + "_reach"),
      frequency_column = pick(channel + "_frequency");
    const impressions_column = pick(
      channel + "_impressions",
      channel + "_impression",
      channel + "_imp",
    );
    if (reach_column && frequency_column)
      channels.push({ channel, spend_column, reach_column, frequency_column });
    else if (impressions_column)
      channels.push({ channel, spend_column, impressions_column });
  }
  return {
    time_column: pick("date", "week", "time"),
    kpi_column: pick("kpi_revenue", "revenue", "sales", "kpi"),
    channels: channels.length ? channels : [emptyChannel()],
    controls: [],
    treatments: [],
  };
}
export function preview(file: Blob, [columns, ...sample]: string[][]) {
  if (!columns?.length || !sample.length)
    throw Error("请确认首行是列名，且下方至少有一行数据。");
  if (sample.some((row) => row.length !== columns.length))
    throw Error("样例数据列数与表头不符");
  return {
    file,
    original: file,
    columns,
    sample,
    mapping: guessMapping(columns),
  };
}
export function fileTypes(d: Draft) {
  function type(index: number) {
    const values = d.sample.map((row) => row[index].trim()).filter(Boolean);
    if (!values.length) return "UNKNOWN";
    if (values.every((v) => /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(v)))
      return "DATE";
    return values.every((v) => Number.isFinite(Number(v))) ? "NUMBER" : "TEXT";
  }
  return Object.fromEntries(d.columns.map((name, i) => [name, type(i)]));
}
export function fromPlan(plan: PlatformPlan, original: Blob) {
  const converted = plan.csv
    ? preview(new Blob([plan.csv], { type: "text/csv" }), csvPreview(plan.csv))
    : {};
  return {
    ...converted,
    plan,
    original,
    mapping: plan.mapping,
    excluded: [],
    origin: "平台自动识别",
    useDimension: true,
  };
}
export function fromBundle(bundle: PreparedBundle) {
  const { cube, dimension, prior, file, text, plan } = bundle;
  const suggested = cube.label
    .replace(/^【Datacube】/i, "")
    .replace(/\.[^.]+$/, "")
    .slice(0, 100);
  return {
    ...preview(file, csvPreview(text)),
    ...fromPlan(plan, file),
    dimension,
    prior,
    bundle,
    suggested,
    title: suggested,
    fileLabel: cube.label,
    usePrior: true,
  };
}
export function tableFields(
  seed: Pick<DraftSeed, "project" | "location" | "source" | "columns">,
  recent: Run[],
) {
  const run = recent.find(
    ({ config: c, table }) =>
      c.project === seed.project &&
      c.location === seed.location &&
      table === seed.source?.trim(),
  );
  const columns = seed.columns || run?.columns || [];
  return {
    columns,
    mapping: run ? cleanMapping(run.config) : guessMapping(columns),
    excluded: [],
    origin: run ? "已带入最近使用的字段，可修改" : "",
    ...(run && { currency: run.config.currency }),
  };
}
function dateValue(value?: string | null): DateInputProps["value"] {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? (value as DateInputProps["value"])
    : undefined;
}
export function createDraft(seed: DraftSeed, recent: Run[]): Draft {
  const { task, edit, bundle } = seed;
  const cfg = task?.config;
  const columns = edit?.columns || seed.columns || [];
  const prior = cfg?.platform_prior;
  return {
    ...restoreOptions(cfg),
    local: seed.local,
    project: cfg?.project || seed.project,
    location: cfg?.location || seed.location,
    source: cfg?.source || seed.source || "",
    currency: cfg?.currency || "USD",
    columns,
    mapping: cfg
      ? cleanMapping({ ...cfg, ...task?.source_fields })
      : guessMapping(columns),
    excluded: [],
    invalid: [],
    first: dateValue(cfg?.first),
    last: dateValue(cfg?.last),
    files: seed.files || [],
    sample: [],
    origin: "",
    usePrior: true,
    prior: prior?.length
      ? { label: cfg?.prior_label || "Prior", rows: prior }
      : undefined,
    ...(!cfg && !seed.local ? tableFields(seed, recent) : {}),
    ...(bundle ? fromBundle(bundle) : {}),
    title:
      (edit?.rerun && task?.base_title) ||
      cfg?.title ||
      seed.title ||
      bundle?.cube.label
        .replace(/^【Datacube】/i, "")
        .replace(/\.[^.]+$/, "")
        .slice(0, 100) ||
      "",
  };
}
export function sourceError(d: Draft) {
  if (!d.title.trim() || d.title.trim().length > 100)
    return "请填写任务名称（最多 100 个字符）";
  if (!validProject(d.project.trim()))
    return "填写 6 至 30 位的 Google Cloud 项目 ID";
  if (!/^[a-z][a-z0-9-]{1,39}$/.test(d.location.trim()))
    return "填写 Google Cloud 区域，例如 us-central1";
  if (d.local) {
    if (!d.file)
      return d.sheets?.length
        ? "请选择用于建模的工作表"
        : "请选择 ZIP、CSV、XLSX 或 XLS 文件";
    if (!/^[a-zA-Z0-9_]{1,1024}$/.test(d.source.trim()))
      return "填写已有数据集名称，例如 marketing";
  } else if (
    !/^[a-zA-Z0-9_]{1,1024}\.[a-zA-Z0-9_-]{1,1024}$/.test(d.source.trim())
  )
    return "按 数据集.表名 填写，例如 marketing.weekly_media";
  return "";
}
export function mappingError(d: Draft, editing: boolean) {
  if (d.dimension && !d.origin)
    return "已载入 Dimension，请点智能识别选择匹配方式并应用。";
  const m = cleanMapping(d.mapping);
  if (!/^[A-Z]{3}$/.test(d.currency.trim()))
    return "请填写三位大写字母货币代码，例如 USD";
  if (!m.time_column || !m.kpi_column) return "请选择日期和销售额列";
  if (
    !m.channels.length ||
    m.channels.some((c) => !c.channel || metricKeys(c).some((key) => !c[key]))
  )
    return "请补齐渠道名称、投放指标和花费列";
  if (m.channels.length > 100 || m.controls.length > 100)
    return "投放渠道和控制变量各最多选择 100 项";
  if (
    m.channels.some((c) => c.channel.length > 100 || /[\r\n\t]/.test(c.channel))
  )
    return "渠道名最多 100 个字符，不能包含换行或制表符";
  const names = [...m.channels.map((c) => c.channel), ...m.treatments];
  if (new Set(names.map((name) => name.toLowerCase())).size !== names.length)
    return "渠道名和单独分析的活动名不能重复";
  const used = new Set<string>();
  const unique = new Map<string, number>();
  for (const key of d.columns) unique.set(key, (unique.get(key) || 0) + 1);
  for (const key of usedColumns(m)) {
    if (key.length > 300 || /[,，\r\n]/.test(key))
      return `列名最多 300 个字符，不能包含逗号或换行：${key}`;
    if (used.has(key.toLowerCase())) return `同一列只能使用一次：${key}`;
    if (!d.local && !/^[A-Za-z_][A-Za-z0-9_]{0,299}$/.test(key))
      return `列名须以字母或下划线开头，仅包含字母、数字和下划线：${key}`;
    if ((d.local || editing) && unique.get(key) !== 1)
      return `找不到唯一列：${key}`;
    used.add(key.toLowerCase());
  }
  return "";
}
