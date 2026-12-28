import { useState, type ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import {
  Table,
  TableHeader,
  TableRow,
  TableCell,
  TableHeaderCell,
  TableBody,
} from "@astryxdesign/core/Table";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";

export function Section({
  title,
  summary,
  open,
  children,
}: {
  title: string;
  summary?: ReactNode;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="wiz-section">
      <Collapsible
        defaultIsOpen={open}
        trigger={
          <span className="wiz-trigger">
            <strong>{title}</strong>
            <small>{summary}</small>
          </span>
        }
      >
        <div className="wiz-stack wiz-content">{children}</div>
      </Collapsible>
    </section>
  );
}
export function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const onOpenChange = (isOpen: boolean) => {
    if (!isOpen) close();
  };
  return (
    <Dialog width={760} isOpen onOpenChange={onOpenChange}>
      <DialogHeader title={title} onOpenChange={onOpenChange} />
      <div className="wiz-stack wiz-dialog">{children}</div>
    </Dialog>
  );
}
export function Grid({
  columns,
  rows,
}: {
  columns: string[];
  rows: ReactNode[][];
}) {
  return (
    <div className="wiz-scroll">
      <Table>
        <TableHeader>
          <TableRow isHeaderRow>
            {columns.map((name, i) => (
              <TableHeaderCell key={i}>{name}</TableHeaderCell>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, i) => (
            <TableRow key={i}>
              {row.map((value, j) => (
                <TableCell key={j}>{value}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function Choice({
  label,
  value,
  options,
  change,
  placeholder,
  restricted,
  descriptions,
}: {
  label: string;
  value: string;
  options: string[];
  change: (v: string) => void;
  placeholder?: string;
  restricted?: boolean;
  descriptions?: Record<string, string>;
}) {
  const [manual, setManual] = useState(false);
  const candidates = Array.from(new Set([value, ...options].filter(Boolean)));
  const other = "\u0000manual";
  if (!restricted && (manual || !options.length))
    return (
      <div className="wiz-field">
        <TextInput
          label={label}
          value={value}
          placeholder={placeholder}
          width="100%"
          hasClear
          onChange={change}
          onFocus={() => setManual(true)}
        />
        {options.length > 0 && (
          <Button
            variant="ghost"
            label="选择"
            onClick={() => setManual(false)}
          />
        )}
      </div>
    );
  return (
    <Selector
      label={label}
      value={value || null}
      hasSearch
      hasClear
      width="100%"
      placeholder={placeholder || "选择列"}
      options={[
        ...(!restricted ? [{ value: other, label: "手动输入…" }] : []),
        ...candidates.map((name) => ({
          value: name,
          label: name,
          description: descriptions?.[name],
        })),
      ]}
      onChange={(v) => (v === other ? setManual(true) : change(v || ""))}
    />
  );
}
