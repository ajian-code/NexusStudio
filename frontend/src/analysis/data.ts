import { useQuery } from "@tanstack/react-query";
import { accountFetch } from "../controllers/api.ts";
import type { Run } from "../types";
import { useWorkspace } from "../workspace.ts";

type RecordRow = Record<string, unknown>;
export const isRecord = (value: unknown): value is RecordRow =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" ? value : "");
const num = (value: unknown) => (typeof value === "number" ? value : NaN);
const interval = (row: RecordRow) => ({
  lo: num(row.ci_lo),
  hi: num(row.ci_hi),
});
export const hasInterval = (row: { lo: number; hi: number }) =>
  Number.isFinite(row.lo) && Number.isFinite(row.hi);

export const palette = [
  "#3978ed",
  "#16a58d",
  "#e19535",
  "#9167d9",
  "#d76581",
  "#319ac3",
];
export const baseline = "#94a3b8";
export const estimate = "#e39136";

export interface Sale {
  time: string;
  date: string;
  actual: number;
  expected: number;
  baseline: number;
  lo: number;
  hi: number;
}

export function modelQuality(run: Run) {
  const step = [...run.steps]
    .reverse()
    .find((s) => s.method === "get_model" && s.result);
  const value = step?.result?.model_quality_summary;
  const data = isRecord(value) ? value : {};
  return {
    score: num(data.health_score),
    r2: num(data.r_squared),
    mape: num(data.mape),
  };
}

