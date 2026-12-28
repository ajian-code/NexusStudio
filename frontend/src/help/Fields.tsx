import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Popover } from "@astryxdesign/core/Popover";
import { CircleHelp } from "lucide-react";
import {
  describe,
  fieldStatus,
  jsonFields,
  useCatalog,
  type Field,
  type Schemas,
} from "./catalog";
import { local } from "./dictionary";
import { specLabels } from "./tutorials";

function Status({ field }: { field: Field }) {
  const label = fieldStatus(field);
  return label ? (
    <Badge
      label={label}
      variant={
        field.unsupported ? "error" : field.output ? "neutral" : "warning"
      }
    />
  ) : null;
}

function Explanation({ name }: { name: string }) {
  const isLocal = Object.hasOwn(local, name);
  const { data, isError } = useCatalog(!isLocal);
  if (isLocal)
    return (
      <>
        <strong>Nexus Studio · 本地设置</strong>
        <p>{local[name]}</p>
      </>
    );
  if (!data && !isError) return <p role="status">读取参数说明…</p>;
  const { title, field, note, signature } = describe(name, data?.schemas ?? {});
  const original = field?.description && <p lang="en">{field.description}</p>;
  return (
    <>
      <strong>{title}</strong>
      {field && <Status field={field} />}
      {note && <p>{note}</p>}
      {original && note ? (
        <Collapsible trigger="查看官方原文" defaultIsOpen={false}>
          {original}
        </Collapsible>
      ) : (
        original
      )}
      {isError ? (
        <p role="alert">参数目录暂时无法读取，请稍后重试。</p>
      ) : (
        !note && !original && <p>该字段没有单独的文字说明，以下为接口定义。</p>
      )}
      <small>{signature}</small>
    </>
  );
}

export function Tip({ name, label }: { name: string; label?: string }) {
  const [mode, setMode] = useState<"preview" | "pinned" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);
  function preview() {
    cancel();
    setMode((current) => current ?? "preview");
  }
  function leave() {
    cancel();
    timer.current = setTimeout(
      () => setMode((current) => (current === "preview" ? null : current)),
      200,
    );
  }
  const title = (label || name) + "的参数说明";
  return (
    <Popover
      label={title}
      width={360}
      padding={0}
      isOpen={mode !== null}
      isModal={false}
      hasAutoFocus={false}
      closeButtonLabel="关闭参数说明"
      onOpenChange={(open) => {
        if (!open) setMode(null);
      }}
      content={
        <div
          className="nx-param-info"
          onPointerEnter={cancel}
          onPointerLeave={leave}
          onFocus={cancel}
          onBlur={leave}
          onClick={(event) => {
            event.stopPropagation();
            setMode("pinned");
          }}
        >
          {mode && <Explanation name={name} />}
        </div>
      }
    >
      {(trigger) => (
        <Button
          {...trigger}
          className="nx-param-tip"
          label={title}
          icon={<CircleHelp size={15} />}
          isIconOnly
          variant="ghost"
          size="sm"
          type="button"
          onPointerEnter={(event) => {
            if (event.pointerType !== "touch") preview();
          }}
          onPointerLeave={leave}
          onFocus={preview}
          onBlur={leave}
          onClick={(event) => {
            event.stopPropagation();
            cancel();
            setMode(mode === "pinned" ? null : "pinned");
          }}
        />
      )}
    </Popover>
  );
}

export function JsonHelp({ value, type }: { value: string; type: string }) {
  const { data } = useCatalog(Boolean(value.trim()));
  const fields = useMemo(
    () => (data ? jsonFields(value, type, data.schemas) : []),
    [data, value, type],
  );
  if (!data || !fields.length) return null;
  return (
    <div className="nx-param-keys">
      {fields.map(([path, { name, field }]) => (
        <div key={path}>
          <code>{name}</code>
          <Tip name={path} label={name} />
          <Status field={field} />
          {field.deprecated && (
            <small>{describe(path, data.schemas).note}</small>
          )}
        </div>
      ))}
    </div>
  );
}

function FieldRow({
  field,
  type,
  schemas,
}: {
  field: Field;
  type: string;
  schemas: Schemas;
}) {
  const [open, setOpen] = useState(false);
  const desc = [
    field.type === "map" ? "映射" : field.ref?.split(".").at(-1) || field.type,
    field.many && field.type !== "map" && "多项",
    field.oneof && "互斥组 " + field.oneof,
  ]
    .filter(Boolean)
    .join(" · ");
  const label = (
    <span className="nx-guide-field-label">
      {specLabels[field.name] && <span>{specLabels[field.name]}</span>}
      <code>{field.name}</code>
      <Status field={field} />
      <small>{desc}</small>
    </span>
  );
  return (
    <div className="nx-guide-field">
      {field.ref || field.values ? (
        <Collapsible
          trigger={label}
          isOpen={open}
          onOpenChange={setOpen}
          chevronPosition="start"
        >
          {open && (
            <div className="nx-guide-nested">
              {field.values?.join(" · ")}
              {field.ref && <FieldList type={field.ref} schemas={schemas} />}
            </div>
          )}
        </Collapsible>
      ) : (
        label
      )}
      <Tip name={`${type}.${field.name}`} label={field.name} />
    </div>
  );
}

export function FieldList({
  type,
  schemas,
}: {
  type: string;
  schemas: Schemas;
}) {
  return schemas[type]?.map((field) => (
    <FieldRow key={field.name} field={field} type={type} schemas={schemas} />
  ));
}

export function Deprecated({ schemas }: { schemas: Schemas }) {
  const groups = new Map<
    string,
    { path: string; title: string; advice: string }[]
  >();
  for (const [ref, fields] of Object.entries(schemas)) {
    for (const field of fields) {
      if (!field.deprecated) continue;
      const path = `${ref}.${field.name}`;
      const { title, advice } = describe(path, schemas);
      const status = fieldStatus(field);
      const rows = groups.get(status) ?? [];
      rows.push({ path, title, advice });
      groups.set(status, rows);
    }
  }
  const ordered = Array.from(groups).sort(
    ([a], [b]) => Number(b.includes("不可用")) - Number(a.includes("不可用")),
  );
  return (
    <>
      <h1>弃用参数</h1>
      <p>
        SDK
        可用表示本机能读写，云端未验证。不可用的字段已停止支持。仅返回的字段不能作为输入。
      </p>
      {ordered.map(([status, rows]) => (
        <Collapsible
          key={status}
          trigger={`${status} · ${rows.length}`}
          className="nx-guide-group"
        >
          {rows.map(({ path, title, advice }) => (
            <div className="nx-guide-legacy" key={path}>
              <code>{title}</code>
              <Tip name={path} label={title} />
              <small>{advice}</small>
            </div>
          ))}
        </Collapsible>
      ))}
    </>
  );
}
