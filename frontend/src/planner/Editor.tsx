import { useState, type ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import type { ISODateString } from "@astryxdesign/core/Calendar";
import { Card } from "@astryxdesign/core/Card";
import { DateInput } from "@astryxdesign/core/DateInput";
import { Selector } from "@astryxdesign/core/Selector";
import { Table, pixel, proportional } from "@astryxdesign/core/Table";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ChevronRight } from "lucide-react";
import type { Run } from "../types";
import { Tip } from "../Help";
import { money, numeric, pct } from "../format";
import { trainingRange } from "../flow/status";
import { limits, planningRisk, signed } from "./model";
import {
  initialDraft,
  scenario,
  type Draft,
  type Scenario,
  type Seed,
} from "./scenario";

type EditorProps = {
  run: Run;
  seed: Seed;
  history: number | null;
  channels: { channel: string; spend: number }[];
  dates: string[];
  hasPlans: boolean;
  busy: boolean;
  onSubmit: (title: string, description: string, value: Scenario) => void;
};

function calendarDate(value: string) {
  const valid = (s: string): s is ISODateString =>
    /^\d{4}-\d{2}-\d{2}$/.test(s);
  return valid(value) ? value : undefined;
}

function Field({
  name,
  label,
  children,
}: {
  name: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="bp-field">
      <div className="bp-label">
        {label} <Tip name={name} label={label} />
      </div>
      {children}
    </div>
  );
}