// Model plots are Vega-Lite specs. Only read the relevant datasets, never execute the spec.
export function parsePlots(input: unknown) {
  if (!isRecord(input)) throw Error("模型图表格式不正确");
  const source = input;
  function dataset(name: string): RecordRow[] {
    const spec = source[name];
    if (!isRecord(spec)) return [];
    const data = isRecord(spec.data) ? spec.data : {};
    const sets = isRecord(spec.datasets) ? spec.datasets : {};
    const rows = sets[text(data.name)] ?? Object.values(sets)[0] ?? data.values;
    return Array.isArray(rows) ? rows.filter(isRecord) : [];
  }

  const drivers = new Map(
    dataset("channel_drivers").map((r) => [text(r.channel).toLowerCase(), r]),
  );
  const channels = dataset("roi_vs_mroi")
    .filter((r) => text(r.channel))
    .map((r, i) => {
      const channel = text(r.channel);
      const driver = drivers.get(channel.toLowerCase());
      return {
        channel,
        spend: num(r.spend),
        roi: num(r.roi),
        mroi: num(r.mroi),
        incremental_outcome: num(
          driver?.incremental_outcome ?? r.incremental_outcome,
        ),
        color: palette[i % palette.length],
      };
    });
  const spend = channels.reduce((sum, ch) => sum + ch.spend, 0);
  const pastSpend =
    channels.length && Number.isFinite(spend) ? Number(spend.toFixed(2)) : null;
  const outcomes = dataset("expected_actual_outcome");
  const byTime = new Map<string, Sale>();
  for (const row of outcomes) {
    const time = text(row.time);
    if (!time || row.type !== "actual" || !Number.isFinite(row.mean)) continue;
    byTime.set(time, {
      time,
      date: time.slice(0, 10),
      actual: num(row.mean),
      expected: NaN,
      baseline: NaN,
      lo: NaN,
      hi: NaN,
    });
  }
  for (const row of outcomes) {
    const sale = byTime.get(text(row.time));
    if (!sale) continue;
    if (row.type === "expected")
      Object.assign(sale, interval(row), { expected: num(row.mean) });
    if (row.type === "baseline") sale.baseline = num(row.mean);
  }
  const sales = Array.from(byTime.values()).sort((a, b) =>
    a.time.localeCompare(b.time),
  );
  const dates = [...new Set(sales.map((s) => s.date))];
  const unit =
    dates.length > 1 &&
    Date.parse(dates[1]) - Date.parse(dates[0]) === 604800000
      ? "周"
      : "期";

  const index = new Map(channels.map((c, i) => [c.channel.toLowerCase(), i]));
  const contributions = dataset("channel_contrib_by_time").flatMap((r) => {
    const i = index.get(text(r.channel).toLowerCase());
    const date = text(r.time).slice(0, 10);
    const amount = num(r.incremental_outcome);
    return i !== undefined && date && Number.isFinite(amount)
      ? [{ i, date, amount }]
      : [];
  });
  const shares = dataset("spend_vs_outcome");
  const pairs = channels.flatMap(({ channel }) => {
    const rows = shares.filter((r) => r.channel === channel);
    const spend = num(rows.find((r) => /spend/i.test(text(r.label)))?.pct);
    const outcome = num(rows.find((r) => !/spend/i.test(text(r.label)))?.pct);
    return [spend, outcome].every(Number.isFinite)
      ? [{ channel, spend, outcome, gap: outcome - spend }]
      : [];
  });
  const intervals = dataset("roi_bar_chart")
    .map((r) => ({
      channel: text(r.channel),
      roi: num(r.roi),
      ...interval(r),
    }))
    .filter((r) => r.channel && Number.isFinite(r.roi) && hasInterval(r))
    .sort((a, b) => b.roi - a.roi);
  const roi = input.roi_bar_chart;
  const title =
    isRecord(roi) && isRecord(roi.title) ? text(roi.title.text) : "";
  const level = title.match(/\d+(?:\.\d+)?%/)?.[0];
  const samples = dataset("prior_posterior_distribution").flatMap((r) => {
    const channel = text(r.media_channel);
    const value = num(r.roi_m);
    if (
      !channel ||
      !Number.isFinite(value) ||
      !["prior", "posterior"].includes(text(r.distribution))
    )
      return [];
    return [{ channel, value, prior: r.distribution === "prior" }];
  });
  const response = dataset("response_curves")
    .map((r) => ({
      channel: text(r.channel),
      x: num(r.spend),
      value: num(r.mean),
      origin: Boolean(r.current_spend),
      ...interval(r),
    }))
    .filter((r) => Number.isFinite(r.x) && Number.isFinite(r.value));
  const frequency = dataset("optimal_frequency")
    .filter((r) => Number.isFinite(r.optimal_frequency))
    .map((r) => ({
      channel: text(r.rf_channel),
      x: num(r.frequency),
      value: num(r.roi),
      origin: Math.abs(num(r.frequency) - num(r.optimal_frequency)) < 1e-6,
      ...interval(r),
    }))
    .filter((r) => Number.isFinite(r.x) && Number.isFinite(r.value));
  return {
    channels,
    pastSpend,
    sales,
    dates,
    unit,
    contributions,
    pairs,
    intervals,
    level,
    samples,
    response,
    frequency,
  };
}

export type Plots = ReturnType<typeof parsePlots>;
export type Channel = Plots["channels"][number];

interface ComparisonBasis {
  c: { kpi_column: string; currency: string };
  sales: Sale[];
}

export function comparable(a: ComparisonBasis, b: ComparisonBasis) {
  return (
    a.c.kpi_column === b.c.kpi_column &&
    a.c.currency === b.c.currency &&
    a.sales.length > 0 &&
    a.sales.length === b.sales.length &&
    a.sales.every(
      (r, i) => r.time === b.sales[i].time && r.actual === b.sales[i].actual,
    )
  );
}

export function usePlots(run?: Run | null) {
  const { identity } = useWorkspace();
  const file = run?.files.find((f) => f.file.endsWith("-model_plots.json"));
  const filename = file?.file;
  return useQuery({
    queryKey: ["model-plots", identity, run?.id, filename, file?.sha256],
    enabled: Boolean(filename),
    staleTime: Infinity,
    retry: false,
    queryFn: async ({ signal }) => {
      if (!run || !filename) throw Error("该任务没有图表数据");
      const response = await accountFetch(
        `/api/runs/${run.id}/files/${encodeURIComponent(filename)}`,
        { signal },
      );
      if (!response.ok) throw Error("未能读取图表文件");
      return parsePlots(await response.json());
    },
  });
}
