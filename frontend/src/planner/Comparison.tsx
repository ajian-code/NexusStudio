import { lazy, Suspense, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Table, proportional } from "@astryxdesign/core/Table";
import { FileText } from "lucide-react";
import { Tip } from "../Help";
import type { Delta } from "../BudgetChart";
import { saveData } from "../controllers/api";
import { DetailDialog } from "../flow/components";
import { trainingRange } from "../flow/status";
import { date, money, numeric, pct } from "../format";
import type { Run } from "../types";
import {
  goal,
  period,
  ratio,
  settings,
  signed,
  type Allocation,
  type Metrics,
  type Plan,
} from "./model";

const BudgetChart = lazy(() => import("../BudgetChart"));

function label(plan: Plan, index: number) {
  const title = `方案 ${index + 1}`;
  return plan.parameters && plan.label !== title
    ? `${title} · ${plan.label}`
    : title;
}

function unallocated(plan: Plan) {
  const p = settings(plan);
  const result = plan.result;
  return p.flexible
    ? 0
    : (p.initial_budget ?? result.non_optimized_total_metrics.budget) -
        result.optimized_total_metrics.budget;
}

export function downloadPlan(run: Run, plan: Plan, index: number) {
  const p = settings(plan);
  saveData(
    {
      task: run.config.title,
      currency: run.config.currency,
      title: label(plan, index),
      period: period(p, trainingRange(run)),
      requested_budget: p.initial_budget,
      unallocated_budget:
        !p.flexible && p.initial_budget != null
          ? Number(unallocated(plan).toFixed(2))
          : undefined,
      method: plan.method,
      operation: plan.operation,
      parameters: p,
      ...plan.result,
    },
    `budget-${run.id}-${index + 1}.json`,
  );
}

function deviations(plan: Plan, cash: (n: number) => string) {
  const constraints = settings(plan).channel_constraints;
  const messages: string[] = [];
  if (!constraints) return messages;
  for (const row of plan.result.channel_results) {
    const b = constraints[row.channel_id];
    const original = row.non_optimized_spend ?? 0;
    if (!b || original <= 0) continue;
    const shift = (row.optimized_spend ?? 0) / original - 1;
    const limit =
      shift >= 0 ? b.upper_spend_shift_ratio : b.lower_spend_shift_ratio;
    if (limit == null) continue;
    const excess = (Math.abs(shift) - limit) * original;
    if (excess >= 0.005)
      messages.push(
        `${row.channel_id} 较本次原分配${shift > 0 ? "增加" : "减少"} ${pct(Math.abs(shift), 2)}，超过设定的 ${pct(limit, 2)}，相差 ${cash(excess)}。`,
      );
  }
  return messages;
}

function value(
  row: Allocation | undefined,
  side: "optimized" | "non_optimized",
  metric: string,
  total: Metrics,
) {
  if (!row) return null;
  if (metric === "roi") return row[`${side}_roi`] ?? null;
  if (metric === "outcome") return row[`${side}_outcome`] ?? 0;
  const spend = row[`${side}_spend`] ?? 0;
  if (metric === "share") return total.budget > 0 ? spend / total.budget : null;
  return spend;
}

function sign(diff: number | null) {
  return !diff ? undefined : diff > 0 ? "bp-up" : "bp-down";
}

interface ComparisonProps {
  run: Run;
  plans: Plan[];
  index: number;
  onSelect: (index: number) => void;
}

