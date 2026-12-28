import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Selector } from "@astryxdesign/core/Selector";
import { modelSettings } from "./ModelFields";
import { homeQuery, runQuery } from "./data";
import { hasModel } from "./flow/status";
import { DataTable, DetailDialog, type DialogProps } from "./flow/components";
import { date, durationText, money, numeric, pct, ratioText } from "./format";
import {
  comparable,
  isRecord,
  modelQuality,
  usePlots,
  type Plots,
} from "./analysis/data";
import type { HistoryItem, Run } from "./types";

function snapshot(run: Run, plots: Plots) {
  const c = { ...run.config, ...run.source_fields };
  const byName = new Map(plots.channels.map((ch) => [ch.channel, ch]));
  const spend = plots.channels.reduce((sum, ch) => sum + ch.spend, 0);
  const outcome = plots.channels.reduce(
    (sum, ch) => sum + ch.incremental_outcome,
    0,
  );
  const seconds = run.timing.partial.some((i) => i < 7)
    ? NaN
    : Math.round(run.timing.model);
  const range = `${plots.dates[0]} 至 ${plots.dates.at(-1)}`;
  return {
    c,
    byName,
    spend,
    outcome,
    seconds,
    range,
    sales: plots.sales,
    quality: modelQuality(run),
    roi: spend > 0 ? outcome / spend : NaN,
    cash: (v: number) => money(v, c.currency),
  };
}
type Snapshot = ReturnType<typeof snapshot>;
type Format = (v: number) => string;

function settings(a: Snapshot, b: Snapshot, names: string[]) {
  const rows: string[][] = [];
  function setting(
    label: string,
    read: (s: Snapshot) => string,
    always = false,
  ) {
    const x = read(a),
      y = read(b);
    if (always || x !== y) rows.push([label, x, y]);
  }
  setting("目标", ({ c }) => c.kpi_column + " · " + c.currency, true);
  setting("结果范围", (s) => s.range, true);
  setting("影响因素", ({ c }) => c.controls.join(" / ") || "无");
  setting("单独分析", ({ c }) => c.treatments?.join(" / ") || "无");
  setting(
    "按触达频次",
    ({ c }) =>
      c.channels
        .filter((ch) => ch.reach_column)
        .map((ch) => ch.channel)
        .join(" / ") || "无",
  );
  setting("先验", ({ c }) => c.prior_label || "默认或自定义");
  for (const name of names)
    setting(name, ({ c }) => {
      const ch = c.channels.find((ch) => ch.channel === name);
      return ch
        ? [
            ch.impressions_column || ch.reach_column,
            ch.frequency_column,
            ch.spend_column,
          ]
            .filter(Boolean)
            .join(" / ")
        : "未参与";
    });
  const sampling = {
    n_chains: "采样链数",
    n_adapt: "调整步数",
    n_burnin: "预热步数",
    n_keep: "每链样本数",
  };
  for (const [key, label] of Object.entries(sampling))
    setting(label, ({ c }) => String(c.sampling?.[key] ?? "默认"));
  for (const [key, [label]] of Object.entries(modelSettings))
    setting(label, ({ c }) => {
      const params = c.model_options?.hyperparameters;
      const value = isRecord(params) ? params[key] : undefined;
      return String(value ?? "默认");
    });
  return rows;
}

