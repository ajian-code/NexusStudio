import { useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Banner } from "@astryxdesign/core/Banner";
import { api } from "../controllers/api";
import { recognizeCube, type PlatformPlan } from "../imports";
import type { FieldMapping } from "../types";
import {
  fileTypes,
  fromPlan,
  message,
  usedColumns,
  type Draft,
  type Update,
} from "./draft";
import { Grid, Modal, Section } from "./Fields";

interface Suggestion {
  columns: string[];
  mapping: FieldMapping;
  workspace?: string;
  title?: string;
  note?: string;
  model?: string;
}
function Preview({ result }: { result: Suggestion }) {
  const { mapping: m, columns, note } = result;
  const used = new Set(usedColumns(m));
  const unused = columns.filter((c) => !used.has(c));
  return (
    <>
      <div className="wiz-grid">
        <span>日期 · {m.time_column}</span>
        <span>销售额 · {m.kpi_column}</span>
        <span>其他影响因素 · {m.controls.join(" / ") || "未选"}</span>
        <span>单独分析的活动 · {m.treatments.join(" / ") || "未选"}</span>
      </div>
      <Grid
        columns={["渠道", "展示次数 / 触达人数", "人均次数", "花费"]}
        rows={m.channels.map((c) => [
          c.channel,
          c.impressions_column || c.reach_column,
          c.frequency_column || "—",
          c.spend_column,
        ])}
      />
      {note && <small>{note}</small>}
      {!!unused.length && (
        <Section title="未使用的列" summary={unused.length}>
          {unused.join(" / ")}
        </Section>
      )}
      <small>
        应用后替换字段分配，保留币种和训练参数。
        {[...used].some((k) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) &&
          "上传时将为特殊表头生成英文列名，原文件不变。"}
      </small>
    </>
  );
}
export function Recognition({
  draft: d,
  update,
  close,
}: {
  draft: Draft;
  update: Update;
  close: () => void;
}) {
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<Suggestion | PlatformPlan>();
  const [origin, setOrigin] = useState("");
  const original = d.original || d.file;
  async function recognize(gemini: boolean) {
    request.current?.abort();
    request.current = new AbortController();
    const signal = request.current.signal;
    setBusy(gemini ? "正在请求 Gemini 推荐…" : "正在按平台规则核对字段…");
    setError("");
    setResult(undefined);
    try {
      if (
        d.local &&
        (new Set(d.columns).size !== d.columns.length ||
          d.columns.some((name) => !name.trim()))
      )
        throw Error("请先补全空表头，并为重复列改名。");
      if (d.local && original && !gemini) {
        const plan = await recognizeCube(original, d.dimension?.rows, signal);
        setResult(plan);
        setOrigin(plan.title || "平台自动识别");
      } else {
        const match = await api<Suggestion>(
          "mapping",
          {
            project: d.project.trim(),
            location: d.location.trim(),
            source: d.source.trim(),
            columns: d.local ? fileTypes(d) : null,
            use_gemini: gemini,
            dimension: null,
          },
          signal,
        );
        setResult(match);
        setOrigin(
          match.workspace
            ? `Meridian 工作区 · ${match.title}`
            : gemini
              ? `Gemini · ${match.model}`
              : match.title || "智能识别",
        );
      }
    } catch (e) {
      if (!signal.aborted) setError(message(e));
    } finally {
      setBusy("");
    }
  }
  function apply() {
    if (!result) return;
    try {
      if ("alternatives" in result && original)
        update(fromPlan(result, original));
      else
        update({
          mapping: result.mapping,
          ...(!d.local && { columns: result.columns }),
          origin,
          useDimension: false,
          plan: undefined,
          excluded: [],
        });
      close();
    } catch (e) {
      setError(message(e));
    }
  }
  return (
    <Modal title={result ? "确认字段映射" : "智能识别"} close={close}>
      {error && <Banner status="error" title={error} />}
      {busy ? (
        <span role="status">{busy}</span>
      ) : result ? (
        <>
          <strong>{origin}</strong>
          <Preview result={result} />
          <div className="wiz-row">
            {"workspace" in result && result.workspace && (
              <Button
                label="改用 Gemini"
                variant="ghost"
                onClick={() => recognize(true)}
              />
            )}
            <span className="wiz-fill" />
            <Button label="取消" onClick={close} />
            <Button label="应用映射" variant="primary" onClick={apply} />
          </div>
        </>
      ) : (
        <>
          <strong>平台数据自动识别</strong>
          <small>
            {d.local
              ? "按 Datacube 命名和配套 Dimension 匹配渠道、控制变量与活动。"
              : "尝试匹配已有 Meridian 工作区，或按平台规则识别表头。"}
          </small>
          <Button
            label="平台数据自动识别"
            variant="primary"
            onClick={() => recognize(false)}
          />
          <strong>Gemini 识别</strong>
          <small>
            仅发送列名和类型到 Google 全球端点，不发送数据行，可能产生费用。
          </small>
          <Button label="Gemini 识别" onClick={() => recognize(true)} />
        </>
      )}
    </Modal>
  );
}
