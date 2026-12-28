import { api } from "../controllers/api.ts";
import type { Channel, DraftSeed, Run } from "../types";
import { buildOptions } from "./options.ts";
import {
  chosen,
  cleanMapping,
  mappingError,
  sourceError,
  type Draft,
} from "./draft.ts";

export function priorReview(d: Draft, channels: Channel[]) {
  const media = channels.filter((c) => c.impressions_column);
  const mode = d.settings.media_prior_type || "ROI";
  const contribution = mode === "CONTRIBUTION";
  const rows: (string | number | null | undefined)[][] = [];
  let error = "";
  const prior = d.usePrior && media.length ? d.prior : undefined;
  if (prior) {
    const seen = new Set<string>();
    for (const row of prior.rows) {
      if (seen.has(row.varname)) error = `Prior 重复渠道 ${row.varname}`;
      seen.add(row.varname);
    }
    for (const { channel } of media) {
      if (error) break;
      const options = prior.rows.filter(
        (row) => row.varname.toLowerCase() === channel.toLowerCase(),
      );
      const row =
        options.find((row) => row.varname === channel) ||
        (options.length === 1 && options[0]);
      if (!row) {
        error = `Prior 未能唯一匹配 ${channel}，请核对文件或取消该渠道`;
        break;
      }
      if (contribution && (row.mean_pct == null || row.dev == null))
        error = `${channel} 缺少 mean% 或 dev`;
      rows.push([
        channel,
        row.varname,
        contribution ? row.mean_pct : row.roi_m_mu,
        contribution ? row.dev : row.roi_m_sigma,
        `${row.alpha_m_left} – ${row.alpha_m_right}`,
        row.slope_m_loc,
        row.ec_m_loc,
        row.ec_m_scale,
        `${row.ec_m_low} – ${row.ec_m_high}`,
      ]);
    }
    if (!contribution && mode !== "ROI")
      error = "导入 Prior 后，展示次数渠道先验请选择 ROI 或贡献占比";
  }
  return {
    error,
    rows,
    prior,
    columns: [
      "渠道",
      "Prior",
      contribution ? "mean%" : "ROI μ",
      contribution ? "dev" : "ROI σ",
      "α 范围",
      "斜率",
      "EC 位置",
      "EC 尺度",
      "EC 范围",
    ],
  };
}
export function buildConfig(d: Draft, seed: DraftSeed, available: boolean) {
  const error = (!seed.edit && sourceError(d)) || mappingError(d, !!seed.edit);
  if (error) throw Error(error);
  if (!d.title.trim()) throw Error("请填写任务名称");
  const channels = chosen(d);
  if (!channels.length) throw Error("请至少选择一个投放渠道");
  if (d.invalid.length)
    throw Error("请检查日期或训练参数，当前输入超出允许范围");
  if (d.first && d.last && d.first > d.last)
    throw Error("结束日期不能早于开始日期");
  const { plan } = d;
  if (plan)
    for (const ch of channels) {
      if (
        !ch.frequency_column ||
        !Object.hasOwn(plan.frequency_ranges, ch.frequency_column)
      )
        continue;
      const pair = Object.values(plan.alternatives).find(
        (p) => p.frequency_column === ch.frequency_column,
      );
      if (pair && pair.reach_column !== ch.reach_column)
        throw Error(
          `${ch.channel} 的人均次数由 ${pair.reach_column} 计算，请使用同一列人数。`,
        );
    }
  const check = priorReview(d, channels);
  if (check.error) throw Error(check.error);
  return {
    ...cleanMapping(d.mapping),
    channels,
    title: d.title.trim(),
    project: d.project.trim(),
    location: d.location.trim(),
    source: d.source.trim(),
    currency: d.currency.trim(),
    first: d.first || undefined,
    last: d.last || undefined,
    ...buildOptions(d, channels, available),
    ...(d.local && {
      platform_prior: check.prior?.rows,
      prior_label: check.prior?.label,
      dimension_label: d.useDimension
        ? d.dimension?.label
        : seed.task?.config.dimension_label,
    }),
  };
}
export interface Check {
  rows: number | null;
  reuse_workspace?: boolean;
  notes: string[];
}
export function submit<T extends Run | Check>(
  d: Draft,
  seed: DraftSeed,
  config: ReturnType<typeof buildConfig>,
  action: "preview" | "node" | "auto" | "save",
  signal?: AbortSignal,
) {
  const { task, edit } = seed;
  const query =
    action === "preview"
      ? "?preview=true"
      : action === "save"
        ? ""
        : `?launch=${action}`;
  if (task && edit) {
    if (edit.rerun)
      return api<T>(`runs/${task.id}/rerun${query}`, config, signal);
    return api<T>(
      `runs/${task.id}/edit${query}`,
      { config, revision: edit.revision, fork: edit.fork },
      signal,
    );
  }
  if (!d.local) return api<T>(`runs${query}`, { config }, signal);
  if (!d.file) throw Error("请先选择建模文件");
  const body = new FormData();
  body.append("config", JSON.stringify(config));
  body.append("file_label", d.fileLabel || "input.csv");
  body.append("file", d.file, "input.csv");
  return api<T>(`import${query}`, body, signal);
}
