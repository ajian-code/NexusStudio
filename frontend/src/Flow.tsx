import { useState } from "react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { Step, Stepper } from "@astryxdesign/core/Stepper";
import { ArrowRight, Pause } from "lucide-react";
import type { Execute, Run } from "./types";
import { useWorkspace } from "./workspace";
import { Elapsed, Receipts, TimeDetails } from "./flow/components";
import { FileProgress, Files, Reviews } from "./flow/results";
import { StepSummary } from "./flow/summary";
import { checkpoint, flowStep, nextAction, taskGroups } from "./flow/status";
import "./flow/flow.css";

export { Elapsed, Receipts, TimeDetails } from "./flow/components";
export { Reviews, ReviewDialog } from "./flow/results";
export { ConfigDialog } from "./flow/summary";

interface FlowProps {
  run: Run;
  view: "flow" | "folder" | "check";
  busy: boolean;
  execute: Execute;
  onRerun: () => void;
}

export function Flow(props: FlowProps) {
  const { run, view } = props;
  if (view === "folder") return <Files key={run.id} run={run} />;
  if (view === "check")
    return (
      <Card width="100%">
        <Reviews key={run.id} run={run} />
      </Card>
    );
  return <Workflow key={run.id} {...props} />;
}

type Mode = "auto" | "node";

