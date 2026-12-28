"""One durable checkpoint per SDK action. Progress only after checking the reply."""

import hashlib
import json
import math
import re
import time
import uuid

from google.api_core.exceptions import InvalidArgument
from google.auth.exceptions import GoogleAuthError
from requests import HTTPError

import cloud
import report_budget

STEPS = [
    ("list_workspaces", "检查连接", 0),
    ("bigquery", "核对数据源", 0),
    ("create_workspace", "创建工作区", 1),
    ("get_workspace", "读取工作区", 1),
    ("generate_datasets", "确定数据范围", 2),
    ("get_dataset", "核对数据集", 2),
    ("preview_dataset", "预览前 5 行", 2),
    ("validate_dataset", "检查数据质量", 3),
    ("fetch_eda_result", "读取检查明细", 3),
    ("create_model", "创建模型", 4),
    ("download_model_spec", "核对训练设置", 4),
    ("train_model", "提交训练", 5),
    ("get_model", "读取训练状态", 5),
    ("list_model_artifacts", "获取结果清单", 6),
    ("infer_model", "预算推演", 7),
]
MODEL_TYPE = "ARTIFACT_TYPE_MODEL_INFERENCE_OBJECT"


def save(folder, run):
    tmp = folder / "state.tmp"
    tmp.write_text(json.dumps(run, ensure_ascii=False, allow_nan=False))
    tmp.replace(folder / "state.json")


def build_run(config, ident, rows):
    mapping, spec = config.requests(ident)
    parent = f"projects/{config.project}/locations/{config.location}"
    workspace = f"{parent}/workspaces/mw-{ident}"
    table = config.source if "." in config.source else f"{config.source}.mw_{ident}"
    return {
        "id": ident,
        "created": time.time(),
        "config": config.model_dump(mode="json"),
        "parent": parent,
        "workspace": workspace,
        "table": table,
        "columns": config.columns,
        "mapping": mapping,
        "spec": spec,
        "rows": rows,
        "files": [],
        "index": 0,
        "status": "ready",
        "steps": [{"method": m, "label": label, "group": g} for m, label, g in STEPS],
    }


def timing(run):
    """Sum SDK steps, excluding gaps between manual actions and separate budget runs."""
    now = time.time()
    groups = [0.0] * 8
    elapsed = []
    partial = set()
    for i, step in enumerate(run["steps"] + run.get("budget_history", [])):
        group = step["group"]
        start = step.get("started")
        end = step.get("finished") or step.get("stopped_at")
        if start and not end and i == run["index"] and i < len(run["steps"]):
            if run.get("execution") or run["status"] in ("running", "sending"):
                end = now
            elif step.get("error"):
                end = run.get("updated")
        if start and not end:
            partial.add(group)
        seconds = max(0, end - start - step.get("idle", 0)) if start and end else None
        if seconds is not None:
            groups[group] += seconds
        elapsed.append(seconds)
    return {
        "model": sum(groups[:7]),
        "budget": groups[7],
        "groups": groups,
        "steps": elapsed[: len(run["steps"])],
        "partial": sorted(partial),
    }


