import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Tip } from "../Help";
import { activeSettings, modelSettings } from "../ModelFields";
import type { Config, Run } from "../types";
import { useWorkspace } from "../workspace";
import {
  DataTable,
  DetailDialog,
  Fact,
  JsonDetails,
  type DialogProps,
  type RunProps,
} from "./components";
import {
  dataChecks,
  hasModel,
  needsReview,
  resultOf,
  trainingRange,
  type Outcome,
} from "./status";

function Channels({ config }: { config: Config }) {
  const people = config.channels.some((ch) => ch.reach_column);
  const columns = [
    ["广告渠道", "channel"],
    people ? ["展示次数或人数", "reach"] : ["广告展示次数", "impressions"],
    ...(people ? [["每人平均次数", "frequency"]] : []),
    ["广告花费", "spend"],
  ];
  return (
    <DataTable
      headers={columns.map(([title, tip]) => (
        <span key={tip}>
          {title} <Tip name={tip} label={title} />
        </span>
      ))}
      rows={config.channels.map((ch) => [
        ch.channel,
        ch.impressions_column ?? ch.reach_column,
        ...(people ? [ch.frequency_column ?? "—"] : []),
        ch.spend_column,
      ])}
    />
  );
}

type Spec = {
  hyperparameters?: Record<string, string | number | boolean>;
  sampling_parameters?: {
    posterior_sampling_parameters?: Record<string, number>;
  };
};
const sampling = {
  n_chains: "采样链数",
  n_adapt: "调整步数",
  n_burnin: "预热步数",
  n_keep: "每链样本数",
};

function TrainingFacts({ run }: RunProps) {
  const c = run.config;
  const actual = resultOf<{ model_spec?: Spec }>(
    run,
    "download_model_spec",
  )?.model_spec;
  const spec: Spec = actual ?? run.spec;
  const params = spec.sampling_parameters?.posterior_sampling_parameters;
  const hyper = spec.hyperparameters;
  return (
    <div className="flow-stack">
      <div className="flow-facts">
        {c.prior_label && (
          <Fact title="Prior" tip="prior">
            {c.prior_label}
          </Fact>
        )}
        {c.dimension_label && (
          <Fact title="Dimension" tip="dimension">
            {c.dimension_label}
          </Fact>
        )}
        {!!c.treatments?.length && (
          <Fact title="单独分析的活动" tip="treatments">
            {c.treatments.join(" / ")}
          </Fact>
        )}
        {activeSettings(c.channels).map((key) => {
          const [title, labels] = modelSettings[key];
          const value = hyper?.[key];
          return value == null ? null : (
            <Fact key={key} title={title} tip={`Hyperparameters.${key}`}>
              {labels?.[String(value)] ?? String(value)}
            </Fact>
          );
        })}
      </div>
      {params && (
        <div className="flow-facts">
          {Object.entries(sampling).map(([key, label]) => (
            <Fact key={key} title={label} tip={key}>
              {params[key] ?? "默认"}
            </Fact>
          ))}
        </div>
      )}
      <JsonDetails
        title={actual ? "云端最终参数" : "提交的训练参数"}
        value={spec}
      />
    </div>
  );
}

export function ConfigDialog({
  run,
  onClose,
  onCompare,
  onEdit,
}: DialogProps & {
  onCompare: () => void;
  onEdit: () => void;
}) {
  const { defaults } = useWorkspace();
  const c = { ...run.config, ...run.source_fields };
  return (
    <DetailDialog title="变量与参数" onClose={onClose}>
      {defaults.versioning && (
        <div className="flow-row">
          <Badge
            variant="info"
            label={
              run.cloud_version
                ? `云端 V${run.cloud_version}`
                : `本地 V${run.version || 1}`
            }
          />
          <span className="flow-fill" />
          {hasModel(run) && (
            <Button variant="secondary" label="对比结果" onClick={onCompare} />
          )}
          <Button variant="primary" label="编辑变量与参数" onClick={onEdit} />
        </div>
      )}
      <div className="flow-facts">
        <Fact title="目标变量 · 销售额" tip="kpi_column">
          {c.kpi_column} · {c.currency}
        </Fact>
        <Fact title="日期列" tip="time_column">
          {c.time_column}
        </Fact>
        <Fact title="其他影响因素" tip="controls">
          {c.controls.join(" / ") || "未设置"}
        </Fact>
        <Fact title="训练范围" tip="ModelSpec.training_period">
          {trainingRange(run)}
        </Fact>
      </div>
      <Channels config={c} />
      <TrainingFacts run={run} />
    </DetailDialog>
  );
}

