import { api } from "../controllers/api.ts";
import type {
  DimensionRow,
  ImportBundle,
  PlatformPlan,
  PreparedBundle,
} from "./types";

export async function recognizeCube(
  file: Blob,
  dimension: DimensionRow[] = [],
  signal?: AbortSignal,
) {
  const body = new FormData();
  body.append("file", file, "datacube.csv");
  body.append("dimension", JSON.stringify(dimension));
  const plan = await api<PlatformPlan>("platform", body, signal);
  // Only substitute impressions if derived frequency has no active periods.
  plan.mapping.channels = plan.mapping.channels.map((ch) => {
    if (!ch.frequency_column) return ch;
    const range = plan.frequency_ranges[ch.frequency_column];
    const pair = plan.alternatives[ch.channel];
    if (!range || range[1] > 0 || !pair) return ch;
    plan.note = [plan.note, ch.channel + " 没有有效触达人数，已使用展示次数"]
      .filter(Boolean)
      .join("。");
    return {
      channel: ch.channel,
      impressions_column: pair.impressions_column,
      spend_column: ch.spend_column,
    };
  });
  return plan;
}

export async function prepareBundle(
  data: ImportBundle,
  signal?: AbortSignal,
): Promise<PreparedBundle> {
  const file = new Blob([data.text], { type: "text/csv" });
  const plan = await recognizeCube(file, data.dimension.rows, signal);
  return { ...data, file, plan };
}

export function bundleSummary({ plan }: PreparedBundle): string {
  const { channels, controls, treatments } = plan.mapping;
  return `${plan.rows} 条记录 · ${channels.length} 个广告渠道 · ${controls.length + treatments.length} 项其他影响因素`;
}

export function bundleNames({
  cube,
  dimension,
  prior,
}: ImportBundle): [string, string][] {
  return [
    ["Datacube", cube.label],
    ["Dimension", dimension.label],
    ["Prior", prior.label],
  ];
}
