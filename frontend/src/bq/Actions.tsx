import { useEffect, useState } from "react";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { api, downloadFile, saveData } from "../controllers/api";
import {
  count,
  getDetail,
  kind,
  locked,
  message,
  reference,
  removeTable,
  size,
  tableId,
  when,
  type Catalog,
  type Detail,
  type TableId,
  type TableRow,
} from "./model";
import { Sheet, type DialogActions } from "./ui";

export function downloadList(
  { project, datasets }: Catalog,
  rows: TableRow[],
  tasks: Map<string, string[]>,
) {
  const data = [
    [
      "项目",
      "数据集",
      "表名",
      "显示名称",
      "类型",
      "区域",
      "创建时间",
      "关联任务",
    ],
    ...rows.map((row) => [
      project,
      row.dataset,
      row.table,
      row.name,
      kind(row.type),
      datasets[row.dataset],
      when(row.created),
      tasks.get(tableId(row))?.join(" / ") ?? "",
    ]),
  ];
  function quote(value: string) {
    const text = /^\s*[=+\-@]/.test(value) ? "'" + value : value;
    return '"' + text.replaceAll('"', '""') + '"';
  }
  const csv = data.map((row) => row.map(quote).join(",")).join("\r\n");
  saveData(
    new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }),
    `${project}-tables.csv`,
  );
}

type ActionProps = DialogActions & { catalog: Catalog; items: TableId[] };
type ExportState = {
  index: number;
  table: string;
  rows: number;
  total: number | null;
};
type ExportFile = { download: string; filename: string; bytes: number };
const formats = [
  { value: "xlsx", label: "Excel (.xlsx)" },
  { value: "csv", label: "CSV (.csv)" },
  { value: "json", label: "JSON (.json)" },
  { value: "parquet", label: "Parquet (.parquet)" },
];

export function ExportTables({
  catalog,
  items,
  fromDetail,
  ...dialog
}: ActionProps & { fromDetail: boolean }) {
  const [format, setFormat] = useState("xlsx");
  const [merge, setMerge] = useState(true);
  const [progress, setProgress] = useState<ExportState>();
  const [status, setStatus] = useState("");
  const multiple = items.length > 1;
  const combine = multiple && format === "xlsx" && merge;
  async function submit(signal: AbortSignal) {
    const id = crypto.randomUUID();
    setStatus("正在准备导出…");
    const polling = new AbortController();
    const stop = AbortSignal.any([signal, polling.signal]);
    async function poll() {
      try {
        const status = await api<ExportState | null>(
          "bigquery/export/progress",
          { id },
          stop,
        );
        if (status?.table && !stop.aborted) setProgress(status);
      } catch {
        // The export request, not the optional progress endpoint, reports failures.
      }
      if (!stop.aborted) timer = setTimeout(poll, 900);
    }
    let timer = setTimeout(poll, 650);
    try {
      const tables = items.map((item) => reference(catalog, item));
      const file = await api<ExportFile>(
        "bigquery/export",
        { id, tables, format, combine },
        signal,
      );
      await downloadFile(
        `/api/bigquery/export/download/${encodeURIComponent(file.download)}`,
        file.filename,
      );
      setStatus(
        `已生成 ${file.filename} · ${size(file.bytes)}，已请求浏览器下载。`,
      );
    } catch (error) {
      setStatus("");
      throw error;
    } finally {
      polling.abort();
      clearTimeout(timer);
      setProgress(undefined);
    }
  }
  return (
    <Sheet
      {...dialog}
      title="导出数据"
      action={`导出 ${items.length} 张表`}
      submit={submit}
      back={fromDetail ? "返回详情" : "关闭"}
    >
      <strong>{catalog.project}</strong>
      <div className="bq-queue">
        {items.map((item) => (
          <div key={tableId(item)}>{tableId(item)}</div>
        ))}
      </div>
      <Selector
        label="文件格式"
        options={formats}
        value={format}
        onChange={setFormat}
      />
      {multiple && format === "xlsx" && (
        <CheckboxInput
          label="合并到一个 Excel 工作簿"
          value={merge}
          onChange={setMerge}
        />
      )}
      <small>
        {combine
          ? "每张表对应一个工作表，超出单页行数时自动续页。"
          : `${multiple ? "每张表单独保存，统一打包 ZIP。" : ""}超大表会分成多个文件，打包 ZIP 下载。`}
      </small>
      {progress ? (
        <ProgressBar
          label={`${progress.index} / ${items.length} · ${progress.table} · 已写入 ${count(progress.rows)} 行`}
          isIndeterminate={!progress.total}
          max={progress.total || 1}
          value={progress.rows}
        />
      ) : (
        <small role="status">{status}</small>
      )}
    </Sheet>
  );
}

