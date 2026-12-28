import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Selector } from "@astryxdesign/core/Selector";
import { Table, proportional } from "@astryxdesign/core/Table";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Eye, EyeOff } from "lucide-react";
import { api } from "../controllers/api";
import { message, systemDataset, type Catalog } from "./model";

export type DialogActions = {
  close: () => void;
  onBusy: (busy: boolean) => void;
};

type SheetProps = DialogActions & {
  title: string;
  children: ReactNode;
  width?: number;
  submit?: (signal: AbortSignal) => Promise<void>;
  action?: string;
  disabled?: boolean;
  danger?: boolean;
  back?: string;
};

/** One owner for form submission, dismissal and the workspace's account lock. */
export function Sheet({
  title,
  close,
  onBusy,
  children,
  width = 600,
  submit,
  action,
  disabled,
  danger,
  back,
}: SheetProps) {
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => request.current?.abort(), []);
  async function run() {
    if (!submit || disabled || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setBusy(true);
    onBusy(true);
    try {
      await submit(controller.signal);
    } catch (reason) {
      setError(message(reason));
    } finally {
      request.current = null;
      setBusy(false);
      onBusy(false);
    }
  }
  return (
    <Dialog
      isOpen
      width={width}
      maxHeight="90dvh"
      aria-label={title}
      purpose={busy ? "required" : "form"}
      onOpenChange={(open) => {
        if (!open && !request.current) close();
      }}
    >
      <form
        className="bq-sheet"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void run();
        }}
      >
        <DialogHeader
          title={title}
          hasDivider
          onOpenChange={busy ? undefined : close}
        />
        <div className="bq-stack" inert={busy}>
          {children}
        </div>
        {error && (
          <p className="bq-error" role="alert">
            {error}
          </p>
        )}
        <div className="bq-line bq-footer">
          <Button
            label={back ?? (action ? "取消" : "关闭")}
            isDisabled={busy}
            onClick={close}
          />
          <span className="bq-grow" />
          {action && (
            <Button
              type="submit"
              variant={danger ? "destructive" : "primary"}
              label={action}
              isLoading={busy}
              isDisabled={disabled}
            />
          )}
        </div>
      </form>
    </Dialog>
  );
}

export function DataGrid({
  headers,
  rows,
}: {
  headers: string[];
  rows: string[][];
}) {
  return (
    <div className="bq-scroll">
      <Table<{ id: number; cells: string[] }>
        density="compact"
        hasHover
        data={rows.map((cells, id) => ({ id, cells }))}
        columns={headers.map((header, index) => ({
          key: String(index),
          header,
          width: proportional(1, { minWidth: 120 }),
          renderCell: (row) => row.cells[index],
        }))}
      />
    </div>
  );
}

export type DatasetTools = {
  catalog: Catalog;
  region: string;
  created: (name: string, location: string) => void;
  onBusy: DialogActions["onBusy"];
};

type PickerProps = DatasetTools & {
  value: string;
  onChange: (name: string) => void;
  target?: boolean;
  disabled?: boolean;
  setShowSystem?: (show: boolean) => void;
};

export function DatasetPicker({
  catalog,
  region,
  created,
  onBusy,
  value,
  onChange,
  target,
  disabled,
  setShowSystem,
}: PickerProps) {
  const [expanded, setExpanded] = useState(false);
  const [creating, setCreating] = useState(false);
  const names = Object.keys(catalog.datasets).sort((a, b) =>
    a.localeCompare(b),
  );
  const normal = names.filter((name) => !systemDataset(name));
  const special = names.filter(systemDataset);
  const option = (name: string) => ({
    value: name,
    label: `${name} · ${catalog.datasets[name]}`,
  });
  const all = target
    ? "选择目标数据集"
    : `全部数据集 (${expanded ? names.length : normal.length})`;
  const label = (expanded ? "隐藏" : "显示") + "系统和临时数据集";
  return (
    <>
      <div className="bq-picker">
        <Selector
          label={target ? "目标数据集" : "筛选数据集"}
          isLabelHidden
          width="100%"
          hasSearch={names.length > 8}
          searchPlaceholder="搜索数据集"
          emptySearchText="未找到数据集"
          isDisabled={disabled}
          placeholder={all}
          value={value || "*"}
          options={[
            { value: "*", label: all },
            { value: "+", label: "＋ 新建数据集" },
            ...normal.map(option),
            ...(expanded
              ? [
                  {
                    type: "section" as const,
                    title: `系统和临时数据集${target ? " · 仅查看" : ""}`,
                    options: special.map((name) => ({
                      ...option(name),
                      disabled: target,
                      description: name.startsWith("_") ? "隐藏" : "Meridian",
                    })),
                  },
                ]
              : []),
          ]}
          onChange={(next) =>
            next === "+"
              ? setCreating(true)
              : onChange(next === "*" ? "" : next)
          }
        />
        <Button
          label={label}
          tooltip={label}
          isIconOnly
          aria-pressed={expanded}
          icon={expanded ? <Eye size={17} /> : <EyeOff size={17} />}
          variant="ghost"
          isDisabled={disabled || !special.length}
          onClick={() => {
            setExpanded(!expanded);
            setShowSystem?.(!expanded);
            if (expanded && systemDataset(value)) onChange("");
          }}
        />
      </div>
      {creating && (
        <NewDataset
          catalog={catalog}
          region={region}
          onBusy={onBusy}
          close={() => setCreating(false)}
          created={(name, location) => {
            created(name, location);
            onChange(name);
            setCreating(false);
          }}
        />
      )}
    </>
  );
}

function NewDataset({
  catalog,
  region,
  created,
  close,
  onBusy,
}: DatasetTools & DialogActions) {
  const [name, setName] = useState("");
  const [location, setLocation] = useState(region);
  const regions = [
    ...new Set([region, "us-central1", ...Object.values(catalog.datasets)]),
  ].filter(Boolean);
  async function submit() {
    if (!/^\w{1,1024}$/.test(name))
      throw Error("数据集名称仅支持英文、数字和下划线，最长 1024 位。");
    if (systemDataset(name))
      throw Error("请使用业务数据集名称，避开 _ 和 msp_ms_ds_ 前缀。");
    if (Object.hasOwn(catalog.datasets, name))
      throw Error("数据集已存在，请直接选择。");
    if (!/^[A-Za-z][A-Za-z0-9-]{1,39}$/.test(location.trim()))
      throw Error("请检查区域名称。");
    const { project, connection } = catalog;
    const result = await api<{ dataset: string; location: string }>(
      "bigquery/datasets/create",
      {
        project,
        connection,
        dataset: name,
        location: location.trim(),
      },
    );
    created(result.dataset, result.location);
  }
  return (
    <Sheet
      title="新建数据集"
      close={close}
      onBusy={onBusy}
      action="创建并选用"
      submit={submit}
      width={460}
    >
      <strong>{catalog.project}</strong>
      <TextInput
        label="数据集名称"
        isRequired
        value={name}
        onChange={setName}
        placeholder="market_1218"
      />
      <TextInput
        label="所在区域"
        isRequired
        value={location}
        onChange={setLocation}
        placeholder="us-central1"
      />
      <Selector
        label="从已有区域选择"
        options={regions}
        placeholder="选择区域"
        onChange={setLocation}
        value={regions.includes(location) ? location : undefined}
      />
      <small>创建后无法更改区域。建模时请与模型区域保持一致。</small>
    </Sheet>
  );
}
