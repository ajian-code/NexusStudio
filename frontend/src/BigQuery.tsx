import { Collapsible } from "@astryxdesign/core/Collapsible";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@astryxdesign/core/Button";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import {
  ArrowLeft,
  Database,
  Download,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { validProject } from "./project";
import type { DraftSeed } from "./types";
import { useWorkspace } from "./workspace";
import { BigQueryList, type CatalogRow } from "./BigQueryList";
import { catalogKey, useTables, useConnection } from "./bq/catalog";
import {
  reference,
  systemDataset,
  tableId,
  type Catalog,
  type Detail,
  type TableId,
  type TableRow,
} from "./bq/model";
import { DatasetPicker } from "./bq/ui";
import { Editor, Inspector } from "./bq/Editor";
import { DeleteTables, ExportTables, downloadList } from "./bq/Actions";
import { UploadTable } from "./bq/Upload";
import "./bq/catalog.css";

type Props = {
  origin: string;
  seed?: DraftSeed;
  onChoose: (seed: DraftSeed) => void;
  onBusy: (busy: boolean) => void;
  onLogin: () => void;
  onDeleted?: (project: string, deleted: string[]) => void;
};

export function BigQuery(props: Props) {
  const { project, identity } = useWorkspace();
  const initial = (props.origin && props.seed?.project) || project;
  return (
    <ProjectBrowser key={`${identity}:${initial}:${props.origin}`} {...props} />
  );
}

function ProjectBrowser(props: Props) {
  const { project: active, projects, setProject, identity } = useWorkspace();
  const initial = (props.origin && props.seed?.project) || active;
  const [value, setValue] = useState(initial);
  const [manual, setManual] = useState(!Object.hasOwn(projects, initial));
  const [project, connect] = useState(
    identity && validProject(initial) ? initial : "",
  );
  const [error, setError] = useState("");
  const catalog = useConnection(project, !!identity);
  const options = Object.entries(projects).map(([id, name]) => ({
    value: id,
    label: id === name ? id : `${name} · ${id}`,
  }));
  const refresh = project && project === value.trim();
  useEffect(() => {
    if (
      refresh &&
      catalog.isSuccess &&
      !catalog.isFetching &&
      active !== project
    )
      setProject(project);
  }, [
    active,
    catalog.isSuccess,
    catalog.isFetching,
    project,
    refresh,
    setProject,
  ]);
  return (
    <section className="bq-page">
      <div className="bq-line">
        <div className="bq-grow">
          <h1>BigQuery 表管理</h1>
          <p>
            {props.origin === "upload"
              ? "选择建模数据要上传到的数据集。"
              : "浏览数据集、管理云端表或选择用于建模的数据。"}
          </p>
        </div>
        <Button
          label={props.origin ? "返回新任务" : "返回首页"}
          href={props.origin ? "#new" : "#home"}
          icon={<ArrowLeft size={16} />}
          variant="ghost"
        />
      </div>
      <form
        className="bq-line bq-card"
        onSubmit={(event) => {
          event.preventDefault();
          if (!identity) return props.onLogin();
          const id = value.trim();
          if (!validProject(id))
            return setError(
              "请输入有效的 Google Cloud 项目 ID（6–30 位英文小写字母、数字和短横线）。",
            );
          setError("");
          if (refresh) void catalog.refetch();
          else connect(id);
        }}
      >
        <Database size={18} />
        {options.length > 0 && (
          <Selector
            label="Google Cloud 项目"
            isLabelHidden
            hasSearch
            searchPlaceholder="搜索项目"
            containerClassName="bq-grow"
            options={[...options, { value: "+", label: "手动填写项目 ID…" }]}
            value={manual ? "+" : value}
            onChange={(id) => {
              setManual(id === "+");
              setError("");
              if (id !== "+") setValue(id);
            }}
          />
        )}
        {(manual || !options.length) && (
          <TextInput
            label="Google Cloud 项目 ID"
            isLabelHidden
            containerClassName="bq-grow"
            value={value}
            onChange={setValue}
            placeholder="Google Cloud 项目 ID"
          />
        )}
        <Button
          label={
            !identity
              ? "选择 Google 账号"
              : refresh
                ? catalog.error
                  ? "重新连接"
                  : "刷新"
                : "连接项目"
          }
          type="submit"
          variant={refresh ? "secondary" : "primary"}
          icon={<RefreshCw size={15} />}
          isLoading={catalog.isFetching}
        />
      </form>
      {error && (
        <p className="bq-error" role="alert">
          {error}
        </p>
      )}
      {catalog.isFetching ? (
        <ProgressBar label="正在连接 BigQuery…" isIndeterminate />
      ) : catalog.error ? (
        <p className="bq-error" role="alert">
          {catalog.error.message}
        </p>
      ) : refresh && catalog.data ? (
        <Directory
          key={catalog.data.connection}
          {...props}
          catalog={catalog.data}
        />
      ) : (
        <div className="bq-empty">
          {identity
            ? "选择或输入 Google Cloud 项目 ID，连接后查看表。"
            : "请先选择 Google 账号，再连接项目。"}
        </div>
      )}
    </section>
  );
}

