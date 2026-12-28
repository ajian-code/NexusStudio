import { memo, useMemo, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { CheckCircle2, ChevronRight } from "lucide-react";
import { money, numeric, pct } from "../format";
import { pendingReviews } from "../flow/status";
import type { Run } from "../types";
import {
  baseline,
  estimate,
  hasInterval,
  modelQuality,
  palette,
  type Plots,
  type Sale,
} from "./data";
import { Chart, type Range } from "./Chart";
import { Choice, Columns, Dot, Key, Meter, plot } from "./plots";

const lines = [
  { key: "actual", name: "实际销售额", color: palette[0] },
  { key: "expected", name: "模型估算", color: estimate },
  { key: "baseline", name: "自然基线", color: baseline },
] as const;

interface OverviewProps {
  data: Plots;
  currency: string;
  range: Range;
}

const salesTotal = (rows: Sale[]) =>
  rows.reduce((sum, row) => sum + row.actual, 0);
export const Sales = memo(function Sales({
  data,
  currency,
  range,
  setRange,
}: OverviewProps & { setRange: (r: Range) => void }) {
  const { sales, unit } = data;
  const [hidden, setHidden] = useState<string[]>([]);
  const [band, setBand] = useState(true);
  const n = sales.length,
    [a, b] = range,
    count = b - a + 1;
  const all = sales.every(hasInterval);
  const total = salesTotal(sales.slice(a, b + 1));
  const previous = a >= count ? salesTotal(sales.slice(a - count, a)) : 0;
  const change = previous > 0 ? (total - previous) / previous : null;
  const scene = useMemo(
    () =>
      plot({
        labels: sales.map((s) => s.date),
        tick: (i) =>
          n > 52
            ? sales[i].date.slice(0, 7).replace("-", ".")
            : sales[i].date.slice(5).replace("-", "/"),
        series: lines
          .filter((s) => !hidden.includes(s.key))
          .map((s) => ({
            ...s,
            values: sales.map((row) => row[s.key]),
            dashed: s.key === "expected",
            spot: s.key === "actual" ? n - 1 : undefined,
          })),
        format: (v) => money(v, currency),
        timeline: true,
        band:
          all && band && !hidden.includes("expected")
            ? { color: estimate, rows: sales }
            : undefined,
      }),
    [sales, currency, n, hidden, all, band],
  );
  const dateChoices: [string, string][] = sales.map((s, i) => [
    String(i),
    s.date,
  ]);
  return (
    <Card className="an-card an-sales">
      <div className="an-row">
        <h2>实际销售额</h2>
        <small>{currency}</small>
        <span className="an-space" />
        <SegmentedControl
          size="sm"
          label="图表时间范围"
          value={b === n - 1 ? String(count) : ""}
          onChange={(v) => setRange([n - Number(v), n - 1])}
        >
          {[13, 52]
            .filter((k) => k < n)
            .concat(n)
            .map((k) => (
              <SegmentedControlItem
                key={k}
                label={k === n ? "全部" : `${k} ${unit}`}
                value={String(k)}
              />
            ))}
        </SegmentedControl>
      </div>
      <div className="an-row">
        <strong className="an-total">{money(total, currency)}</strong>
        {change !== null && (
          <span className={change >= 0 ? "an-positive" : "an-negative"}>
            {change > 0 ? "+" : ""}
            {pct(change)} · 较前 {count} {unit}
          </span>
        )}
      </div>
      <div className="an-row an-legend">
        {lines.map((s) => (
          <ToggleButton
            key={s.key}
            size="sm"
            icon={<Dot color={s.color} />}
            label={s.name}
            isPressed={!hidden.includes(s.key)}
            onPressedChange={() =>
              setHidden((prev) =>
                prev.includes(s.key)
                  ? prev.filter((k) => k !== s.key)
                  : prev.length < lines.length - 1
                    ? [...prev, s.key]
                    : prev,
              )
            }
          />
        ))}
        {all && (
          <ToggleButton
            label="估算区间"
            size="sm"
            isDisabled={hidden.includes("expected")}
            isPressed={band}
            onPressedChange={setBand}
          />
        )}
      </div>
      <Chart
        label="按左右方向键查看各期销售额"
        height={300}
        {...scene}
        range={range}
        onRange={setRange}
      />
      <div className="an-row">
        <Choice
          label="图表开始日期"
          options={dateChoices.slice(0, b)}
          value={String(a)}
          change={(v) => setRange([Number(v), b])}
        />
        <small>至</small>
        <Choice
          label="图表结束日期"
          options={dateChoices.slice(a + 1)}
          value={String(b)}
          change={(v) => setRange([a, Number(v)])}
        />
        <small>
          共 {count} {unit}
        </small>
        <span className="an-space" />
        <Button
          label="重置范围"
          variant="ghost"
          className="nx-text"
          size="sm"
          isDisabled={count === n}
          onClick={() => setRange([0, n - 1])}
        />
      </div>
    </Card>
  );
});

export function Insights({
  data,
  run,
  select,
  active,
  hover,
  review,
}: {
  data: Plots;
  run: Run;
  select: (name: string) => void;
  active?: string;
  hover: (name?: string) => void;
  review: () => void;
}) {
  const { score, r2, mape } = modelQuality(run);
  const issues = pendingReviews(run);
  const amount = data.channels.reduce(
    (sum, ch) => sum + ch.incremental_outcome,
    0,
  );
  const valid =
    amount > 0 && data.channels.every((c) => c.incremental_outcome >= 0);
  return (
    <div className="an-stack">
      <ClickableCard
        label="模型健康度 · 查看评审"
        className="an-card an-quality"
        onClick={review}
      >
        <span className="an-row">
          <CheckCircle2 size={17} />
          <b>模型健康度</b>
          <span className="an-space" />
          <small>全训练期</small>
          <ChevronRight size={16} />
        </span>
        <span className="an-row">
          <strong className="an-total">
            {Number.isFinite(score) ? numeric(score, 2) : "—"}
          </strong>
          <small>/ 100</small>
          <span className="an-space" />
          <span className={issues ? "an-warn" : ""}>
            {issues ? `${issues} 项待复核` : "查看评审"}
          </span>
        </span>
        <span className="an-facts">
          <span>
            拟合度 R²<b>{Number.isFinite(r2) ? numeric(r2, 4) : "—"}</b>
          </span>
          <span>
            平均绝对百分比误差<b>{pct(mape, 2)}</b>
          </span>
        </span>
      </ClickableCard>
      <Card className="an-card">
        <div className="an-row">
          <h2>渠道增量销售额</h2>
          <span className="an-space" />
          <small>全训练期</small>
        </div>
        <strong className="an-amount">
          {money(amount, run.config.currency)}
        </strong>
        <div className="an-list">
          {data.channels.map((c) => (
            <ClickableCard
              key={c.channel}
              label={c.channel}
              variant={c.channel === active ? "blue" : "transparent"}
              padding={2}
              aria-pressed={c.channel === active}
              onClick={() => select(c.channel)}
              onPointerEnter={() => hover(c.channel)}
              onPointerLeave={() => hover()}
              onFocus={() => hover(c.channel)}
              onBlur={() => hover()}
            >
              <span className="an-row">
                {c.channel}
                <span className="an-space" />
                <small>
                  {money(c.incremental_outcome, run.config.currency)}
                </small>
                {valid && <b>{pct(c.incremental_outcome / amount)}</b>}
                <ChevronRight size={14} />
              </span>
              {valid && (
                <Meter
                  color={c.color}
                  portion={c.incremental_outcome / amount}
                />
              )}
            </ClickableCard>
          ))}
        </div>
      </Card>
    </div>
  );
}

export const Contributions = memo(function Contributions({
  data,
  currency,
  range,
}: OverviewProps) {
  const [focus, setFocus] = useState("all");
  const [grain, setGrain] = useState("month");
  const [share, setShare] = useState(false);
  const { channels, sales, unit } = data;
  const first = sales[range[0]].date,
    last = sales[range[1]].date;
  const groups = new Map<string, number[]>();
  const totals = channels.map(() => 0);
  for (const { date, i, amount } of data.contributions) {
    if (date < first || date > last) continue;
    const key = grain === "month" ? date.slice(0, 7) : date;
    const values = groups.get(key) ?? channels.map(() => 0);
    values[i] += amount;
    groups.set(key, values);
    totals[i] += amount;
  }
  const whole = totals.reduce((sum, n) => sum + n, 0);
  const sorted = channels
    .map((_, i) => i)
    .sort((a, b) => totals[b] - totals[a]);
  const labels = Array.from(groups.keys()).sort();
  const order = focus === "all" ? sorted.slice(0, 4) : [Number(focus)];
  const keys = order.map((i) => ({
    name: channels[i].channel,
    color: channels[i].color,
    indices: [i],
  }));
  if (focus === "all" && sorted.length > 4)
    keys.push({ name: "其他渠道", color: baseline, indices: sorted.slice(4) });
  const series = keys.map((k) => ({
    ...k,
    values: labels.map((label) => {
      const values = groups.get(label) ?? [];
      const amount = k.indices.reduce((sum, i) => sum + values[i], 0);
      const total = values.reduce((sum, n) => sum + n, 0);
      return share ? (total ? amount / total : 0) : amount;
    }),
  }));
  const options: [string, string][] = channels.map((c, i) => [
    String(i),
    c.channel,
  ]);
  return (
    <Card className="an-card">
      <div className="an-row">
        <h2>渠道贡献趋势</h2>
        <span className="an-space" />
        <Choice
          label="贡献渠道"
          value={focus}
          change={setFocus}
          options={[["all", "全部付费渠道"], ...options]}
        />
        <Choice
          label="贡献时间粒度"
          value={grain}
          change={setGrain}
          options={[
            ["month", "按月"],
            ["period", "按" + unit],
          ]}
        />
      </div>
      <small>
        {first} 至 {last} ·{" "}
        {share ? "占付费渠道增量的比例" : "随上方时间范围变化"}
      </small>
      <div className="an-row">
        <strong className="an-amount">
          {share && focus !== "all"
            ? pct(totals[Number(focus)] / whole)
            : money(focus === "all" ? whole : totals[Number(focus)], currency)}
        </strong>
        <span className="an-space" />
        <Button
          label={share ? "查看金额" : "查看占比"}
          size="sm"
          variant="ghost"
          aria-pressed={share}
          onClick={() => setShare(!share)}
        />
      </div>
      <Columns
        label={share ? "各期渠道贡献占比" : "各期渠道增量销售额"}
        labels={labels}
        series={series}
        columns="stacked"
        percent={share}
        format={(v) => (share ? pct(v) : money(v, currency))}
      />
      <div className="an-row an-legend">
        {keys.map((k, i) =>
          i === order.length ? (
            <Key key={i} {...k} />
          ) : (
            <Button
              size="sm"
              variant="ghost"
              key={i}
              label={k.name}
              icon={<Dot color={k.color} />}
              onClick={() => setFocus(String(order[i]))}
            />
          ),
        )}
        {focus !== "all" && (
          <Button
            size="sm"
            variant="ghost"
            label="显示全部"
            onClick={() => setFocus("all")}
          />
        )}
      </div>
    </Card>
  );
});

export function SpendShares({
  data,
  select,
}: {
  data: Plots;
  select: (name: string) => void;
}) {
  const [metric, setMetric] = useState<"outcome" | "spend" | "gap">("outcome");
  const top = Math.max(
    0.001,
    ...data.pairs.flatMap((p) => [p.spend, p.outcome]),
  );
  return (
    <Card className="an-card">
      <div className="an-row">
        <h2>花费与贡献</h2>
        <span className="an-space" />
        <Choice
          label="对比排序"
          value={metric}
          change={setMetric}
          options={[
            ["outcome", "贡献占比"],
            ["spend", "花费占比"],
            ["gap", "占比差值"],
          ]}
        />
      </div>
      <small>全训练期 · 付费渠道合计为 100%</small>
      <div className="an-row">
        <Key color={baseline} name="花费占比" />
        <Key color={palette[0]} name="增量销售额占比" />
      </div>
      <div className="an-list">
        {[...data.pairs]
          .sort((a, b) => b[metric] - a[metric])
          .map((p) => (
            <ClickableCard
              key={p.channel}
              label={p.channel}
              variant="transparent"
              padding={2}
              onClick={() => select(p.channel)}
            >
              <div className="an-pair">
                <b>{p.channel}</b>
                <span>
                  <Meter color={baseline} portion={p.spend / top} />
                  <Meter color={palette[0]} portion={p.outcome / top} />
                </span>
                <span>
                  {pct(p.spend)}
                  <b>{pct(p.outcome)}</b>
                </span>
              </div>
            </ClickableCard>
          ))}
      </div>
    </Card>
  );
}
