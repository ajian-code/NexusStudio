import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@astryxdesign/core/Button";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { usePlots } from "../analysis/data";
import { api, saveData } from "../controllers/api";
import { useWorkspace } from "../workspace";
import type { Catalog } from "./catalog";
import { example, parseRequest, type Parameters } from "./examples";
import { FieldList, JsonHelp, Tip } from "./Fields";

const format = (data: unknown) => JSON.stringify(data, null, 2);

interface ResponseData {
  operation?: string;
  next_page_token?: string;
  http_body?: { data?: string };
}

interface SdkProps {
  catalog: Catalog;
  method: string;
  title: string;
  jump: (key: string) => void;
}

export function Sdk({ catalog, method, title, jump }: SdkProps) {
  const { identity, run, project, location } = useWorkspace();
  const selectedProject = run?.config.project || project;
  const operationKey = ["sdk-operation", identity, selectedProject, run?.id];
  const client = useQueryClient();
  const type = catalog.requests[method];
  const usesBudget = catalog.schemas[type].some(
    (field) => field.name === "infer_parameters",
  );
  const plots = usePlots(usesBudget ? run : undefined);
  function makeExample() {
    return format(
      example(method, catalog, {
        run,
        project: selectedProject,
        location,
        pastSpend: plots.data?.pastSpend,
        operation: client.getQueryData<string>(operationKey),
      }),
    );
  }
  const [draft, setDraft] = useState<string | null>(() =>
    plots.isLoading ? null : makeExample(),
  );
  const [issue, setIssue] = useState("");
  const [review, setReview] = useState<Parameters | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const write = !catalog.reads.includes(method);
  const destructive = /delete|cancel/.test(method);
  const rpc = useMutation({
    mutationKey: ["sdk-call", identity, selectedProject, run?.id],
    retry: false,
    gcTime: 0,
    mutationFn: (parameters: Parameters) =>
      api<ResponseData>("sdk", {
        task: run?.id,
        project: selectedProject || undefined,
        method,
        parameters,
        confirm: write ? method : "",
      }),
    onSuccess: (data) => {
      if (data.operation) client.setQueryData(operationKey, data.operation);
    },
  });
  const input = draft ?? makeExample();
  function send(text: string) {
    setIssue("");
    try {
      const parameters = parseRequest(text);
      if (write) {
        setConfirmation("");
        setReview(parameters);
      } else rpc.mutate(parameters);
    } catch (error) {
      setIssue(String(error instanceof Error ? error.message : error));
    }
  }
  const result = rpc.data;
  const raw = result ? format(result) : "";
  const body = result?.http_body?.data;
  function download() {
    if (!body) return;
    try {
      const bytes = Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0));
      saveData(new Blob([bytes]), method + ".bin");
    } catch {
      setIssue("无法解码云端返回的文件，请下载 JSON 核对原始内容。");
    }
  }
  const cancel = () => setReview(null);
  return (
    <>
      <h1>{title}</h1>
      <code>{method}</code>
      <p>
        {selectedProject || "请先选择任务"} ·{" "}
        {write ? "会修改云端或启动计算，可能产生费用" : "只读请求"}
      </p>
      <Collapsible
        trigger="请求字段与可选值"
        defaultIsOpen={false}
        className="nx-guide-group"
      >
        <FieldList type={type} schemas={catalog.schemas} />
      </Collapsible>
      <div className="nx-guide-actions">
        请求参数 · JSON
        <Tip name="rpcInput" label="请求参数" />
      </div>
      <TextArea
        controlClassName="nx-sdk-input"
        label="请求参数 · JSON"
        isLabelHidden
        hasSpellCheck={false}
        rows={9}
        value={input}
        isReadOnly={rpc.isPending}
        onChange={setDraft}
      />
      <JsonHelp type={type} value={input} />
      <div className="nx-guide-actions">
        <Button
          variant="primary"
          label={write ? "核对并提交" : "发送查询"}
          isDisabled={rpc.isPending}
          isLoading={rpc.isPending}
          onClick={() => send(input)}
        />
        <Button
          label="恢复示例"
          isDisabled={rpc.isPending}
          onClick={() => {
            setDraft(makeExample());
            setIssue("");
            rpc.reset();
          }}
        />
      </div>
      {issue && <p role="alert">{issue}</p>}
      {rpc.isPending && <p role="status">正在请求 Google…</p>}
      {rpc.error && <p role="alert">{rpc.error.message}</p>}
      {result && (
        <>
          <h3 role="status">云端返回</h3>
          <div className="nx-guide-actions">
            <Button
              label="下载 JSON"
              onClick={() => saveData(result, method + ".json")}
            />
            {result.operation && (
              <Button
                label="查询进度 →"
                onClick={() => jump("get_operation")}
              />
            )}
            {result.next_page_token && (
              <Button
                label="下一页"
                onClick={() => {
                  const next = format({
                    ...rpc.variables,
                    page_token: result.next_page_token,
                  });
                  setDraft(next);
                  send(next);
                }}
              />
            )}
            {body && <Button label="下载原文件" onClick={download} />}
          </div>
          <pre>{raw.length > 10000 ? raw.slice(0, 10000) + "…" : raw}</pre>
        </>
      )}
      {review && (
        <Dialog isOpen purpose="form" width={540} onOpenChange={cancel}>
          <DialogHeader
            title={`${title} · ${selectedProject}`}
            onOpenChange={cancel}
          />
          <div className="nx-sdk-review">
            <p>将调用 Google，可能产生费用。请核对当前请求。</p>
            <code>{method}</code>
            <pre>{format(review)}</pre>
            {destructive && (
              <TextInput
                label={`此操作可能不可恢复。输入 ${method} 确认`}
                value={confirmation}
                onChange={setConfirmation}
              />
            )}
            <div className="nx-guide-actions">
              <Button label="取消" onClick={cancel} />
              <Button
                label="确认提交"
                variant="primary"
                isDisabled={destructive && confirmation !== method}
                onClick={() => {
                  cancel();
                  rpc.mutate(review);
                }}
              />
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