export function Comparison({ run, plans, index, onSelect }: ComparisonProps) {
  const [compare, setCompare] = useState(-1);
  const [metric, setMetric] = useState("spend");
  const [mode, setMode] = useState("table");
  const [open, setOpen] = useState(false);
  const selected = plans[index];
  const other = plans[compare];
  const p = settings(selected);
  const full = trainingRange(run);
  const range = period(p, full);
  const peerRange = other && period(settings(other), full);
  const source =
    selected.method === "run_connector"
      ? "Google 规划报告"
      : "Google Meridian · infer_model";
  const cash = (n: number) => money(n, run.config.currency, 2);
  const warnings = deviations(selected, cash);
  const amount = unallocated(selected);
  const options = plans.map((s, i) => ({
    value: String(i),
    label: `${label(s, i)} · ${goal(settings(s))}`,
  }));
  const base = other ? `方案 ${compare + 1}` : "原分配";
  const plan = `方案 ${index + 1}`;
  const after = selected.result.optimized_total_metrics;
  const before =
    other?.result.optimized_total_metrics ??
    selected.result.non_optimized_total_metrics;
  const reference = new Map(
    (other ?? selected).result.channel_results.map((row) => [
      row.channel_id,
      row,
    ]),
  );
  const rows: Delta[] = selected.result.channel_results
    .map((row) => {
      const x = value(
        reference.get(row.channel_id),
        other ? "optimized" : "non_optimized",
        metric,
        before,
      );
      const y = value(row, "optimized", metric, after);
      return {
        id: row.channel_id,
        x,
        y,
        diff: x === null || y === null ? null : y - x,
      };
    })
    .sort((a, b) => Math.abs(b.diff ?? 0) - Math.abs(a.diff ?? 0));
  const max = Math.max(...rows.map((row) => Math.abs(row.diff ?? 0)), 0.000001);
  const format =
    metric === "share"
      ? (n: number) => pct(n, 2)
      : metric === "roi"
        ? ratio
        : cash;
  const change =
    metric === "share"
      ? (n: number) => numeric(n * 100, 2) + " 个百分点"
      : format;
  const bounds = Object.entries(p.channel_constraints ?? {}).map(
    ([name, b]) => ({
      name,
      lower: pct(b.lower_spend_shift_ratio, 2),
      upper: pct(b.upper_spend_shift_ratio, 2),
    }),
  );

  function total(title: string, key: keyof Metrics) {
    const x = after[key],
      y = before[key];
    const render = key === "roi" ? ratio : cash;
    const diff = x == null || y == null ? null : x - y;
    return (
      <div>
        <small>{title}</small>
        <strong>{x != null ? render(x) : "—"}</strong>
        <small>对比值 {y != null ? render(y) : "—"}</small>
        {diff != null && <b className={sign(diff)}>{signed(diff, render)}</b>}
      </div>
    );
  }

  return (
    <>
      <Card className="bp-stack">
        <div className="bp-pair">
          <div className="bp-field">
            <div className="bp-label">
              查看方案 <Tip name="planChoice" label="查看方案" />
            </div>
            <Selector
              label="查看方案"
              isLabelHidden
              options={options}
              value={String(index)}
              width="100%"
              onChange={(v) => onSelect(Number(v))}
            />
          </div>
          <div className="bp-field">
            <div className="bp-label">
              对比对象 <Tip name="planBase" label="对比对象" />
            </div>
            <Selector
              label="对比对象"
              isLabelHidden
              value={String(compare)}
              width="100%"
              onChange={(v) => setCompare(Number(v))}
              options={[
                { value: "-1", label: "本次推演的原分配" },
                ...options.filter((_, i) => i !== index),
              ]}
            />
          </div>
          <Button
            label="查看参数"
            icon={<FileText size={16} />}
            onClick={() => setOpen(true)}
          />
        </div>
        <div className="bp-bar">
          <small>
            {range} · {source} · {date(selected.finished)}
          </small>
          {amount >= 0.005 && <small>未分配 {cash(amount)}</small>}
          {p.target_roi != null &&
            after.roi != null &&
            after.roi < p.target_roi && (
              <small className="bp-warn">未达到目标 ROI</small>
            )}
        </div>
        {peerRange && range !== peerRange && (
          <p className="bp-warn">
            评估时段不同。对比方案为 {peerRange}，差额包含时段变化。
          </p>
        )}
        <div className="bp-totals">
          {total("实际分配", "budget")}
          {total("预计增量销售额", "outcome")}
          {total("投入产出比 ROI", "roi")}
        </div>
        {!!warnings.length && (
          <div role="status" className="bp-warn">
            <strong>渠道范围需复核</strong>
            {warnings.map((message) => (
              <p key={message}>{message}</p>
            ))}
          </div>
        )}
      </Card>
      <Card className="bp-stack">
        <div className="bp-bar">
          <h2>渠道调整</h2>
          <small>
            {base} → {plan}
          </small>
          <div className="bp-actions">
            <Selector
              label="对比指标"
              isLabelHidden
              width={166}
              value={metric}
              onChange={setMetric}
              options={[
                { value: "spend", label: "投放金额" },
                { value: "share", label: "预算占比" },
                { value: "outcome", label: "增量销售额" },
                { value: "roi", label: "投入产出比 ROI" },
              ]}
            />
            <Tip name="planMetric" label="对比指标" />
            <SegmentedControl
              label="渠道对比视图"
              value={mode}
              onChange={setMode}
            >
              <SegmentedControlItem label="明细" value="table" />
              <SegmentedControlItem label="对比图" value="chart" />
            </SegmentedControl>
          </div>
        </div>
        {mode === "chart" ? (
          <Suspense fallback={<p>正在载入对比图…</p>}>
            <BudgetChart
              rows={rows}
              base={base}
              plan={plan}
              metric={metric}
              format={format}
            />
          </Suspense>
        ) : (
          <Table
            data={rows}
            idKey="id"
            hasHover
            columns={[
              {
                key: "id",
                header: "渠道",
                width: proportional(1.3, { minWidth: 108 }),
              },
              {
                key: "x",
                header: base,
                align: "end",
                width: proportional(1, { minWidth: 115 }),
                renderCell: (row) => (row.x == null ? "—" : format(row.x)),
              },
              {
                key: "y",
                header: plan,
                align: "end",
                width: proportional(1, { minWidth: 115 }),
                renderCell: (row) => (row.y == null ? "—" : format(row.y)),
              },
              {
                key: "diff",
                header: "变化",
                align: "end",
                width: proportional(1, { minWidth: 120 }),
                renderCell: ({ diff }) => (
                  <b className={sign(diff)}>
                    {diff == null ? "—" : signed(diff, change)}
                  </b>
                ),
              },
              {
                key: "bar",
                header: "减少 / 增加",
                align: "center",
                width: proportional(1, { minWidth: 115 }),
                renderCell: ({ diff }) => (
                  <div aria-hidden className="bp-scale">
                    <span
                      className={sign(diff)}
                      style={{ width: `${(Math.abs(diff ?? 0) * 50) / max}%` }}
                    />
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>
      {open && (
        <DetailDialog
          title={label(selected, index)}
          onClose={() => setOpen(false)}
        >
          <div className="bp-stack">
            <div className="bp-params">
              <div>
                <small>
                  优化方式{" "}
                  <Tip
                    name={
                      p.target_roi != null
                        ? "InferParameters.target_roi"
                        : p.target_mroi != null
                          ? "InferParameters.target_mroi"
                          : "planMode"
                    }
                  />
                </small>
                {goal(p)}
              </div>
              <div>
                <small>
                  {p.flexible ? "起始预算" : "计划预算"} <Tip name="budget" />
                </small>
                {p.initial_budget ? cash(p.initial_budget) : "沿用所选时段花费"}
              </div>
              <div>
                <small>
                  评估时间 <Tip name="planPeriod" />
                </small>
                {range}
              </div>
              <div>
                <small>计算方式</small>
                {source}
              </div>
            </div>
            <h3>渠道调整范围</h3>
            {bounds.length ? (
              <Table
                data={bounds}
                idKey="name"
                columns={[
                  {
                    key: "name",
                    header: (
                      <>
                        渠道 <Tip name="channel" />
                      </>
                    ),
                  },
                  {
                    key: "lower",
                    header: (
                      <>
                        最多减少 <Tip name="lower" />
                      </>
                    ),
                  },
                  {
                    key: "upper",
                    header: (
                      <>
                        最多增加 <Tip name="upper" />
                      </>
                    ),
                  },
                ]}
              />
            ) : (
              <p>沿用云端情景规划范围</p>
            )}
          </div>
        </DetailDialog>
      )}
    </>
  );
}
