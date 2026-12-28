import type { Channel } from "../types";

const priors = {
  ROI: "投入产出比 · ROI",
  MROI: "边际投入产出比 · mROI",
  CONTRIBUTION: "贡献占比",
  COEFFICIENT: "回归系数",
};
export const modelSettings: Record<string, [string, Record<string, string>?]> =
  {
    max_lag: ["最大滞后期（按数据周期）"],
    hill_before_adstock: [
      "效果计算顺序",
      { false: "先计算延续，再计算饱和", true: "先计算饱和，再计算延续" },
    ],
    media_prior_type: ["按展示次数建模的渠道先验", priors],
    rf_prior_type: ["按人数建模的渠道先验", priors],
    enable_aks: ["趋势节点", { true: "自动选择", false: "关闭自动选择" }],
    force_nonnegative_aggregate_baseline: [
      "基线限制",
      { true: "总基线非负", false: "允许负值" },
    ],
  };

export function activeSettings(channels: Channel[]) {
  return Object.keys(modelSettings).filter((key) => {
    if (key === "media_prior_type")
      return channels.some((c) => c.impressions_column);
    if (key === "rf_prior_type") return channels.some((c) => c.reach_column);
    return true;
  });
}
