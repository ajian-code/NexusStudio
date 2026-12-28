import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { FileInput } from "@astryxdesign/core/FileInput";
import { Selector } from "@astryxdesign/core/Selector";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Database, FileUp } from "lucide-react";
import { bundleNames, bundleSummary } from "../imports";
import { useWorkspace } from "../workspace";
import { Choice, Section } from "./Fields";
import { useCatalog } from "./catalog";
import type { Draft, StageProps } from "./draft";
import type { useUpload } from "./upload";

type Upload = ReturnType<typeof useUpload>;
function Files({ d, upload }: { d: Draft; upload: Upload }) {
  const { status, select, attach, error } = upload;
  return (
    <>
      <FileInput
        label="选择或拖入文件"
        width="100%"
        mode="dropzone"
        isMultiple
        accept=".zip,.csv,.xlsx,.xls"
        value={d.files.length ? d.files : null}
        placeholder="将 CSV、Excel、ZIP 或平台导出的三份文件拖到这里"
        onChange={(value) =>
          select(value ? (Array.isArray(value) ? value : [value]) : [])
        }
      />
      {error && <Banner status="error" title={error} />}
      <small role="status">
        {status.data?.loading
          ? "正在读取文件并核对字段…"
          : d.bundle
            ? `已识别 3 份文件 · ${bundleSummary(d.bundle)}`
            : d.file
              ? `${d.fileLabel} · 已读取 ${d.columns.length} 列`
              : d.sheets?.length
                ? `共 ${d.sheets.length} 张工作表，选择一张用于建模。`
                : ""}
      </small>
      {d.sheets && d.sheets.length > 1 && (
        <Selector
          label="工作表"
          hasClear
          width="100%"
          options={d.sheets}
          placeholder="请选择工作表"
          value={d.sheets[d.sheet ?? -1] || null}
          onChange={(name) =>
            select(d.files, name ? d.sheets?.indexOf(name) : undefined)
          }
        />
      )}
      {d.bundle ? (
        <Section
          title="查看已识别的文件"
          summary="Datacube · Dimension · Prior"
        >
          {bundleNames(d.bundle).map(([name, label]) => (
            <span key={name}>
              <strong>{name}</strong> · {label}
            </span>
          ))}
          <Button
            label="移除全部文件"
            variant="ghost"
            onClick={() => select([])}
          />
        </Section>
      ) : (
        <Section title="单独添加字段字典或渠道参数" summary="选填 · 在本机解析">
          <div className="wiz-grid">
            {(["dimension", "prior"] as const).map((role) => (
              <div key={role} className="wiz-stack">
                <FileInput
                  label={
                    role === "dimension"
                      ? "Dimension · 字段字典"
                      : "Prior · 渠道先验"
                  }
                  accept=".xlsx,.xls"
                  placeholder="选择文件"
                  width="100%"
                  value={d[role]?.file || null}
                  isDisabled={!!status.data?.loading}
                  onChange={(value) =>
                    attach(
                      role,
                      Array.isArray(value) ? value[0] : value || undefined,
                    )
                  }
                />
                <div className="wiz-row">
                  <small role="status">
                    {status[role]?.loading
                      ? "正在解析…"
                      : d[role] && `${d[role]?.rows.length} 条记录`}
                  </small>
                  {(d[role] ||
                    status[role]?.error ||
                    status[role]?.loading) && (
                    <Button
                      label="移除"
                      variant="ghost"
                      onClick={() => attach(role)}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}
export function Source({
  draft: d,
  update,
  active,
  upload,
  browse,
  switchType,
  target,
}: StageProps & {
  active: boolean;
  upload: Upload;
  browse?: () => void;
  switchType: (local: boolean) => void;
  target: (
    patch: Partial<Pick<Draft, "project" | "location" | "source">>,
  ) => void;
}) {
  const workspace = useWorkspace();
  const { locations, options, note } = useCatalog(
    active ? workspace.identity : "",
    d.project.trim(),
    d.location.trim(),
    d.local,
  );
  return (
    <>
      <div className="wiz-row">
        <h2>选择数据</h2>
        <span className="wiz-fill" />
        {browse && (
          <Button
            label="浏览与管理表"
            variant="ghost"
            className="nx-text"
            onClick={browse}
          />
        )}
        <Button
          label="建模数据要求"
          variant="ghost"
          className="nx-text"
          onClick={() => workspace.openGuide("mapping")}
        />
      </div>
      <SegmentedControl
        label="数据来源"
        value={d.local ? "file" : "table"}
        onChange={(value) => switchType(value === "file")}
      >
        <SegmentedControlItem
          value="file"
          label="本地文件"
          icon={<FileUp size={16} />}
        />
        <SegmentedControlItem
          value="table"
          label="BigQuery 表"
          icon={<Database size={16} />}
        />
      </SegmentedControl>
      {d.local && <Files d={d} upload={upload} />}
      <div className="wiz-grid">
        <TextInput
          label="任务名称"
          value={d.title}
          hasClear
          width="100%"
          placeholder="如 2026 全渠道投放分析"
          onChange={(title) => update({ title: title.slice(0, 100) })}
        />
        <Choice
          label={d.local ? "写入数据集" : "数据集.表名"}
          value={d.source}
          placeholder={
            d.local ? "选择或输入已有数据集" : "marketing.weekly_media"
          }
          options={options}
          change={(source) => target({ source })}
        />
      </div>
      <Section
        title="云端位置"
        open={!d.project || !d.location}
        summary={
          [d.project, d.location].filter(Boolean).join(" · ") ||
          "选择项目和区域"
        }
      >
        <div className="wiz-grid">
          <Choice
            label="Google Cloud 项目 ID"
            value={d.project}
            placeholder="my-project"
            options={Object.keys(workspace.projects)}
            descriptions={workspace.projects}
            change={(project) => target({ project, source: "" })}
          />
          <Choice
            label="Google Cloud 区域"
            value={d.location}
            placeholder="us-central1"
            options={locations}
            change={(location) => target({ location, source: "" })}
          />
        </div>
      </Section>
      {note && <small role="status">{note}</small>}
    </>
  );
}
