import { useEffect, useMemo, useRef, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { DateInput } from "@astryxdesign/core/DateInput";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { TextArea } from "@astryxdesign/core/TextArea";
import { JsonHelp, Tip } from "../help/Fields";
import { activeSettings, Settings } from "../ModelFields";
import type { DraftSeed } from "../types";
import { useWorkspace } from "../workspace";
import {
  chosen,
  cleanMapping,
  isReach,
  message,
  metricKeys,
  type Draft,
  type StageProps,
} from "./draft";
import { Grid, Section } from "./Fields";
import { samplingFields } from "./options";
import { buildConfig, submit, priorReview, type Check } from "./request";

function validate(d: Draft, initial: DraftSeed, available: boolean) {
  try {
    return { config: buildConfig(d, initial, available) };
  } catch (e) {
    return { error: message(e) };
  }
}
export function useCheck(d: Draft, initial: DraftSeed, active: boolean) {
  const { defaults, identity } = useWorkspace();
  const [retry, setRetry] = useState(0);
  const required = d.local || !!initial.edit;
  const { edit, task } = initial;
  const result = useMemo(
    () =>
      active
        ? validate(
            d,
            {
              local: d.local,
              project: d.project,
              location: d.location,
              task,
              edit,
            },
            defaults.sdk_available,
          )
        : undefined,
    [active, d, task, edit, defaults.sdk_available, retry, identity],
  );
  const config = result?.config;
  const [check, setCheck] = useState<{
    config: typeof config;
    data?: Check;
    error?: string;
  }>();
  useEffect(() => {
    if (!config || !required) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      submit<Check>(d, initial, config, "preview", controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setCheck({ config, data });
        })
        .catch((e) => {
          if (!controller.signal.aborted)
            setCheck({ config, error: message(e) });
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [config, required]);
  const response = check?.config === config ? check : undefined;
  const error = result?.error || response?.error;
  const pending = required && !!config && !response;
  return {
    config,
    pending,
    error,
    ready: !!config && !pending && !error,
    data: response?.data,
    required,
    recheck: () => setRetry((n) => n + 1),
  };
}

type ReviewProps = StageProps & {
  check: ReturnType<typeof useCheck>;
  adjust: () => void;
};
export function Review({
  draft: d,
  initial,
  update,
  check,
  adjust,
}: ReviewProps) {
  const { openGuide } = useWorkspace();
  const { data, error, pending, required, recheck } = check;
  const { channels, controls, treatments } = cleanMapping(d.mapping);
  const selected = chosen(d);
  const all = selected.length === channels.length;
  const keys = activeSettings(selected);
  const count = keys.filter((key) => d.settings[key]).length;
  const reach = selected.filter(isReach);
  const derived = reach
    .filter(
      (c) =>
        c.frequency_column &&
        d.plan?.alternatives[c.channel]?.frequency_column ===
          c.frequency_column,
    )
    .map((c) => c.channel);
  const prior = priorReview(d, selected);
  const invalidFields = useRef(new Set(d.invalid));
  function invalid(key: string, state: boolean) {
    const fields = invalidFields.current;
    if (fields.has(key) === state) return;
    if (state) fields.add(key);
    else fields.delete(key);
    update({ invalid: [...fields] });
  }
  const status =
    error ||
    (pending
      ? "正在本机预检…"
      : !required
        ? "连接 BigQuery 后由 Google 检查数据。"
        : data?.rows != null
          ? `数据检查通过 · ${data.rows} 条记录`
          : data?.reuse_workspace
            ? "参数检查通过 · 沿用原数据集"
            : "参数检查通过 · 建模时核对原表");
  return (
    <>
      <div className="wiz-row">
        <h2>检查建模设置</h2>
        <span className="wiz-fill" />
        {required && (
          <Button
            variant="ghost"
            label="重新检查"
            onClick={recheck}
            isLoading={pending}
          />
        )}
      </div>
      <div role="status" aria-live="polite">
        <Banner
          status={
            error
              ? "error"
              : pending
                ? "info"
                : !reach.length || data?.notes.length
                  ? "warning"
                  : "success"
          }
          title={status}
          description={
            !error &&
            !pending && (
              <div className="wiz-stack">
                {reach.length
                  ? derived.length
                    ? `${derived.join("、")} 的人均次数由展示次数除以同期触达人数，请确认同一人在每期内只计一次。`
                    : `${reach.length} 个渠道已包含人数和人均次数。`
                  : "只用展示次数可以建模，但 Google 生成的频次表可能为空，导致预算推演失败。"}
                {data?.notes
                  .filter((note) => !note.startsWith("仅使用曝光渠道"))
                  .map((note, i) => (
                    <span key={i}>{note}</span>
                  ))}
              </div>
            )
          }
          endContent={
            <Button variant="ghost" label="核对渠道" onClick={adjust} />
          }
        />
      </div>
      <div className="wiz-grid wiz-summary">
        <div>
          <small>任务名称</small>
          <strong>{d.title}</strong>
        </div>
        <div>
          <small>
            {initial.task?.dataset
              ? "沿用原表"
              : d.local
                ? "写入数据集"
                : "来源表"}
          </small>
          <strong>
            {initial.task?.dataset ? initial.task.table : d.source} ·{" "}
            {d.location}
          </strong>
        </div>
        <div>
          <small>建模目标</small>
          <strong>
            {d.mapping.kpi_column} · {d.currency}
          </strong>
        </div>
        <div>
          <small>参与建模</small>
          <strong>
            {selected.length} 个渠道 · {controls.length + treatments.length}{" "}
            项其他因素
          </strong>
        </div>
      </div>
      <Section
        title="投放渠道"
        summary={`已选 ${selected.length} / ${channels.length}${d.prior && d.usePrior ? " · 已导入渠道参数" : ""}`}
        open={!!d.prior}
      >
        <div className="wiz-row">
          <small>只提交勾选的渠道</small>
          <span className="wiz-fill" />
          <Button
            label={all ? "清空" : "全选"}
            variant="ghost"
            onClick={() =>
              update({ excluded: all ? channels.map((c) => c.channel) : [] })
            }
          />
        </div>
        {channels.map((c) => (
          <div key={c.channel} className="wiz-row">
            <CheckboxInput
              label={c.channel}
              value={!d.excluded.includes(c.channel)}
              onChange={(v) =>
                update({
                  excluded: v
                    ? d.excluded.filter((name) => name !== c.channel)
                    : [...d.excluded, c.channel],
                })
              }
            />
            <small>
              {metricKeys(c)
                .map((key) => c[key])
                .join(" · ")}
            </small>
            <span className="wiz-fill" />
            <small>{isReach(c) ? "人数和人均次数" : "展示次数"}</small>
            <Tip name={isReach(c) ? "rf" : "media"} label={c.channel} />
          </div>
        ))}
        {d.prior && (
          <>
            <CheckboxInput
              label={`使用渠道先验 · ${d.prior.label}`}
              value={d.usePrior}
              onChange={(usePrior) => update({ usePrior })}
            />
            {d.usePrior &&
              (prior.rows.length ? (
                <Grid columns={prior.columns} rows={prior.rows} />
              ) : (
                !prior.error && (
                  <small>
                    当前渠道均按人数建模，导入的展示次数渠道参数不适用。
                  </small>
                )
              ))}
          </>
        )}
      </Section>
      <Section
        title="模型参数"
        summary={
          count
            ? `自定义 ${count} 项`
            : prior.prior
              ? "使用渠道先验"
              : "使用云端默认值"
        }
      >
        <Settings
          keys={keys}
          values={d.settings}
          hasPrior={!!prior.prior}
          change={(settings) => update({ settings })}
          invalid={invalid}
        />
      </Section>
      <Section
        title="训练日期"
        summary={
          d.first || d.last
            ? `${d.first || "最早"} 至 ${d.last || "最新"}`
            : "全部日期"
        }
      >
        <div className="wiz-row">
          <small>起止日期留空时使用全部数据。</small>
          <span className="wiz-fill" />
          <Button
            label="使用全部日期"
            variant="ghost"
            onClick={() => {
              invalid("first", false);
              invalid("last", false);
              update({ first: undefined, last: undefined });
            }}
          />
        </div>
        <div className="wiz-grid">
          {(["first", "last"] as const).map((key) => (
            <DateInput
              key={key}
              label={key === "first" ? "开始日期" : "结束日期"}
              value={d[key]}
              hasClear
              width="100%"
              onChange={(value) => update({ [key]: value })}
              onEntryErrorChange={(state) => invalid(key, !!state)}
            />
          ))}
        </div>
      </Section>
      <Section
        title="高级训练参数"
        summary={
          d.json.trim()
            ? "含自定义参数"
            : Object.keys(d.sampling).length
              ? `自定义 ${Object.keys(d.sampling).length} 项`
              : "使用云端默认值"
        }
        open={!!d.json || !!Object.keys(d.sampling).length}
      >
        <div className="wiz-grid">
          {Object.entries(samplingFields).map(([key, label]) => (
            <NumberInput
              key={key}
              label={label}
              placeholder="云端默认"
              width="100%"
              isIntegerOnly
              hasClear
              min={key.endsWith("Seed") ? -2147483648 : 1}
              max={2147483647}
              value={d.sampling[key] ?? null}
              onEntryErrorChange={(state) => invalid(key, !!state)}
              onChange={(v) => {
                const sampling = { ...d.sampling };
                if (v == null) delete sampling[key];
                else sampling[key] = v;
                update({ sampling });
              }}
            />
          ))}
        </div>
        <div className="wiz-row">
          <Button
            label="查看全部参数"
            variant="ghost"
            onClick={() => openGuide("parameters")}
          />
        </div>
        <TextArea
          label="其他模型参数 · JSON"
          hasSpellCheck={false}
          rows={5}
          width="100%"
          value={d.json}
          onChange={(json) => update({ json })}
          placeholder="{}"
        />
        <JsonHelp
          value={d.json}
          type="google.cloud.meridian.v1alpha.ModelSpec"
        />
      </Section>
    </>
  );
}