function Source({ run }: RunProps) {
  const c = run.config;
  return (
    <>
      <div className="flow-facts">
        <Fact title="BigQuery 表" tip="source">
          {run.table}
        </Fact>
        <Fact title="日期 / 销售额">
          {c.time_column} / {c.kpi_column} · {c.currency}
        </Fact>
        <Fact title="训练范围" tip="ModelSpec.training_period">
          {trainingRange(run)}
        </Fact>
        <Fact title="来源">
          {run.rows
            ? `${run.file_label || "本地文件"} · ${run.rows} 行`
            : "已有 BigQuery 表"}
        </Fact>
      </div>
      {!!run.data_notes?.length && (
        <Banner
          status="warning"
          title="建模前建议核对"
          description={run.data_notes.map((note, i) => (
            <span key={i} className="flow-note">
              {note.startsWith("仅使用曝光渠道")
                ? "本次只按广告展示次数建模。训练可以继续，Google 预算推演可能失败。"
                : note}
            </span>
          ))}
        />
      )}
      {run.source_names && (
        <Collapsible trigger="原始表头与上传列名" defaultIsOpen={false}>
          <DataTable
            headers={["原始表头", "BigQuery 列名"]}
            rows={Object.entries(run.source_names).map(([alias, name]) => [
              name,
              alias,
            ])}
          />
        </Collapsible>
      )}
      <Channels config={c} />
      {!!c.controls.length && (
        <Fact title="其他影响因素" tip="controls">
          {c.controls.join(", ")}
        </Fact>
      )}
      <JsonDetails title="提交的训练设置" value={run.spec} />
    </>
  );
}

type PreviewRow = { fields?: Record<string, unknown> };
type Preview = { rows?: PreviewRow[]; big_query_fields?: { name: string }[] };

function Dataset({ run }: RunProps) {
  const c = run.config;
  const preview = resultOf<Preview>(run, "preview_dataset");
  const cols = preview?.big_query_fields?.map((f) => f.name) ?? [];
  const rowTime = ({ fields }: PreviewRow) =>
    String(fields?.time ?? fields?.[c.time_column]);
  const rows = preview?.rows
    ?.slice()
    .sort((a, b) => rowTime(a).localeCompare(rowTime(b)));
  return (
    <>
      <div className="flow-facts">
        <Fact title="数据集">
          {run.dataset?.split("/").at(-1) || "等待云端返回"}
        </Fact>
        <Fact title="数据源总行数">
          {resultOf<{ rows: number }>(run, "bigquery")?.rows ?? run.rows}
        </Fact>
        <Fact title="预览行数">{rows?.length}</Fact>
        <Fact title="列数">{preview?.big_query_fields?.length}</Fact>
      </div>
      {rows && !!cols.length && (
        <DataTable
          headers={cols.map((k) =>
            k === "time"
              ? `日期 · ${c.time_column}`
              : k === "kpi"
                ? `销售额 · ${c.kpi_column} (${c.currency})`
                : k,
          )}
          rows={rows.map((row) =>
            cols.map((col) => String(row.fields?.[col] ?? "")),
          )}
        />
      )}
    </>
  );
}

const checks: Record<string, [string, string?]> = {
  KPI_INVARIABILITY: ["销售额波动", "核对销售额是否长期不变或缺失。"],
  MULTICOLLINEARITY: [
    "多个变量走势重合",
    "检查多个渠道或其他影响因素的走势是否几乎相同。",
  ],
  PAIRWISE_CORRELATION: [
    "两列数据走势相似",
    "核对高度相关的列，排除同一数据被重复使用的情况。",
  ],
  STANDARD_DEVIATION: [
    "异常值",
    "核对销售额、投放或其他影响因素的异常波动，确认是否来自促销、节假日或录入错误。",
  ],
  COST_PER_MEDIA_UNIT: [
    "投放单位成本",
    "核对广告花费与投放数据是否来自同一周期，尤其留意其中一项为零的周。",
  ],
  DATA_VALIDATION: ["数据有效性"],
};

