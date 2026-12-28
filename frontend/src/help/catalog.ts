import { useQuery } from "@tanstack/react-query";
import { api } from "../controllers/api.ts";
import {
  aliases,
  plain,
  priorNames,
  replacements,
  sdkNotes,
} from "./dictionary.ts";

export interface Field {
  name: string;
  type: string;
  ref?: string;
  many?: boolean;
  values?: string[];
  oneof?: string;
  deprecated?: boolean;
  unsupported?: boolean;
  output?: boolean;
  sdk_accepted?: boolean;
  description?: string;
}

export type Schemas = Record<string, Field[]>;

export interface Catalog {
  groups: Record<string, Record<string, string>>;
  requests: Record<string, string>;
  schemas: Schemas;
  model: string;
  reads: string[];
}

export function useCatalog(enabled = true) {
  return useQuery({
    queryKey: ["sdk", "catalog"],
    queryFn: () => api<Catalog>("sdk"),
    staleTime: Infinity,
    enabled,
  });
}

const studio = "google.cloud.meridian.v1alpha.";
const model = "mmm.v1.model.meridian.";
const channels: Record<string, string> = {
  m: "付费展示渠道",
  rf: "付费触达与频次渠道",
  om: "自然展示渠道",
  orf: "自然触达与频次渠道",
  n: "非媒体活动",
  c: "控制变量",
};
const periods: Record<string, string> = {
  yearly: "年",
  quarterly: "季度",
  monthly: "月",
};
const modelFields = new Set([
  "Hyperparameters",
  "TrainingPeriod",
  "PosteriorSamplingParameters",
  "PriorSamplingParameters",
  "InferParameters",
  "ModelSpec",
  "PaidMediaChannelSpec",
  "PaidReachFrequencyChannelSpec",
  "NonMediaTreatmentChannelSpec",
  "FeatureSelection",
  "WorkspaceConfigV1",
]);

function priorNote(type: string, name: string) {
  if (!["PriorTfpDistributions", "PriorDistributions"].includes(type))
    return "";
  if (priorNames[name]) return priorNames[name] + "的先验分布。";
  const [key, group] = name.split("_");
  const label = channels[group];
  return label && priorNames[key] ? `${label}的${priorNames[key]}先验。` : "";
}

export function fieldStatus(field: Field) {
  if (field.unsupported) return "已弃用 · 不可用";
  if (field.output) return field.deprecated ? "已弃用 · 仅返回" : "仅返回";
  if (field.deprecated)
    return field.sdk_accepted ? "已弃用 · SDK 可用" : "已弃用 · 未验证";
  return "";
}

export function describe(key: string, schemas: Schemas) {
  const path = Object.hasOwn(aliases, key) ? aliases[key] : key;
  const dot = path.lastIndexOf(".");
  const ref = dot < 0 ? "" : path.slice(0, dot);
  const name = path.slice(dot + 1);
  const prefix = ["Hyperparameters", "PriorTfpDistributions"].includes(ref)
    ? model
    : studio;
  const full = ref.includes(".") ? ref : prefix + ref;
  const type = full.slice(full.lastIndexOf(".") + 1);
  const field = schemas[full]?.find((item) => item.name === name);
  const title = ref ? `${type}.${name}` : name;
  const replacement =
    replacements[title] ??
    (field?.deprecated && ["TruncatedNormal", "Uniform"].includes(type)
      ? name + "s"
      : null);
  let note =
    plain[key] || plain[title] || sdkNotes[name] || priorNote(type, name);
  if (!note && modelFields.has(type)) note = plain[name];
  if (field?.unsupported) {
    note = `预算优化已停止支持按${periods[name] || "此方式"}汇总，请移除此字段。`;
  } else if (field?.deprecated) {
    note = replacement
      ? (field.output ? "请读取 " : "推荐使用 ") + replacement + "。"
      : field.output
        ? "旧的返回字段，不应作为输入提交。"
        : "新请求应避免使用，云端兼容性没有保证。";
  }
  const advice = note;
  if (field?.deprecated && !field.output && !field.unsupported)
    note += (field.sdk_accepted ? " SDK 能读写此字段。" : "") + "云端未验证。";
  const source = full.startsWith(studio)
    ? "Google Meridian Studio SDK v1alpha"
    : full.startsWith("mmm.")
      ? "Google MMM · mmm-proto-schema"
      : full;
  const signature = [
    source,
    field?.ref?.split(".").at(-1) || field?.type,
    field?.many && "可多项",
    field?.oneof && "与同组字段互斥 · " + field.oneof,
  ]
    .filter(Boolean)
    .join(" · ");
  return { title, field, note, advice, signature };
}

export function jsonFields(value: string, type: string, schemas: Schemas) {
  const seen = new Map<string, { name: string; field: Field }>();
  function visit(obj: unknown, ref: string) {
    const fields = schemas[ref];
    if (!fields || !obj || typeof obj !== "object") return;
    if (Array.isArray(obj)) {
      for (const item of obj) visit(item, ref);
      return;
    }
    for (const [name, child] of Object.entries(obj)) {
      const field = fields.find(
        (f) =>
          f.name === name ||
          f.name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()) ===
            name,
      );
      if (!field) continue;
      seen.set(`${ref}.${field.name}`, { name, field });
      if (!field.ref) continue;
      if (field.type === "map") {
        const valueType = schemas[field.ref]?.find(
          (f) => f.name === "value",
        )?.ref;
        if (valueType && child && typeof child === "object")
          visit(Object.values(child), valueType);
      } else visit(child, field.ref);
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return [];
  }
  visit(parsed, type);
  return Array.from(seen);
}
