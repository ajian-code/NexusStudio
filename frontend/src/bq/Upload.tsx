import { Collapsible } from "@astryxdesign/core/Collapsible";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { FileInput } from "@astryxdesign/core/FileInput";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { X } from "lucide-react";
import { api } from "../controllers/api";
import {
  bundleNames,
  bundleSummary,
  prepareBundle,
  readBundle,
  readExcel,
  sampleCsv,
  type PreparedBundle,
} from "../imports";
import type { DraftSeed } from "../types";
import {
  count,
  message,
  reference,
  size,
  validTable,
  type TableRef,
} from "./model";
import {
  DatasetPicker,
  DataGrid,
  Sheet,
  type DatasetTools,
  type DialogActions,
} from "./ui";
import { defaultDataset } from "./Editor";

type Row = {
  id: number;
  file: File;
  name: string;
  status: string;
  sheets?: string[];
  index?: number;
  blob?: Blob;
  preview?: string[][];
  done?: boolean;
};
type Update = (id: number, patch: Partial<Row>) => void;

async function readFile(
  file: File,
  index: number | undefined,
  signal: AbortSignal,
): Promise<Partial<Row>> {
  let blob: Blob = file;
  if (/\.xlsx?$/i.test(file.name)) {
    const data = await readExcel(file, index, signal);
    if (data.text === undefined)
      return { sheets: data.names, status: "请选择要导入的工作表。" };
    blob = new Blob([data.text], { type: "text/csv" });
  } else if (!/\.csv$/i.test(file.name)) throw Error("仅支持 CSV、XLSX、XLS。");
  const preview = await sampleCsv(blob, signal);
  const [keys, ...sample] = preview;
  if (
    !keys?.length ||
    !sample.length ||
    sample.some((row) => row.length !== keys.length)
  ) {
    throw Error("请检查首行列名和数据列数。");
  }
  const names = keys.map((key) => key.trim().toLowerCase());
  if (
    names.some((key) => !key || key.includes("\ufffd")) ||
    new Set(names).size !== names.length
  ) {
    throw Error("请检查列名是否为空、重复或编码异常。");
  }
  return {
    blob,
    preview,
    status: `${keys.length} 列 · ${size(blob.size)} · Google 自动识别类型`,
  };
}

function FileRow({
  row,
  update,
  remove,
}: {
  row: Row;
  update: Update;
  remove: () => void;
}) {
  const { file, id, index, sheets, done, preview } = row;
  useEffect(() => {
    const controller = new AbortController();
    readFile(file, index, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) update(id, result);
      },
      (error) => {
        if (!controller.signal.aborted) update(id, { status: message(error) });
      },
    );
    return () => controller.abort();
  }, [file, id, index, update]);
  return (
    <div className="bq-stack">
      <div className="bq-line">
        <strong className="bq-grow">{file.name}</strong>
        <Button
          label="移除文件"
          icon={<X size={16} />}
          isIconOnly
          variant="ghost"
          isDisabled={done}
          onClick={remove}
        />
      </div>
      <TextInput
        label="表名"
        placeholder="英文、数字、下划线或短横线"
        isRequired
        value={row.name}
        isDisabled={done}
        onChange={(name) => update(id, { name })}
      />
      {sheets && (
        <Selector
          label="选择工作表"
          placeholder="选择工作表"
          isDisabled={done}
          options={sheets.map((label, i) => ({ value: String(i), label }))}
          value={index?.toString()}
          onChange={(value) => {
            if (Number(value) !== index)
              update(id, {
                index: Number(value),
                blob: undefined,
                preview: undefined,
                status: "正在读取…",
              });
          }}
        />
      )}
      <small role="status">{row.status}</small>
      {preview && (
        <Collapsible trigger="预览数据" defaultIsOpen={false}>
          <DataGrid headers={preview[0]} rows={preview.slice(1)} />
        </Collapsible>
      )}
    </div>
  );
}

