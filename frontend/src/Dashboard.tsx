import { FileInput } from "@astryxdesign/core/FileInput";
import { Link } from "@astryxdesign/core/Link";
import { useState, useMemo } from "react";
import {
  Table,
  pixel,
  proportional,
  type TableColumn,
} from "@astryxdesign/core/Table";
import {
  checkpoint,
  flowStep,
  hasModel,
  states,
  taskGroups,
} from "./flow/status";
import { trainingLabel } from "./format";
import type { HistoryItem, TaskSummary } from "./types";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import {
  ArrowRight,
  Database,
  FileSpreadsheet,
  Search,
  RefreshCw,
  CopyPlus,
  ChevronRight,
  FolderOpen,
  ArrowUpRight,
} from "lucide-react";
export type Task = {
  id: string;
  name: string;
  created: number;
  source: string;
  version: string;
  active: boolean;
  completed: boolean;
  warning: boolean;
  status: string;
  progress: number;
  detail: string;
  action: string;
  target: string;
  repeat: () => void;
};
type DashboardProps = {
  account: boolean;
  draft: string;
  historyItems: HistoryItem[];
  loading: boolean;
  refetch: () => void;
  onRepeat: (id: string) => void;
  onLogin: () => void;
  upload: (files?: File[]) => void;
  browse: () => void;
  history: () => void;
  resume: () => void;
};
function Sources({ draft, upload, browse, resume }: DashboardProps) {
  return (
    <>
      <div className="nx-heading">
        <h1>建模工作台</h1>
        {draft && (
          <Button
            id="continueDraft"
            label={"继续填写 · " + draft}
            icon={<FolderOpen size={16} />}
            onClick={resume}
          />
        )}
      </div>
      <div className="nx-sources">
        <div className="nx-drop">
          <div className="nx-art" aria-hidden>
            <FileSpreadsheet size={32} strokeWidth={1.5} />
          </div>
          <div>
            <h2>从本地文件建模</h2>
            <p>支持平台 ZIP、Excel、CSV，也可同时选择三份配套文件</p>
          </div>
          <FileInput
            id="fromFile"
            label="选择文件"
            isLabelHidden
            isMultiple
            mode="dropzone"
            accept=".zip,.xlsx,.xls,.csv"
            value={null}
            placeholder="选择或拖入文件"
            onChange={(value) => {
              if (!value) return;
              const files = Array.isArray(value) ? value : [value];
              if (files.length) upload(files);
            }}
          />
        </div>
        <div className="nx-bq">
          <span className="nx-db">
            <Database size={24} />
          </span>
          <span>
            <b>连接 BigQuery</b>
            <small>管理数据表或选择已有表建模</small>
          </span>
          <Button
            id="fromTable"
            label="连接 BigQuery"
            variant="ghost"
            isIconOnly
            icon={<ArrowUpRight size={19} />}
            onClick={browse}
          />
        </div>
      </div>
      <div className="nx-route">
        {["准备数据", "确认变量", "配置模型", "训练评估", "预算推演"].map(
          (v, i) => (
            <span key={v}>
              <i>{i + 1}</i>
              {v}
            </span>
          ),
        )}
      </div>
    </>
  );
}
function taskEntry(
  item: HistoryItem,
  summary: TaskSummary,
  repeat: DashboardProps["onRepeat"],
): Task {
  const task = {
    ...summary,
    status: item.status,
    execution: item.active,
    training_state: item.training_state,
  };
  const step = task.steps[task.index],
    group = flowStep(task),
    gate = checkpoint(task);
  const completed = hasModel(task),
    active = Boolean(task.execution);
  const warning =
    ["error", "stopped"].includes(task.status) || Boolean(step?.error);
  const count = task.plans,
    planned = task.status === "done" && count > 0;
  const plan = completed && (planned || step?.group === 7);
  const status = planned
    ? "云端推演完成"
    : plan && step?.error
      ? "推演失败"
      : warning
        ? states[task.status]
        : active
          ? "云端处理中"
          : completed
            ? "建模完成"
            : task.status === "ready" && !task.index
              ? "待连接"
              : gate
                ? "待确认"
                : "待继续";
  const detail = planned
    ? `已保存 ${count} 份方案`
    : gate
      ? taskGroups(task)[group]
      : completed && task.status === "ready" && !task.budget
        ? "结果已取回"
        : active && group === 6
          ? `取回结果 · 已下载 ${task.file_count} 份`
          : step?.label || "已完成";
  const action = planned
    ? "推演结果"
    : plan
      ? step?.error
        ? "查看原因"
        : "预算推演"
      : completed
        ? "查看流程"
        : warning
          ? "查看问题"
          : active
            ? "查看进度"
            : (gate?.action ?? "继续建模");
  return {
    id: item.id,
    name: item.title,
    created: item.created,
    source: task.local ? "本地文件" : "BigQuery",
    version: item.cloud_version ? ` · V${item.cloud_version}` : "",
    active,
    completed,
    warning,
    status,
    progress: completed ? 7 : group,
    detail: trainingLabel(task) || detail,
    action,
    target: item.id + (plan ? "/tune" : "/flow"),
    repeat: () => repeat(item.id),
  };
}
const cols: TableColumn<Task>[] = [
  {
    key: "name",
    width: proportional(2),
    header: "任务名称",
    renderCell: (t) => (
      <div className="nx-name">
        {t.source === "BigQuery" ? <Database /> : <FileSpreadsheet />}
        <div>
          <Link
            href={"#" + t.id + "/flow"}
            tooltip={t.name}
            hasUnderline={false}
            type="inherit"
          >
            {t.name}
          </Link>
          <small>
            {t.source}
            {t.version} ·{" "}
            {new Date(t.created * 1000).toLocaleString("zh-CN", {
              month: "2-digit",
              day: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
            })}
          </small>
        </div>
      </div>
    ),
  },
  {
    key: "progress",
    width: proportional(1),
    header: "进度",
    renderCell: (t) => (
      <div className="nx-meter">
        <span>{t.detail}</span>
        {!t.completed && (
          <ProgressBar
            value={t.progress}
            max={7}
            label="建模进度"
            isLabelHidden
          />
        )}
      </div>
    ),
  },
  {
    key: "status",
    width: pixel(120),
    header: "状态",
    renderCell: (t) => (
      <Badge
        label={t.status}
        variant={
          ["error", "stopped"].includes(t.status)
            ? "error"
            : t.warning
              ? "warning"
              : t.active
                ? "info"
                : t.completed
                  ? "success"
                  : "neutral"
        }
      />
    ),
  },
  {
    key: "action",
    width: pixel(260),
    align: "end",
    header: "操作",
    renderCell: (t) => (
      <div className="nx-actions">
        <Button
          variant="ghost"
          label="调整后重跑"
          data-copy={t.id}
          isIconOnly
          icon={<CopyPlus size={16} />}
          tooltip="调整后重跑"
          onClick={t.repeat}
        />
        {t.completed && (
          <Button
            variant="ghost"
            label="建模结果"
            data-result={t.id}
            onClick={() => {
              location.hash = t.id + "/overview";
            }}
          />
        )}
        <Button
          variant="secondary"
          data-open={t.target}
          label={t.action}
          endContent={<ChevronRight size={14} />}
          onClick={() => {
            location.hash = t.target;
          }}
        />
      </div>
    ),
  },
];
export function Dashboard(props: DashboardProps) {
  const [keyword, search] = useState(""),
    [filter, select] = useState("all");
  const { historyItems, loading: isFetching, refetch, onRepeat } = props;
  const rows = useMemo(
    () =>
      historyItems
        .flatMap((item) =>
          item.summary ? [taskEntry(item, item.summary, onRepeat)] : [],
        )
        .filter(
          (t) =>
            (filter === "all" ||
              (filter === "pending"
                ? t.warning || !t.completed || t.active
                : t.completed && !t.warning && !t.active)) &&
            t.name.toLowerCase().includes(keyword.trim().toLowerCase()),
        ),
    [historyItems, filter, keyword, onRepeat],
  );
  return (
    <div className="nx-home">
      <Sources {...props} />
      <div className="nx-headline">
        <h2>最近任务</h2>
        <Button
          id="refreshList"
          variant="ghost"
          label="刷新任务"
          isIconOnly
          icon={<RefreshCw size={15} />}
          tooltip="刷新任务"
          isLoading={isFetching}
          onClick={() => {
            void refetch();
          }}
        />
        <span className="fill" />
        <Button
          id="allTasks"
          variant="ghost"
          label="全部记录"
          endContent={<ArrowRight size={15} />}
          onClick={props.history}
        />
      </div>
      <div className="nx-board">
        <div className="nx-filter">
          <SegmentedControl label="任务状态" value={filter} onChange={select}>
            <SegmentedControlItem value="all" label="全部" />
            <SegmentedControlItem value="pending" label="进行中及待处理" />
            <SegmentedControlItem value="done" label="已完成" />
          </SegmentedControl>
          <TextInput
            label="搜索最近任务"
            isLabelHidden
            startIcon={<Search size={16} />}
            value={keyword}
            onChange={search}
            placeholder="搜索最近任务"
            hasClear
          />
        </div>
        <div id="tasks" aria-live="polite">
          {rows.length ? (
            <Table
              className="nx-table"
              columns={cols}
              data={rows}
              idKey="id"
              hasHover
            />
          ) : (
            <div className="nx-empty">
              {isFetching && !historyItems.length ? (
                "正在读取任务…"
              ) : historyItems.length ? (
                "没有符合条件的任务"
              ) : props.account ? (
                "还没有任务，请从上方选择数据源。"
              ) : (
                <Button
                  label="连接 Google 账号查看任务"
                  onClick={props.onLogin}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
