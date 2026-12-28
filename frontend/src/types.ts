import type { PreparedBundle, PriorRow } from "./imports";

export interface Channel {
  channel: string;
  spend_column: string;
  impressions_column?: string;
  reach_column?: string;
  frequency_column?: string;
}
export interface FieldMapping {
  time_column: string;
  kpi_column: string;
  channels: Channel[];
  controls: string[];
  treatments: string[];
}
export interface Config extends FieldMapping {
  title: string;
  project: string;
  location: string;
  source: string;
  currency: string;
  first?: string | null;
  last?: string | null;
  sampling: Record<string, number>;
  model_options: Record<string, unknown>;
  platform_prior?: PriorRow[] | null;
  dimension_label?: string;
  prior_label?: string;
}
export type Status =
  | "ready"
  | "running"
  | "sending"
  | "done"
  | "stopped"
  | "error";
export interface Timing {
  groups: number[];
  steps: (number | null)[];
  model: number;
  budget: number;
  partial: number[];
}
export interface TaskSummary {
  index: number;
  steps: (Pick<Step, "group" | "label" | "method" | "finished" | "cancel"> & {
    error: boolean;
    operation: boolean;
  })[];
  node_mode: boolean;
  reuse_workspace: boolean;
  file_count: number;
  local: boolean;
  budget: boolean;
  plans: number;
}
export type TaskProgress =
  | Run
  | (TaskSummary & {
      status: Status;
      execution: boolean;
      training_state?: string | null;
    });
export interface HistoryItem {
  summary?: TaskSummary;
  id: string;
  title: string;
  project: string;
  table: string;
  status: Status;
  active: boolean;
  training_state?: string | null;
  created: number;
  timing: Timing;
  version_root: string;
  version: number;
  cloud_version?: number | string | null;
  plots: boolean;
}
export interface Home {
  token: string;
  versioning: boolean;
  sdk_available: boolean;
  history: HistoryItem[];
  project: string;
  location: string;
}
export interface Step {
  method: string;
  label: string;
  group: number;
  started?: number;
  finished?: number;
  stopped_at?: number;
  idle?: number;
  job_id?: string;
  cancel?: boolean;
  operation?: string;
  error?: string;
  kind?: string;
  artifact?: {
    name: string;
    mime_type?: string;
    type_?: string;
    type?: string;
    display_name?: string;
    size_bytes?: number | string;
  };
  parameters?: Record<string, unknown>;
  request?: Record<string, unknown> & { request_id?: string };
  result?: Record<string, unknown>;
}
export interface ResultFile {
  file: string;
  bytes: number;
  sha256: string;
}
export interface Run {
  id: string;
  created: number;
  updated?: number;
  revision: number;
  index: number;
  status: Status;
  config: Config;
  steps: Step[];
  files: ResultFile[];
  columns: string[];
  source_fields?: Partial<FieldMapping>;
  source_names?: Record<string, string>;
  workspace_columns?: string[];
  parent: string;
  workspace: string;
  table: string;
  dataset?: string;
  model_id?: string;
  model?: string;
  file_label?: string;
  rows: number | null;
  mapping: Record<string, unknown>;
  spec: Record<string, unknown>;
  timing: Timing;
  training_state?: string;
  validation?: string;
  version?: number;
  version_root?: string;
  previous_version?: string;
  data_notes?: string[];
  base_title?: string;
  cloud_version?: string | number | null;
  reuse_workspace?: boolean;
  node_mode?: boolean;
  execution?: {
    id: string;
    mode: "auto" | "node";
    cancel?: boolean;
    pause_at?: number;
  };
  next_request?: Record<string, unknown>;
  can_plan: boolean;
  can_retry_inference: boolean;
  can_use_report: boolean;
  budget?: number | null;
  budget_history?: Step[];
}
export interface DraftSeed {
  local: boolean;
  project: string;
  location: string;
  source?: string;
  title?: string;
  columns?: string[];
  task?: Run;
  files?: File[];
  bundle?: PreparedBundle;
  edit?: {
    kind: string;
    columns: string[];
    fork?: boolean;
    rerun?: boolean;
    revision?: number;
  };
}
export type Execute = (options: {
  mode?: "auto" | "node";
  cancel?: boolean;
  pause?: boolean;
  approve?: boolean;
  budget?: number;
  use_report?: boolean;
  scenario?: object;
}) => Promise<void>;