async function loadFile(
  ref: TableRef,
  blob: Blob,
  signal: AbortSignal,
  report: (text: string) => void,
) {
  const { job } = await api<{ job: string }>(
    "bigquery/upload",
    { ...ref, size: blob.size },
    signal,
  );
  const body = { ...ref, job };
  let offset = 0;
  while (offset < blob.size) {
    report(`上传中 · ${Math.floor((100 * offset) / blob.size)}%`);
    const data = new FormData();
    data.append("metadata", JSON.stringify(body));
    data.append("start", String(offset));
    data.append(
      "chunk",
      blob.slice(offset, offset + 4 * 1024 * 1024),
      "part.csv",
    );
    const { received } = await api<{ received: number }>(
      "bigquery/upload/chunk",
      data,
      signal,
    );
    if (
      !Number.isSafeInteger(received) ||
      received <= offset ||
      received > blob.size
    )
      throw Error("上传进度异常，请刷新核对。");
    offset = received;
  }
  report("Google 正在导入…");
  for (let attempt = 0; attempt < 150; attempt++) {
    const result = await api<{ done: false } | { done: true; rows: number }>(
      "bigquery/upload/status",
      body,
      signal,
    );
    if (result.done) return result.rows;
    await new Promise((resolve) => setTimeout(resolve, 1800));
  }
  throw Error(`Google 仍在处理，请稍后刷新核对。任务 ${job}`);
}

type UploadProps = DialogActions &
  DatasetTools & {
    dataset: string;
    uploaded: (dataset: string) => void;
    choose: (draft: DraftSeed) => void;
  };

