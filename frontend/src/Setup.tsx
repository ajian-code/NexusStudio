import { useEffect, useRef, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Stepper, Step } from "@astryxdesign/core/Stepper";
import { TextInput } from "@astryxdesign/core/TextInput";
import type { DraftSeed, Run } from "./types";
import { useWorkspace } from "./workspace";
import { ExecutionType } from "./ModelFields";
import { Source } from "./wizard/Source";
import { Mapping } from "./wizard/Mapping";
import { Review, useCheck } from "./wizard/Review";
import {
  createDraft,
  mappingError,
  message,
  sourceError,
  tableFields,
  type Draft,
} from "./wizard/draft";
import { useUpload } from "./wizard/upload";
import { submit } from "./wizard/request";
import "./wizard/wizard.css";

interface SetupProps {
  initial: DraftSeed;
  active: boolean;
  onSaved: (run: Run) => void;
  onCancel: () => void;
  onDirty: (dirty: boolean) => void;
  onBusy: (busy: boolean) => void;
  onTarget?: (project: string, location: string) => void;
  onBrowse?: (seed: DraftSeed) => void;
}
const steps = ["选择数据", "确认识别结果", "检查建模设置"];
function Revision({
  task,
  edit,
}: {
  task: Run;
  edit: NonNullable<DraftSeed["edit"]>;
}) {
  const version = edit.rerun || edit.fork;
  const note = task.dataset
    ? `沿用工作区 ${task.workspace.split("/").at(-1)} · 数据集 ${task.dataset.split("/").at(-1)}`
    : edit.kind === "table"
      ? `沿用 BigQuery 表 ${task.table} · 训练时读取最新数据`
      : `沿用${edit.kind === "selected" ? "历史任务保留" : "本机保存"}的 ${edit.columns.length} 列 · ${task.rows} 行`;
  return (
    <div className="wiz-stack wiz-revision">
      <strong>
        {edit.rerun ? "调整后重跑" : "变量与参数"} ·{" "}
        {version ? "创建新版本" : "编辑当前任务"} · {task.config.title}
      </strong>
      <small>
        {note}。
        {version
          ? "原模型保留，可调整训练参数或从已有字段选择渠道和控制变量。"
          : "保存后从数据检查重新开始，需手动继续建模。"}
      </small>
    </div>
  );
}

