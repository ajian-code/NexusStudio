import { projectKey, validProject } from "./project";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@astryxdesign/core/Button";
import { api } from "./controllers/api";
import {
  homeQuery,
  runQuery,
  useRuns,
  useProjects,
  useChecks,
  type Session,
  type Directory,
} from "./data";
import { WorkspaceContext } from "./workspace";
import type { Run, DraftSeed, Execute } from "./types";
import { Shell, available, pages, type Appearance } from "./Shell";

const LazyDashboard = lazy(() =>
  import("./Dashboard").then((m) => ({ default: m.Dashboard })),
);
const CloudDialog = lazy(() =>
  import("./Panels").then((m) => ({ default: m.CloudDialog })),
);
const HistoryDialog = lazy(() =>
  import("./Panels").then((m) => ({ default: m.HistoryDialog })),
);
const AlertDialog = lazy(() =>
  import("@astryxdesign/core/AlertDialog").then((m) => ({
    default: m.AlertDialog,
  })),
);
const Planner = lazy(() =>
  import("./Planner").then((m) => ({ default: m.Planner })),
);
const Flow = lazy(() => import("./Flow").then((m) => ({ default: m.Flow })));
const ConfigDialog = lazy(() =>
  import("./Flow").then((m) => ({ default: m.ConfigDialog })),
);
const Guide = lazy(() => import("./Help").then((m) => ({ default: m.Guide })));
const Setup = lazy(() => import("./Setup").then((m) => ({ default: m.Setup })));
const BigQuery = lazy(() =>
  import("./BigQuery").then((m) => ({ default: m.BigQuery })),
);
const Analysis = lazy(() =>
  import("./Analysis").then((m) => ({ default: m.Analysis })),
);
const Compare = lazy(() =>
  import("./Compare").then((m) => ({ default: m.Compare })),
);

