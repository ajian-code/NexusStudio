import { useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Box, Download, FileText } from "lucide-react";
import { downloadFile } from "../controllers/api";
import { numeric } from "../format";
import {
  DataTable,
  DetailDialog,
  ExportLog,
  Fact,
  type DialogProps,
  type RunProps,
} from "./components";
import { hasModel, pendingReviews, quality } from "./status";

const criteria: Record<string, string> = {
  Convergence: "收敛情况",
  Baseline: "自然基线",
  BayesianPPP: "模型预测检验",
  GoodnessOfFit: "拟合表现",
  PriorPosteriorShift: "模型学习效果",
  ImplausibleROI: "投资回报合理性",
  HighVariance: "渠道回报稳定性",
  PotentialBias: "潜在偏差",
};

export function Reviews({ run }: RunProps) {
  const q = quality(run);
  const rows = [...(q?.results ?? [])].sort(
    (a, b) =>
      Number(a.status === "HEALTH_STATUS_PASS") -
      Number(b.status === "HEALTH_STATUS_PASS"),
  );
  const passed = rows.filter((r) => r.status === "HEALTH_STATUS_PASS").length;
  return (
    <div className="flow-stack">
      <h2>模型健康度</h2>
      <div className="flow-facts">
        <Fact title="健康评分">
          {q?.health_score == null ? "—" : `${q.health_score.toFixed(2)} / 100`}
        </Fact>
        <Fact title="检查通过">
          {passed} / {rows.length}
        </Fact>
        <Fact title="需要复核">{pendingReviews(run)}</Fact>
      </div>
      <h2>检查明细</h2>
      {!rows.length && <p>暂无评审结果</p>}
      {rows.map((row, i) => {
        const pass = row.status === "HEALTH_STATUS_PASS";
        const status = pass
          ? "通过"
          : row.status === "HEALTH_STATUS_REVIEW"
            ? "需复核"
            : "请检查";
        return (
          <Collapsible
            key={row.name + i}
            defaultIsOpen={!pass}
            trigger={
              <span className="flow-row">
                {criteria[row.name] ?? row.name}{" "}
                <Badge variant={pass ? "success" : "error"} label={status} />
              </span>
            }
          >
            {row.name === "PotentialBias" &&
              !run.config.controls.length &&
              !pass && (
                <p>
                  本次没有加入控制变量。节假日、价格变化等带来的销售增长，可能被算到广告渠道上。使用结果前请核对这些因素。
                </p>
              )}
            {row.recommendation && (
              <Collapsible trigger="Google 原始建议" defaultIsOpen={false}>
                <p lang="en">{row.recommendation}</p>
              </Collapsible>
            )}
          </Collapsible>
        );
      })}
    </div>
  );
}

export function ReviewDialog({ run, onClose }: DialogProps) {
  return (
    <DetailDialog title="模型评审" onClose={onClose}>
      <Reviews run={run} />
    </DetailDialog>
  );
}

const names: Record<string, string> = {
  model_inference_object: "模型文件",
  model_summary: "模型报告",
  consolidated_model_summary: "综合分析报告",
  model_plots: "图表数据",
  model_review_summary: "模型评审",
  model_health_card: "模型健康报告",
};

function fileSize(bytes: number) {
  if (!bytes) return "—";
  return bytes >= 1048576
    ? numeric(bytes / 1048576, 1) + " MB"
    : numeric(bytes / 1024, 1) + " KB";
}

export function FileProgress({ run, locked }: RunProps & { locked: boolean }) {
  const [open, setOpen] = useState(false);
  const downloads = run.steps.filter(
    (s) => s.method === "read_artifact_content",
  );
  const preparing = !downloads.length;
  const items = preparing
    ? run.steps.filter((s) => s.method === "create_model_artifact")
    : downloads;
  const reviews = pendingReviews(run);
  const rows = items.map((s) => {
    const meta = s.artifact;
    const kind =
      s.kind || meta?.type_ || meta?.type || meta?.display_name || "结果文件";
    const type = kind.replace(/^ARTIFACT_TYPE_/, "").toLowerCase();
    const working = s === run.steps[run.index] && locked;
    const status = s.finished
      ? preparing
        ? "已就绪"
        : "已取回"
      : s.error
        ? "需处理"
        : working
          ? preparing
            ? "准备中"
            : "下载中"
          : "等待中";
    return [
      names[type] ?? type,
      fileSize(Number(s.result?.bytes || meta?.size_bytes)),
      <Badge
        label={status}
        variant={
          s.finished
            ? "success"
            : s.error
              ? "error"
              : working
                ? "info"
                : "neutral"
        }
      />,
    ];
  });
  return (
    <>
      <div className="flow-row">
        <strong>
          {hasModel(run)
            ? `建模完成 · 已取回 ${run.files.length} 份文件`
            : "训练已完成"}
        </strong>
        <span className="flow-fill" />
        {!!reviews && (
          <Button
            label={`模型评审 · ${reviews} 项需复核`}
            variant="secondary"
            onClick={() => setOpen(true)}
          />
        )}
      </div>
      {!!rows.length && (
        <DataTable headers={["结果文件", "大小", "状态"]} rows={rows} />
      )}
      {open && <ReviewDialog run={run} onClose={() => setOpen(false)} />}
    </>
  );
}

export function Files({ run }: RunProps) {
  const [error, setError] = useState("");
  const files = [...run.files].sort(
    (a, b) =>
      Number(b.file.endsWith(".binpb")) - Number(a.file.endsWith(".binpb")),
  );
  const preview =
    hasModel(run) && files.some((f) => f.file.endsWith("-model_plots.json"));
  async function save(name: string) {
    setError("");
    try {
      await downloadFile(
        `/api/runs/${run.id}/files/${encodeURIComponent(name)}`,
        name,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "下载文件失败");
    }
  }
  return (
    <Card width="100%">
      <div className="flow-stack">
        <div className="flow-row">
          <h2>{files.length} 个文件</h2>
          <span className="flow-fill" />
          {preview && (
            <Button
              label="预览图表"
              href={`#${run.id}/overview`}
              variant="secondary"
            />
          )}
          <ExportLog run={run} label="导出运行记录" />
        </div>
        {error && <Banner status="error" title={error} role="alert" />}
        {files.map(({ file, bytes }) => {
          const type = file.replace(/^\d+-/, "").split(".")[0];
          const model = file.endsWith(".binpb");
          return (
            <div className="flow-row flow-file" key={file}>
              {model ? <Box size={21} /> : <FileText size={21} />}
              <div className="flow-fill">
                <strong>
                  {model ? "下载模型 .binpb" : (names[type] ?? type)}
                </strong>
                <small className="flow-note">
                  {file} · {fileSize(bytes)}
                </small>
              </div>
              <Button
                label="下载"
                aria-label={`下载 ${file}`}
                icon={<Download size={16} />}
                variant="secondary"
                clickAction={() => save(file)}
              />
            </div>
          );
        })}
      </div>
    </Card>
  );
}
