import type { Run, TaskProgress } from "../types";
import { trainingLabel } from "../format.ts";

export const groups = [
  "准备数据",
  "创建工作区",
  "预览数据集",
  "检查数据质量",
  "核对训练参数",
  "训练模型",
  "下载结果",
  "预算推演",
];

export const states: Record<string, string> = {
  ready: "待执行",
  sending: "等待云端响应",
  running: "云端处理中",
  done: "已完成",
  error: "需要处理",
  stopped: "已停止",
};

export function taskGroups(run: TaskProgress) {
  return run.reuse_workspace
    ? [
        "检查连接",
        "核对工作区",
        "核对数据集",
        "读取数据检查",
        ...groups.slice(4),
      ]
    : groups;
}

const gates: Record<string, { label: string; action: string }> = {
  get_workspace: { label: "连接已确认", action: "核对原工作区" },
  get_dataset: { label: "已确认原工作区", action: "核对原数据集" },
  fetch_eda_result: { label: "已确认原数据集", action: "读取检查结果" },
  create_workspace: { label: "数据已准备好", action: "创建工作区" },
  generate_datasets: { label: "工作区已就绪", action: "预览数据" },
  validate_dataset: {
    label: "核对日期、销售额与各渠道列",
    action: "检查数据质量",
  },
  create_model: { label: "数据检查已完成，请查看检查结果", action: "准备模型" },
  train_model: { label: "核对训练范围和云端参数", action: "提交训练" },
  list_model_artifacts: { label: "模型训练完成", action: "下载结果" },
};

export function checkpoint(run: TaskProgress) {
  const step = run.steps[run.index];
  if (
    step &&
    run.index > 0 &&
    run.node_mode &&
    !run.execution &&
    run.status === "ready" &&
    !step.operation &&
    run.steps[run.index - 1]?.group !== step.group
  ) {
    return gates[step.method];
  }
}

export function flowStep(run: TaskProgress) {
  return checkpoint(run)
    ? run.steps[run.index - 1].group
    : Math.min(6, run.steps[run.index]?.group ?? 6);
}

export function hasModel(run?: TaskProgress | null) {
  return Boolean(
    run &&
    ("file_count" in run ? run.file_count : run.files.length) &&
    run.steps[run.index - 1]?.finished &&
    (run.steps[run.index]?.group === 7 || run.index === run.steps.length),
  );
}

export function nextAction(run: Run, busy: boolean): string {
  const gate = !busy && checkpoint(run);
  if (gate) return gate.label;
  const step = run.steps[run.index] ?? run.steps.at(-1);
  if (!step || (!run.steps[run.index] && busy)) return "正在提交预算方案";
  if (step.error && !busy) return "未能完成" + step.label;
  if (!run.index && !busy && !run.execution)
    return "本地配置已保存，尚未连接 Google";
  if (step.method === "run_model_scenario_planning") {
    return step.cancel ? "正在取消情景规划" : "Google 正在准备情景规划";
  }
  if (step.method === "infer_model") {
    return step.cancel
      ? "正在取消推演"
      : step.operation
        ? "Google 正在计算渠道分配"
        : "正在提交预算推演";
  }
  if (step.method === "train_model" && step.operation) {
    return step.cancel
      ? "正在取消训练"
      : trainingLabel(run) || "正在同步训练状态";
  }
  if (!busy && !run.execution && step.group === 6)
    return "结果尚未取完，继续执行即可";
  if (
    step.method === "read_artifact_content" ||
    step.method === "create_model_artifact"
  ) {
    const items = run.steps.filter((s) => s.method === step.method);
    const progress =
      step.method === "read_artifact_content"
        ? `下载第 ${run.files.length + 1}`
        : `准备第 ${items.indexOf(step) + 1}`;
    return `正在${progress} 份文件，共 ${items.length} 份`;
  }
  return step.label;
}

export function resultOf<T>(run: Run, method: string) {
  for (let i = run.steps.length - 1; i >= 0; i--) {
    const step = run.steps[i];
    if (step.method === method && step.result) return step.result as T;
  }
}

type ModelDate = { year: number; month: number; day: number };
type Review = { name: string; status: string; recommendation?: string };
type Model = {
  effective_training_period?: { first_date: ModelDate; last_date: ModelDate };
  model_quality_summary?: { health_score?: number; results?: Review[] };
};

export function quality(run: Run) {
  return resultOf<Model>(run, "get_model")?.model_quality_summary;
}

export function pendingReviews(run: Run) {
  return (
    quality(run)?.results?.filter(
      (row) => row.status === "HEALTH_STATUS_REVIEW",
    ).length ?? 0
  );
}

function modelDate({ year, month, day }: ModelDate) {
  return [
    year,
    String(month).padStart(2, "0"),
    String(day).padStart(2, "0"),
  ].join("-");
}

export function trainingRange(run: Run) {
  const period = resultOf<Model>(run, "get_model")?.effective_training_period;
  if (period?.first_date && period.last_date) {
    return modelDate(period.first_date) + " 至 " + modelDate(period.last_date);
  }
  const { first, last } = run.config;
  return first || last ? `${first || "首日"} 至 ${last || "末日"}` : "全部日期";
}

type Finding = {
  finding_cause?: string;
  explanation?: string;
  severity?: string;
};
export type Outcome = { check_type: string; findings?: Finding[] };
type Eda = { eda_result?: { row_count?: number; outcomes?: Outcome[] } };

export function dataChecks(run: Run) {
  return resultOf<Eda>(run, "fetch_eda_result")?.eda_result;
}

export function needsReview(outcome: Outcome) {
  return !!outcome.findings?.some(
    ({ severity }) => severity !== "EDA_SEVERITY_INFO",
  );
}
