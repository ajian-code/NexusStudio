import { activeSettings, modelSettings } from "./settings.ts";
import type { Channel, Config } from "../types";

export const samplingFields = {
  n_chains: "采样链数",
  n_adapt: "调整步数",
  n_burnin: "预热步数",
  n_keep: "每条链保留样本数",
  priorDraws: "先验采样数",
  priorSeed: "先验随机种子",
  posteriorSeed: "训练随机种子",
};
const additional = [
  ["priorDraws", "prior_sampling_parameters", "n_draws"],
  ["priorSeed", "prior_sampling_parameters", "seed"],
  ["posteriorSeed", "posterior_sampling_parameters", "seed"],
] as const;

type ObjectValue = Record<string, unknown>;
function isObject(value: unknown): value is ObjectValue {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function restoreOptions(config?: Config) {
  const options = structuredClone(config?.model_options || {});
  const settings: Record<string, string> = {};
  const sampling: Record<string, number> = { ...config?.sampling };
  const params = options.hyperparameters;
  if (isObject(params)) {
    for (const [key, [, choices]] of Object.entries(modelSettings)) {
      if (
        choices
          ? Object.hasOwn(choices, String(params[key]))
          : Number.isInteger(params[key])
      ) {
        settings[key] = String(params[key]);
        delete params[key];
      }
    }
    if (!Object.keys(params).length) delete options.hyperparameters;
  }
  const samples = options.sampling_parameters;
  if (isObject(samples)) {
    for (const [field, group, key] of additional) {
      const values = samples[group];
      if (!isObject(values) || typeof values[key] !== "number") continue;
      sampling[field] = values[key];
      delete values[key];
      if (!Object.keys(values).length) delete samples[group];
    }
    if (!Object.keys(samples).length) delete options.sampling_parameters;
  }
  return {
    settings,
    sampling,
    json: Object.keys(options).length ? JSON.stringify(options, null, 2) : "",
  };
}

function section(options: ObjectValue, key: string) {
  const item = (options[key] ??= {});
  if (!isObject(item)) throw Error(`${key} 必须是 JSON 对象`);
  return item;
}

export function buildOptions(
  draft: ReturnType<typeof restoreOptions>,
  channels: Channel[],
  available: boolean,
) {
  let options: unknown;
  try {
    options = JSON.parse(draft.json.trim() || "{}");
  } catch {
    throw Error("请输入有效的 JSON 参数，或清空使用默认设置");
  }
  if (!isObject(options)) throw Error("模型参数须为 JSON 对象");
  if ("feature_selection" in options || "featureSelection" in options)
    throw Error(
      "请在「确认识别结果」选择渠道和其他影响因素，移除 JSON 中的重复设置。",
    );
  for (const key of activeSettings(channels)) {
    const value = draft.settings[key];
    if (!value) continue;
    const params = section(options, "hyperparameters");
    if (key in params) throw Error(`请移除 JSON 中重复的 ${key}`);
    params[key] =
      key === "max_lag"
        ? Number(value)
        : ["true", "false"].includes(value)
          ? value === "true"
          : value;
  }
  const sampling = { ...draft.sampling };
  for (const [field, group, key] of additional) {
    if (sampling[field] == null) continue;
    const params = section(section(options, "sampling_parameters"), group);
    if (key in params) throw Error(`请移除重复的 ${key} 设置`);
    params[key] = sampling[field];
    delete sampling[field];
  }
  if (!Object.keys(options).length) return { sampling };
  if (!available)
    throw Error("当前服务未加载高级参数，请在新版 Nexus Studio 中继续");
  return { sampling, model_options: options };
}
