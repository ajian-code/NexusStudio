import { useState } from "react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import {
  ArrowLeft,
  ChevronRight,
  Download,
  SlidersHorizontal,
} from "lucide-react";
import { usePlots } from "./analysis/data";
import { Elapsed, Receipts, ReviewDialog } from "./Flow";
import { DetailDialog } from "./flow/components";
import { nextAction, pendingReviews, trainingRange } from "./flow/status";
import { money } from "./format";
import { Editor } from "./planner/Editor";
import { Comparison, downloadPlan } from "./planner/Comparison";
import {
  goal,
  isPlan,
  period,
  planningRisk,
  records,
  results,
  settings,
} from "./planner/model";
import { PlanFailure } from "./planner/PlanFailure";
import type { Seed } from "./planner/scenario";
import type { Execute, Run } from "./types";
import "./planner/planner.css";

interface PlannerProps {
  run: Run;
  planKey?: string;
  edit: boolean;
  busy: boolean;
  execute: Execute;
  onHistory: () => void;
}

type Action = Parameters<Execute>[0];
type Confirmation = {
  title: string;
  description: string;
  label: string;
  action: Action;
};

export function Planner(props: PlannerProps) {
  return (
    <PlanScreen
      key={`${props.run.id}/${props.planKey ?? ""}/${props.edit}`}
      {...props}
    />
  );
}

