import { useMemo, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import { Slider } from "@astryxdesign/core/Slider";
import { money, numeric, compactValue, ratioText, pct } from "../format";
import {
  baseline,
  hasInterval,
  palette,
  type Channel,
  type Plots,
} from "./data";
import { Choice, Columns, Key, Meter, plot } from "./plots";
import { Chart, type PlotOption } from "./Chart";

type Metric = "roi" | "mroi" | "spend" | "incremental_outcome";
interface ChannelsProps {
  data: Plots;
  active: Channel;
  currency: string;
  select: (name: string) => void;
}

export function Ranking({ data, active, currency, select }: ChannelsProps) {
  const [metric, setMetric] = useState<Metric>("roi");
  const values = data.channels.map((c) => c[metric]).filter(Number.isFinite);
  const min = Math.min(0, ...values),
    span = Math.max(0, ...values) - min || 1;
  return (
    <Card className="an-card">
      <div className="an-row">
        <h2>渠道排名</h2>
        <span className="an-space" />
        <Choice
          label="排名指标"
          value={metric}
          change={setMetric}
          options={[
            ["roi", "投入产出比"],
            ["mroi", "边际 ROI"],
            ["spend", "投放花费"],
            ["incremental_outcome", "增量销售额"],
          ]}
        />
      </div>
      <div className="an-list an-rank">
        {[...data.channels]
          .sort((a, b) => b[metric] - a[metric])
          .map((c) => (
            <ClickableCard
              label={c.channel}
              key={c.channel}
              variant={active === c ? "blue" : "transparent"}
              padding={3}
              aria-pressed={active === c}
              onClick={() => select(c.channel)}
            >
              <span className="an-row">
                {c.channel}
                <span className="an-space" />
                <b>
                  {metric.endsWith("roi")
                    ? ratioText(c[metric])
                    : money(c[metric], currency)}
                </b>
              </span>
              {Number.isFinite(c[metric]) && (
                <Meter
                  color={c.color}
                  portion={Math.abs(c[metric]) / span}
                  offset={(Math.min(0, c[metric]) - min) / span}
                />
              )}
            </ClickableCard>
          ))}
      </div>
    </Card>
  );
}

export function Response({
  data,
  active,
  currency,
  select,
  frequency,
  setFrequency,
}: ChannelsProps & {
  frequency: boolean;
  setFrequency: (value: boolean) => void;
}) {
  const [band, setBand] = useState(false);
  const eligible = data.channels.filter((c) =>
    data.frequency.some((r) => r.channel === c.channel),
  );
  const rows = useMemo(
    () =>
      (frequency ? data.frequency : data.response)
        .filter((r) => r.channel === active.channel)
        .sort((a, b) => a.x - b.x),
    [frequency, data, active],
  );
  return (
    <Card className="an-card">
      <div className="an-row">
        <h2>投放回报曲线</h2>
        <span className="an-space" />
        {eligible.length > 0 && (
          <Choice
            label="曲线类型"
            value={frequency ? "frequency" : "spend"}
            options={[
              ["spend", "投放花费"],
              ["frequency", "最佳频次"],
            ]}
            change={(value) => {
              if (value === "frequency" && !eligible.includes(active))
                select(eligible[0].channel);
              setFrequency(value === "frequency");
            }}
          />
        )}
        <Choice
          label="选择渠道"
          value={active.channel}
          change={select}
          options={(frequency ? eligible : data.channels).map((c) => [
            c.channel,
            c.channel,
          ])}
        />
      </div>
      <div className="an-facts">
        <span>
          当前花费<b>{money(active.spend, currency)}</b>
        </span>
        <span>
          增量销售额<b>{money(active.incremental_outcome, currency)}</b>
        </span>
        <span>
          投入产出比 ROI<b>{ratioText(active.roi)}</b>
        </span>
        <span>
          边际 ROI<b>{ratioText(active.mroi)}</b>
        </span>
      </div>
      <div className="an-row">
        <small>
          {frequency ? "每周人均触达次数与 ROI" : "全训练期 · 花费与增量销售额"}
        </small>
        <span className="an-space" />
        {rows.length > 0 && rows.every(hasInterval) && (
          <ToggleButton
            size="sm"
            label="估算区间"
            isPressed={band}
            onPressedChange={setBand}
          />
        )}
      </div>
      {rows.length ? (
        <Probe
          key={active.channel + frequency}
          rows={rows}
          band={band}
          frequency={frequency}
          currency={currency}
          color={active.color}
        />
      ) : (
        <p>该渠道没有回报曲线数据</p>
      )}
    </Card>
  );
}

function Probe({
  rows,
  frequency,
  band,
  currency,
  color,
}: {
  rows: Plots["response"];
  frequency: boolean;
  band: boolean;
  currency: string;
  color: string;
}) {
  const origin = rows.findIndex((r) => r.origin);
  const [cursor, setCursor] = useState(Math.max(0, origin));
  const scene = useMemo(() => {
    const labels = rows.map((r) =>
      frequency ? numeric(r.x, 1) + " 次" : money(r.x, currency),
    );
    return {
      labels,
      ...plot({
        labels,
        tick: (i) => compactValue.format(rows[i].x),
        format: (v) => (frequency ? ratioText(v) : money(v, currency)),
        series: [
          {
            name: frequency ? "投入产出比" : "增量销售额",
            color,
            values: rows.map((r) => r.value),
            spot: origin,
          },
        ],
        band: band && rows.every(hasInterval) ? { color, rows } : undefined,
      }),
    };
  }, [rows, frequency, currency, color, origin, band]);
  const readout = (i: number) =>
    frequency
      ? `${scene.labels[i]}/周 · ROI ${ratioText(rows[i].value)}`
      : `花费 ${scene.labels[i]} · 增量 ${money(rows[i].value, currency)}`;
  return (
    <>
      <Chart
        {...scene}
        label="投放回报曲线"
        onPoint={setCursor}
        cursor={cursor}
      />
      {rows.length > 1 && (
        <>
          <div className="an-row">
            <b>{readout(cursor)}</b>
            <span className="an-space" />
            {origin >= 0 && (
              <Button
                label={(frequency ? "最佳 " : "当前 ") + scene.labels[origin]}
                size="sm"
                variant="ghost"
                onClick={() => setCursor(origin)}
              />
            )}
          </div>
          <Slider
            label={frequency ? "每周人均触达次数" : "调整花费查看估算回报"}
            isLabelHidden
            value={cursor}
            min={0}
            max={rows.length - 1}
            step={1}
            formatValue={readout}
            onChange={setCursor}
          />
        </>
      )}
    </>
  );
}

export function Bubbles({ data, active, select, currency }: ChannelsProps) {
  const [metric, setMetric] = useState<"mroi" | "incremental_outcome">("mroi");
  const [index, setIndex] = useState<number>();
  const { points, descriptions, option } = useMemo(() => {
    const points = data.channels
      .filter((c) => [c.spend, c.roi, c[metric]].every(Number.isFinite))
      .sort((a, b) => b.spend - a.spend);
    const max = Math.max(1, ...points.map((c) => c.spend));
    const descriptions = points.map((c) =>
      [
        c.channel,
        `ROI ${ratioText(c.roi)}`,
        metric === "mroi"
          ? `边际 ROI ${ratioText(c.mroi)}`
          : `增量销售额 ${money(c[metric], currency)}`,
        `花费 ${money(c.spend, currency)}`,
      ].join(" · "),
    );
    const axis = {
      type: "value" as const,
      splitNumber: 4,
      axisLabel: { formatter: (v: number) => compactValue.format(v) },
    };
    const option: PlotOption = {
      grid: {
        left: 10,
        top: 24,
        right: 26,
        bottom: 6,
        outerBoundsMode: "same",
        outerBoundsContain: "axisLabel",
      },
      xAxis: axis,
      yAxis: axis,
      series: [
        {
          type: "scatter",
          data: points.map((c) => ({
            name: c.channel,
            value: [c.roi, c[metric]],
            symbolSize: 12 + 25 * Math.sqrt(Math.max(0, c.spend) / max),
            itemStyle: {
              color: c.color,
              borderWidth: c === active ? 2 : 0,
              borderColor: "var(--ink)",
            },
          })),
        },
      ],
    };
    return { points, descriptions, option };
  }, [data, active, currency, metric]);
  const pick = (i: number) => select(points[i].channel);
  return (
    <Card className="an-card">
      <div className="an-row">
        <h2>渠道效率</h2>
        <span className="an-space" />
        <Choice
          label="纵轴指标"
          value={metric}
          change={(v) => {
            setIndex(undefined);
            setMetric(v);
          }}
          options={[
            ["mroi", "边际 ROI"],
            ["incremental_outcome", "增量销售额"],
          ]}
        />
      </div>
      <small>全训练期 · 气泡越大，花费越高</small>
      {points.length ? (
        <>
          <div>
            {descriptions[index ?? Math.max(0, points.indexOf(active))]}
          </div>
          <Chart
            label="渠道效率，按方向键切换渠道，回车选择"
            {...{ option, descriptions }}
            onHover={setIndex}
            onPick={pick}
          />
          <small>投入产出比 ROI →</small>
        </>
      ) : (
        <p>暂无数据</p>
      )}
    </Card>
  );
}

function Distribution({
  data,
  active,
}: Pick<ChannelsProps, "data" | "active">) {
  const [name, setName] = useState(active.channel);
  const choices = Array.from(new Set(data.samples.map((r) => r.channel)));
  const samples = data.samples.filter((r) => r.channel === name);
  const lo = Math.floor(samples.reduce((n, r) => Math.min(n, r.value), 0));
  const hi = Math.ceil(samples.reduce((n, r) => Math.max(n, r.value), 0));
  const width = (hi - lo || 1) / 20;
  const edge = (i: number) => numeric(lo + i * width, 2);
  const labels = Array.from(
    { length: 20 },
    (_, i) => `${edge(i)}–${edge(i + 1)}`,
  );
  const series = [true, false].map((prior) => {
    const values = labels.map(() => 0),
      rows = samples.filter((r) => r.prior === prior);
    for (const row of rows)
      values[Math.min(19, Math.floor((row.value - lo) / width))] +=
        1 / rows.length;
    return {
      name: prior ? "训练前" : "训练后",
      color: prior ? baseline : palette[0],
      values,
      count: rows.length,
    };
  });
  return (
    <>
      <div className="an-row">
        {series.map((s) => (
          <Key {...s} key={s.name} />
        ))}
        <span className="an-space" />
        <Choice
          label="分布渠道"
          value={name}
          change={setName}
          options={choices.map((k) => [k, k])}
        />
      </div>
      <small>横轴为 ROI，纵轴为落在该区间的样本占比</small>
      {!samples.length ? (
        <p>{name} 没有训练前后分布，请选择其他渠道。</p>
      ) : series.some((s) => !s.count) ? (
        <p>缺少训练前后对比数据</p>
      ) : (
        <Columns
          label="训练前后 ROI 分布"
          columns="paired"
          percent
          labels={labels}
          series={series}
          tick={edge}
          format={(v) => pct(v)}
        />
      )}
    </>
  );
}

export function Uncertainty({ data, active, select }: ChannelsProps) {
  const { intervals, samples, level } = data;
  const [view, setView] = useState(intervals.length ? "range" : "density");
  const options: [string, string][] = [];
  if (intervals.length) options.push(["range", `ROI ${level ?? ""} 可信区间`]);
  if (samples.length) options.push(["density", "训练前后分布"]);
  if (!options.length) return null;
  const min = Math.min(0, ...intervals.map((r) => r.lo)),
    span = Math.max(...intervals.map((r) => r.hi)) - min || 1;
  return (
    <Card className="an-card">
      <div className="an-row">
        <h2>回报的不确定性</h2>
        <span className="an-space" />
        <Choice
          label="回报图表"
          value={view}
          change={setView}
          options={options}
        />
      </div>
      {view === "range" ? (
        <>
          <small>全训练期 · 圆点是估算值，横线越长，不确定性越大</small>
          <div className="an-list">
            {intervals.map((r) => (
              <ClickableCard
                key={r.channel}
                label={r.channel}
                variant={r.channel === active.channel ? "blue" : "transparent"}
                padding={2}
                aria-pressed={r.channel === active.channel}
                onClick={() => select(r.channel)}
              >
                <div className="an-pair">
                  <b>{r.channel}</b>
                  <span className="an-interval">
                    <Meter
                      portion={(r.hi - r.lo) / span}
                      offset={(r.lo - min) / span}
                      color={palette[0]}
                    />
                    <i style={{ left: ((r.roi - min) / span) * 100 + "%" }} />
                  </span>
                  <span>
                    <b>{ratioText(r.roi)}</b>
                    {numeric(r.lo, 2)} – {numeric(r.hi, 2)}
                  </span>
                </div>
              </ClickableCard>
            ))}
          </div>
        </>
      ) : (
        <Distribution key={active.channel} data={data} active={active} />
      )}
    </Card>
  );
}
