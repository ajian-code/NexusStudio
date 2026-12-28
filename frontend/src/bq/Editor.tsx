import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@astryxdesign/core/Button";
import { Selector } from "@astryxdesign/core/Selector";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Plus, X } from "lucide-react";
import { api, saveData } from "../controllers/api";
import {
  canChoose,
  count,
  getDetail,
  kind,
  locked,
  reference,
  size,
  systemDataset,
  tableId,
  validTable,
  when,
  type Detail,
  type Field,
  type TableId,
  type TableRef,
} from "./model";
import {
  DataGrid,
  DatasetPicker,
  Sheet,
  type DatasetTools,
  type DialogActions,
} from "./ui";

function PreviewTable({ table, fields }: { table: TableRef; fields: Field[] }) {
  const [open, setOpen] = useState(false);
  const preview = useQuery({
    queryKey: ["bigquery", "preview", table],
    queryFn: ({ signal }) =>
      api<unknown[][]>("bigquery/preview", table, signal),
    enabled: open,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  return (
    <>
      <div className="bq-line">
        <h3 className="bq-grow">数据预览</h3>
        <Button
          label={open ? "收起预览" : "预览前 10 行"}
          isLoading={preview.isFetching}
          onClick={() => setOpen(!open)}
        />
      </div>
      {!open ? null : preview.error ? (
        <p className="bq-error" role="alert">
          {preview.error.message}
        </p>
      ) : (
        preview.data &&
        (preview.data.length ? (
          <DataGrid
            headers={fields.map((field) => field.name)}
            rows={preview.data.map((row) =>
              row.map((value) =>
                value == null
                  ? "NULL"
                  : typeof value === "object"
                    ? JSON.stringify(value)
                    : String(value),
              ),
            )}
          />
        ) : (
          <small>表内暂无数据。</small>
        ))
      )}
    </>
  );
}

function fieldRows(fields: Field[], prefix = ""): string[][] {
  return fields.flatMap((field) => [
    [
      prefix + field.name,
      field.type,
      field.mode ?? "NULLABLE",
      field.description ?? "",
    ],
    ...fieldRows(field.fields ?? [], `${prefix}${field.name}.`),
  ]);
}

type InspectorProps = DialogActions & {
  table: TableRef;
  target: boolean;
  autoChoose: boolean;
  choose: (item: Detail) => void;
  edit: (item: Detail) => void;
  remove: (item: Detail) => void;
  download: (items: TableId[]) => void;
};

export function Inspector({
  table,
  target,
  autoChoose,
  choose,
  edit,
  remove,
  download,
  ...dialog
}: InspectorProps) {
  const detail = useQuery({
    queryKey: ["bigquery", "detail", table],
    queryFn: ({ signal }) => getDetail(table, signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const item = detail.data;
  const select = useRef(autoChoose);
  useEffect(() => {
    if (
      select.current &&
      item &&
      canChoose(item) &&
      !target &&
      !detail.isFetching
    ) {
      select.current = false;
      choose(item);
    }
  }, [choose, item, target, detail.isFetching]);
  return (
    <Sheet {...dialog} title="BigQuery 表详情" width={840}>
      <strong>
        {table.project}.{tableId(table)}
      </strong>
      {detail.isFetching ? (
        <ProgressBar label="正在读取表详情…" isIndeterminate />
      ) : detail.error ? (
        <p className="bq-error" role="alert">
          {detail.error.message}
        </p>
      ) : (
        item && (
          <>
            {item.name && <h3>{item.name}</h3>}
            <dl className="bq-facts">
              <div>
                <dt>表类型</dt>
                <dd>{kind(item.type)}</dd>
              </div>
              <div>
                <dt>总行数</dt>
                <dd>{count(item.rows)}</dd>
              </div>
              <div>
                <dt>逻辑大小</dt>
                <dd>{size(item.bytes)}</dd>
              </div>
              <div>
                <dt>最后修改</dt>
                <dd>{when(item.modified)}</dd>
              </div>
            </dl>
            {item.description && <p>{item.description}</p>}
            {item.tasks.length > 0 && (
              <p className="bq-note">
                关联任务：{item.tasks.map((task) => task.title).join("、")}
              </p>
            )}
            {locked(item) && (
              <p className="bq-error">表正在被任务使用，暂时不能删除。</p>
            )}
            <div className="bq-line">
              {!target && canChoose(item) && (
                <Button
                  variant="primary"
                  label="用于建模"
                  onClick={() => choose(item)}
                />
              )}
              {item.editable && (
                <Button label="编辑表" onClick={() => edit(item)} />
              )}
              <Button
                label="导出表结构"
                onClick={() =>
                  saveData(item.fields, `${item.table}_schema.json`)
                }
              />
              {item.type === "TABLE" && (
                <Button label="导出数据" onClick={() => download([item])} />
              )}
              <span className="bq-grow" />
              {item.editable && (
                <Button
                  label="删除表"
                  variant="destructive"
                  isDisabled={locked(item)}
                  onClick={() => remove(item)}
                />
              )}
            </div>
            <h3>字段 · {item.fields.length}</h3>
            {item.fields.length > 0 && (
              <DataGrid
                headers={["名称", "类型", "模式", "说明"]}
                rows={fieldRows(item.fields)}
              />
            )}
            {item.type === "TABLE" && (
              <PreviewTable table={table} fields={item.fields} />
            )}
          </>
        )
      )}
    </Sheet>
  );
}

const types = [
  "STRING",
  "INTEGER",
  "FLOAT",
  "NUMERIC",
  "BIGNUMERIC",
  "BOOLEAN",
  "DATE",
  "DATETIME",
  "TIMESTAMP",
  "TIME",
  "BYTES",
  "GEOGRAPHY",
  "JSON",
];
const newField = (id: number) => ({ id, name: "", type: types[0] });

export type CreateProps = DialogActions &
  DatasetTools & {
    dataset: string;
    saved: (item: TableId, text: string) => void;
  };

export function defaultDataset(names: string[], value: string) {
  const normal = names.filter((name) => !systemDataset(name));
  return normal.includes(value) ? value : normal.length === 1 ? normal[0] : "";
}

export function Editor({
  item,
  dataset: initial,
  saved,
  close,
  ...tools
}: CreateProps & { item?: Detail }) {
  const { catalog, onBusy } = tools;
  const [dataset, setDataset] = useState(
    item?.dataset ?? defaultDataset(Object.keys(catalog.datasets), initial),
  );
  const [table, setTable] = useState(item?.table ?? "");
  const [name, setName] = useState(item?.name ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [fields, setFields] = useState(item ? [] : [newField(0)]);
  const nextId = useRef(1);
  async function submit() {
    if (!dataset) throw Error("请选择数据集。");
    if (!item && !validTable(table))
      throw Error("表名应为 1–1024 位英文、数字、下划线或短横线。");
    if (!item && !fields.length) throw Error("请至少添加一个字段。");
    const existing = new Set(
      item?.fields.map((field) => field.name.toLowerCase()),
    );
    const columns = fields.map(({ name, type }) => {
      if (!/^[A-Za-z_][A-Za-z_0-9]{0,299}$/.test(name)) {
        throw Error("字段名应为 1–300 位英文、数字或下划线，首位不能是数字。");
      }
      if (existing.has(name.toLowerCase())) throw Error(`字段名重复：${name}`);
      existing.add(name.toLowerCase());
      return { name, type };
    });
    await api(item ? "bigquery/update" : "bigquery/create", {
      ...reference(catalog, { dataset, table }),
      name: name.trim(),
      description: description.trim(),
      columns,
      ...(item && { etag: item.etag }),
    });
    saved({ dataset, table }, item ? "已更新" : "已创建");
  }
  return (
    <Sheet
      title={item ? "编辑表" : "新建表"}
      close={close}
      onBusy={onBusy}
      submit={submit}
      action={item ? "保存更改" : "创建云端表"}
    >
      {item ? (
        <strong>
          {catalog.project}.{tableId(item)}
        </strong>
      ) : (
        <>
          <strong>{catalog.project} · 数据集</strong>
          <DatasetPicker
            {...tools}
            value={dataset}
            onChange={setDataset}
            target
          />
          <TextInput
            label="表名"
            isRequired
            placeholder="weekly_media"
            value={table}
            onChange={setTable}
          />
        </>
      )}
      <TextInput
        label="显示名称"
        placeholder="选填"
        value={name}
        onChange={setName}
      />
      <TextArea
        label="说明"
        placeholder="选填"
        rows={2}
        value={description}
        onChange={setDescription}
      />
      <div className="bq-line">
        <h3 className="bq-grow">{item ? "追加字段" : "字段"}</h3>
        <Button
          label="添加字段"
          variant="ghost"
          icon={<Plus size={15} />}
          onClick={() => setFields([...fields, newField(nextId.current++)])}
        />
      </div>
      {item && (
        <small>
          保留原有 {item.fields.length} 个字段，不需要追加字段时可留空。
        </small>
      )}
      {fields.map((field, i) => (
        <div key={field.id} className="bq-column">
          <TextInput
            label={`字段名 ${i + 1}`}
            isLabelHidden
            isRequired
            placeholder="字段名"
            value={field.name}
            onChange={(name) =>
              setFields(
                fields.map((row) =>
                  row.id === field.id ? { ...row, name } : row,
                ),
              )
            }
          />
          <Selector
            label={`字段类型 ${i + 1}`}
            isLabelHidden
            options={types}
            value={field.type}
            onChange={(type) =>
              setFields(
                fields.map((row) =>
                  row.id === field.id ? { ...row, type } : row,
                ),
              )
            }
          />
          <Button
            label={`移除字段 ${i + 1}`}
            icon={<X size={16} />}
            isIconOnly
            variant="ghost"
            onClick={() =>
              setFields(fields.filter((row) => row.id !== field.id))
            }
          />
        </div>
      ))}
    </Sheet>
  );
}