function PlanScreen({
  run,
  planKey,
  edit,
  busy,
  execute,
  onHistory,
}: PlannerProps) {
  const plots = usePlots(run);
  const history = plots.data?.pastSpend ?? null;
  const plans = results(run);
  const steps = records(run);
  const record = planKey
    ? steps.find((s) => s.request?.request_id === planKey && isPlan(s))
    : undefined;
  const [draft, setDraft] = useState<Seed | undefined>(() =>
    edit && record && run.can_plan && !run.execution
      ? {
          base: settings(record),
          title:
            record.label.slice(0, 82) + (record.error ? " · 重试" : " · 副本"),
        }
      : undefined,
  );
  const [confirmation, confirm] = useState<Confirmation>();
  const [dialog, setDialog] = useState<"reviews" | "logs">();
  const [error, setError] = useState(
    !!planKey && !record ? "找不到这次推演，请重新打开推演记录。" : "",
  );
  const [choice, setChoice] = useState<number>();
  const reviews = pendingReviews(run);
  const pending = run.steps.at(-1);
  if (!pending) return <p>没有可用的模型。</p>;
  const current = run.steps[run.index];
  const requested = plans.findIndex((plan) => plan === record);
  const index = choice ?? (requested < 0 ? plans.length - 1 : requested);
  const selected = plans[index];
  const active =
    !!run.execution || run.status === "running" || run.status === "sending";
  const locked = busy || active;
  const fresh =
    run.status === "ready" &&
    !current?.request &&
    !pending.parameters &&
    !run.budget;
  const editing = !active && run.can_plan && (draft || fresh);
  const title = `方案 ${plans.length + 1}`;
  const root = `${run.id}/tune`;
  const retry = { approve: true, budget: run.budget ?? undefined };
  const queryOnly = current?.operation && !run.can_retry_inference;

  async function perform(action: Action) {
    if (busy) return;
    const before = location.hash;
    setError("");
    try {
      await execute(action);
      if (action.scenario) {
        setDraft(undefined);
        setChoice(undefined);
        if (location.hash === before) location.hash = root;
      }
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "推演请求失败，请重新核对任务状态。",
      );
    } finally {
      confirm(undefined);
    }
  }

  return (
    <div className="bp-stack bp-planner">
      <div className="bp-bar">
        <h1>
          {editing
            ? plans.length || pending.error
              ? "调整推演"
              : "新建推演"
            : "预算推演"}
        </h1>
        {!editing && !!plans.length && <small>{plans.length} 份方案</small>}
        <div className="bp-actions">
          <Button
            label="推演记录"
            variant="ghost"
            className="nx-text"
            onClick={onHistory}
          />
          {editing && !fresh && (
            <Button
              label="取消编辑"
              onClick={() => {
                setDraft(undefined);
                location.hash = root;
              }}
            />
          )}
          {!editing && selected && (
            <>
              <Button
                icon={<Download size={16} />}
                label="下载方案"
                onClick={() => downloadPlan(run, selected, index)}
              />
              {!locked && run.can_plan && (
                <Button
                  icon={<SlidersHorizontal size={16} />}
                  variant="primary"
                  label="调整并再推演"
                  onClick={() => setDraft({ title, base: settings(selected) })}
                />
              )}
            </>
          )}
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {!editing && (locked || (current && !fresh)) && (
        <Card className="bp-stack">
          <div className="bp-bar">
            <strong role="status">
              {locked
                ? nextAction(run, true)
                : current.error
                  ? "本次推演未完成"
                  : "参数已确认，等待继续"}
            </strong>
            {locked && <Elapsed run={run} />}
            <div className="bp-actions">
              {active &&
                current?.operation &&
                !current.cancel &&
                !run.execution?.cancel &&
                !busy && (
                  <Button
                    label="取消推演"
                    onClick={() =>
                      confirm({
                        title: "取消本次推演",
                        description:
                          "保留已完成方案，继续核实 Google 处理结果。",
                        label: "确认取消",
                        action: { cancel: true },
                      })
                    }
                  />
                )}
              {!locked &&
                run.can_use_report &&
                history != null &&
                run.budget === history && (
                  <Button
                    label="用 Google 规划报告推演"
                    onClick={() =>
                      confirm({
                        title: "使用 Google 规划报告",
                        description:
                          "按原训练期与原预算调用 Google BigQuery，查询可能产生费用。",
                        label: "确认推演",
                        action: { ...retry, use_report: true },
                      })
                    }
                  />
                )}
              {!locked &&
                (run.can_retry_inference ||
                  !run.can_plan ||
                  run.status === "ready") && (
                  <Button
                    label={
                      queryOnly
                        ? "查询原进度"
                        : run.status === "ready"
                          ? "继续推演"
                          : "重试原请求"
                    }
                    onClick={() => {
                      if (queryOnly) void perform({});
                      else
                        confirm({
                          title: "继续原推演",
                          description: `${planningRisk(run)} 沿用已确认的参数，调用 Google 可能产生费用。`,
                          label: "确认继续",
                          action: retry,
                        });
                    }}
                  />
                )}
              {!locked && run.can_plan && !fresh && (
                <Button
                  label="调整参数"
                  variant="primary"
                  onClick={() => setDraft({ title, base: settings(pending) })}
                />
              )}
            </div>
          </div>
          {current && pending.parameters && (
            <small>
              {pending.label} · {goal(settings(pending))} ·{" "}
              {period(settings(pending), trainingRange(run))} ·{" "}
              {run.budget
                ? money(run.budget, run.config.currency, 2)
                : "时段原花费"}
            </small>
          )}
          {!locked && current?.error && <PlanFailure error={current.error} />}
          {selected && <small>下方仍可查看已完成的方案。</small>}
        </Card>
      )}
      {editing && plots.isLoading && <p role="status">正在读取训练期花费…</p>}
      {editing && !plots.isLoading && (
        <>
          {plots.error && (
            <p role="alert">训练期花费未能读取，仍可手动输入预算。</p>
          )}
          <Editor
            run={run}
            seed={draft ?? { title }}
            history={history}
            channels={plots.data?.channels ?? []}
            dates={plots.data?.dates ?? []}
            busy={busy}
            hasPlans={!!plans.length}
            onSubmit={(name, description, scenario) =>
              confirm({
                title: name,
                description,
                label: "提交云端推演",
                action: { approve: true, scenario },
              })
            }
          />
        </>
      )}
      {!editing && selected && (
        <Comparison
          key={index}
          run={run}
          plans={plans}
          index={index}
          onSelect={(i) => {
            const key = plans[i].request?.request_id;
            setChoice(i);
            if (key) location.hash = `${root}/${key}`;
          }}
        />
      )}
      <div className="bp-bar">
        <Button
          label="返回模型概览"
          variant="ghost"
          icon={<ArrowLeft size={16} />}
          onClick={() => {
            location.hash = `${run.id}/overview`;
          }}
        />
        {!!reviews && (
          <Button
            label={`模型复核 · ${reviews}`}
            variant="ghost"
            onClick={() => setDialog("reviews")}
          />
        )}
        {steps.some((s) => s.group === 7 && s.request) && (
          <div className="bp-actions">
            <Button
              label="执行详情"
              variant="ghost"
              endContent={<ChevronRight size={16} />}
              onClick={() => setDialog("logs")}
            />
          </div>
        )}
      </div>
      {dialog === "reviews" && (
        <ReviewDialog run={run} onClose={() => setDialog(undefined)} />
      )}
      {dialog === "logs" && (
        <DetailDialog title="执行详情" onClose={() => setDialog(undefined)}>
          <Receipts run={run} focus={7} />
        </DetailDialog>
      )}
      {confirmation && (
        <AlertDialog
          isOpen
          title={confirmation.title}
          description={confirmation.description}
          actionLabel={confirmation.label}
          cancelLabel="返回"
          actionVariant={confirmation.action.cancel ? "destructive" : "primary"}
          isActionLoading={busy}
          onAction={() => perform(confirmation.action)}
          onOpenChange={(open) => {
            if (!open && !busy) confirm(undefined);
          }}
        />
      )}
    </div>
  );
}
