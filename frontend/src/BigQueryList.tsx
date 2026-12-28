import { Button } from "@astryxdesign/core/Button";
import { Badge } from "@astryxdesign/core/Badge";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import {
  Table,
  pixel,
  proportional,
  type TableColumn,
} from "@astryxdesign/core/Table";
import { canChoose, kind, tableId, when, type TableRow } from "./bq/model";

export type CatalogRow = TableRow & {
  id: string;
  region: string;
  tasks: string[];
};

type ListProps = {
  project: string;
  rows: CatalogRow[];
  target: boolean;
  empty: string;
  selected: Map<string, TableRow>;
  select: (items: TableRow[], checked: boolean) => void;
  inspect: (item: TableRow, choose?: boolean) => void;
  download: (items: TableRow[]) => void;
  page: number;
  move: (page: number) => void;
};

const pageSize = 30;
export function BigQueryList({
  project,
  rows,
  target,
  empty,
  selected,
  select,
  inspect,
  download,
  page,
  move,
}: ListProps) {
  if (!rows.length) return <p className="bq-empty">{empty}</p>;
  const current = Math.min(page, Math.ceil(rows.length / pageSize) - 1);
  const offset = current * pageSize;
  const items = rows.slice(offset, offset + pageSize);
  const count = items.filter((row) => selected.has(row.id)).length;
  const columns: TableColumn<CatalogRow>[] = [];
  if (!target)
    columns.push({
      key: "selection",
      width: pixel(48),
      header: (
        <CheckboxInput
          label="全选本页"
          isLabelHidden
          value={
            count === 0
              ? false
              : count === items.length
                ? true
                : "indeterminate"
          }
          onChange={(checked) => select(items, checked)}
        />
      ),
      renderCell: (row) => (
        <CheckboxInput
          label={`选择 ${project}.${row.id}`}
          isLabelHidden
          value={selected.has(row.id)}
          onChange={(checked) => select([row], checked)}
        />
      ),
    });
  columns.push(
    {
      key: "table",
      header: "表名",
      width: proportional(2, { minWidth: 180 }),
      renderCell: (row) => (
        <div className="bq-name">
          <Button
            variant="ghost"
            size="sm"
            label={row.table}
            tooltip={tableId(row)}
            onClick={() => inspect(row)}
          />
          {row.name && <small>{row.name}</small>}
          {row.tasks.length > 0 && (
            <small>
              任务 · {row.tasks[0]}
              {row.tasks.length > 1 && ` 等 ${row.tasks.length} 个`}
            </small>
          )}
        </div>
      ),
    },
    {
      key: "dataset",
      header: "数据集 / 区域",
      width: proportional(1, { minWidth: 130 }),
      renderCell: (row) => (
        <div className="bq-name">
          {row.dataset}
          <small>{row.region}</small>
        </div>
      ),
    },
    {
      key: "type",
      header: "类型",
      width: pixel(100),
      renderCell: (row) => <Badge label={kind(row.type)} />,
    },
    {
      key: "created",
      header: "创建时间",
      width: pixel(158),
      renderCell: (row) => when(row.created),
    },
    {
      key: "actions",
      header: "操作",
      width: pixel(target ? 140 : 220),
      renderCell: (row) => (
        <div className="bq-line">
          <Button
            size="sm"
            variant="ghost"
            label={
              row.type === "TABLE" && !row.dataset.startsWith("_")
                ? "管理"
                : "查看"
            }
            onClick={() => inspect(row)}
          />
          {!target && row.type === "TABLE" && (
            <Button
              size="sm"
              variant="ghost"
              label="导出"
              aria-label={`导出 ${project}.${row.id}`}
              onClick={() => download([row])}
            />
          )}
          {!target && canChoose(row) && (
            <Button
              size="sm"
              label="用于建模"
              onClick={() => inspect(row, true)}
            />
          )}
        </div>
      ),
    },
  );
  return (
    <>
      <div className="bq-scroll">
        <Table
          data={items}
          columns={columns}
          idKey="id"
          hasHover
          aria-label="BigQuery 表"
        />
      </div>
      <div className="bq-line bq-pager">
        <small className="bq-grow">
          显示 {offset + 1}–{offset + items.length} / {rows.length}
        </small>
        {rows.length > pageSize && (
          <>
            <Button
              label="上一页"
              isDisabled={!offset}
              onClick={() => move(current - 1)}
            />
            <Button
              label="下一页"
              isDisabled={offset + items.length >= rows.length}
              onClick={() => move(current + 1)}
            />
          </>
        )}
      </div>
    </>
  );
}