type Panel =
  | { kind: "detail"; item: TableId; choose: boolean }
  | { kind: "editor"; item?: Detail }
  | { kind: "upload" }
  | { kind: "delete"; items: TableId[]; detail?: Detail }
  | { kind: "export"; items: TableId[]; detail?: TableId };

function Directory({
  catalog,
  origin,
  seed,
  onChoose,
  onBusy,
  onDeleted,
}: Props & { catalog: Catalog }) {
  const { defaults, location } = useWorkspace();
  const client = useQueryClient();
  const { project, datasets } = catalog;
  const region = (origin && seed?.location) || location;
  const target = origin === "upload";
  const initial =
    (origin && seed?.project === project && seed.source?.split(".")[0]) || "";
  const [dataset, setDataset] = useState(
    Object.hasOwn(datasets, initial) && !systemDataset(initial) ? initial : "",
  );
  const [showSystem, setShowSystem] = useState(false);
  const [filter, setFilter] = useState("");
  const [page, move] = useState(0);
  const [selected, setSelected] = useState(new Map<string, TableRow>());
  const [panel, setPanel] = useState<Panel>();
  const [notice, setNotice] = useState("");
  const names = Object.keys(datasets);
  const normal = names.filter((name) => !systemDataset(name));
  const active = dataset ? [dataset] : showSystem ? names : normal;
  const { tables, loading, failures, refresh } = useTables(catalog, active);
  const tasks = new Map<string, string[]>();
  for (const task of defaults.history) {
    if (task.project !== project) continue;
    const list = tasks.get(task.table) ?? [];
    if (!list.includes(task.title)) list.push(task.title);
    tasks.set(task.table, list);
  }
  const query = filter.trim().toLowerCase();
  const rows: CatalogRow[] = tables
    .map((item) => {
      const id = tableId(item);
      return {
        ...item,
        id,
        region: datasets[item.dataset],
        tasks: tasks.get(id) ?? [],
      };
    })
    .filter((row) =>
      [project + "." + row.id, row.name, ...row.tasks]
        .join(" ")
        .toLowerCase()
        .includes(query),
    )
    .sort(
      (a, b) =>
        Number(a.dataset.startsWith("_")) - Number(b.dataset.startsWith("_")) ||
        a.dataset.localeCompare(b.dataset) ||
        a.table.localeCompare(b.table),
    );
  const chosen = [...selected.values()];
  const exportable = chosen.filter((item) => item.type === "TABLE");
  function select(items: TableId[], checked: false): void;
  function select(items: TableRow[], checked: boolean): void;
  function select(items: (TableId | TableRow)[], checked: boolean) {
    setSelected((previous) => {
      const next = new Map(previous);
      for (const item of items) {
        if (checked && "type" in item) next.set(tableId(item), item);
        else next.delete(tableId(item));
      }
      return next;
    });
  }
  function change(name: string) {
    setDataset(name);
    setSelected(new Map());
    move(0);
  }
  function created(name: string, location: string) {
    client.setQueryData<Catalog>(
      catalogKey(project),
      (old) =>
        old && { ...old, datasets: { ...old.datasets, [name]: location } },
    );
    setFilter("");
    change(name);
    setNotice(`已创建数据集 ${project}.${name} · ${location}`);
  }
  function saved(item: TableId, text: string) {
    change(item.dataset);
    setFilter("");
    setNotice(`${text} ${project}.${tableId(item)}`);
    refresh([item.dataset]);
    setPanel({ kind: "detail", item, choose: false });
  }
  const modelLocation = (name: string) =>
    datasets[name]?.includes("-") ? datasets[name].toLowerCase() : region;
  function choose(item: Detail) {
    const title =
      item.name ||
      (item.tasks.length
        ? `${item.tasks[0].title.slice(0, 95)} · 副本`
        : item.table);
    setPanel(undefined);
    onChoose({
      local: false,
      project,
      location: modelLocation(item.dataset),
      source: tableId(item),
      title: (origin && seed?.title) || title.slice(0, 100),
      columns: item.fields.map((field) => field.name),
    });
  }
  function download(items: TableId[]) {
    setPanel({ kind: "export", items });
  }
  function close() {
    if (
      (panel?.kind === "export" || panel?.kind === "delete") &&
      panel.detail
    ) {
      setPanel({ kind: "detail", item: panel.detail, choose: false });
    } else setPanel(undefined);
  }
  const dialog = { close, onBusy };
  const tools = { catalog, region, created, onBusy };
  const problems = [
    ...catalog.unreachable.map((name) => `${name} 区域暂不可用`),
    ...failures,
  ];
  return (
    <>
      <div className="bq-card bq-stack">
        <div className="bq-line">
          <div className="bq-grow">
            <strong>{project}</strong>
            <small>
              {" "}
              · {active.length} 个数据集 · {tables.length} 张表
            </small>
          </div>
          {target ? (
            <Button
              label="使用此数据集"
              variant="primary"
              isDisabled={
                !dataset ||
                systemDataset(dataset) ||
                !!loading ||
                !!failures.length
              }
              onClick={() =>
                onChoose({
                  local: true,
                  project,
                  location: modelLocation(dataset),
                  source: dataset,
                })
              }
            />
          ) : (
            <>
              <Button
                label="新建表"
                icon={<Plus size={15} />}
                onClick={() => setPanel({ kind: "editor" })}
              />
              <Button
                label="上传文件"
                variant="primary"
                icon={<Upload size={15} />}
                isDisabled={!catalog.upload}
                tooltip={
                  catalog.upload
                    ? undefined
                    : "文件上传接口尚未加载，请在 Nexus Studio 服务更新后重新连接。"
                }
                onClick={() => setPanel({ kind: "upload" })}
              />
            </>
          )}
        </div>
        <div className="bq-line">
          <DatasetPicker
            {...tools}
            value={dataset}
            onChange={change}
            target={target}
            setShowSystem={(show) => {
              setShowSystem(show);
              setSelected(new Map());
              move(0);
            }}
          />
          <TextInput
            label="搜索表"
            isLabelHidden
            type="search"
            placeholder="搜索表、数据集或任务"
            hasClear
            containerClassName="bq-grow"
            startIcon={<Search size={15} />}
            value={filter}
            onChange={(value) => {
              setFilter(value);
              setSelected(new Map());
              move(0);
            }}
          />
        </div>
        {loading > 0 && (
          <ProgressBar
            label={`正在读取表 · ${active.length - loading} / ${active.length}`}
            max={active.length}
            value={active.length - loading}
          />
        )}
        {!!problems.length && (
          <Collapsible
            className="bq-error"
            defaultIsOpen={false}
            trigger={`有 ${problems.length} 个数据集未能读取`}
          >
            {problems.map((text) => (
              <p key={text}>{text}</p>
            ))}
            {!!failures.length && (
              <Button
                size="sm"
                label="重新读取"
                onClick={() => refresh(active)}
              />
            )}
          </Collapsible>
        )}
        {notice && (
          <p className="bq-note" role="status">
            {notice}
          </p>
        )}
        {chosen.length > 0 && (
          <div className="bq-line bq-note">
            <span className="bq-grow">
              已选 {chosen.length} 张表
              {exportable.length !== chosen.length && " · 仅普通表支持数据导出"}
            </span>
            {!loading && chosen.length < rows.length && (
              <Button
                label={`选中全部 ${rows.length} 张匹配表`}
                variant="ghost"
                onClick={() => select(rows, true)}
              />
            )}
            <Button
              label="取消选择"
              variant="ghost"
              onClick={() => setSelected(new Map())}
            />
            <Button
              label="导出清单"
              onClick={() => downloadList(catalog, chosen, tasks)}
            />
            <Button
              label="导出数据"
              icon={<Download size={15} />}
              isDisabled={!exportable.length}
              onClick={() => download(exportable)}
            />
            <Button
              label="批量删除"
              variant="destructive"
              icon={<Trash2 size={15} />}
              onClick={() => setPanel({ kind: "delete", items: chosen })}
            />
          </div>
        )}
        <BigQueryList
          project={project}
          rows={rows}
          target={target}
          selected={selected}
          select={select}
          inspect={(item, choose = false) =>
            setPanel({ kind: "detail", item, choose })
          }
          download={download}
          page={page}
          move={move}
          empty={
            loading
              ? "正在读取表…"
              : query
                ? "没有匹配的表"
                : !active.length
                  ? "暂无可见数据集，可在数据集菜单中新建。"
                  : "没有可显示的表"
          }
        />
      </div>
      {panel?.kind === "detail" && (
        <Inspector
          {...dialog}
          table={reference(catalog, panel.item)}
          target={target}
          autoChoose={panel.choose}
          choose={choose}
          download={(items) =>
            setPanel({ kind: "export", items, detail: panel.item })
          }
          edit={(item) => setPanel({ kind: "editor", item })}
          remove={(detail) =>
            setPanel({ kind: "delete", items: [detail], detail })
          }
        />
      )}
      {panel?.kind === "editor" && (
        <Editor
          {...tools}
          {...dialog}
          dataset={dataset}
          item={panel.item}
          saved={saved}
        />
      )}
      {panel?.kind === "upload" && (
        <UploadTable
          {...tools}
          {...dialog}
          dataset={dataset}
          choose={onChoose}
          uploaded={(name) => {
            change(name);
            setFilter("");
            refresh([name]);
          }}
        />
      )}
      {panel?.kind === "export" && (
        <ExportTables
          {...dialog}
          catalog={catalog}
          items={panel.items}
          fromDetail={!!panel.detail}
        />
      )}
      {panel?.kind === "delete" && (
        <DeleteTables
          {...dialog}
          catalog={catalog}
          items={panel.items}
          detail={panel.detail}
          finish={(deleted, text) => {
            setNotice(text);
            select(deleted, false);
            refresh(deleted.map((item) => item.dataset));
            onDeleted?.(project, deleted.map(tableId));
            if (panel.detail && deleted.length) setPanel(undefined);
          }}
        />
      )}
    </>
  );
}
