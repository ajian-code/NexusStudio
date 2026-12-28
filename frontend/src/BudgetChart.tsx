import { Chart } from "./analysis/Chart";
import { compactValue, pct } from "./format";

export type Delta = {
  id: string;
  x: number | null;
  y: number | null;
  diff: number | null;
};

interface BudgetChartProps {
  rows: Delta[];
  base: string;
  plan: string;
  metric: string;
  format: (value: number) => string;
}

export default function BudgetChart({
  rows,
  base,
  plan,
  metric,
  format,
}: BudgetChartProps) {
  const render = (value: unknown) =>
    typeof value === "number" ? format(value) : "—";
  return (
    <Chart
      label={`${base}与${plan}渠道分配对比`}
      height={Math.max(rows.length * 48 + 94, 280)}
      descriptions={rows.map(
        (row) =>
          `${row.id}，${base} ${render(row.x)}，${plan} ${render(row.y)}`,
      )}
      option={{
        grid: {
          left: 4,
          right: 18,
          top: 44,
          bottom: 15,
          outerBoundsMode: "same",
          outerBoundsContain: "axisLabel",
        },
        legend: {},
        tooltip: {
          trigger: "axis",
          renderMode: "richText",
          confine: true,
          valueFormatter: render,
        },
        yAxis: {
          type: "category",
          inverse: true,
          data: rows.map((row) => row.id),
          axisLabel: { width: 110, overflow: "truncate", interval: 0 },
        },
        xAxis: {
          type: "value",
          axisLabel: {
            hideOverlap: true,
            formatter: (n: number) =>
              metric === "share" ? pct(n) : compactValue.format(n),
          },
        },
        series: [
          {
            name: base,
            type: "bar",
            data: rows.map((row) => row.x),
            color: "#98a6bd",
          },
          {
            name: plan,
            type: "bar",
            data: rows.map((row) => row.y),
            color: "#3475ec",
          },
        ],
      }}
    />
  );
}