function suggestion(run: Run, kind: string, outcome: Outcome) {
  if (kind === "COST_PER_MEDIA_UNIT") {
    const notes = run.data_notes?.filter((note) =>
      note.includes("期花费与投放量不匹配"),
    );
    if (notes?.length) return notes.join(" ");
  }
  const outliers =
    outcome.findings?.filter(
      (f) => f.finding_cause === "FINDING_CAUSE_OUTLIER",
    ) ?? [];
  const columns: string[] = [];
  if (outliers.some((f) => f.explanation?.includes("KPI")))
    columns.push("销售额");
  if (outliers.some((f) => f.explanation?.includes("treatment or control"))) {
    columns.push(
      run.config.controls.length ? "投放或其他影响因素" : "投放数据",
    );
  }
  return columns.length
    ? columns.join("、") + "出现异常波动。请对照原表核实是否有活动或录入错误。"
    : checks[kind]?.[1];
}

function Checks({ run }: RunProps) {
  const data = dataChecks(run);
  if (!data?.outcomes) return <p>等待云端返回检查明细</p>;
  const review = data.outcomes.filter(needsReview);
  const valid = run.validation === "DATA_VALIDATION_STATE_SUCCEEDED";
  return (
    <>
      <div className="flow-facts">
        <Fact title="数据行数">{data.row_count}</Fact>
        <Fact title="检查项目">{data.outcomes.length}</Fact>
        <Fact title="检查结果">
          {valid
            ? review.length
              ? `通过 · ${review.length} 项需留意`
              : "通过"
            : "请核对"}
        </Fact>
      </div>
      {[...review, ...data.outcomes.filter((o) => !needsReview(o))].map(
        (o, i) => {
          const flag = needsReview(o);
          const kind = o.check_type?.replace("CHECK_TYPE_", "");
          const tip = flag && suggestion(run, kind, o);
          const original = o.findings?.map((f, j) => (
            <p key={j}>{f.explanation}</p>
          ));
          return (
            <Collapsible
              key={`${kind}-${i}`}
              defaultIsOpen={flag}
              trigger={
                <span className="flow-row">
                  {checks[kind]?.[0] ?? o.check_type}{" "}
                  <Badge
                    label={flag ? "请留意" : "正常"}
                    variant={flag ? "warning" : "success"}
                  />
                </span>
              }
            >
              {tip ? (
                <>
                  <p>{tip}</p>
                  <Collapsible trigger="查看原始提示" defaultIsOpen={false}>
                    {original}
                  </Collapsible>
                </>
              ) : (
                original
              )}
            </Collapsible>
          );
        },
      )}
    </>
  );
}

export function StepSummary({
  run,
  focus,
  viewChecks,
}: RunProps & { focus: number; viewChecks: () => void }) {
  const c = run.config;
  const workspace = run.workspace.split("/").at(-1);
  if (focus === 0) return <Source run={run} />;
  if (focus === 1)
    return (
      <div className="flow-facts">
        <Fact title={run.reuse_workspace ? "沿用工作区" : "本次工作区"}>
          {workspace}
        </Fact>
        <Fact title="项目" tip="project">
          {c.project}
        </Fact>
        <Fact title="位置" tip="location">
          {c.location}
        </Fact>
      </div>
    );
  if (focus === 2) return <Dataset run={run} />;
  if (focus === 3) return <Checks run={run} />;
  const cautions = dataChecks(run)?.outcomes?.filter(needsReview).length;
  return (
    <>
      {!!cautions && (
        <div>
          <Button
            variant="secondary"
            onClick={viewChecks}
            label={`${cautions} 项数据提示 · 查看检查结果`}
          />
        </div>
      )}
      <div className="flow-facts">
        <Fact title="工作区">{workspace}</Fact>
        <Fact title="云端模型">
          {run.cloud_version
            ? `V${run.cloud_version} · ${run.model_id || "baseline"}`
            : "等待 Google 分配版本"}
        </Fact>
        <Fact title="训练范围" tip="ModelSpec.training_period">
          {trainingRange(run)}
        </Fact>
        <Fact title="投放渠道">
          {c.channels.map((ch) => ch.channel).join(" / ")}
        </Fact>
        <Fact title="其他影响因素" tip="controls">
          {c.controls.join(" / ") || "未设置"}
        </Fact>
      </div>
      <Collapsible trigger="查看模型参数和配套文件" defaultIsOpen={false}>
        <TrainingFacts run={run} />
      </Collapsible>
    </>
  );
}
