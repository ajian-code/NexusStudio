import { useEffect, useState, type ReactNode } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Table } from "@astryxdesign/core/Table";
import { Download } from "lucide-react";
import { saveData } from "../controllers/api";
import { date, durationText, taskTime } from "../format";
import { Tip } from "../Help";
import type { Run } from "../types";
import { taskGroups } from "./status";

export type RunProps = { run: Run };
export type DialogProps = RunProps & { onClose: () => void };

export function DetailDialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const change = (open: boolean) => {
    if (!open) onClose();
  };
  return (
    <Dialog
      isOpen
      aria-label={title}
      width={820}
      maxHeight="85dvh"
      onOpenChange={change}
    >
      <DialogHeader title={title} onOpenChange={change} hasDivider />
      <div className="flow-stack flow-dialog">{children}</div>
    </Dialog>
  );
}

export function Fact({
  title,
  children,
  tip,
}: {
  title: string;
  children: ReactNode;
  tip?: string;
}) {
  return (
    <div className="flow-fact">
      <small>
        {title} {tip && <Tip name={tip} label={title} />}
      </small>
      <strong>{children ?? "—"}</strong>
    </div>
  );
}

export function DataTable({
  headers,
  rows,
}: {
  headers: ReactNode[];
  rows: ReactNode[][];
}) {
  return (
    <div className="flow-scroll">
      <div style={{ minWidth: headers.length * 132 }}>
        <Table<{ cells: ReactNode[] }>
          density="compact"
          textOverflow="wrap"
          data={rows.map((cells) => ({ cells }))}
          columns={headers.map((header, i) => ({
            key: String(i),
            header,
            renderCell: ({ cells }) => cells[i] ?? "—",
          }))}
        />
      </div>
    </div>
  );
}

// A run can contain long cloud responses. Format only the records the user opens.
export function JsonDetails({
  title,
  value,
  initial = false,
}: {
  title: ReactNode;
  value: unknown;
  initial?: boolean;
}) {
  const [open, setOpen] = useState(initial);
  return (
    <Collapsible trigger={title} isOpen={open} onOpenChange={setOpen}>
      {open && (
        <CodeBlock
          code={JSON.stringify(value, null, 2) ?? "null"}
          language="json"
          size="sm"
          maxHeight="48dvh"
          width="100%"
          hasCopyButton
        />
      )}
    </Collapsible>
  );
}

export function ExportLog({
  run,
  label = "导出记录",
}: RunProps & { label?: string }) {
  return (
    <Button
      label={label}
      icon={<Download size={16} />}
      size="sm"
      variant="ghost"
      onClick={() => saveData(run, `nexus-studio-${run.id}.json`)}
    />
  );
}

export function Receipts({ run, focus }: RunProps & { focus: number }) {
  const current = run.steps[run.index];
  const budget = focus === 7;
  const records = [...(budget ? (run.budget_history ?? []) : []), ...run.steps]
    .filter(
      (s) => s.group === focus && (s.request || (!budget && s === current)),
    )
    .sort((a, b) => (b.started ?? Infinity) - (a.started ?? Infinity));
  const body = (
    <div className="flow-stack">
      {records.map((s) => {
        const index = run.steps.indexOf(s);
        const duration = run.timing?.steps[index];
        const status = s.finished
          ? "已完成"
          : s.error
            ? "异常"
            : s.request
              ? "处理中"
              : "待执行";
        return (
          <JsonDetails
            key={index >= 0 ? index : `old-${run.budget_history?.indexOf(s)}`}
            initial={s === current && !!s.error}
            value={s.request ? s : { request: run.next_request }}
            title={
              <span className="flow-row">
                {s.label}
                <small>{s.method}</small>
                {s.started && <small>{date(s.started)}</small>}
                {duration != null && <small>{durationText(duration)}</small>}
                <Badge
                  variant={
                    s.finished ? "success" : s.error ? "error" : "neutral"
                  }
                  label={status}
                />
              </span>
            }
          />
        );
      })}
      {!records.length && <small>暂无执行记录</small>}
    </div>
  );
  return (
    <div className="flow-stack">
      <div className="flow-row">
        <ExportLog run={run} />
      </div>
      {budget ? (
        body
      ) : (
        <Collapsible trigger="执行记录" defaultIsOpen={false}>
          {body}
        </Collapsible>
      )}
    </div>
  );
}

function useClock(active: boolean) {
  const [start] = useState(Date.now);
  const [now, setNow] = useState(start);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return { start, now };
}

export function Elapsed({ run }: RunProps) {
  const step = run.steps[run.index];
  const { start, now } = useClock(true);
  const elapsed = (now - (step?.started ? step.started * 1000 : start)) / 1000;
  const seconds = Math.max(0, Math.floor(elapsed - (step?.idle ?? 0)));
  return (
    <small>
      已用时 {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </small>
  );
}

function ModelTime({ run }: RunProps) {
  const active = !!(
    run.execution &&
    run.steps[run.index]?.started &&
    run.steps[run.index].group < 7
  );
  const { start, now } = useClock(active);
  return (
    <span>
      {active
        ? `建模 ${durationText(run.timing.model + (now - start) / 1000)}`
        : taskTime(run)}
    </span>
  );
}

export function TimeDetails({ run }: RunProps) {
  const t = run.timing;
  if (!t) return null;
  const max = Math.max(...t.groups, 1);
  return (
    <Collapsible
      defaultIsOpen={false}
      trigger={
        <span className="flow-row">
          <ModelTime key={t.model + ":" + !!run.execution} run={run} />
          {!!t.groups[5] && <span>训练 {durationText(t.groups[5])}</span>}
          {(!!t.budget || t.partial.includes(7)) && (
            <span>
              推演 {t.partial.includes(7) ? "记录不全" : durationText(t.budget)}
            </span>
          )}
        </span>
      }
    >
      <div className="flow-stack">
        {taskGroups(run).map((label, i) => {
          const seconds = t.groups[i];
          const partial = t.partial.includes(i);
          return !seconds && !partial ? null : (
            <div key={label} className="flow-time">
              <span>{label}</span>
              <ProgressBar
                value={seconds}
                max={max}
                label={label}
                isLabelHidden
                hasValueLabel={false}
              />
              <span>{partial ? "部分缺失" : durationText(seconds)}</span>
            </div>
          );
        })}
        <small>
          建模累计各步骤用时，含 Google
          排队和训练。步骤间等待确认的时间不计入，预算推演单独统计。
        </small>
      </div>
    </Collapsible>
  );
}
