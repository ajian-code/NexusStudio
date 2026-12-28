import type { Channel, FieldMapping } from "../types";

export interface DimensionRow {
  sheet: string;
  varname: string;
  mappingname?: string;
  spdname?: string;
  datatype?: string;
  unit?: string;
}

export interface PriorRow {
  varname: string;
  roi_m_mu: number;
  roi_m_sigma: number;
  alpha_m_left: number;
  alpha_m_right: number;
  slope_m_loc: number;
  ec_m_loc: number;
  ec_m_scale: number;
  ec_m_low: number;
  ec_m_high: number;
  mean_pct?: number | null;
  dev?: number | null;
}

export interface ImportBundle {
  text: string;
  cube: { label: string };
  dimension: { label: string; rows: DimensionRow[] };
  prior: { label: string; rows: PriorRow[] };
}

type Alternative = Required<
  Pick<Channel, "impressions_column" | "reach_column" | "frequency_column">
>;

export interface PlatformPlan {
  rows: number;
  columns: string[];
  title: string;
  note: string;
  mapping: FieldMapping;
  alternatives: Record<string, Alternative>;
  frequency_ranges: Record<string, [number, number]>;
  excluded: [string, string][];
  duplicate_count: number;
  csv?: string;
}

export interface PreparedBundle extends ImportBundle {
  file: Blob;
  plan: PlatformPlan;
}

/** With several sheets the first request returns only names, never a guessed sheet. */
export type ExcelResult =
  | { names: string[]; text?: undefined }
  | { names: string[] | null; text: string };

export type CompanionRole = "dimension" | "prior";

export type ImportRequest =
  | { kind: "excel"; file: File; index?: number }
  | { kind: CompanionRole; file: File }
  | { kind: "bundle"; files: readonly File[]; probe: boolean };

export interface ImportResults {
  excel: ExcelResult;
  dimension: DimensionRow[];
  prior: PriorRow[];
  bundle: ImportBundle | null;
}

export type ImportReply<K extends keyof ImportResults = keyof ImportResults> =
  | { [P in K]: { kind: P; result: ImportResults[P] } }[K]
  | { error: string };