def bind_workspace(run, source):
    """A new model belongs to the original dataset. The workspace schema is immutable here."""
    ws = source["workspace"]
    ds = source.get("dataset", "")
    require(
        source["parent"] == run["parent"]
        and re.fullmatch(re.escape(run["parent"]) + r"/workspaces/[^/]+", ws)
        and re.fullmatch(re.escape(ws) + r"/datasets/[^/]+", ds),
        "原任务还没有可复用的数据集，请先完成原任务的数据准备",
    )
    require(
        source.get("validation") == "DATA_VALIDATION_STATE_SUCCEEDED",
        "原数据集尚未通过检查，请先处理原任务的数据问题",
    )
    schema = source["mapping"]
    proposed = run["mapping"]
    for key, title in (
        ("time_column", "日期列"),
        ("kpi_column", "销售额列"),
        ("currency_code", "币种"),
    ):
        require(
            proposed.get(key) == schema.get(key),
            f"{title}与原工作区不同。请恢复原设置，或从首页新建任务。",
        )
    for key, title in (
        ("paid_media_channels", "曝光渠道"),
        ("paid_rf_channels", "触达频次渠道"),
        ("control_columns", "控制变量"),
        ("non_media_treatment_channels", "非媒体活动"),
    ):
        for item in proposed.get(key, []):
            name = item if isinstance(item, str) else item["channel"]
            require(
                item in schema.get(key, []),
                f"{title} {name} 未在原工作区按此方式定义。请保留原字段映射，或从首页新建任务。",
            )
    run.update(
        workspace=ws,
        dataset=ds,
        table=source["table"],
        mapping=schema,
        model_id="v-" + run["id"],
        reuse_workspace=True,
        validation=source["validation"],
    )
    if "project_number" in source:
        run["project_number"] = source["project_number"]
    # Read-only resource checks replace upload, workspace creation and dataset generation.
    run["steps"] = [
        s
        for s in run["steps"]
        if s["method"]
        in {
            "list_workspaces",
            "get_workspace",
            "get_dataset",
            "preview_dataset",
            "fetch_eda_result",
        }
        or s["group"] >= 4
    ]


def model_name(run):
    return run["dataset"] + "/models/" + run.get("model_id", "baseline")


def request_for(run, step):
    m = step["method"]
    ws = run["workspace"]
    ds = run.get("dataset", "")
    title = run["config"]["title"]
    if m == "list_workspaces":
        return {"parent": run["parent"], "page_size": 1}
    if m == "bigquery":
        return {"table": run["table"], "columns": run["columns"], "rows": run["rows"]}
    if m == "create_workspace":
        return {
            "parent": run["parent"],
            "workspace_id": ws.split("/")[-1],
            "workspace": {"display_name": title, "v1_config": run["mapping"]},
        }
    if m in ("get_workspace", "generate_datasets"):
        return {"name": ws}
    if m == "create_dataset":
        return {
            "parent": ws,
            "dataset_id": "input",
            "dataset": step["generated_dataset"],
        }
    if m in ("get_dataset", "validate_dataset", "fetch_eda_result"):
        return {"name": ds}
    if m == "preview_dataset":
        return {"name": ds, "page_size": 5}
    if m == "create_model":
        return {
            "parent": ds,
            "model_id": run.get("model_id", "baseline"),
            "model": {"display_name": title, "model_spec": run["spec"]},
        }
    model = model_name(run)
    if m == "download_model_spec":
        return {"name": model, "spec_type": "MERGED"}
    if m == "list_model_artifacts":
        return {"parent": model, "page_size": 50}
    if m == "create_model_artifact":
        meta = step["artifact"]
        return {
            "parent": model,
            "model_artifact_id": meta["uid"].replace("_", "-"),
            "model_artifact": meta,
        }
    if m == "read_artifact_content":
        return {"name": step["artifact"]["name"]}
    if m == "infer_model":
        return {
            "name": model,
            "infer_parameters": step.get("parameters")
            or {
                "initial_budget": run.get("budget"),
                "flexible": False,
            },
        }
    return {"name": model}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_spec(expected, actual, path=""):
    for key, value in expected.items():
        got = actual.get(key)
        if isinstance(value, dict):
            check_spec(value, got or {}, path + key + ".")
        elif isinstance(value, list):
            match = (
                sorted(value) == sorted(got or [])
                if path == "feature_selection."
                else value == got
            )
            require(match, f"云端设置与提交不符：{path}{key}")
        else:
            require(
                got == value, f"云端设置不符：{path}{key}，预期 {value}，实际 {got}"
            )


