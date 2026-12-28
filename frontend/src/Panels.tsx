import { validProject } from "./project";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Badge } from "@astryxdesign/core/Badge";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { Search, ChevronRight } from "lucide-react";
import { api } from "./controllers/api";
import {
  homeQuery,
  useRuns,
  useProjects,
  useChecks,
  type Directory,
} from "./data";
import { date, numeric, taskTime } from "./format";
import { states, hasModel } from "./flow/status";
import { attempts } from "./planner/model";
import { PlanFailure } from "./planner/PlanFailure";
import { useWorkspace } from "./workspace";

interface CloudProps {
  directory: Directory;
  project: string;
  region: string;
  busy: boolean;
  locked: boolean;
  onSwitch: (id: string, directory: Directory) => void;
  onClose: () => void;
}
export function CloudDialog({
  directory,
  project,
  region,
  busy,
  locked,
  onSwitch,
  onClose,
}: CloudProps) {
  const { identity, setProject, projects } = useWorkspace();
  const listing = useProjects(identity),
    checks = useChecks(identity, project, region);
  const [manual, setManual] = useState(false),
    [custom, changeCustom] = useState("");
  const login = useMutation({
    mutationFn: () => api<Directory>("google/login", {}),
    onSuccess: (next) => onSwitch(next.authorized, next),
  });
  const disabled = busy || login.isPending;
  const options = Object.entries(projects).map(([value, name]) => ({
    value,
    label: name === value ? value : `${name} · ${value}`,
  }));
  if (project && !Object.hasOwn(projects, project))
    options.push({ value: project, label: project });
  options.push({ value: "+", label: "手动填写项目 ID…" });
  return (
    <Dialog
      isOpen
      onOpenChange={onClose}
      width={520}
      purpose={login.isPending ? "required" : "info"}
    >
      <DialogHeader
        title="Google Cloud"
        onOpenChange={login.isPending ? undefined : onClose}
      />
      <div className="nx-panel">
        <Selector
          label="Google 账号"
          value={identity || "-"}
          options={[
            { value: "-", label: "未连接" },
            ...directory.accounts.map((a) => ({ value: a.id, label: a.name })),
          ]}
          isDisabled={disabled || !directory.accounts.length}
          onChange={(id) => onSwitch(id === "-" ? "" : id, directory)}
        />
        <div className="nx-row">
          <Button
            label={identity ? "添加或重新授权账号" : "使用 Google 登录"}
            isDisabled={disabled || !directory.canLogin}
            isLoading={login.isPending}
            onClick={() => login.mutate()}
          />
          {identity && (
            <Button
              variant="ghost"
              label="断开连接"
              className="nx-text"
              isDisabled={disabled}
              onClick={() => onSwitch("", directory)}
            />
          )}
        </div>
        {!directory.canLogin && (
          <small>请安装 Google Cloud CLI 后添加账号。</small>
        )}
        {login.isPending && (
          <p role="status">请在 Google 窗口选择账号并完成授权。</p>
        )}
        {login.error && <p role="alert">{login.error.message}</p>}
        {identity && (
          <>
            <Selector
              label="Google Cloud 项目"
              hasSearch
              placeholder="请选择项目"
              options={options}
              value={manual ? "+" : project}
              isDisabled={disabled || locked}
              onChange={(value) => {
                setManual(value === "+");
                if (value !== "+") setProject(value);
              }}
            />
            {manual && (
              <form
                className="nx-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (validProject(custom.trim())) {
                    setProject(custom.trim());
                    setManual(false);
                  }
                }}
              >
                <TextInput
                  label="项目 ID"
                  placeholder="填写项目 ID"
                  value={custom}
                  onChange={changeCustom}
                />
                <Button
                  type="submit"
                  label="使用"
                  isDisabled={
                    !validProject(custom.trim()) || disabled || locked
                  }
                />
              </form>
            )}
            <small>
              {listing.isFetching
                ? "正在读取可访问的项目…"
                : listing.error?.message ||
                  `${listing.data?.via ?? ""} · ${Object.keys(projects).length} 个项目`}
            </small>
            <div className="nx-row">
              <strong>服务权限 · {region}</strong>
              <Button
                label="重新检查"
                variant="ghost"
                isLoading={checks.isFetching}
                onClick={() => {
                  void listing.refetch();
                  if (checks.isEnabled) void checks.refetch();
                }}
              />
            </div>
            <div role="status">
              {checks.isFetching
                ? "正在检查 Google Cloud 服务…"
                : checks.error?.message ||
                  checks.data?.map((row) => (
                    <div key={row.service} className="nx-check">
                      <Badge
                        label={row.service}
                        variant={row.ok ? "success" : "warning"}
                      />
                      <span>{row.detail}</span>
                    </div>
                  )) ||
                  "选择项目和区域后自动检查"}
            </div>
            <small>
              仅检查访问权限，不提交训练或写入数据。已有任务保留原项目。
            </small>
          </>
        )}
      </div>
    </Dialog>
  );
}

