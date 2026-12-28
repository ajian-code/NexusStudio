import { numeric } from "../format.ts";
import { iso, type Bounds, type Parameters } from "./model.ts";

export type Range = { first: string; last: string };
export type Draft = Range & {
  title: string;
  mode: "fixed" | "roi" | "mroi";
  target: string;
  amount: string;
  period: string;
  channels: { name: string; lower: string; upper: string }[];
};

export type Seed = { title: string; base?: Parameters };
export type Scenario = {
  title: string;
  mode: Draft["mode"];
  initial_budget: number | null;
  target?: number;
  first?: string;
  last?: string;
  constraints: Record<string, Bounds>;
};

function percentage(value?: number) {
  return value == null ? "" : String(Number((value * 100).toFixed(6)));
}

export function initialDraft(
  seed: Seed,
  names: string[],
  range: Range,
  dates: string[],
  history: number | null,
): Draft {
  const p = seed.base ?? {};
  const amount = seed.base ? p.initial_budget : history;
  return {
    title: seed.title,
    mode:
      p.target_roi != null ? "roi" : p.target_mroi != null ? "mroi" : "fixed",
    target: String(p.target_roi ?? p.target_mroi ?? ""),
    amount: amount ? numeric(amount, 2) : "",
    period: p.start_date ? "custom" : "full",
    first: iso(p.start_date) || dates[0] || range.first,
    last: iso(p.end_date) || dates.at(-1) || range.last,
    channels: names.map((name) => {
      const b = p.channel_constraints?.[name];
      return {
        name,
        lower: percentage(b?.lower_spend_shift_ratio),
        upper: percentage(b?.upper_spend_shift_ratio),
      };
    }),
  };
}

export function isDecimal(value: string) {
  return (
    /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) &&
    Number.isFinite(Number(value))
  );
}

// Parse text only at the boundary. Blank bounds use cloud defaults; zero locks a direction.
export function scenario(draft: Draft, dates: string[], range: Range) {
  const raw = draft.amount.trim();
  const value = raw ? Number(raw.replaceAll(",", "")) : null;
  const result: Scenario = {
    title: draft.title.trim(),
    mode: draft.mode,
    initial_budget: value,
    constraints: Object.create(null),
  };
  const errors = new Map<string, string>();
  if (!result.title) errors.set("title", "请填写方案名称");
  if (draft.mode !== "fixed") {
    result.target = Number(draft.target);
    if (!isDecimal(draft.target) || !(result.target > 0))
      errors.set("target", "请输入大于 0 的目标值");
  }
  if (draft.period !== "full") {
    result.first =
      draft.period === "custom" ? draft.first : dates.at(-Number(draft.period));
    result.last = draft.period === "custom" ? draft.last : dates.at(-1);
    if (
      !result.first ||
      !result.last ||
      result.first > result.last ||
      !range.first ||
      !range.last ||
      result.first < range.first ||
      result.last > range.last
    ) {
      errors.set("period", "请选择训练期内有效的起止日期");
    }
  }
  if (
    raw &&
    (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw) ||
      value === null ||
      !(value > 0 && value <= 1e12))
  ) {
    errors.set("amount", "请填写不超过 1 万亿的正数金额，最多两位小数");
  }
  for (const { name, lower, upper } of draft.channels) {
    if (!lower && !upper) continue;
    if (lower && (!isDecimal(lower) || Number(lower) > 99.99))
      errors.set(`lower:${name}`, `${name}：最多减少须在 0% 至 99.99% 之间`);
    if (upper && !isDecimal(upper))
      errors.set(`upper:${name}`, `${name}：最多增加不能为负`);
    result.constraints[name] = {
      ...(lower && { lower_spend_shift_ratio: Number(lower) / 100 }),
      ...(upper && { upper_spend_shift_ratio: Number(upper) / 100 }),
    };
  }
  return { result, errors, count: Object.keys(result.constraints).length };
}
