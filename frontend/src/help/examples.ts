import type { Run } from "../types";
import type { Catalog } from "./catalog";

export type Parameters = Record<string, unknown>;

interface ExampleContext {
  run?: Run;
  project: string;
  location: string;
  operation?: string;
  pastSpend?: number | null;
}

export function example(
  key: string,
  catalog: Catalog,
  context: ExampleContext,
): Parameters {
  const { run, operation, pastSpend } = context;
  const prior = run?.steps.find(
    (step) => step.method === key && step.request,
  )?.request;
  if (key === "get_operation" && operation) return { name: operation };
  if (prior && catalog.reads.includes(key)) return { ...prior };
  if (prior && (key === "create_model" || key === "create_workspace")) {
    const id =
      key === "create_model"
        ? { model_id: "<新模型编号>" }
        : { workspace_id: "<新工作区编号>" };
    return {
      ...prior,
      ...id,
      request_id: crypto.randomUUID(),
      validate_only: true,
    };
  }

  const project = "projects/" + (context.project || "<项目>");
  const location =
    run?.parent || project + "/locations/" + (context.location || "<区域>");
  const workspace = run?.workspace || location + "/workspaces/<工作区>";
  const dataset = run?.dataset || workspace + "/datasets/<数据集>";
  const model = dataset + "/models/" + (run?.model_id || "baseline");
  const artifact = run?.steps.find((s) => s.method === "read_artifact_content")
    ?.artifact?.name;
  const group =
    Object.keys(catalog.groups).find((name) => catalog.groups[name][key]) ?? "";
  const resources: Record<string, string> = {
    工作区: workspace,
    数据集: dataset,
    模型: model,
    预算推演: model,
    结果文件: artifact || model + "/artifacts/<文件>",
    汇总曲线: workspace + "/aggcurves/<曲线>",
  };
  const parents: Record<string, string> = {
    工作区: location,
    数据集: workspace,
    模型: dataset,
    结果文件: model,
    汇总曲线: workspace,
  };
  let target = resources[group] || location;
  if (key === "generate_datasets") target = workspace;
  else if (key === "list_locations") target = project;
  else if (key === "list_operations") target = location;
  else if (key.endsWith("_operation")) {
    target =
      operation ||
      run?.steps.findLast((step) => step.operation)?.operation ||
      location + "/operations/<编号>";
  }

  const req: Parameters = {};
  for (const field of catalog.schemas[catalog.requests[key]]) {
    const { name } = field;
    if (name === "name") req.name = target;
    else if (name === "parent") req.parent = parents[group];
    else if (name === "validate_only") req.validate_only = true;
    else if (name === "update_mask") req.update_mask = "displayName";
    else if (name === "requests") {
      const sub = key.slice(6, -1);
      req.requests = [
        catalog.requests[sub] ? example(sub, catalog, context) : {},
      ];
    } else if (name === "names") req.names = ["<资源名>"];
    else if (name === "infer_parameters")
      req.infer_parameters = {
        initial_budget: run?.budget || pastSpend || null,
        flexible: false,
      };
    else if (name.endsWith("_id") && name !== "request_id")
      req[name] = "<新资源编号>";
    else if (field.ref)
      req[name] = key.startsWith("update_")
        ? { name: target, display_name: "<新名称>" }
        : {};
  }
  return req;
}

export function parseRequest(text: string): Parameters {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") {
    throw Error("请检查 JSON 的引号、逗号和括号");
  }
  if (/<[^>]+>/.test(JSON.stringify(parsed)))
    throw Error("请替换尖括号内的示例内容");
  return parsed as Parameters;
}
