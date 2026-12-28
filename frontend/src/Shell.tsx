import { useLayoutEffect, useRef } from "react";
import { Link } from "@astryxdesign/core/Link";
import type { ThemeMode } from "@astryxdesign/core/theme";
import { Button } from "@astryxdesign/core/Button";
import { Badge } from "@astryxdesign/core/Badge";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import {
  ListChecks,
  FileSliders,
  ChartPie,
  ChartSpline,
  ClipboardCheck,
  Folder,
  BookOpen,
  Cloud,
  History,
  ChevronDown,
  Monitor,
  Sun,
  Moon,
  Plus,
  ChartNoAxesCombined,
  UserRound,
} from "lucide-react";
import { useWorkspace } from "./workspace";
import { checkpoint, hasModel, pendingReviews, states } from "./flow/status";
import type { Run } from "./types";

function Logo() {
  return (
    <svg width="33" height="33" viewBox="0 0 36 36" aria-hidden="true">
      <rect width="36" height="36" rx="10" fill="#2155db" />
      <path
        d="M9 26V10L26 26V10"
        fill="none"
        stroke="white"
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="26" cy="10" r="2" fill="#94e2ff" />
    </svg>
  );
}
export const pages = {
  home: "建模工作台",
  bigquery: "BigQuery 表管理",
  new: "新建任务",
  flow: "建模流程",
  overview: "模型概览",
  trend: "渠道分析",
  check: "模型评审",
  tune: "预算推演",
  folder: "结果文件",
};
const tabs = {
  flow: ListChecks,
  overview: ChartPie,
  trend: ChartSpline,
  check: ClipboardCheck,
  tune: ChartNoAxesCombined,
  folder: Folder,
};
export type TaskView = keyof typeof tabs;
export function available(run: Run, key: string): key is TaskView {
  return (
    key === "flow" ||
    (key === "folder"
      ? run.files.length > 0
      : Object.hasOwn(tabs, key) && hasModel(run))
  );
}
function status(run: Run, view: string) {
  if (hasModel(run) && view !== "tune") return "建模完成";
  if (run.execution) return "云端处理中";
  if (view === "tune" && run.can_retry_inference) return "云端推演失败";
  if (view === "tune" && run.status === "done") return "云端推演完成";
  if (checkpoint(run)) return "待确认";
  if (hasModel(run) && run.status === "ready") return "建模完成";
  return states[run.status];
}
export type Appearance = { mode: ThemeMode; change: (mode: ThemeMode) => void };
interface ShellProps extends Appearance {
  name?: string;
  projectLabel: string;
  cloudState: string;
  busy: boolean;
  onNew: () => void;
  onCloud: () => void;
  onHistory: (plans?: boolean) => void;
  onConfig: () => void;
}
export function Shell({
  mode,
  change,
  name,
  projectLabel,
  cloudState,
  busy,
  onNew,
  onCloud,
  onHistory,
  onConfig,
}: ShellProps) {
  const { view, run, openGuide } = useWorkspace();
  const navigation = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = navigation.current;
    const active = nav?.querySelector('[aria-current="page"]');
    if (!nav || !active) return;
    const reveal = () => {
      const tab = active.getBoundingClientRect();
      const bounds = nav.getBoundingClientRect();
      if (tab.left < bounds.left || tab.right > bounds.right)
        nav.scrollLeft +=
          (tab.left + tab.right - bounds.left - bounds.right) / 2;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [view, run?.id]);
  const reviews = run ? pendingReviews(run) : 0;
  return (
    <header className="nx-header" data-view={view}>
      <div className="nx-tools">
        <Link
          className="nx-brand"
          href="#home"
          label="Nexus Studio 建模首页"
          type="inherit"
          hasUnderline={false}
        >
          <span className="nx-brand-content">
            <Logo /> <span>Nexus Studio</span>
          </span>
        </Link>
        {run && (
          <>
            <span className="sep" aria-hidden />
            <Button
              id="choose"
              variant="ghost"
              label={run.config.title}
              endContent={<ChevronDown size={15} />}
              tooltip="切换任务"
              onClick={() => onHistory()}
            />
            <span id="status" role="status">
              <Badge
                label={status(run, view)}
                variant={
                  ["error", "stopped"].includes(run.status)
                    ? "error"
                    : hasModel(run)
                      ? "success"
                      : "neutral"
                }
              />
            </span>
          </>
        )}
        <span className="fill" />
        <Button
          id="history"
          variant="ghost"
          isIconOnly
          label="建模记录"
          icon={<History size={17} />}
          tooltip="建模记录 ⌘ K"
          onClick={() => onHistory()}
        />
        <Button
          id="help"
          variant="ghost"
          isIconOnly
          label="使用指南与 SDK"
          icon={<BookOpen size={17} />}
          tooltip="使用指南与 SDK"
          onClick={() => openGuide()}
        />
        <SegmentedControl
          id="theme"
          label="外观"
          value={mode}
          onChange={(v) => change(v as ThemeMode)}
        >
          {(
            [
              ["system", "跟随系统", Monitor],
              ["light", "浅色", Sun],
              ["dark", "深色", Moon],
            ] as const
          ).map(([key, label, Icon]) => (
            <SegmentedControlItem
              key={key}
              value={key}
              label={label}
              icon={<Icon size={15} />}
              isLabelHidden
            />
          ))}
        </SegmentedControl>
        <Button
          id="cloudPick"
          variant="ghost"
          label={projectLabel || "选择项目"}
          data-state={cloudState}
          icon={<Cloud size={17} />}
          endContent={<ChevronDown size={14} />}
          tooltip="选择 Google Cloud 项目，查看服务权限"
          onClick={onCloud}
        />
        <Button
          id="cloudAvatar"
          variant="ghost"
          label={name?.[0].toUpperCase() || "登录"}
          aria-label="Google 账号与授权"
          tooltip={name ? name + " · 切换账号" : "使用 Google 登录"}
          icon={name ? undefined : <UserRound size={15} />}
          onClick={onCloud}
        />
        {view !== "new" && (
          <Button
            id="new"
            label="新建任务"
            isDisabled={busy}
            icon={<Plus size={15} />}
            onClick={onNew}
          />
        )}
      </div>
      {run && (
        <div className="workspace">
          <nav ref={navigation} id="navigation" aria-label="工作台导航">
            {(Object.keys(tabs) as TaskView[])
              .filter((key) => available(run, key))
              .flatMap((key) => {
                const Icon = tabs[key];
                const tab = (
                  <Button
                    key={key}
                    href={`#${run.id}/${key}`}
                    variant="ghost"
                    aria-current={view === key ? "page" : undefined}
                    icon={<Icon size={16} />}
                    label={
                      pages[key] +
                      (key === "check" && reviews ? ` · ${reviews}` : "")
                    }
                  />
                );
                return key === "flow"
                  ? [
                      tab,
                      <Button
                        key="config"
                        id="modelConfig"
                        variant="ghost"
                        label="变量与参数"
                        icon={<FileSliders size={16} />}
                        onClick={onConfig}
                      />,
                    ]
                  : [tab];
              })}
          </nav>
          <div id="context">
            <span>{run.config.project}</span>
            <span className="sep" aria-hidden />
            <span>{run.config.location}</span>
            <span className="sep" aria-hidden />
            <span>{run.config.title}</span>
          </div>
        </div>
      )}
    </header>
  );
}