type Check = { detail?: Detail; status: string };
type DeleteProps = ActionProps & {
  detail?: Detail;
  finish: (deleted: TableId[], text: string) => void;
};

function check(item: Detail): Check {
  const linked = item.tasks.map((task) => task.title).join("、");
  if (!item.editable) return { status: "跳过 · 只读" };
  if (locked(item)) return { status: `跳过 · 任务运行中 · ${linked}` };
  return {
    detail: item,
    status: [item.rows == null ? "可删除" : `${count(item.rows)} 行`, linked]
      .filter(Boolean)
      .join(" · "),
  };
}

export function DeleteTables({
  catalog,
  items,
  detail,
  finish,
  ...dialog
}: DeleteProps) {
  const [checked, setChecked] = useState<Check[]>(
    detail ? [check(detail)] : [],
  );
  const [confirmation, setConfirmation] = useState("");
  const [results, setResults] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState("");
  useEffect(() => {
    if (detail) return;
    const controller = new AbortController();
    async function validate() {
      for (const item of items) {
        if (controller.signal.aborted) return;
        let result: Check;
        try {
          result = check(
            await getDetail(reference(catalog, item), controller.signal),
          );
        } catch (error) {
          result = { status: `跳过 · ${message(error)}` };
        }
        if (!controller.signal.aborted)
          setChecked((previous) => [...previous, result]);
      }
    }
    void validate();
    return () => controller.abort();
  }, [catalog, items, detail]);
  const queue = checked.flatMap((result) =>
    result.detail ? [result.detail] : [],
  );
  const phrase = detail?.table ?? `删除 ${queue.length} 张表`;
  const checking = checked.length < items.length;
  const ready = !checking && !!queue.length && !summary;
  async function submit(signal: AbortSignal) {
    if (!ready || confirmation !== phrase) return;
    const deleted: TableId[] = [];
    for (const item of queue) {
      signal.throwIfAborted();
      const report = (value: string) =>
        setResults((previous) => ({ ...previous, [tableId(item)]: value }));
      report("正在删除…");
      try {
        await removeTable(reference(catalog, item), item.etag, item.table);
        deleted.push(item);
        report("已删除");
      } catch (error) {
        report(`未删除 · ${message(error)}`);
      }
    }
    const text = `已删除 ${deleted.length} 张，未删除 ${items.length - deleted.length} 张。`;
    setSummary(text);
    finish(deleted, text);
  }
  return (
    <Sheet
      {...dialog}
      title={detail ? "删除云端表" : "批量删除"}
      danger
      submit={submit}
      disabled={!ready || phrase !== confirmation}
      action={ready ? "确认删除" : undefined}
    >
      <strong>{catalog.project}</strong>
      <div className="bq-queue" role="status">
        {items.map((item, index) => (
          <div key={tableId(item)}>
            <strong>{tableId(item)}</strong>
            <small>
              {results[tableId(item)] ?? checked[index]?.status ?? "正在检查…"}
            </small>
          </div>
        ))}
      </div>
      {ready ? (
        <>
          <p className="bq-error">
            将从 Google 云端删除 {queue.length} 张表及全部数据，跳过{" "}
            {items.length - queue.length}{" "}
            张。关联任务将无法再次读取这些表。此操作无法在此处撤销。
          </p>
          <TextInput
            label={`输入「${phrase}」确认删除`}
            isRequired
            value={confirmation}
            onChange={setConfirmation}
            autoComplete="off"
          />
        </>
      ) : (
        <p>
          {summary ||
            (checking ? "正在核对关联任务和权限…" : "所选表均无法删除。")}
        </p>
      )}
    </Sheet>
  );
}