export function UploadTable({
  dataset: initial,
  close,
  uploaded,
  choose,
  ...tools
}: UploadProps) {
  const { catalog, region, onBusy } = tools;
  const [dataset, setDataset] = useState(
    defaultDataset(Object.keys(catalog.datasets), initial),
  );
  const [rows, setRows] = useState<Row[]>([]);
  const [batch, setBatch] = useState<File[]>([]);
  const [prepared, setPrepared] = useState<PreparedBundle>();
  const [reading, setReading] = useState(false);
  const [issue, setIssue] = useState("");
  const worker = useRef<AbortController | null>(null);
  const nextId = useRef(0);
  useEffect(() => () => worker.current?.abort(), []);
  const update = useCallback<Update>((id, patch) => {
    setRows((previous) =>
      previous.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    );
  }, []);
  function add(files: File[]) {
    const incoming = files.map((file) => ({
      id: nextId.current++,
      file,
      status: "正在读取…",
      name: file.name
        .replace(/\.[^.]+$/, "")
        .replace(/[^\w-]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 1024),
    }));
    setRows((previous) => [...previous, ...incoming]);
  }
  function reset() {
    worker.current?.abort();
    setReading(false);
    setPrepared(undefined);
    setIssue("");
    setBatch([]);
  }
  async function receive(incoming: File[]) {
    if (!incoming.length || reading) return;
    setIssue("");
    const zip = incoming.some((file) => /\.zip$/i.test(file.name));
    const named = incoming.some((file) =>
      /^【(?:Config|Prior|Dimension|Datacube)】/i.test(file.name),
    );
    const trio =
      incoming.length === 3 &&
      incoming.every((file) => /\.xlsx?$/i.test(file.name));
    if (!zip && !named && !batch.length && (!trio || rows.length))
      return add(incoming);
    if (rows.length) return setIssue("请先移除普通文件，再单独导入平台数据。");
    if (zip && (incoming.length !== 1 || batch.length))
      return setIssue("请单独选择一份平台 ZIP。");
    const files = [...batch, ...incoming];
    setBatch(files);
    if (!zip && files.length < 3)
      return setIssue("请补齐同一批 Datacube、Dimension 和 Config（Prior）。");
    setReading(true);
    const controller = new AbortController();
    worker.current = controller;
    const { signal } = controller;
    try {
      const data = await readBundle(files, trio && !named, signal);
      if (signal.aborted) return;
      if (!data) {
        reset();
        add(files);
        return;
      }
      const bundle = await prepareBundle(data, signal);
      if (!signal.aborted) setPrepared(bundle);
    } catch (error) {
      if (!signal.aborted) setIssue(message(error));
    } finally {
      if (!signal.aborted) setReading(false);
    }
  }
  const pending = rows.filter((row) => !row.done);
  const complete = rows.length > 0 && !pending.length;
  const duplicate =
    new Set(pending.map((row) => row.name.toLowerCase())).size !==
    pending.length;
  const canSend = batch.length
    ? !!prepared
    : dataset &&
      pending.length &&
      !duplicate &&
      pending.every((row) => row.blob && validTable(row.name));
  async function submit(signal: AbortSignal) {
    if (prepared) {
      const location = catalog.datasets[dataset];
      choose({
        local: true,
        project: catalog.project,
        source: dataset,
        files: batch,
        bundle: prepared,
        location: location?.includes("-") ? location.toLowerCase() : region,
      });
      return;
    }
    let success = 0;
    setIssue("");
    for (const row of pending) {
      signal.throwIfAborted();
      if (!row.blob) continue;
      try {
        const ref = reference(catalog, { dataset, table: row.name });
        const total = await loadFile(ref, row.blob, signal, (status) =>
          update(row.id, { status }),
        );
        update(row.id, {
          done: true,
          blob: undefined,
          status: `已导入 ${count(total)} 行`,
        });
        success++;
      } catch (error) {
        update(row.id, { status: message(error) });
      }
    }
    setIssue(`本次成功 ${success} 个，未完成 ${pending.length - success} 个。`);
    uploaded(dataset);
  }
  const action = batch.length
    ? reading
      ? "正在识别…"
      : "继续建模"
    : pending.length
      ? `上传 ${pending.length} 个文件`
      : "上传到 BigQuery";
  return (
    <Sheet
      title="上传文件"
      close={close}
      onBusy={onBusy}
      width={660}
      submit={submit}
      disabled={!canSend}
      action={complete ? undefined : action}
      back={complete ? "完成" : "取消"}
    >
      <strong>{catalog.project} · 目标数据集</strong>
      <DatasetPicker
        {...tools}
        value={dataset}
        onChange={setDataset}
        target
        disabled={rows.some((row) => row.done)}
      />
      {!complete && !reading && !prepared && batch.length < 3 && (
        <FileInput
          mode="dropzone"
          isMultiple
          label="选择文件或拖到这里"
          description="平台 ZIP 或三份配套 Excel 按一份建模数据识别。普通 CSV、Excel 可分别建表。"
          accept=".zip,application/zip,.csv,.xlsx,.xls"
          value={null}
          onChange={(files) => {
            if (files) void receive(Array.isArray(files) ? files : [files]);
          }}
        />
      )}
      {batch.length > 0 && (
        <div className="bq-stack bq-note">
          <div className="bq-line">
            <strong className="bq-grow">平台建模数据</strong>
            <Button
              icon={<X size={16} />}
              label="移除平台包"
              isIconOnly
              variant="ghost"
              onClick={reset}
            />
          </div>
          {prepared ? (
            <>
              <p>{bundleSummary(prepared)}</p>
              {bundleNames(prepared).map(([role, label]) => (
                <div key={role}>
                  <b>{role}</b> · {label}
                </div>
              ))}
              <small>
                已识别字段映射和先验。核对建模参数后再写入 BigQuery。
              </small>
            </>
          ) : (
            batch.map((file, index) => <small key={index}>{file.name}</small>)
          )}
          {batch.length === 1 && /^【Datacube】/i.test(batch[0].name) && (
            <Button
              label="仅将 Datacube 作为普通表上传"
              onClick={() => {
                reset();
                add(batch);
              }}
            />
          )}
        </div>
      )}
      {rows.length > 0 && (
        <div className="bq-queue">
          {rows.map((row) => (
            <FileRow
              key={row.id}
              row={row}
              update={update}
              remove={() =>
                setRows((previous) =>
                  previous.filter((item) => item.id !== row.id),
                )
              }
            />
          ))}
        </div>
      )}
      {duplicate ? (
        <p className="bq-error">请为每个文件设置不同的表名。</p>
      ) : pending.some((row) => !validTable(row.name)) ? (
        <p className="bq-error">
          表名应为 1–1024 位英文、数字、下划线或短横线。
        </p>
      ) : (
        issue && <small role="status">{issue}</small>
      )}
    </Sheet>
  );
}
