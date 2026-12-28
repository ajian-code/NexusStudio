import { Fragment, useState } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useWorkspace } from "./workspace";
import { hasModel } from "./flow/status";
import { useCatalog } from "./help/catalog";
import { Deprecated, FieldList } from "./help/Fields";
import { Sdk } from "./help/Sdk";
import { tutorials } from "./help/tutorials";
import "./help/help.css";

export { JsonHelp, Tip } from "./help/Fields";

interface GuideProps {
  onClose: () => void;
  deprecated?: boolean;
  initialChapter?: string;
}

const links: Record<string, [string, string]> = {
  start: ["home", "打开建模首页"],
  mapping: ["new", "返回建模配置"],
  train: ["parameters", "查看全部参数"],
  results: ["overview", "查看模型概览"],
  plan: ["tune", "打开预算推演"],
  recovery: ["home", "查看最近任务"],
  api: ["list_workspaces", "查询工作区"],
};

function Tutorial({
  chapter,
  jump,
  close,
}: {
  chapter: string;
  jump: (key: string) => void;
  close: () => void;
}) {
  const { run } = useWorkspace();
  const [title, intro, steps] = tutorials[chapter];
  const [target, label] = links[chapter];
  const modelView = target === "overview" || target === "tune";
  const guideLink = target === "parameters" || target === "list_workspaces";
  const ready = !modelView || hasModel(run);
  const href = ready
    ? modelView
      ? `#${run?.id}/${target}`
      : `#${target}`
    : "#home";
  return (
    <>
      <h1>{title}</h1>
      <p>{intro}</p>
      {steps.map(([step, text], index) => (
        <Fragment key={step}>
          <h3>
            {index + 1}. {step}
          </h3>
          <p>{text}</p>
        </Fragment>
      ))}
      <Button
        label={`${ready ? label : "从首页选择已完成模型"} →`}
        variant="primary"
        href={guideLink ? undefined : href}
        onClick={guideLink ? () => jump(target) : close}
      />
    </>
  );
}

function contextualChapter(view: string) {
  if (view === "tune") return "plan";
  if (["overview", "folder", "check", "trend"].includes(view)) return "results";
  return "start";
}

export function Guide({ onClose, deprecated, initialChapter }: GuideProps) {
  const { defaults, view, run, identity, project } = useWorkspace();
  const [query, setQuery] = useState("");
  const [topic, setTopic] = useState(
    deprecated ? "deprecated" : initialChapter || contextualChapter(view),
  );
  const { data, isLoading, isError, refetch } = useCatalog(
    defaults.sdk_available,
  );
  const busy =
    useIsMutating({
      mutationKey: [
        "sdk-call",
        identity,
        run?.config.project || project,
        run?.id,
      ],
    }) > 0;
  const groups: Record<string, Record<string, string>> = {
    使用步骤: Object.fromEntries(
      Object.entries(tutorials).map(([id, [title]]) => [id, title]),
    ),
    建模参考: { parameters: "完整参数目录", deprecated: "弃用参数" },
    ...data?.groups,
  };
  const keyword = query.trim().toLowerCase();
  const matches = Object.entries(groups)
    .map(([group, items]) => ({
      group,
      items: Object.entries(items).filter(([id, label]) =>
        [group, label, id, tutorials[id]?.[1]]
          .join(" ")
          .toLowerCase()
          .includes(keyword),
      ),
    }))
    .filter(({ items }) => items.length);
  const title = Object.values(groups).find((items) =>
    Object.hasOwn(items, topic),
  )?.[topic];
  function jump(key: string) {
    setQuery("");
    setTopic(key);
  }
  function close() {
    if (!busy) onClose();
  }
  function article() {
    if (Object.hasOwn(tutorials, topic))
      return <Tutorial chapter={topic} jump={jump} close={close} />;
    if (isLoading) return <p role="status">读取 SDK 目录…</p>;
    if (!data) return <p>尚未读到 SDK 目录，请检查本机服务后重新打开指南。</p>;
    if (topic === "deprecated") return <Deprecated schemas={data.schemas} />;
    if (topic === "parameters")
      return (
        <>
          <h1>完整参数目录</h1>
          <Button
            label="查看弃用参数 →"
            variant="ghost"
            onClick={() => jump("deprecated")}
          />
          <p>
            点击参数组逐层查看。JSON 示例只设置最大滞后期，8 表示向前考虑 8
            个时间单位。实际可用组合取决于输入数据与 Google 校验。
          </p>
          <pre>{'{"hyperparameters":{"max_lag":8}}'}</pre>
          <FieldList type={data.model} schemas={data.schemas} />
        </>
      );
    if (!title || !data.requests[topic]) return <p>没有匹配项</p>;
    return <Sdk catalog={data} method={topic} title={title} jump={jump} />;
  }
  return (
    <Dialog
      isOpen
      width={1060}
      maxHeight="94dvh"
      purpose={busy ? "required" : "info"}
      onOpenChange={close}
    >
      <DialogHeader
        title="Nexus Studio 使用指南"
        hasDivider
        onOpenChange={busy ? undefined : close}
      />
      <div className="nx-guide">
        <aside>
          <TextInput
            type="search"
            label="搜索指南"
            isLabelHidden
            placeholder="搜索步骤或 SDK 方法"
            hasClear
            value={query}
            onChange={setQuery}
            onKeyDown={(event) => {
              const first = matches[0]?.items[0]?.[0];
              if (
                event.key === "Enter" &&
                !event.nativeEvent.isComposing &&
                first &&
                !busy
              )
                setTopic(first);
            }}
          />
          <nav aria-label="指南目录">
            {matches.map(({ group, items }) => (
              <Fragment key={group}>
                <h3>{group}</h3>
                {items.map(([id, label]) => (
                  <Button
                    key={id}
                    label={label}
                    variant="ghost"
                    size="sm"
                    className="nx-guide-topic"
                    aria-current={id === topic ? "page" : undefined}
                    isDisabled={busy}
                    onClick={() => setTopic(id)}
                  />
                ))}
              </Fragment>
            ))}
            {!matches.length && <p>没有匹配项</p>}
            {isError && (
              <>
                <p role="alert">SDK 目录加载失败，重新打开可重试。</p>
                <Button label="重试" onClick={() => void refetch()} />
              </>
            )}
          </nav>
        </aside>
        <article
          key={[identity, run?.config.project || project, run?.id, topic].join(
            "/",
          )}
          aria-label={title}
        >
          {article()}
        </article>
      </div>
    </Dialog>
  );
}