const planLabels = {
  done: "已成功",
  failed: "失败",
  running: "执行中",
  paused: "待继续",
  cancelled: "已取消",
};
export function HistoryDialog({
  plans,
  onClose,
  onSelect,
}: {
  plans: boolean;
  onClose: () => void;
  onSelect: (hash: string) => void;
}) {
  const [tab, setTab] = useState(plans ? "plans" : "tasks"),
    [search, setSearch] = useState("");
  const home = useQuery(homeQuery),
    items = home.data?.history ?? [];
  const { runs, failed, loading } = useRuns(
    items.filter(
      (t) =>
        t.active || t.plots || t.timing.budget || t.timing.partial.includes(7),
    ),
  );
  const term = search.trim().toLowerCase(),
    showPlans = tab === "plans";
  const records = runs.flatMap((run) =>
    attempts(run).map((plan) => ({ task: run, plan })),
  );
  const filtered = records
    .filter(({ task, plan }) =>
      (task.config.title + " " + plan.title).toLowerCase().includes(term),
    )
    .sort((a, b) => b.plan.started - a.plan.started);
  const matches = items.filter((t) => t.title.toLowerCase().includes(term));
  const label = showPlans ? "搜索方案或模型名称" : "搜索任务名称";
  function planTarget(id: string, key: string, edit = false) {
    return id + "/tune" + (key ? "/" + key + (edit ? "/edit" : "") : "");
  }
  return (
    <Dialog isOpen width={620} maxHeight="85dvh" onOpenChange={onClose}>
      <DialogHeader title="运行记录" onOpenChange={onClose} />
      <div className="nx-panel">
        <SegmentedControl
          label="记录类型"
          value={tab}
          onChange={(v) => {
            setTab(v);
            setSearch("");
          }}
        >
          <SegmentedControlItem label="建模任务" value="tasks" />
          <SegmentedControlItem
            label={"预算推演" + (records.length ? ` · ${records.length}` : "")}
            value="plans"
          />
        </SegmentedControl>
        <TextInput
          label={label}
          placeholder={label}
          isLabelHidden
          hasClear
          startIcon={<Search size={16} />}
          value={search}
          onChange={setSearch}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            const first = filtered[0];
            if (showPlans && first)
              onSelect(planTarget(first.task.id, first.plan.key));
            else if (!showPlans && matches[0])
              onSelect(matches[0].id + "/flow");
          }}
        />
        {home.error && <p role="alert">{home.error.message}</p>}
        {!!failed.length && (
          <p role="alert">部分模型读取失败，请重新打开记录。</p>
        )}
        <div className="nx-records" key={tab}>
          {showPlans
            ? filtered.map(({ task, plan }, index) => {
                const done = plan.status === "done";
                return (
                  <article key={task.id + (plan.key || index)}>
                    <div className="nx-row">
                      <b>{plan.title}</b>
                      <Badge
                        label={planLabels[plan.status]}
                        variant={
                          done
                            ? "success"
                            : plan.status === "failed"
                              ? "error"
                              : "neutral"
                        }
                      />
                    </div>
                    <small>
                      {task.config.title} ·{" "}
                      {plan.budget == null
                        ? "按历史花费"
                        : plan.currency + " " + numeric(plan.budget, 2)}
                    </small>
                    <small>
                      {date(plan.started)} ·{" "}
                      {plan.method === "infer_model"
                        ? "Google 原生推演"
                        : "Google 规划报告"}
                    </small>
                    {plan.error && (
                      <Collapsible trigger="查看原因" defaultIsOpen={false}>
                        <PlanFailure error={plan.error} />
                      </Collapsible>
                    )}
                    <div className="nx-actions">
                      {(done ||
                        plan.status === "running" ||
                        plan.status === "paused") && (
                        <Button
                          label={done ? "查看结果" : "查看进度"}
                          variant="ghost"
                          onClick={() =>
                            onSelect(planTarget(task.id, plan.key))
                          }
                        />
                      )}
                      {plan.can_edit && plan.key && (
                        <Button
                          label={done ? "再次推演" : "调整重试"}
                          variant="secondary"
                          onClick={() =>
                            onSelect(planTarget(task.id, plan.key, true))
                          }
                        />
                      )}
                    </div>
                  </article>
                );
              })
            : matches.map((t) => (
                <article key={t.id}>
                  <Button
                    variant="ghost"
                    label={t.title}
                    endContent={<ChevronRight size={15} />}
                    onClick={() => onSelect(t.id + "/flow")}
                  />
                  <small>
                    {date(t.created)} ·{" "}
                    {hasModel(runs.find((run) => run.id === t.id))
                      ? "建模完成"
                      : states[t.status]}{" "}
                    · {taskTime(t)}
                  </small>
                </article>
              ))}
          {loading || home.isPending ? (
            <p>正在读取记录…</p>
          ) : (
            !(showPlans ? filtered : matches).length && (
              <p>{showPlans ? "没有匹配的推演" : "没有匹配的任务"}</p>
            )
          )}
        </div>
      </div>
    </Dialog>
  );
}