def resource_name(run, item):
    name = item.get("name", "")
    match = re.fullmatch(r"projects/([0-9]+)(/locations/.+)", name)
    if not match:
        return name
    project = run["config"]["project"]
    if "project_number" not in run:
        run["project_number"] = cloud.project_number(project)
    require(match[1] == run["project_number"], "资源不属于当前 Google Cloud 项目")
    return f"projects/{project}{match[2]}"


def check_result(run, step, data):
    method = step["method"]
    source = run["mapping"]["aggregated_bigquery_table"]
    prefix = run["workspace"] + "/datasets/"
    if method in ("get_workspace", "create_workspace"):
        require(resource_name(run, data) == run["workspace"], "工作区不匹配")
        if method == "get_workspace":
            require(
                data.get("v1_config", {}).get("aggregated_bigquery_table") == source,
                "工作区数据源不符",
            )
            if run.get("reuse_workspace"):
                actual = data["v1_config"]
                for key in (
                    "time_column",
                    "kpi_column",
                    "currency_code",
                    "control_columns",
                    "paid_media_channels",
                    "paid_rf_channels",
                    "non_media_treatment_channels",
                ):
                    require(
                        (actual.get(key) or []) == (run["mapping"].get(key) or []),
                        "原工作区字段已变化，已停止重跑，请核对数据源",
                    )
            if run["config"].get("platform_prior"):
                expected = run["mapping"]["paid_media_channels"]
                require(
                    data["v1_config"].get("paid_media_channels") == expected,
                    "云端曝光渠道顺序或列名已变化，暂停应用 Prior",
                )
    elif method == "generate_datasets":
        candidates = data.get("datasets", [])
        require(
            len(candidates) == 1, f"返回 {len(candidates)} 份数据，请核对地区和数据范围"
        )
        candidate = candidates[0]
        part = candidate.get("workspace_slice", {})
        if candidate.get("name"):
            require(
                re.fullmatch(
                    re.escape(prefix) + r"[a-zA-Z0-9_-]+", resource_name(run, candidate)
                ),
                "数据集不属于本次工作区",
            )
            run["dataset"] = resource_name(run, candidate)
        else:
            require(
                part.get("source_bigquery_table") == source,
                "生成的数据范围与源表不一致",
            )
            # Rebuilding the slice loses the tenant ID and schema required by preview.
            run["steps"].insert(
                run["index"] + 1,
                {
                    "method": "create_dataset",
                    "group": 2,
                    "label": "保存数据集",
                    "generated_dataset": candidate,
                },
            )
    elif method == "create_dataset":
        require(
            resource_name(run, data) == prefix + step["request"]["dataset_id"],
            "数据集编号不匹配",
        )
        run["dataset"] = resource_name(run, data)
    elif method == "get_dataset":
        require(resource_name(run, data) == run["dataset"], "数据集不匹配")
        require(
            data.get("workspace_slice", {}).get("source_bigquery_table") == source,
            "未能确认数据集来源",
        )
        require(
            data.get("state") == "DATASET_STATE_ACTIVE",
            "数据集尚未就绪，请稍后重新查询",
        )
        if run.get("reuse_workspace"):
            require(
                data.get("data_validation_state") == "DATA_VALIDATION_STATE_SUCCEEDED",
                "原数据集当前未通过校验，已停止重跑",
            )
    elif method == "preview_dataset":
        require(data.get("rows") and data.get("big_query_fields"), "预览缺少行或列")
    elif method == "validate_dataset":
        ds = data["dataset"]
        require(resource_name(run, ds) == run["dataset"], "校验返回了其他数据集")
        run["validation"] = ds.get("data_validation_state")
    elif method == "fetch_eda_result":
        require(
            run.get("validation") == "DATA_VALIDATION_STATE_SUCCEEDED",
            "数据检查未全部通过，请查看检查明细并修正数据",
        )
    elif method in ("create_model", "get_model"):
        require(
            resource_name(run, data) == model_name(run),
            "模型编号不匹配",
        )
        if data.get("version"):
            run["cloud_version"] = data["version"]
        if method == "get_model":
            require(
                data.get("modeling_state") == "MODELING_STATE_TRAINED",
                "模型尚未训练完成，请稍后重新查询",
            )
    elif method == "download_model_spec":
        check_spec(run["spec"], data["model_spec"])
        if run.get("reuse_workspace"):
            chosen = run["spec"].get("feature_selection", {})
            actual = data["model_spec"].get("feature_selection", {})
            for key in (
                "paid_media_channels",
                "paid_rf_channels",
                "control_columns",
                "non_media_treatment_channels",
            ):
                require(
                    sorted(chosen.get(key, [])) == sorted(actual.get(key, [])),
                    "Google 返回的渠道或控制变量与本版本不符，已暂停训练",
                )
        if run["config"].get("platform_prior"):
            actual = data["model_spec"]["feature_selection"]["paid_media_channels"]
            require(
                actual == run["spec"]["feature_selection"]["paid_media_channels"],
                "曝光渠道顺序与 Prior 不符，已暂停训练",
            )
    elif method == "create_model_artifact":
        req = step["request"]
        expected = req["parent"] + "/artifacts/" + req["model_artifact_id"]
        require(
            resource_name(run, data) == expected
            and data.get("uid") == req["model_artifact"]["uid"],
            "文件登记结果不匹配",
        )
    elif method == "list_model_artifacts":
        files = data["files"]
        base = step["request"]["parent"] + "/artifacts/"
        # Model metadata has tenant UIDs. Only registered artifacts have readable names.
        model = next(s["result"] for s in run["steps"] if s["method"] == "get_model")
        indexed = {item.get("uid") for item in files}
        missing = [
            f
            for f in model.get("model_artifacts", [])
            if f.get("uid") and f["uid"] not in indexed
        ]
        if missing:
            require(not step.get("recheck"), "云端登记尚未同步，请重新查询清单")
            registered = {
                s["result"]["uid"]
                for s in run["steps"]
                if s["method"] == "create_model_artifact" and s.get("finished")
            }
            pending = []
            for f in missing:
                require(
                    re.fullmatch(r"[a-z][a-z0-9_-]{0,61}[a-z0-9]", f["uid"]),
                    "文件编号无效",
                )
                if f["uid"] not in registered:
                    pending.append(
                        {
                            "method": "create_model_artifact",
                            "group": 6,
                            "label": "登记 " + f.get("display_name", f["uid"]),
                            "artifact": f,
                        }
                    )
                    registered.add(f["uid"])
            pending.append(
                {
                    "method": "list_model_artifacts",
                    "group": 6,
                    "label": "确认结果清单",
                    "recheck": True,
                }
            )
            run["steps"][-1:-1] = pending
            return
        require(files, "结果清单为空，请稍后重试")
        require(len({f["name"] for f in files}) == len(files), "云端文件编号重复")
        pending = []
        for item in files:
            require(
                re.fullmatch(re.escape(base) + r"[^/]+", resource_name(run, item)),
                "结果文件不属于当前模型",
            )
            kind = item.get("type_", item.get("type", "UNKNOWN"))
            pending.append(
                {
                    "method": "read_artifact_content",
                    "label": "下载 "
                    + (item.get("display_name") or kind.removeprefix("ARTIFACT_TYPE_")),
                    "group": 6,
                    "artifact": item,
                    "kind": kind,
                }
            )
        run["steps"][-1:-1] = pending
        run["has_model"] = any(s["kind"] == MODEL_TYPE for s in pending)
    elif method == "run_model_scenario_planning":
        model = data["model"]
        require(
            resource_name(run, model) == step["request"]["name"],
            "情景规划返回了其他模型",
        )
        require(
            model.get("model_scenario_planning_state")
            == "MODEL_SCENARIO_PLANNING_STATE_COMPLETED",
            "云端尚未完成情景规划",
        )
    elif method in {"infer_model", "run_connector"}:
        rows = data.get("channel_results", [])
        require(
            rows
            and "optimized_total_metrics" in data
            and "non_optimized_total_metrics" in data,
            "推演结果缺少渠道或汇总",
        )
        expected = sorted(c["channel"] for c in run["config"]["channels"])
        require(
            sorted(r.get("channel_id", "") for r in rows) == expected,
            "推演渠道与模型不一致",
        )
        for kind in ("optimized", "non_optimized"):
            amounts = [float(r.get(kind + "_spend", 0)) for r in rows]
            budget = data[kind + "_total_metrics"].get("budget", 0)
            require(
                budget > 0
                and math.isfinite(budget)
                and all(math.isfinite(x) and x >= 0 for x in amounts)
                and round(math.fsum(amounts), 2) == round(budget, 2),
                "渠道分配合计与 Google 返回的总额不符",
            )
        if step.get("parameters", {}).get("flexible"):
            return
        # Native optimization can leave a small remainder on its spend grid.
        allocated = data["optimized_total_metrics"]["budget"]
        requested = run.get("budget") or data["non_optimized_total_metrics"]["budget"]
        remainder = round(requested - allocated, 2)
        limit = requested * 0.001 if method == "infer_model" else 0
        require(
            0 <= remainder <= limit, "云端分配超出预算或未分配余额过大，请核对原始回执"
        )


