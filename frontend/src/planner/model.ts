import type { Run, Step } from "../types";
import { numeric } from "../format.ts";

type CalendarDate = { year: number; month: number; day: number };
export type Bounds = {
  lower_spend_shift_ratio?: number;
  upper_spend_shift_ratio?: number;
};
export type Parameters = {
  initial_budget?: number | null;
  flexible?: boolean;
  target_roi?: number;
  target_mroi?: number;
  start_date?: CalendarDate;
  end_date?: CalendarDate;
  channel_constraints?: Record<string, Bounds>;
};
export type Metrics = { budget: number; outcome?: number; roi?: number };
export type Allocation = { channel_id: string } & Partial<
  Record<
    `${"optimized" | "non_optimized"}_${"spend" | "outcome" | "roi"}`,
    number
  >
>;
type PlanResult = {
  optimized_total_metrics: Metrics;
  non_optimized_total_metrics: Metrics;
  channel_results: Allocation[];
};
export type Plan = Step & { result: PlanResult; finished: number };

export function settings(step: Step): Parameters {
  const request = step.request as
    | { infer_parameters?: Parameters; budget?: number }
    | undefined;
  return (
    step.parameters ??
    request?.infer_parameters ?? { initial_budget: request?.budget }
  );
}

export function iso(d?: CalendarDate) {
  return d
    ? [
        d.year,
        String(d.month).padStart(2, "0"),
        String(d.day).padStart(2, "0"),
      ].join("-")
    : "";
}

export function limits(run: Run) {
  const period = run.steps.find((s) => s.method === "get_model")?.result
    ?.effective_training_period as
    | { first_date: CalendarDate; last_date: CalendarDate }
    | undefined;
  const model = run.steps.findLast(
    (s) => s.method === "run_model_scenario_planning" && s.result,
  )?.result?.model as { scenario_planning_params?: Bounds } | undefined;
  const lower = model?.scenario_planning_params?.lower_spend_shift_ratio;
  const upper = model?.scenario_planning_params?.upper_spend_shift_ratio;
  return {
    first: iso(period?.first_date),
    last: iso(period?.last_date),
    bounds:
      lower != null &&
      upper != null &&
      Number.isFinite(lower) &&
      Number.isFinite(upper)
        ? { lower, upper }
        : null,
  };
}

export function period(p: Parameters, full: string) {
  return p.start_date ? `${iso(p.start_date)} 至 ${iso(p.end_date)}` : full;
}

export function ratio(n: number) {
  return numeric(n, 3) + "×";
}

export function goal(p: Parameters) {
  if (p.target_roi != null) return "目标 ROI " + ratio(p.target_roi);
  if (p.target_mroi != null) return "目标边际 ROI " + ratio(p.target_mroi);
  return "固定预算";
}

export function signed(n: number, format: (value: number) => string) {
  return Math.abs(n) < 0.000001
    ? "持平"
    : (n > 0 ? "+" : "−") + format(Math.abs(n));
}

export function records(run: Run) {
  return [...(run.budget_history ?? []), ...run.steps];
}

export function isPlan(step: Step) {
  return step.method === "infer_model" || step.method === "run_connector";
}

function completed(step: Step): step is Plan {
  const channels = step.result?.channel_results;
  return Boolean(step.finished && Array.isArray(channels) && channels.length);
}

export function results(run: Run) {
  return records(run).filter(completed);
}

type AttemptStatus = "done" | "cancelled" | "failed" | "running" | "paused";

export function attempts(run: Run) {
  const current = run.steps[run.index];
  return records(run).flatMap((plan) => {
    if (!isPlan(plan)) return [];
    // While Google prepares the scenario the final inference has no request yet.
    if (
      !plan.request &&
      (plan !== run.steps.at(-1) ||
        current?.group !== 7 ||
        (!run.execution && !current.started))
    )
      return [];
    const progress = plan.request ? plan : current;
    const status: AttemptStatus = completed(plan)
      ? "done"
      : progress.cancel && !run.execution
        ? "cancelled"
        : progress.error
          ? "failed"
          : run.execution || ["running", "sending"].includes(run.status)
            ? "running"
            : "paused";
    const original = plan.result?.non_optimized_total_metrics as
      | Metrics
      | undefined;
    return [
      {
        key: String(plan.request?.request_id ?? ""),
        title: plan.label,
        started: progress.started || run.updated || run.created,
        budget: settings(plan).initial_budget ?? original?.budget,
        currency: run.config.currency,
        status,
        method: plan.method,
        error: progress.error,
        can_edit: !run.execution && run.can_plan,
      },
    ];
  });
}

export function invalidPlanningTable(error = "") {
  return ["msp_execute_connector", "SUM", "Argument types: STRING"].every((s) =>
    error.includes(s),
  );
}

export function planningRisk(run: Run) {
  if (invalidPlanningTable(run.steps.at(-1)?.error)) {
    return "上次推演因 Google 规划表列类型错误而失败。仅调整预算无法解决，重新提交仍可能产生费用。";
  }
  return run.config.channels.some((c) => c.reach_column)
    ? ""
    : "此模型没有按人数和人均次数建模的渠道。Google 生成的频次表可能为空，导致推演失败。";
}
