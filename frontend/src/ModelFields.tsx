import { NumberInput } from "@astryxdesign/core/NumberInput";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Tip } from "./help/Fields";
import { modelSettings } from "./wizard/settings";
export { modelSettings, activeSettings } from "./wizard/settings";

export function Settings({
  keys,
  values,
  hasPrior,
  change,
  invalid,
}: {
  keys: string[];
  values: Record<string, string>;
  hasPrior: boolean;
  change: (values: Record<string, string>) => void;
  invalid: (key: string, state: boolean) => void;
}) {
  return (
    <div className="wiz-grid">
      {keys.map((key) => {
        const [label, options] = modelSettings[key];
        const value = values[key];
        const update = (next: string) => change({ ...values, [key]: next });
        const placeholder =
          hasPrior && key === "media_prior_type"
            ? "使用 Prior · ROI"
            : "云端默认";
        return (
          <div key={key} className="wiz-field">
            {options ? (
              <Selector
                label={label}
                hasClear
                value={value || null}
                width="100%"
                options={Object.entries(options).map(([value, label]) => ({
                  value,
                  label,
                }))}
                placeholder={placeholder}
                onChange={(v) => update(v || "")}
              />
            ) : (
              <NumberInput
                label={label}
                hasClear
                min={0}
                isIntegerOnly
                width="100%"
                placeholder={placeholder}
                value={value ? Number(value) : null}
                onChange={(v) => update(v == null ? "" : String(v))}
                onEntryErrorChange={(error) => invalid(key, !!error)}
              />
            )}
            <Tip name={`Hyperparameters.${key}`} label={label} />
          </div>
        );
      })}
    </div>
  );
}

export function ExecutionType({
  nodes,
  change,
}: {
  nodes: boolean;
  change: (nodes: boolean) => void;
}) {
  return (
    <div className="wiz-row">
      <SegmentedControl
        label="执行方式"
        value={nodes ? "nodes" : "auto"}
        onChange={(v) => change(v === "nodes")}
      >
        <SegmentedControlItem value="auto" label="自动完成" />
        <SegmentedControlItem value="nodes" label="按节点执行" />
      </SegmentedControl>
      <small>
        {nodes
          ? "准备数据后暂停，每一步完成后手动继续。"
          : "提交后可关闭页面，结果会自动取回。"}
        Google 云端操作可能产生费用。
      </small>
    </div>
  );
}