def store_file(folder, run, step, body):
    meta = step["artifact"]
    expected = int(meta.get("size_bytes", 0))
    require(
        body and (not expected or expected == len(body)),
        "文件为空或长度不符，请重新下载",
    )
    ext = {
        "text/html": "html",
        "application/json": "json",
        "application/pdf": "pdf",
        "text/csv": "csv",
        "application/netcdf": "nc",
        "application/x-netcdf": "nc",
        "image/png": "png",
        "application/zip": "zip",
    }.get(meta.get("mime_type", "").split(";")[0], "bin")
    if step["kind"] == MODEL_TYPE and meta.get("mime_type") == "application/x-protobuf":
        ext = "binpb"
    kind = step["kind"].removeprefix("ARTIFACT_TYPE_").lower()
    require(re.fullmatch("[a-z0-9_]+", kind), "未知文件类型")
    filename = f"{run['index']:02}-{kind}.{ext}"
    tmp = folder / "download.part"
    tmp.write_bytes(body)
    tmp.replace(folder / filename)
    info = {
        "file": filename,
        "bytes": len(body),
        "sha256": hashlib.sha256(body).hexdigest(),
    }
    run["files"].append(info)
    return info


def can_retry_inference(run):
    if run["status"] != "stopped":
        return False
    step = run["steps"][run["index"]]
    return bool(
        step["method"] == "infer_model"
        and step.get("operation")
        and step.get("error")
        and not step.get("cancel")
        and "result" not in step
    )