function Workflow({ run: task, busy, execute, onRerun }: FlowProps) {
  const { identity } = useWorkspace();
  // null tracks progress automatically. Explicit history selections survive polling.
  const [history, setHistory] = useState<number | null>(null);
  const [mode, setMode] = useState<Mode>();
  const [cancelOperation, setCancelOperation] = useState<string>();
  const [error, setError] = useState("");
  const locked = busy || !!task.execution;
  const run =
    mode && !task.execution ? { ...task, node_mode: mode === "node" } : task;
  const current = run.steps[run.index];
  const group = current?.group ?? 8;
  const gate = checkpoint(run);
  const active = flowStep(run);
  const focus = history == null ? active : Math.min(history, active);
  const labels = taskGroups(run);
  const queued = run.execution?.cancel || current?.cancel;
  const paused = run.execution?.pause_at != null;
  const nodes = !!run.node_mode;
  const nextStop = paused
    ? "当前操作结束后暂停"
    : nodes && group < 6
      ? "本节点完成后暂停"
      : "自动执行至结果下载完成";
  const action = current?.operation
    ? "恢复跟踪"
    : (gate?.action ??
      (nodes ? "执行当前节点" : run.index ? "继续自动建模" : "开始云端建模"));

  function select(index: number) {
    if (index <= active) setHistory(index === active ? null : index);
  }
  async function submit(options: Parameters<Execute>[0]) {
    if (busy) return;
    if (!identity) {
      setError("请在顶部连接 Google 账号后继续。");
      return;
    }
    setError("");
    try {
      await execute(
        options.approve
          ? { ...options, mode: nodes ? "node" : "auto" }
          : options,
      );
      setMode(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : "提交失败，请核对任务状态。");
    }
  }

  function controls() {
    if (focus !== active)
      return (
        <Button
          variant="primary"
          label="返回当前步骤"
          endContent={<ArrowRight size={16} />}
          onClick={() => setHistory(null)}
        />
      );
    if (group >= 7)
      return (
        <>
          <Button
            label="调整后重跑"
            variant="ghost"
            className="nx-text"
            onClick={onRerun}
          />
          <Button
            label="打开结果文件"
            variant="secondary"
            href={`#${run.id}/folder`}
          />
          <Button
            label="查看模型概览"
            variant="secondary"
            href={`#${run.id}/overview`}
          />
          <Button label="预算推演" variant="primary" href={`#${run.id}/tune`} />
        </>
      );
    if (run.status === "stopped")
      return (
        <>
          <small>流程已停止</small>
          <Button label="调整后重跑" variant="secondary" onClick={onRerun} />
        </>
      );
    if (locked)
      return (
        <>
          <small>
            {queued
              ? "正在取消当前操作"
              : paused
                ? "当前操作结束后暂停"
                : busy
                  ? "正在提交…"
                  : "后台运行中，可关闭页面"}
          </small>
          <span className="flow-fill" />
          {current.operation && !queued && !busy && (
            <Button
              label="取消云端操作"
              variant="secondary"
              onClick={() => setCancelOperation(current.operation)}
            />
          )}
          {!busy && !queued && !paused && (
            <Button
              label="暂停后续步骤"
              variant="secondary"
              icon={<Pause size={16} />}
              clickAction={() => submit({ pause: true })}
            />
          )}
        </>
      );
    return (
      <>
        <div className="flow-mode">
          <SegmentedControl
            label="执行方式"
            value={nodes ? "node" : "auto"}
            onChange={(value) => {
              setHistory(null);
              setMode(value === "node" ? "node" : "auto");
            }}
          >
            <SegmentedControlItem value="auto" label="自动完成" />
            <SegmentedControlItem value="node" label="按节点执行" />
          </SegmentedControl>
          <small>
            {nodes ? "完成当前节点后暂停。" : "自动执行至结果下载完成。"}
            {group < 6 && "云端操作可能产生费用。"}
          </small>
        </div>
        <span className="flow-fill" />
        {group < 6 && !current.operation && (
          <Button
            variant="ghost"
            className="nx-text"
            label="调整后重跑"
            onClick={onRerun}
          />
        )}
        <Button
          variant="primary"
          label={action}
          endContent={<ArrowRight size={16} />}
          clickAction={() => submit({ approve: true })}
        />
      </>
    );
  }

  return (
    <div className="flow-stack">
      <Card width="100%">
        <Stepper
          activeStep={focus}
          label="建模流程"
          onStepClick={select}
          indicatorPosition="on-track"
        >
          {labels.slice(0, 7).map((label, i) => (
            <Step
              key={label}
              step={i}
              label={label}
              isDisabled={i > active}
              status={
                i < group
                  ? "success"
                  : current?.error && i === group
                    ? "error"
                    : undefined
              }
            />
          ))}
        </Stepper>
      </Card>
      <Card width="100%">
        <div className="flow-stack">
          <div className="flow-row">
            <h2>{labels[focus]}</h2>
            <span className="flow-fill" />
            <small>
              {run.config.project} · {run.config.location}
            </small>
          </div>
          <TimeDetails run={run} />
          {focus === active && current && group < 7 && (
            <Banner
              status={gate && !busy ? "success" : "info"}
              role="status"
              title={nextAction(run, locked)}
              description={
                locked ? (run.execution ? nextStop : "正在提交") : undefined
              }
              endContent={
                locked ? <Elapsed key={run.index} run={run} /> : undefined
              }
            />
          )}
          {focus === 6 ? (
            <FileProgress run={run} locked={locked} />
          ) : (
            <StepSummary
              key={focus}
              run={run}
              focus={focus}
              viewChecks={() => select(3)}
            />
          )}
          {current?.error && !locked && group !== 7 && (
            <Banner status="error" title={current.error} role="alert" />
          )}
          {error && <Banner status="error" title={error} role="alert" />}
          <div className="flow-row flow-actions">{controls()}</div>
        </div>
      </Card>
      <Card width="100%">
        <Receipts key={focus} run={run} focus={focus} />
      </Card>
      {cancelOperation && cancelOperation === current?.operation && !queued && (
        <AlertDialog
          isOpen
          title="取消云端操作"
          description="工作台会停止后续步骤，并继续核实 Google 的处理结果。"
          cancelLabel="返回"
          actionLabel="确认取消"
          onOpenChange={(open) => {
            if (!open) setCancelOperation(undefined);
          }}
          onAction={() => {
            setCancelOperation(undefined);
            void submit({ cancel: true });
          }}
        />
      )}
    </div>
  );
}