export function Setup({
  initial,
  active,
  onDirty,
  onTarget,
  onBusy,
  onSaved,
  onCancel,
  onBrowse,
}: SetupProps) {
  const { recentSources, project, identity } = useWorkspace();
  const { edit, task } = initial;
  const [draft, setDraft] = useState(() => createDraft(initial, recentSources));
  const [stage, setStage] = useState(edit?.rerun ? 2 : edit ? 1 : 0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [nodes, setNodes] = useState(
    !!(edit?.rerun && (task?.node_mode || task?.execution?.mode === "node")),
  );
  const lock = useRef(false);
  const previous = useRef<Draft | undefined>(undefined);
  const seed = useRef(initial);
  const workspaceProject = useRef(project);
  const last = stage === 2;
  const launchable = !edit || edit.rerun;
  const dirty = () => {
    onDirty(true);
    setError("");
  };
  const upload = useUpload(draft, setDraft, dirty);
  const check = useCheck(draft, initial, active && last);
  function update(patch: Partial<Draft>) {
    dirty();
    setDraft((old) => ({ ...old, ...patch }));
  }
  function target(
    patch: Partial<Pick<Draft, "project" | "location" | "source">>,
    columns?: string[],
  ) {
    const next = { ...draft, ...patch };
    if (
      previous.current &&
      (next.project !== draft.project || next.location !== draft.location)
    ) {
      previous.current = {
        ...previous.current,
        project: next.project,
        location: next.location,
        source: "",
        ...(!previous.current.local &&
          tableFields(
            { project: next.project, location: next.location, source: "" },
            recentSources,
          )),
      };
    }
    update({
      ...patch,
      ...(!draft.local && tableFields({ ...next, columns }, recentSources)),
    });
  }
  function switchType(local: boolean) {
    if (draft.local === local || upload.loading) return;
    const next =
      previous.current?.local === local
        ? previous.current
        : createDraft(
            { local, project: draft.project, location: draft.location },
            recentSources,
          );
    previous.current = draft;
    dirty();
    setDraft({
      ...next,
      local,
      title: draft.title,
      first: draft.first,
      last: draft.last,
      settings: draft.settings,
      sampling: draft.sampling,
      json: draft.json,
      invalid: draft.invalid,
      currency: draft.currency,
    });
  }
  useEffect(() => {
    if (edit || initial.bundle || initial.source || initial.title)
      onDirty(true);
  }, []);
  useEffect(() => {
    if (!active || edit) return;
    const changed = seed.current !== initial;
    const switched = workspaceProject.current !== project;
    seed.current = initial;
    workspaceProject.current = project;
    if (changed) {
      const {
        source = "",
        project,
        location,
        local,
        columns,
        bundle,
        title,
      } = initial;
      if (draft.local !== local || (bundle && bundle !== draft.bundle)) {
        previous.current =
          draft.local !== local &&
          draft.project === project &&
          draft.location === location
            ? draft
            : undefined;
        setDraft({
          ...createDraft(initial, recentSources),
          first: draft.first,
          last: draft.last,
          settings: draft.settings,
          sampling: draft.sampling,
          json: draft.json,
          invalid: draft.invalid,
          currency: draft.currency,
        });
        setStage(0);
        dirty();
      } else if (
        source !== draft.source ||
        project !== draft.project ||
        location !== draft.location ||
        (!local && columns && columns !== draft.columns)
      ) {
        target({ source, project, location }, columns);
        if (title && !draft.title) update({ title });
      }
    } else if (switched && project !== draft.project) {
      setStage(0);
      setError("");
      if (previous.current)
        previous.current = {
          ...previous.current,
          project,
          source: "",
          ...(!previous.current.local &&
            tableFields(
              { project, location: draft.location, source: "" },
              recentSources,
            )),
        };
      setDraft((old) => ({
        ...old,
        project,
        source: "",
        ...(!old.local &&
          tableFields(
            { ...old, project, source: "", columns: [] },
            recentSources,
          )),
      }));
    }
  }, [active, initial, project]);
  useEffect(() => {
    if (active) onTarget?.(draft.project, draft.location);
  }, [active, draft.project, draft.location, onTarget]);
  function move(next: number) {
    if (saving || (edit && !next)) return;
    if (next > stage) {
      const sourceIssue =
        !edit &&
        ((draft.local &&
          (upload.error || (upload.loading && "正在读取文件，请稍候"))) ||
          sourceError(draft));
      if (sourceIssue) {
        setStage(0);
        setError(sourceIssue);
        return;
      }
      const issue = next > 1 && mappingError(draft, !!edit);
      if (issue) {
        setStage(1);
        setError(issue);
        return;
      }
    }
    setStage(next);
    setError("");
  }
  async function save(launch: boolean) {
    if (lock.current || !check.ready || !check.config) return;
    if (!identity) {
      setError("请先在顶部选择 Google 账号，任务会保存到该账号下。");
      return;
    }
    lock.current = true;
    setSaving(true);
    onBusy(true);
    setError("");
    try {
      const run = await submit<Run>(
        draft,
        initial,
        check.config,
        launch ? (nodes ? "node" : "auto") : "save",
      );
      onDirty(false);
      onSaved(run);
    } catch (e) {
      setError(message(e));
    } finally {
      lock.current = false;
      setSaving(false);
      onBusy(false);
    }
  }
  const props = { draft, initial, update };
  const nextLabel = !last
    ? steps[stage + 1]
    : !launchable
      ? edit?.fork
        ? "保存新版本"
        : "保存修改"
      : nodes
        ? "开始准备数据"
        : edit?.rerun
          ? "开始重跑"
          : "开始建模";
  return (
    <section
      className="model-wizard wiz-stack"
      aria-label="建模配置"
      aria-busy={saving}
      inert={saving || !active}
    >
      {edit && task && <Revision task={task} edit={edit} />}
      <div className="wiz-steps">
        <Stepper label="配置步骤" activeStep={stage} onStepClick={move}>
          {steps.map((label, i) => (
            <Step
              key={label}
              step={i}
              label={label}
              isDisabled={!!edit && i === 0}
            />
          ))}
        </Stepper>
      </div>
      {stage === 0 && (
        <Source
          {...props}
          active={active}
          target={target}
          switchType={switchType}
          upload={upload}
          browse={
            onBrowse &&
            (() =>
              onBrowse({
                local: draft.local,
                project: draft.project,
                location: draft.location,
                source: draft.source,
                title: draft.title,
                columns: draft.local ? undefined : draft.columns,
              }))
          }
        />
      )}
      {stage === 1 && <Mapping {...props} />}
      {last && (
        <>
          {edit?.rerun && (
            <TextInput
              label="任务名称"
              value={draft.title}
              width="100%"
              onChange={(title) => update({ title: title.slice(0, 100) })}
            />
          )}
          <Review {...props} check={check} adjust={() => move(1)} />
          {launchable && (
            <ExecutionType
              nodes={nodes}
              change={(value) => {
                dirty();
                setNodes(value);
              }}
            />
          )}
        </>
      )}
      {error && <Banner status="error" title={error} />}
      <div className="wiz-row wiz-footer">
        <Button
          label={edit ? "返回任务" : "返回首页"}
          variant="ghost"
          onClick={onCancel}
        />
        {stage > (edit ? 1 : 0) && (
          <Button
            label={edit?.rerun ? "调整字段" : "上一步"}
            variant="secondary"
            onClick={() => move(stage - 1)}
          />
        )}
        <span className="wiz-fill" />
        {last && launchable && (
          <Button
            label="仅保存"
            variant="secondary"
            isDisabled={!check.ready || saving}
            onClick={() => save(false)}
          />
        )}
        <Button
          label={nextLabel}
          variant="primary"
          isLoading={saving}
          isDisabled={last ? !check.ready : draft.local && !!upload.loading}
          onClick={() => (last ? save(!!launchable) : move(stage + 1))}
        />
      </div>
    </section>
  );
}
