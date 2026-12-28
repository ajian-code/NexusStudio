import { useState, type ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import { MultiSelector } from "@astryxdesign/core/MultiSelector";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { Token } from "@astryxdesign/core/Token";
import type { Channel, FieldMapping } from "../types";
import { useWorkspace } from "../workspace";
import { Tip } from "../help/Fields";
import { Choice, Grid, Modal, Section } from "./Fields";
import { Recognition } from "./Recognition";
import {
  cleanMapping,
  emptyChannel,
  isReach,
  metricKeys,
  usedColumns,
  type StageProps,
} from "./draft";

const labels = {
  time_column: "日期列",
  kpi_column: "销售额列",
  controls: "影响销售的因素",
  treatments: "单独分析的活动",
  impressions_column: "展示次数",
  reach_column: "触达人数",
  frequency_column: "人均次数",
  spend_column: "投放花费",
};
const example = {
  time_column: "week",
  kpi_column: "revenue",
  channels: [
    {
      channel: "search",
      impressions_column: "search_impressions",
      spend_column: "search_spend",
    },
    {
      channel: "social",
      reach_column: "social_reach",
      frequency_column: "social_frequency",
      spend_column: "social_spend",
    },
  ],
};
interface Bucket {
  label: string;
  value: string;
  assign: (name: string) => void;
}
function Drop({
  assign,
  children,
}: {
  assign: (name: string) => void;
  children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  return (
    <div
      className="wiz-drop"
      data-over={over}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const key = e.dataTransfer.getData("text/plain");
        if (key) assign(key);
      }}
    >
      {children}
    </div>
  );
}
function ColumnPool({
  unused,
  targets,
}: {
  unused: string[];
  targets: Bucket[];
}) {
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState("");
  const shown = unused.filter((k) =>
    k.toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <Section
      title="未使用的列"
      summary={`${unused.length} 列`}
      open={unused.length > 0}
    >
      <div className="wiz-row">
        <TextInput
          label="搜索待分配字段"
          isLabelHidden
          placeholder="搜索字段"
          value={filter}
          onChange={setFilter}
          hasClear
        />
        <small>拖入对应字段，或点击列名选择用途 · {shown.length} 列</small>
      </div>
      <div className="wiz-row wiz-pool">
        {shown.map((name) => (
          <Button
            key={name}
            label={name}
            variant="secondary"
            draggable
            onDragStart={(e) => e.dataTransfer.setData("text/plain", name)}
            onClick={() => setSelected(name)}
          />
        ))}
      </div>
      {selected && (
        <Modal title={`分配列 · ${selected}`} close={() => setSelected("")}>
          <small>分配到已有内容的单列字段时将替换原列。</small>
          <div className="wiz-grid">
            {targets.map(({ label, value, assign }, i) => (
              <Button
                key={i}
                label={label + (value ? ` · ${value}` : "")}
                onClick={() => {
                  assign(selected);
                  setSelected("");
                }}
              />
            ))}
          </div>
        </Modal>
      )}
    </Section>
  );
}
export function Mapping({ draft: d, initial, update }: StageProps) {
  const { recentSources, openGuide } = useWorkspace();
  const [suggest, setSuggest] = useState(false);
  const [sample, setSample] = useState(false);
  const { mapping: m, plan, columns } = d;
  const recent = recentSources.filter(
    ({ config: c }) => c.project === d.project && c.location === d.location,
  );
  const names = [
    ...columns.filter((k) => /_spend$/i.test(k)).map((k) => k.slice(0, -6)),
    ...recent.flatMap(({ config }) => config.channels.map((c) => c.channel)),
  ];
  const currencies = [
    "USD",
    "CNY",
    "EUR",
    "GBP",
    "JPY",
    "HKD",
    "SGD",
    "AUD",
    "CAD",
    ...recent.map(({ config }) => config.currency),
  ];
  const used = new Set(usedColumns(cleanMapping(m)));
  const free = [...new Set(columns.filter((key) => key && !used.has(key)))];
  const known = d.local || !!initial.edit || columns.length > 0;
  const change = (patch: Partial<FieldMapping>) =>
    update({ mapping: { ...m, ...patch } });
  function edit(i: number, channel: Channel) {
    const channels = m.channels.map((current, j) =>
      i === j ? channel : current,
    );
    const excluded = d.excluded.map((name) =>
      name === m.channels[i].channel.trim() ? channel.channel.trim() : name,
    );
    update({ mapping: { ...m, channels }, excluded });
  }
  function metric(i: number, reach: boolean) {
    const old = m.channels[i];
    if (reach === isReach(old)) return;
    const { channel, spend_column } = old;
    const pair = plan?.alternatives[channel];
    edit(
      i,
      reach
        ? {
            channel,
            spend_column,
            reach_column: pair?.reach_column || "",
            frequency_column: pair?.frequency_column || "",
          }
        : {
            channel,
            spend_column,
            impressions_column: pair?.impressions_column || "",
          },
    );
  }
  const base = (["time_column", "kpi_column"] as const).map((key) => ({
    label: labels[key],
    value: m[key],
    assign: (value: string) => change({ [key]: value }),
  }));
  const factors = (["controls", "treatments"] as const).map((key) => ({
    key,
    label: labels[key],
    value: "",
    assign: (value: string) => change({ [key]: [...m[key], value] }),
  }));
  const metrics = m.channels.map((c, i) =>
    metricKeys(c).map((key) => ({
      key,
      label: labels[key],
      value: c[key] || "",
      assign: (value: string) => edit(i, { ...c, [key]: value }),
    })),
  );
  const targets = [
    ...base,
    ...factors,
    ...metrics.flatMap((fields, i) =>
      fields.map((x) => ({
        ...x,
        label: `${m.channels[i].channel || `渠道 ${i + 1}`} · ${x.label}`,
      })),
    ),
  ];
  const picker = ({ label, value, assign }: Bucket) => (
    <Drop key={label} assign={assign}>
      <Choice
        label={label}
        value={value}
        restricted={known}
        options={free}
        change={assign}
      />
    </Drop>
  );
  return (
    <>
      <div className="wiz-row">
        <h2>确认识别结果</h2>
        <span className="wiz-fill" />
        <Button
          variant="ghost"
          label="映射说明"
          onClick={() => openGuide("mapping")}
        />
        {!known && (
          <Button
            label="填入示例列名"
            variant="ghost"
            onClick={() => change(example)}
          />
        )}
        {d.sample.length > 0 && (
          <Button
            label="预览原表"
            variant="ghost"
            onClick={() => setSample(true)}
          />
        )}
        {!initial.edit && (
          <Button
            label={d.origin ? "重新识别" : "智能识别"}
            onClick={() => setSuggest(true)}
          />
        )}
      </div>
      <small>
        {[
          d.fileLabel || initial.task?.file_label || d.source,
          plan && `${plan.rows} 条记录`,
          d.origin || (d.dimension && "点「智能识别」应用配套文件"),
        ]
          .filter(Boolean)
          .join(" · ")}
      </small>
      {plan?.note && <small>{plan.note}</small>}
      {!!plan?.excluded.length && (
        <Section
          title="已排除的字段"
          summary={`${plan.excluded.length} 列 · ${plan.duplicate_count} 个重复项`}
        >
          <Grid columns={["字段", "原因"]} rows={plan.excluded} />
        </Section>
      )}
      <Section
        title="建模目标"
        summary={`${m.time_column || "日期"} · ${m.kpi_column || "销售额"} · ${d.currency}`}
        open
      >
        <div className="wiz-grid wiz-three">
          {base.map(picker)}
          <Choice
            label="货币"
            value={d.currency}
            options={currencies}
            change={(value) => update({ currency: value.toUpperCase() })}
          />
        </div>
      </Section>
      <Section title="广告渠道" summary={`${m.channels.length} 个渠道`} open>
        {m.channels.map((c, i) => {
          const pair = plan?.alternatives[c.channel];
          const range = pair && plan?.frequency_ranges[pair.frequency_column];
          return (
            <div className="wiz-channel wiz-stack" key={i}>
              <div className="wiz-row">
                <div className="wiz-grow">
                  <Choice
                    label="渠道名称"
                    value={c.channel}
                    options={names.filter(
                      (n) => !m.channels.some((ch) => ch.channel === n),
                    )}
                    change={(name) => edit(i, { ...c, channel: name })}
                  />
                </div>
                <SegmentedControl
                  label="投放指标"
                  value={isReach(c) ? "rf" : "media"}
                  onChange={(value) => metric(i, value === "rf")}
                >
                  <SegmentedControlItem value="media" label="展示次数" />
                  <SegmentedControlItem value="rf" label="人数和人均次数" />
                </SegmentedControl>
                <Tip name={isReach(c) ? "rf" : "media"} label="投放指标" />
                <Button
                  label="移除"
                  variant="ghost"
                  onClick={() =>
                    update({
                      mapping: {
                        ...m,
                        channels: m.channels.filter((_, j) => i !== j),
                      },
                      excluded: d.excluded.filter(
                        (name) => name !== c.channel.trim(),
                      ),
                    })
                  }
                />
              </div>
              <div className={isReach(c) ? "wiz-grid wiz-three" : "wiz-grid"}>
                {metrics[i].map(picker)}
              </div>
              {range && range[1] > 0 && (
                <small>
                  推算人均次数范围 · {range[0]} – {range[1]}
                </small>
              )}
            </div>
          );
        })}
        <div>
          <Button
            label="＋ 添加渠道"
            variant="secondary"
            onClick={() =>
              change({ channels: [...m.channels, emptyChannel()] })
            }
          />
        </div>
      </Section>
      <Section
        title="其他影响因素"
        summary={`${m.controls.length + m.treatments.length} 项`}
        open
      >
        <div className="wiz-grid">
          {factors.map(({ key, label, assign }) => (
            <Drop key={key} assign={assign}>
              {known ? (
                <MultiSelector
                  label={label}
                  value={m[key]}
                  options={[...m[key], ...free]}
                  onChange={(values) => change({ [key]: values })}
                  width="100%"
                  hasClear
                  hasSearch
                  triggerDisplay="badges"
                />
              ) : (
                <TextInput
                  label={label}
                  value={m[key].join(",")}
                  onChange={(value) =>
                    change({ [key]: value ? value.split(/[,，]/) : [] })
                  }
                  width="100%"
                  placeholder="多列用逗号分隔"
                />
              )}
              <small>
                {key === "controls"
                  ? "用于解释销售波动，如节假日"
                  : "要单独衡量的活动，如促销"}
              </small>
              {!known && (
                <div className="wiz-row">
                  {m[key].map(
                    (value, i) =>
                      value && (
                        <Token
                          key={i}
                          label={value}
                          onRemove={() =>
                            change({ [key]: m[key].filter((_, j) => j !== i) })
                          }
                        />
                      ),
                  )}
                </div>
              )}
            </Drop>
          ))}
        </div>
      </Section>
      {known && <ColumnPool unused={free} targets={targets} />}
      {sample && (
        <Modal
          title={`文件预览 · 前 ${d.sample.length} 行`}
          close={() => setSample(false)}
        >
          <Grid columns={d.columns} rows={d.sample} />
        </Modal>
      )}
      {suggest && (
        <Recognition
          draft={d}
          update={update}
          close={() => setSuggest(false)}
        />
      )}
    </>
  );
}
