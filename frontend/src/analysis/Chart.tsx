import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  init,
  use,
  type ECharts,
  type EChartsCoreOption,
  type ComposeOption,
} from "echarts/core";
import {
  BarChart,
  LineChart,
  ScatterChart,
  type BarSeriesOption,
  type LineSeriesOption,
  type ScatterSeriesOption,
} from "echarts/charts";
import {
  DataZoomComponent,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  type DataZoomComponentOption,
  type GridComponentOption,
  type TooltipComponentOption,
} from "echarts/components";
import { SVGRenderer } from "echarts/renderers";

use([
  BarChart,
  LineChart,
  ScatterChart,
  DataZoomComponent,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  SVGRenderer,
]);

export type PlotOption = ComposeOption<
  | BarSeriesOption
  | LineSeriesOption
  | ScatterSeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | DataZoomComponentOption
>;
export type Range = [number, number];

interface ChartProps {
  option: EChartsCoreOption;
  label: string;
  height?: number;
  descriptions?: string[];
  range?: Range;
  onRange?: (range: Range) => void;
  cursor?: number;
  onPoint?: (index: number) => void;
  onPick?: (index: number) => void;
  onHover?: (index: number | undefined) => void;
}

const axis = {
  axisLabel: { color: "var(--sub)" },
  splitLine: { lineStyle: { color: "var(--line)" } },
};
const theme = {
  textStyle: { color: "var(--sub)" },
  categoryAxis: axis,
  valueAxis: axis,
  legend: { textStyle: { color: "var(--sub)" } },
};

// ECharts owns the drawing surface. Keep one instance through pointer drags and React renders.
export function Chart({
  option,
  label,
  height = 260,
  descriptions,
  range,
  onRange,
  cursor,
  onPoint,
  onPick,
  onHover,
}: ChartProps) {
  const node = useRef<HTMLDivElement>(null);
  const chart = useRef<ECharts | null>(null);
  const [index, setIndex] = useState<number>();
  const [start, end] = range ?? [0, (descriptions?.length ?? 1) - 1];
  const current = Math.max(start, Math.min(end, cursor ?? index ?? end));

  const zoom = useEffectEvent((event: unknown) => {
    if (
      !descriptions ||
      !onRange ||
      !event ||
      typeof event !== "object" ||
      !("start" in event) ||
      !("end" in event) ||
      typeof event.start !== "number" ||
      typeof event.end !== "number"
    )
      return;
    const scale = (descriptions.length - 1) / 100;
    const a = Math.round(event.start * scale),
      b = Math.round(event.end * scale);
    if (a < b && (a !== start || b !== end)) onRange([a, b]);
  });
  const inspect = useEffectEvent((event: unknown) => {
    if (
      !event ||
      typeof event !== "object" ||
      !("axesInfo" in event) ||
      !Array.isArray(event.axesInfo)
    )
      return;
    const point: unknown = event.axesInfo[0]?.value;
    if (typeof point !== "number" || !descriptions?.[point]) return;
    setIndex(point);
    onPoint?.(point);
  });
  const click = useEffectEvent((event: { dataIndex: number }) =>
    onPick?.(event.dataIndex),
  );
  const hover = useEffectEvent((event?: { dataIndex: number }) =>
    onHover?.(event?.dataIndex),
  );
  useEffect(() => {
    const element = node.current;
    if (!element) return;
    const instance = init(element, theme, { renderer: "svg" });
    chart.current = instance;
    instance.on("datazoom", zoom);
    instance.on("updateAxisPointer", inspect);
    instance.on("click", click);
    instance.on("mouseover", hover);
    instance.on("mouseout", () => hover());
    const resize = new ResizeObserver(() => instance.resize());
    resize.observe(element);
    return () => {
      resize.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, []);
  useEffect(() => {
    chart.current?.setOption(
      { animation: false, ...option },
      { notMerge: true },
    );
  }, [option]);
  useEffect(() => {
    if (onRange)
      chart.current?.dispatchAction(
        { type: "dataZoom", startValue: start, endValue: end },
        { silent: true },
      );
  }, [start, end, option, onRange]);
  useEffect(() => {
    if (cursor !== undefined && cursor !== index) {
      chart.current?.dispatchAction({
        type: "showTip",
        seriesIndex: 0,
        dataIndex: cursor,
      });
    }
  }, [cursor, index]);

  function show(i: number) {
    const next = Math.min(end, Math.max(start, i));
    setIndex(next);
    onPoint?.(next);
    onHover?.(next);
    chart.current?.dispatchAction({
      type: "showTip",
      seriesIndex: 0,
      dataIndex: next,
    });
  }
  function hide() {
    chart.current?.dispatchAction({ type: "hideTip" });
    onHover?.(undefined);
  }
  const keyboard = descriptions && descriptions.length > 0;
  return (
    <div
      ref={node}
      style={{ height, minWidth: 0, width: "100%" }}
      role={keyboard ? "slider" : "img"}
      aria-label={label}
      tabIndex={keyboard ? 0 : undefined}
      aria-valuemin={keyboard ? start + 1 : undefined}
      aria-valuemax={keyboard ? end + 1 : undefined}
      aria-valuenow={keyboard ? current + 1 : undefined}
      aria-valuetext={descriptions?.[current]}
      onFocus={() => keyboard && show(current)}
      onBlur={hide}
      onKeyDown={(event) => {
        if (!keyboard) return;
        switch (event.key) {
          case "ArrowLeft":
          case "ArrowDown":
            show(current - 1);
            break;
          case "ArrowRight":
          case "ArrowUp":
            show(current + 1);
            break;
          case "Home":
            show(start);
            break;
          case "End":
            show(end);
            break;
          case "Escape":
            hide();
            break;
          case "Enter":
          case " ":
            if (onPick) onPick(current);
            else return;
            break;
          default:
            return;
        }
        event.preventDefault();
      }}
    />
  );
}
