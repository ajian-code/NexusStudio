import { Selector } from "@astryxdesign/core/Selector";
import { Button } from "@astryxdesign/core/Button";
import {
  Table,
  TableRow,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableBody,
} from "@astryxdesign/core/Table";
import type { BarSeriesOption, LineSeriesOption } from "echarts/charts";
import { compactValue, money, pct, ratioText } from "../format";
import type { Channel } from "./data";
import { Chart, type PlotOption } from "./Chart";

export function Choice<T extends string>({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: T;
  options: [T, string][];
  change: (value: T) => void;
}) {
  return (
    <Selector
      size="sm"
      variant="secondary"
      label={label}
      isLabelHidden
      value={value}
      width="fit-content"
      hasSearch={options.length > 12}
      options={options.map(([value, label]) => ({ value, label }))}
      onChange={(key) => {
        const next = options.find(([v]) => v === key);
        if (next) change(next[0]);
      }}
    />
  );
}

export function Dot({ color }: { color: string }) {
  return <i className="an-dot" style={{ background: color }} />;
}

export function Key({ color, name }: { color: string; name: string }) {
  return (
    <span className="an-key">
      <Dot color={color} />
      {name}
    </span>
  );
}

export function Meter({
  color,
  portion,
  offset = 0,
}: {
  color: string;
  portion: number;
  offset?: number;
}) {
  return (
    <span className="an-meter" aria-hidden>
      <i
        style={{
          background: color,
          marginLeft: offset * 100 + "%",
          width: Math.min(100, Math.max(0, portion * 100)) + "%",
        }}
      />
    </span>
  );
}

export function Performance({
  channels,
  currency,
  select,
  active,
  hover,
}: {
  channels: Channel[];
  currency: string;
  select: (channel: string) => void;
  active?: string;
  hover?: (channel?: string) => void;
}) {
  const total = channels.reduce((s, c) => s + c.spend, 0);
  return (
    <div className="an-scroll an-table">
      <Table hasHover aria-label="渠道表现">
        <TableHeader>
          <TableRow>
            {[
              "渠道",
              "投放花费",
              "花费占比",
              "增量销售额",
              "投入产出比 ROI",
              "边际 ROI",
            ].map((name) => (
              <TableHeaderCell key={name}>{name}</TableHeaderCell>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {channels.map((c) => (
            <TableRow
              key={c.channel}
              data-active={active === c.channel}
              onPointerEnter={() => hover?.(c.channel)}
              onPointerLeave={() => hover?.()}
              onFocus={() => hover?.(c.channel)}
              onBlur={() => hover?.()}
            >
              <TableCell>
                <Button
                  size="sm"
                  variant="ghost"
                  label={c.channel}
                  icon={<Dot color={c.color} />}
                  onClick={() => select(c.channel)}
                />
              </TableCell>
              <TableCell>{money(c.spend, currency)}</TableCell>
              <TableCell>
                <span className="an-cost">
                  {total > 0 && (
                    <Meter color={c.color} portion={c.spend / total} />
                  )}
                  {pct(c.spend / total)}
                </span>
              </TableCell>
              <TableCell>{money(c.incremental_outcome, currency)}</TableCell>
              <TableCell>
                <b>{ratioText(c.roi)}</b>
              </TableCell>
              <TableCell>{ratioText(c.mroi)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

interface Series {
  name: string;
  color: string;
  values: number[];
  dashed?: boolean;
  spot?: number;
}
interface Plot {
  labels: string[];
  series: Series[];
  format: (v: number) => string;
  tick?: (i: number) => string;
  band?: { color: string; rows: { lo: number; hi: number }[] };
  timeline?: boolean;
  columns?: "paired" | "stacked";
  percent?: boolean;
}

export function plot({
  labels,
  series,
  format,
  tick,
  band,
  timeline,
  columns,
  percent,
}: Plot) {
  const descriptions = labels.map((label, i) => {
    const values = series.map(
      (s) =>
        s.name +
        "  " +
        (Number.isFinite(s.values[i]) ? format(s.values[i]) : "—"),
    );
    if (band)
      values.push(
        `估算区间  ${format(band.rows[i].lo)} – ${format(band.rows[i].hi)}`,
      );
    return [label, ...values].join("\n");
  });
  const lines: (LineSeriesOption | BarSeriesOption)[] = series.map((s) =>
    columns
      ? {
          type: "bar",
          name: s.name,
          data: s.values,
          color: s.color,
          stack: columns === "stacked" ? "contribution" : undefined,
          barMaxWidth: 48,
          emphasis: { focus: "series" },
        }
      : {
          type: "line",
          name: s.name,
          color: s.color,
          smooth: 0.18,
          smoothMonotone: "x",
          lineStyle: {
            width: s.dashed ? 2 : 2.4,
            type: s.dashed ? "dashed" : "solid",
          },
          showAllSymbol: true,
          symbol: "circle",
          symbolSize: 0,
          data: s.values.map((value, i) =>
            i === s.spot
              ? {
                  value,
                  symbolSize: 10,
                  itemStyle: { borderWidth: 2, borderColor: "var(--card)" },
                }
              : value,
          ),
          areaStyle:
            s.spot !== undefined && (timeline || !band)
              ? { opacity: 0.07 }
              : undefined,
        },
  );
  if (band) {
    // Stack the thickness over a transparent lower bound, including intervals crossing zero.
    const bound: LineSeriesOption = {
      type: "line",
      stack: "ci",
      stackStrategy: "all",
      silent: true,
      showSymbol: false,
      lineStyle: { opacity: 0 },
      tooltip: { show: false },
      z: 1,
    };
    lines.push(
      { ...bound, data: band.rows.map((r) => r.lo) },
      {
        ...bound,
        data: band.rows.map((r) => r.hi - r.lo),
        areaStyle: { color: band.color, opacity: 0.16 },
      },
    );
  }
  const option: PlotOption = {
    grid: {
      top: 14,
      left: 8,
      right: 12,
      bottom: timeline ? 64 : 8,
      outerBoundsMode: "same",
      outerBoundsContain: "axisLabel",
    },
    tooltip: {
      trigger: "axis",
      renderMode: "richText",
      confine: true,
      axisPointer: { type: columns ? "shadow" : "line" },
      formatter: (params) =>
        descriptions[(Array.isArray(params) ? params[0] : params)?.dataIndex] ??
        "",
    },
    xAxis: {
      type: "category",
      data: labels,
      boundaryGap: Boolean(columns),
      axisTick: { show: false },
      axisLine: { lineStyle: { color: "var(--line)" } },
      axisLabel: {
        hideOverlap: true,
        formatter: (v: string, i: number) =>
          tick?.(timeline ? labels.indexOf(v) : i) ?? v,
      },
    },
    yAxis: {
      type: "value",
      scale: !columns,
      splitNumber: 4,
      axisLabel: {
        formatter: (v: number) =>
          percent ? pct(v, 0) : compactValue.format(v),
      },
    },
    dataZoom: timeline
      ? [
          {
            type: "slider",
            height: 32,
            bottom: 8,
            minValueSpan: 1,
            showDataShadow: true,
            brushSelect: false,
            handleSize: "110%",
            textStyle: { color: "var(--sub)" },
            borderColor: "var(--line)",
            backgroundColor: "var(--soft)",
            fillerColor: "#3978ed2b",
          },
        ]
      : undefined,
    series: lines,
  };
  return { descriptions, option };
}

export function Columns({ label, ...props }: Plot & { label: string }) {
  return props.labels.length ? (
    <Chart label={label} {...plot(props)} />
  ) : (
    <p>此范围没有可用数据</p>
  );
}