def can_use_report(run):
    if not can_retry_inference(run) or not run.get("budget"):
        return False
    params = run["steps"][run["index"]].get("parameters", {})
    return not (
        params.get("flexible")
        or params.get("start_date")
        or params.get("channel_constraints")
    ) and report_budget.available(run)


def error_text(exc):
    if "SCENARIO_PLANNING_NOT_COMPLETED" in str(exc):
        return "请先完成情景规划，再继续预算推演（SCENARIO_PLANNING_NOT_COMPLETED）"
    if isinstance(exc, GoogleAuthError):
        return "Google 授权不可用。请点顶部头像重新登录，再核对项目。"
    if isinstance(exc, HTTPError):
        return f"BigQuery 请求失败（HTTP {exc.response.status_code}），请检查数据集、区域和权限。"
    message = re.sub(
        r"(?i)(bearer\s+|access_token=|refresh_token=)\S+", r"\1***", str(exc)
    )
    job = re.search(r"Job ID:\s*([A-Za-z0-9_-]+)", message)
    if job and isinstance(exc, cloud.OperationFailed):
        return f"BigQuery Job ID: {job[1]}\n" + message[: job.start()][:800]
    return message[:800]


def advance(folder, run, action):
    step = run["steps"][run["index"]]
    m = step["method"]
    if action.use_report:
        require(can_use_report(run), "当前任务不适用规划报告推演")
    if run["status"] == "stopped":
        require(
            can_retry_inference(run)
            and action.approve
            and not action.cancel
            and action.budget == run["budget"],
            "请确认按原预算重试云端推演",
        )
        run.setdefault("budget_history", []).append(step)
        if action.use_report:
            m = "run_connector"
            step = {"method": m, "label": "Google 规划报告推演", "group": 7}
        else:
            step = {
                key: step[key]
                for key in ("method", "label", "group", "parameters")
                if key in step
            }
        run["steps"][run["index"]] = step
    if action.cancel:
        require(
            step.get("operation") and not step.get("cancel"), "当前没有可取消的操作"
        )
        cloud.studio_call(run, "cancel_operation", {"name": step["operation"]}, {})
        step["cancel"] = True
        run["status"] = "running"
        save(folder, run)
        return
    if m == "infer_model" and not step.get("operation"):
        budget = run.get("budget") or action.budget
        require((budget or "parameters" in step) and action.approve, "请确认推演参数")
        run["budget"] = budget
        previous = run["steps"][run["index"] - 1]
        if previous["method"] != "run_model_scenario_planning" and (
            "request" not in step
            or "SCENARIO_PLANNING_NOT_COMPLETED" in step.get("error", "")
        ):
            if "request" in step:
                step["rejected_request"] = {
                    key: step.pop(key)
                    for key in ("request", "error", "started", "attempts")
                }
            m = "run_model_scenario_planning"
            step = {"method": m, "label": "准备情景规划", "group": 7}
            run["steps"].insert(run["index"], step)
    if "request" not in step:
        req = (
            report_budget.request_for(run)
            if m == "run_connector"
            else request_for(run, step)
        )
        if m in cloud.LONG or m == "run_connector":
            req["request_id"] = str(uuid.uuid4())
        step.update(request=req, started=time.time())
    if (
        m in cloud.LONG
        and not step.get("operation")
        and time.time() - step["started"] >= 3600
    ):
        raise ValueError(
            "提交状态未确认且已超过一小时，请到 Google 核实原任务，避免重复提交"
        )
    stopped = step.pop("stopped_at", None) or (
        run.get("updated") if step.get("error") else None
    )
    if stopped and step.get("started"):
        step["idle"] = step.get("idle", 0) + max(0, time.time() - stopped)
    step.pop("error", None)
    step["attempts"] = step.get("attempts", 0) + 1
    run["status"] = "sending"
    save(folder, run)
    try:
        if m == "run_connector":
            data = report_budget.execute(run, step)
        elif m == "bigquery":
            data = cloud.bigquery(run, folder, step)
        else:
            data = cloud.studio_call(run, m, step["request"], step)
        if data is None:
            run["status"] = "running"
        elif step.get("cancel"):
            run["status"] = "stopped"
            step["error"] = "取消时云端已完成，工作台已停止后续步骤"
        else:
            if m == "read_artifact_content":
                data = store_file(folder, run, step, data)
            step["result"] = data
            check_result(run, step, data)
            step["finished"] = time.time()
            run["index"] += 1
            run["status"] = "ready" if run["index"] < len(run["steps"]) else "done"
    except InvalidArgument as exc:
        step["error"] = error_text(exc)
        run["status"] = (
            "stopped" if step["group"] == 7 and not step.get("operation") else "error"
        )
    except cloud.OperationFailed as exc:
        step["error"] = error_text(exc)
        run["status"] = "stopped"
    except Exception as exc:
        step["error"] = error_text(exc)
        run["status"] = "error"
    if run["status"] in {"error", "stopped"}:
        step["stopped_at"] = time.time()
    save(folder, run)