type Dialog = "history" | "plans" | "cloud" | "guide" | "config" | "compare";
type Draft = { generation: number; seed: DraftSeed };
const go = (hash: string) => {
  location.hash = hash;
};
function route() {
  const [, key, section = "", planKey, edit] =
    /^#([a-f0-9]{32}|new|bigquery|home|guide)(?:\/([\w]+))?(?:\/([\da-f-]{36})(\/edit)?)?$/.exec(
      location.hash,
    ) ?? [];
  const id = key?.length === 32 ? key : "";
  const page: "new" | "bigquery" | "home" =
    key === "new" || key === "bigquery" ? key : "home";
  return {
    id,
    page,
    section,
    planKey,
    edit: !!edit,
    guide: key === "guide",
    hash: location.hash,
  };
}
function savedProject({ directory, identity }: Session) {
  const id =
    identity &&
    (localStorage.getItem(projectKey(identity)) ||
      (identity === directory.default && directory.project) ||
      "");
  return validProject(id) ? id : "";
}
export function Workspace({
  session,
  onSwitch,
  dashboard: initialDashboard,
  ...appearance
}: Appearance & {
  dashboard?: typeof import("./Dashboard").Dashboard;
  session: Session;
  onSwitch: (next: Session) => void;
}) {
  const Dashboard = initialDashboard ?? LazyDashboard;
  const { identity, directory } = session;
  const cache = useQueryClient();
  const [path, setPath] = useState(route);
  const { id, page, section } = path;
  const [dialog, setDialog] = useState<Dialog | undefined>(
    path.guide ? "guide" : undefined,
  );
  const [chapter, setChapter] = useState<string | undefined>(
    path.guide ? section : undefined,
  );
  const [confirm, setConfirm] = useState<{
    title: string;
    proceed: () => void;
  }>();
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState<Draft>();
  const [dirty, onDirty] = useState(false);
  const [target, setTarget] = useState<{ project: string; location: string }>();
  const [project, changeProject] = useState(() => savedProject(session));
  const [submitting, setSubmitting] = useState(false),
    [writing, setWriting] = useState(false),
    [acting, setActing] = useState(false);
  const actionLock = useRef(false);
  const busy = submitting || writing || acting;
  const home = useQuery(homeQuery);
  const current = useQuery({ ...runQuery(id), enabled: !!id });
  const run = id ? current.data : undefined;
  const view = id ? (run && available(run, section) ? section : "flow") : page;
  const recent = useRuns(
    view === "new" ? (home.data?.history.slice(0, 6) ?? []) : [],
  );
  const listing = useProjects(identity);
  const projects = listing.data?.projects ?? {};
  const region = home.data?.location ?? "us-central1";
  const cloudTarget = run?.config ??
    (view === "new" ? target : undefined) ?? { project, location: region };
  const checks = useChecks(identity, cloudTarget.project, cloudTarget.location);
  const cloudState = checks.isFetching
    ? "loading"
    : checks.error || checks.data?.some((r) => !r.ok)
      ? "review"
      : checks.data
        ? "ok"
        : "";
  const setProject = useCallback(
    (value: string) => {
      if (identity && validProject(value))
        localStorage.setItem(projectKey(identity), value);
      changeProject(value);
    },
    [identity],
  );
  const onTarget = useCallback(
    (project: string, location: string) =>
      setTarget((old) =>
        old?.project === project && old.location === location
          ? old
          : { project, location },
      ),
    [],
  );
  useEffect(() => {
    const ids = Object.keys(listing.data?.projects ?? {});
    if (!id && !project && !target?.project && ids.length === 1)
      setProject(ids[0]);
  }, [listing.data, project, id, target?.project, setProject]);
  useEffect(() => {
    if (
      view === "new" &&
      !draft?.seed.edit &&
      target?.project &&
      target.project !== project &&
      validProject(target.project)
    ) {
      const timer = setTimeout(() => setProject(target.project), 450);
      return () => clearTimeout(timer);
    }
  }, [view, target, project, setProject, draft?.seed.edit]);
  useEffect(() => {
    function navigate() {
      if (submitting || writing) {
        history.replaceState(null, "", path.hash || "#home");
        setNotice("请等待当前请求完成");
        return;
      }
      const next = route();
      setPath(next);
      setNotice("");
      setConfirm(undefined);
      setDialog(next.guide ? "guide" : undefined);
      setChapter(next.guide ? next.section : undefined);
      if (!next.id && next.page === "home")
        void cache.invalidateQueries({ queryKey: homeQuery.queryKey });
      window.scrollTo(0, 0);
    }
    function shortcut(e: KeyboardEvent) {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k" &&
        !dialog &&
        !confirm
      ) {
        e.preventDefault();
        setDialog("history");
      }
    }
    window.addEventListener("hashchange", navigate);
    window.addEventListener("keydown", shortcut);
    return () => {
      window.removeEventListener("hashchange", navigate);
      window.removeEventListener("keydown", shortcut);
    };
  }, [path, cache, submitting, writing, dialog, confirm]);
  useEffect(() => {
    if (run && view !== section) {
      history.replaceState(null, "", `#${run.id}/${view}`);
      setPath(route());
    }
  }, [run, section, view]);
  useEffect(() => {
    if (view === "new" && home.data && !draft)
      setDraft({
        generation: 0,
        seed: { project, location: region, local: true },
      });
  }, [view, home.data, draft, project, region]);
  function close() {
    setDialog(undefined);
    if (path.guide) {
      history.replaceState(null, "", "#home");
      setPath(route());
    }
  }
  function openGuide(name?: string) {
    setChapter(name);
    setDialog("guide");
  }
  function historyPanel(plans = false) {
    setDialog(plans ? "plans" : "history");
  }
  function replace(title: string, proceed: () => void) {
    if (busy) {
      setNotice("请等待当前请求完成");
      return;
    }
    if (dirty) setConfirm({ title, proceed });
    else proceed();
  }
  function account(id: string, next: Directory) {
    const change = () => {
      if (identity !== id) {
        history.replaceState(null, "", "#home");
      } else {
        void cache.invalidateQueries();
      }
      onSwitch({ ...session, directory: next, identity: id });
    };
    if (id === identity) change();
    else replace("切换 Google 账号？", change);
  }
  function start(seed: DraftSeed) {
    setTarget(undefined);
    onDirty(false);
    setNotice("");
    setDialog(undefined);
    setDraft((old) => ({ generation: (old?.generation ?? 0) + 1, seed }));
    go("new");
  }
  function upload(files?: File[]) {
    replace("新建建模任务？", () =>
      start({ project, location: region, local: true, files }),
    );
  }
  function choose(seed: DraftSeed) {
    if (draft && !seed.bundle && (section === "task" || section === "upload")) {
      setDraft({ ...draft, seed: { ...draft.seed, ...seed } });
      go("new");
    } else replace("使用此表新建任务？", () => start(seed));
  }
  function revise(task: Run, edit: NonNullable<DraftSeed["edit"]>) {
    start({
      task,
      edit,
      local: edit.kind !== "table",
      project: task.config.project,
      location: task.config.location,
      source: task.config.source,
      columns: edit.columns,
    });
  }
  async function repeatTask(id: string) {
    if (busy || actionLock.current) return;
    actionLock.current = true;
    setActing(true);
    const hash = location.hash;
    try {
      const task = await cache.fetchQuery(runQuery(id));
      if (hash === location.hash) rerun(task);
    } catch (error) {
      if (
        hash === location.hash &&
        error instanceof Error &&
        error.name !== "AbortError"
      )
        setNotice(error.message);
    } finally {
      actionLock.current = false;
      setActing(false);
    }
  }
  function rerun(task: Run) {
    if (
      !task.dataset ||
      task.validation !== "DATA_VALIDATION_STATE_SUCCEEDED"
    ) {
      setNotice(
        "原任务没有通过检查的数据集，请先完成数据准备。重跑不会新建工作区。",
      );
      return;
    }
    replace("调整后重跑？", () =>
      revise(task, {
        rerun: true,
        kind: task.rows == null ? "table" : "selected",
        columns: (task.workspace_columns ?? task.columns).map(
          (name) => task.source_names?.[name] ?? name,
        ),
      }),
    );
  }
  function edit(task: Run) {
    replace("编辑变量与参数？", async () => {
      const hash = location.hash;
      close();
      setActing(true);
      try {
        const source = await api<NonNullable<DraftSeed["edit"]>>(
          `runs/${task.id}/edit`,
        );
        if (location.hash !== hash) return;
        if (!source.fork && source.revision !== task.revision)
          throw Error("任务已更新，请刷新后重新编辑");
        revise(task, source);
      } catch (error) {
        if (error instanceof Error && error.name !== "AbortError")
          setNotice(error.message);
      } finally {
        setActing(false);
      }
    });
  }
  function save(task: Run) {
    cache.setQueryData(runQuery(task.id).queryKey, task);
    void cache.invalidateQueries({ queryKey: homeQuery.queryKey });
    onDirty(false);
    setSubmitting(false);
    setDraft(undefined);
    setTarget(undefined);
    go(task.id + "/flow");
  }
  const execute: Execute = async (options) => {
    if (!run || actionLock.current) throw Error("请等待当前请求完成");
    actionLock.current = true;
    setActing(true);
    const key = runQuery(run.id).queryKey;
    try {
      await cache.cancelQueries({ queryKey: key });
      const next = await api<Run>("runs/" + run.id, {
        index: run.index,
        revision: run.revision,
        mode: run.node_mode ? "node" : "auto",
        ticket: run.execution?.id,
        ...options,
      });
      await cache.cancelQueries({ queryKey: key });
      cache.setQueryData(key, next);
    } catch (error) {
      await cache.invalidateQueries({ queryKey: key });
      throw error;
    } finally {
      actionLock.current = false;
      setActing(false);
      void cache.invalidateQueries({ queryKey: homeQuery.queryKey });
    }
  };
  if (!home.data)
    return (
      <div className="nx-empty">
        {home.error ? (
          <>
            {home.error.message}
            <Button label="重试" onClick={() => void home.refetch()} />
          </>
        ) : (
          "正在读取工作区…"
        )}
      </div>
    );
  const defaults = { ...home.data, project };
  const error = notice || current.error?.message || home.error?.message;
  return (
    <WorkspaceContext.Provider
      value={{
        identity,
        project,
        projects,
        location: region,
        view,
        defaults,
        run,
        recentSources: recent.runs,
        openGuide,
        setProject,
      }}
    >
      <title>{pages[view] + " · Nexus Studio"}</title>
      <Shell
        {...appearance}
        name={directory.accounts.find((a) => a.id === identity)?.name}
        busy={busy}
        projectLabel={cloudTarget.project}
        cloudState={cloudState}
        onNew={() => upload()}
        onCloud={() => setDialog("cloud")}
        onHistory={historyPanel}
        onConfig={() => setDialog("config")}
      />
      <main className="studio-main">
        {error && (
          <div className="nx-notice" role="alert">
            {error}{" "}
            {id && !run ? (
              <Button label="返回首页" href="#home" variant="ghost" />
            ) : (
              <Button
                variant="ghost"
                label="关闭"
                onClick={() => setNotice("")}
              />
            )}
          </div>
        )}
        {view === "home" && (
          <Suspense fallback={<div role="status">正在读取工作台…</div>}>
            <Dashboard
              account={!!identity}
              draft={
                dirty
                  ? draft?.seed.task?.config.title ||
                    draft?.seed.title ||
                    "新建任务"
                  : ""
              }
              historyItems={home.data.history}
              loading={home.isFetching}
              onLogin={() => setDialog("cloud")}
              refetch={() =>
                void cache.invalidateQueries({
                  predicate: (q) =>
                    ["home", "run"].includes(String(q.queryKey[0])),
                })
              }
              onRepeat={repeatTask}
              upload={upload}
              browse={() => go("bigquery")}
              history={() => historyPanel()}
              resume={() => go("new")}
            />
          </Suspense>
        )}
        {draft && (
          <div hidden={view !== "new"}>
            <Suspense fallback="正在载入建模配置…">
              <Setup
                key={draft.generation}
                initial={draft.seed}
                active={view === "new"}
                onTarget={onTarget}
                onBusy={setSubmitting}
                onDirty={onDirty}
                onSaved={save}
                onCancel={() =>
                  go(draft.seed.task ? draft.seed.task.id + "/flow" : "home")
                }
                onBrowse={(seed) => {
                  setDraft({ ...draft, seed });
                  go(seed.local ? "bigquery/upload" : "bigquery/task");
                }}
              />
            </Suspense>
          </div>
        )}
        <Suspense fallback="正在载入…">
          {view === "bigquery" && (
            <BigQuery
              onLogin={() => setDialog("cloud")}
              origin={section}
              seed={draft?.seed}
              onChoose={choose}
              onBusy={setWriting}
              onDeleted={(project, deleted) => {
                if (
                  draft?.seed.project === project &&
                  deleted.includes(draft.seed.source ?? "")
                )
                  setDraft({
                    ...draft,
                    seed: { ...draft.seed, source: "", columns: [] },
                  });
              }}
            />
          )}
          {id && current.isPending && <div role="status">正在读取任务…</div>}
          {run &&
            (view === "flow" || view === "folder" || view === "check") && (
              <Flow
                key={run.id}
                run={run}
                view={view}
                busy={acting}
                execute={execute}
                onRerun={() => rerun(run)}
              />
            )}
          {run && (view === "overview" || view === "trend") && (
            <Analysis key={run.id} run={run} view={view} />
          )}
          {run && view === "tune" && (
            <Planner
              key={path.hash}
              run={run}
              planKey={path.planKey}
              edit={path.edit}
              busy={acting}
              execute={execute}
              onHistory={() => historyPanel(true)}
            />
          )}
          {run && dialog === "compare" && <Compare run={run} onClose={close} />}
        </Suspense>
      </main>
      <Suspense fallback={<div role="status">正在载入…</div>}>
        {run && dialog === "config" && (
          <ConfigDialog
            run={run}
            onClose={close}
            onCompare={() => setDialog("compare")}
            onEdit={() => edit(run)}
          />
        )}
        {dialog === "cloud" && (
          <CloudDialog
            directory={directory}
            project={cloudTarget.project}
            region={cloudTarget.location}
            locked={!!run || (view === "new" && !!draft?.seed.edit)}
            busy={busy}
            onSwitch={account}
            onClose={close}
          />
        )}
        {(dialog === "history" || dialog === "plans") && (
          <HistoryDialog
            plans={dialog === "plans"}
            onClose={close}
            onSelect={(hash) => {
              close();
              go(hash);
            }}
          />
        )}
        {dialog === "guide" && (
          <Guide
            initialChapter={chapter}
            deprecated={chapter === "deprecated"}
            onClose={close}
          />
        )}
        {confirm && (
          <AlertDialog
            isOpen
            title={confirm.title}
            description="当前未提交的配置和本地文件选择将被替换。已保存的任务不受影响。"
            actionLabel="继续"
            cancelLabel="取消"
            onOpenChange={() => setConfirm(undefined)}
            onAction={() => {
              setConfirm(undefined);
              confirm.proceed();
            }}
          />
        )}
      </Suspense>
    </WorkspaceContext.Provider>
  );
}
