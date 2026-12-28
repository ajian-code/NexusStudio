import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { ArrowRight, CalendarDays, SlidersHorizontal } from "lucide-react";
import { Compare } from "./Compare";
import { ReviewDialog } from "./Flow";
import { DetailDialog } from "./flow/components";
import { useWorkspace } from "./workspace";
import type { Run } from "./types";
import type { Range } from "./analysis/Chart";
import { usePlots, type Plots } from "./analysis/data";
import { Performance } from "./analysis/plots";
import {
  Contributions,
  Insights,
  Sales,
  SpendShares,
} from "./analysis/Overview";
import { Bubbles, Ranking, Response, Uncertainty } from "./analysis/Channels";
import "./analysis/style.css";

interface Props {
  run: Run;
  view: "overview" | "trend";
}
export function Analysis({ run, view }: Props) {
  const { data, error, isLoading } = usePlots(run);
  if (isLoading) return <Card role="status">正在读取模型图表…</Card>;
  const reason =
    error?.message ??
    (!data
      ? "该任务没有图表数据"
      : !data.sales.length || !data.channels.length
        ? "这份模型缺少销售额或渠道数据"
        : view === "overview" && data.sales.length < 2
          ? "至少需要两期销售数据"
          : "");
  if (!data || reason)
    return (
      <Card className="an-stack">
        <p role="alert">{reason}</p>
        <Button label="查看结果文件" href={`#${run.id}/folder`} />
      </Card>
    );
  return <Report key={run.id + data.sales.length} {...{ run, view, data }} />;
}

function Report({ run, view, data }: Props & { data: Plots }) {
  const { defaults } = useWorkspace();
  const { currency } = run.config;
  const [range, setRange] = useState<Range>([0, data.sales.length - 1]);
  const [hovered, hover] = useState<string>();
  const [channel, choose] = useState(data.channels[0].channel);
  const [frequency, setFrequency] = useState(false);
  const [dialog, open] = useState<"channel" | "reviews" | "compare">();
  const close = () => open(undefined);
  const active =
    data.channels.find((c) => c.channel === channel) ?? data.channels[0];
  const overview = view === "overview";
  const select = (name: string) => {
    choose(name);
    setFrequency(false);
    if (overview) open("channel");
  };
  const linked = { data, active, select, currency };
  const curve = (
    <Response
      {...linked}
      select={choose}
      frequency={frequency}
      setFrequency={setFrequency}
    />
  );
  return (
    <div className="nx-analysis an-stack">
      <div className="an-row">
        <CalendarDays size={16} />
        <small>
          训练期 · {data.dates[0]} 至 {data.dates.at(-1)}
        </small>
      </div>
      {overview ? (
        <>
          <div className="an-grid an-summary">
            <Sales {...{ data, currency, range, setRange }} />
            <Insights
              {...{ data, run, select, hover }}
              active={hovered}
              review={() => open("reviews")}
            />
          </div>
          <div className="an-grid an-panes">
            {!!data.contributions.length && (
              <Contributions {...{ data, currency, range }} />
            )}
            {!!data.pairs.length && <SpendShares {...{ data, select }} />}
          </div>
          {dialog === "channel" && (
            <DetailDialog title="渠道分析" onClose={close}>
              <div className="nx-analysis an-stack">
                {curve}
                <Button
                  label="对比所有渠道"
                  href={`#${run.id}/trend`}
                  onClick={close}
                />
              </div>
            </DetailDialog>
          )}
          {dialog === "reviews" && <ReviewDialog run={run} onClose={close} />}
          {dialog === "compare" && <Compare run={run} onClose={close} />}
        </>
      ) : (
        <>
          <div className="an-grid an-compare">
            <Ranking {...linked} />
            {curve}
          </div>
          <div className="an-grid an-panes">
            <Bubbles {...linked} />
            <Uncertainty {...linked} />
          </div>
        </>
      )}
      <Card className="an-card">
        <div className="an-row">
          <h2>渠道表现</h2>
          <small>全训练期</small>
          <span className="an-space" />
          {overview && (
            <>
              {defaults.versioning && (
                <Button
                  variant="ghost"
                  label="版本对比"
                  onClick={() => open("compare")}
                />
              )}
              <Button
                label="对比渠道"
                variant="ghost"
                icon={<ArrowRight size={16} />}
                href={`#${run.id}/trend`}
              />
              <Button
                label="预算推演"
                icon={<SlidersHorizontal size={16} />}
                href={`#${run.id}/tune`}
              />
            </>
          )}
        </div>
        <Performance
          channels={data.channels}
          {...{ currency, select, hover }}
          active={hovered ?? (overview ? undefined : active.channel)}
        />
      </Card>
    </div>
  );
}