function Report({
  a,
  b,
  related,
}: {
  a: Snapshot;
  b: Snapshot;
  related: boolean;
}) {
  const [metric, setMetric] = useState<"roi" | "mroi" | "spend">("roi");
  const aligned = comparable(a, b);
  const names = [...new Set([...a.byName.keys(), ...b.byName.keys()])];
  function change(x: number, y: number, format: Format) {
    if (!aligned || !Number.isFinite(x) || !Number.isFinite(y)) return "—";
    const delta = x - y;
    if (format(Math.abs(delta)) === format(0)) return format(0);
    return (delta > 0 ? "+" : "") + format(delta);
  }
  const row = (
    label: string,
    x: number,
    y: number,
    left: Format,
    right = left,
    diff = left,
  ) => [label, left(x), right(y), change(x, y, diff)];
  const percent = (v: number) => pct(v, 2);
  const metrics = [
    row(
      "建模耗时",
      a.seconds,
      b.seconds,
      (v) => (v < 0 ? "−" : "") + durationText(Math.abs(v)),
    ),
    row("健康度", a.quality.score, b.quality.score, (v) => numeric(v, 2)),
    row("拟合度 R²", a.quality.r2, b.quality.r2, (v) => numeric(v, 4)),
    row(
      "MAPE",
      a.quality.mape,
      b.quality.mape,
      percent,
      percent,
      (v) => numeric(v * 100, 2) + " 个百分点",
    ),
    row("渠道花费", a.spend, b.spend, a.cash, b.cash),
    row("增量销售额", a.outcome, b.outcome, a.cash, b.cash),
    row("整体 ROI", a.roi, b.roi, ratioText),
  ];
  const channels = names.map((name) => {
    const x = a.byName.get(name)?.[metric] ?? NaN,
      y = b.byName.get(name)?.[metric] ?? NaN;
    const fmt = metric === "spend" ? a.cash : ratioText;
    return [
      name,
      Number.isFinite(x) ? fmt(x) : "未参与",
      Number.isFinite(y)
        ? (metric === "spend" ? b.cash : ratioText)(y)
        : "未参与",
      change(x, y, fmt),
    ];
  });
  return (
    <>
      {!aligned ? (
        <p role="status">目标、币种、日期或实际销售额不同，仅并列展示。</p>
      ) : (
        !related && (
          <p>来自独立任务，日期和实际销售额一致。渠道与参数可能不同。</p>
        )
      )}
      <DataTable
        headers={["指标", "当前", "对照", "当前 − 对照"]}
        rows={metrics}
      />
      <Collapsible trigger="数据范围与配置差异" defaultIsOpen>
        <DataTable
          headers={["设置", "当前", "对照"]}
          rows={settings(a, b, names)}
        />
      </Collapsible>
      <div className="flow-row">
        <h3>渠道对比</h3>
        <Selector
          size="sm"
          label="渠道对比指标"
          isLabelHidden
          value={metric}
          onChange={(v) => {
            if (v === "roi" || v === "mroi" || v === "spend") setMetric(v);
          }}
          options={[
            { value: "roi", label: "投入产出比" },
            { value: "mroi", label: "边际 ROI" },
            { value: "spend", label: "投放花费" },
          ]}
        />
      </div>
      <DataTable headers={["渠道", "当前", "对照", "差值"]} rows={channels} />
    </>
  );
}

const ready = (run?: Run) =>
  hasModel(run) && run?.files.some((f) => f.file.endsWith("-model_plots.json"));
function Results({ run, id }: { run: Run; id: string }) {
  const other = useQuery(runQuery(id));
  const current = usePlots(ready(run) ? run : undefined);
  const comparison = usePlots(ready(other.data) ? other.data : undefined);
  const error = other.error ?? current.error ?? comparison.error;
  if (error) return <p role="alert">{error.message}</p>;
  if (!ready(run) || (other.data && !ready(other.data)))
    return <p>模型结果尚未取回，请在建模完成后再对比。</p>;
  const a = current.data,
    b = comparison.data;
  if (!other.data || !a || !b) return <p role="status">读取结果…</p>;
  if (![a, b].every((p) => p.channels.length && p.sales.length))
    return <p>该任务缺少渠道或销售数据</p>;
  return (
    <Report
      a={snapshot(run, a)}
      b={snapshot(other.data, b)}
      related={
        (other.data.version_root || other.data.id) ===
        (run.version_root || run.id)
      }
    />
  );
}

function Picker({ run, history }: { run: Run; history: HistoryItem[] }) {
  const [picked, setPicked] = useState<string>();
  const root = run.version_root || run.id;
  const candidates = history.filter(
    (t) => t.id !== run.id && t.plots && t.project === run.config.project,
  );
  const related = candidates
    .filter((t) => (t.version_root || t.id) === root)
    .sort((a, b) => b.version - a.version);
  const others = candidates.filter((t) => (t.version_root || t.id) !== root);
  const selected =
    picked ??
    related.find((t) => t.id === run.previous_version)?.id ??
    related[0]?.id;
  const options = (items: HistoryItem[], prefix: string) =>
    items.map((t) => ({
      value: t.id,
      label: `${prefix} · ${t.title}${t.cloud_version ? " · 云端 V" + t.cloud_version : ""} · ${date(t.created)}`,
    }));
  return (
    <>
      <small>
        当前 ·{" "}
        {run.cloud_version
          ? "云端 V" + run.cloud_version
          : "本地 V" + (run.version || 1)}
      </small>
      <h3>{run.config.title}</h3>
      {!candidates.length ? (
        <p>同一项目还没有其他可对比的模型。请先训练一个新版本。</p>
      ) : (
        <>
          <Selector
            label="选择对照版本"
            width="100%"
            value={selected}
            hasSearch
            placeholder="请选择历史模型"
            options={[
              ...options(related, "同一任务"),
              ...options(others, "同项目其他任务"),
            ]}
            onChange={setPicked}
          />
          {selected && <Results run={run} id={selected} key={selected} />}
        </>
      )}
    </>
  );
}

export function Compare({ run, onClose }: DialogProps) {
  const history = useQuery(homeQuery);
  return (
    <DetailDialog title="版本对比" onClose={onClose}>
      {history.error ? (
        <p role="alert">{history.error.message}</p>
      ) : history.data ? (
        <Picker run={run} history={history.data.history} />
      ) : (
        <p role="status">读取可用版本…</p>
      )}
    </DetailDialog>
  );
}
