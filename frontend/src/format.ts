import type { TaskProgress, Timing } from "./types";

export const date = (timestamp: number) =>
  new Date(timestamp * 1000).toLocaleString("zh-CN", { hour12: false });
export const numeric = (n: number, d = 0) =>
  Number.isFinite(n)
    ? n.toLocaleString("en-US", {
        minimumFractionDigits: d,
        maximumFractionDigits: d,
      })
    : "—";
export const pct = (n: number | null | undefined, d = 1) =>
  n != null && Number.isFinite(n) ? numeric(n * 100, d) + "%" : "—";
export const ratioText = (n: number | null | undefined) =>
  n != null && Number.isFinite(n) ? numeric(n, 2) + "×" : "—";
export const compactValue = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});
export const money = (n: number, currency: string, d = 0) =>
  Number.isFinite(n)
    ? n.toLocaleString("en-US", {
        style: "currency",
        currency,
        minimumFractionDigits: d,
        maximumFractionDigits: d,
      })
    : "—";

export function durationText(seconds: number | null | undefined) {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  if (seconds < 1) return seconds > 0 ? "不足 1 秒" : "0 秒";
  const s = Math.round(seconds),
    h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60);
  return [h && h + " 小时", m && m + " 分", s % 60 && (s % 60) + " 秒"]
    .filter(Boolean)
    .join(" ");
}
export function taskTime({ timing }: { timing: Timing }) {
  const partial = timing.partial.some((i) => i < 7);
  if (!timing.model) return partial ? "建模耗时未完整记录" : "尚未开始建模";
  return "建模 " + (partial ? "至少 " : "") + durationText(timing.model);
}
const trainingStates: Record<string, string> = {
  MODELING_STATE_QUEUED: "Google 排队中",
  MODELING_STATE_TRAINING: "Google 训练中",
  MODELING_STATE_TRAINED: "训练完成，正在取回结果",
  MODELING_STATE_FAILED: "Google 训练失败",
};
export function trainingLabel(run: TaskProgress) {
  const step = run.steps[run.index];
  if (
    step?.method !== "train_model" ||
    !step.operation ||
    step.cancel ||
    !run.execution
  )
    return "";
  return trainingStates[run.training_state ?? ""] || "已提交，等待 Google 更新";
}