export function Editor({
  run,
  seed,
  history,
  dates,
  channels,
  hasPlans,
  busy,
  onSubmit,
}: EditorProps) {
  const { currency } = run.config;
  const cash = (n: number) => money(n, currency, 2);
  const range = limits(run);
  const { bounds } = range;
  const risk = planningRisk(run);
  const costs = new Map(channels.map((c) => [c.channel, c.spend]));
  const defaults = (s: Seed) =>
    initialDraft(
      s,
      run.config.channels.map((c) => c.channel),
      range,
      dates,
      history,
    );
  const [draft, setDraft] = useState(() => defaults(seed));
  const update = (patch: Partial<Draft>) =>
    setDraft((prev) => ({ ...prev, ...patch }));
  const { result, errors, count } = scenario(draft, dates, range);
  const status = (key: string) =>
    errors.has(key) ? { type: "error" as const } : undefined;
  const full = draft.period === "full";
  const flex = draft.mode !== "fixed";
  const roi = draft.mode === "roi";
  const targetLabel = roi ? "最低整体 ROI" : "最低渠道边际 ROI";
  const budgetLabel = `${flex ? "起始预算" : "计划总预算"} · ${currency}`;
  const validAmount = errors.has("amount") ? null : result.initial_budget;
  const recap = `${flex ? (roi ? "目标 ROI " : "目标边际 ROI ") + (draft.target || "待填") : "固定预算"} · ${validAmount ? cash(validAmount) : "所选时段花费"}`;
  const periodLabel = full
    ? trainingRange(run)
    : `${result.first} 至 ${result.last}`;
  const periods = [{ value: "full", label: "全部训练期" }];
  if (range.first && range.last) {
    for (const n of [13, 26, 52])
      if (n < dates.length)
        periods.push({ value: String(n), label: `最近 ${n} 期` });
    periods.push({ value: "custom", label: "自选时段" });
  }
  let warning = "";
  if (bounds && full && history && validAmount) {
    const low = history * (1 - bounds.lower);
    const high = history * (1 + bounds.upper);
    if (validAmount < low || validAmount > high) {
      warning = `金额超出当前探索范围 ${money(low, currency)} 至 ${money(high, currency)}，Google 可能拒绝。`;
    }
  }

  function dateField(key: "first" | "last", label: string) {
    const change = (value: string) => update({ [key]: value });
    return (
      <Field name={key === "first" ? "planFirst" : "planLast"} label={label}>
        {dates.length ? (
          <Selector
            label={label}
            isLabelHidden
            value={draft[key]}
            options={dates}
            hasSearch
            status={status("period")}
            onChange={change}
            width="100%"
          />
        ) : (
          <DateInput
            label={label}
            isLabelHidden
            format="system_date"
            status={status("period")}
            value={calendarDate(draft[key])}
            width="100%"
            min={calendarDate(range.first)}
            max={calendarDate(range.last)}
            onChange={(v) => change(v ?? "")}
          />
        )}
      </Field>
    );
  }

  function changeLimit(
    name: string,
    patch: { lower?: string; upper?: string },
  ) {
    update({
      channels: draft.channels.map((c) =>
        c.name === name ? { ...c, ...patch } : c,
      ),
    });
  }

  function limitColumn(key: "lower" | "upper", label: string) {
    return {
      key,
      header: (
        <>
          {label} % <Tip name={key} label={label} />
        </>
      ),
      width: proportional(1, { minWidth: 105 }),
      renderCell: (row: Draft["channels"][number]) => (
        <TextInput
          label={`${row.name} ${label}`}
          isLabelHidden
          width="100%"
          placeholder="默认"
          inputMode="decimal"
          size="sm"
          value={row[key]}
          status={status(`${key}:${row.name}`)}
          onChange={(value) => changeLimit(row.name, { [key]: value })}
        />
      ),
    };
  }

  return (
    <form
      className="bp-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || errors.size) return;
        const adjustments = count
          ? `${count} 个渠道设置了调整范围`
          : "沿用默认渠道范围";
        onSubmit(
          `${result.title} · ${recap}`,
          `${risk} ${periodLabel}，${adjustments}。${warning}Google 将使用现有模型推演，可能产生费用。不会实际投放。`,
          result,
        );
      }}
    >
      <Card className="bp-stack bp-options">
        <div className="bp-bar">
          <h2>推演设置</h2>
          <Button
            variant="ghost"
            label="恢复默认"
            onClick={() => setDraft(defaults({ title: draft.title }))}
          />
        </div>
        {risk && (
          <p className="bp-warn" role="status">
            {risk}
          </p>
        )}
        <Field name="planTitle" label="方案名称">
          <TextInput
            label="方案名称"
            isLabelHidden
            isRequired
            status={status("title")}
            value={draft.title}
            onChange={(title) => update({ title: title.slice(0, 90) })}
          />
        </Field>
        <Field name="planMode" label="优化目标">
          <Selector
            label="优化目标"
            isLabelHidden
            value={draft.mode}
            width="100%"
            options={[
              { value: "fixed", label: "固定预算 · 提高销售额" },
              { value: "roi", label: "灵活预算 · 目标 ROI" },
              { value: "mroi", label: "灵活预算 · 目标边际 ROI" },
            ]}
            onChange={(mode) => {
              if (mode === "fixed" || mode === "roi" || mode === "mroi")
                update({ mode });
            }}
          />
        </Field>
        {flex && (
          <Field
            name={
              roi ? "InferParameters.target_roi" : "InferParameters.target_mroi"
            }
            label={targetLabel}
          >
            <TextInput
              label={targetLabel}
              isLabelHidden
              value={draft.target}
              placeholder="例如 2"
              inputMode="decimal"
              status={status("target")}
              onChange={(target) => update({ target })}
            />
            <small>
              {roi
                ? "每投入 1 元，期望平均带来的增量销售额。"
                : "各渠道再投入 1 元，期望增加的销售额。"}
            </small>
          </Field>
        )}
        <Field name="planPeriod" label="评估时段">
          <Selector
            label="评估时段"
            isLabelHidden
            width="100%"
            options={periods}
            value={draft.period}
            onChange={(period) =>
              update({
                period,
                amount: period === "full" && history ? numeric(history, 2) : "",
              })
            }
          />
          {draft.period === "custom" ? (
            <div className="bp-dates">
              {dateField("first", "开始日期")}
              {dateField("last", "结束日期")}
            </div>
          ) : (
            <small>{periodLabel}</small>
          )}
        </Field>
        <Field name="budget" label={budgetLabel}>
          <TextInput
            label={budgetLabel}
            isLabelHidden
            placeholder="沿用所选时段花费"
            size="lg"
            inputMode="decimal"
            status={status("amount")}
            value={draft.amount}
            onChange={(amount) => update({ amount })}
            onBlur={() => {
              if (validAmount) update({ amount: numeric(validAmount, 2) });
            }}
          />
          {full && !!history && (
            <div className="bp-bar">
              {[-10, 0, 10].map((n) => (
                <Button
                  key={n}
                  size="sm"
                  label={n === 0 ? "训练期花费" : n < 0 ? "−10%" : "+10%"}
                  onClick={() =>
                    update({ amount: numeric(history * (1 + n / 100), 2) })
                  }
                />
              ))}
            </div>
          )}
          <small>
            {flex
              ? "Google 会按目标调整总额，最终花费可能高于起始预算。"
              : full && history && validAmount
                ? `较训练期 ${signed(validAmount - history, cash)}`
                : "留空采用所选时段的历史花费。"}
          </small>
        </Field>
      </Card>
      <Card className="bp-stack">
        <div className="bp-bar">
          <h2>
            渠道调整范围 <Tip name="batchLimit" label="统一调整范围" />
          </h2>
          <Selector
            label="统一调整范围"
            isLabelHidden
            placeholder="批量设置"
            width={144}
            value=""
            options={[
              ...[5, 10, 20, 30].map((n) => ({
                value: String(n),
                label: `全部 ±${n}%`,
              })),
              { value: "clear", label: "清除所有限制" },
            ]}
            onChange={(value) => {
              const limit = value === "clear" ? "" : value;
              update({
                channels: draft.channels.map((c) => ({
                  ...c,
                  lower: limit,
                  upper: limit,
                })),
              });
            }}
          />
        </div>
        <small>
          {bounds &&
            `云端探索范围 −${pct(bounds.lower, 0)} 至 +${pct(bounds.upper, 0)}。`}
          留空沿用默认值，可单独设置上限或下限。
        </small>
        <Table
          data={draft.channels}
          idKey="name"
          density="compact"
          hasHover
          columns={[
            {
              key: "name",
              header: "渠道",
              width: proportional(1.3, { minWidth: 86 }),
            },
            {
              key: "spend",
              header: "训练期花费",
              align: "end",
              width: proportional(1.2, { minWidth: 105 }),
              renderCell: (row) => {
                const cost = costs.get(row.name);
                return cost == null ? "—" : cash(cost);
              },
            },
            limitColumn("lower", "最多减少"),
            limitColumn("upper", "最多增加"),
            {
              key: "lock",
              header: "",
              width: pixel(68),
              renderCell: (row) => {
                const locked = row.lower === "0" && row.upper === "0";
                const next = locked ? "" : "0";
                return (
                  <Button
                    label={locked ? "解锁" : "锁定"}
                    size="sm"
                    variant="ghost"
                    aria-pressed={locked}
                    onClick={() =>
                      changeLimit(row.name, { lower: next, upper: next })
                    }
                  />
                );
              },
            },
          ]}
        />
      </Card>
      <Card className="bp-bar bp-submit" elevation="low">
        <div>
          <strong>{recap}</strong>
          <small
            role="status"
            className={errors.size || warning ? "bp-warn" : undefined}
          >
            {errors.values().next().value ||
              warning ||
              `${count ? count + " 个渠道已设限制" : "沿用默认范围"} · ${hasPlans ? "保留已有方案" : "使用已训练模型"}`}
          </small>
        </div>
        <Button
          type="submit"
          label="核对并推演"
          variant="primary"
          size="lg"
          isLoading={busy}
          isDisabled={!!errors.size || busy}
          endContent={<ChevronRight size={16} />}
        />
      </Card>
    </form>
  );
}
