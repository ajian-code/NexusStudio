"""Fixed historical budget via the optimizer shared by a Studio planning report."""

import json
import math
import re
import time
from datetime import date
from pathlib import Path

import cloud

SQL = Path(__file__).with_suffix(".sql").read_text()


def available(run):
    step = run["steps"][run["index"]]
    error = step.get("error", "")
    previous = run["steps"][run["index"] - 1]
    model = previous.get("result", {}).get("model", {})
    return (
        step["method"] == "infer_model"
        and all(
            x in error
            for x in ("msp_execute_connector", "SUM", "Argument types: STRING")
        )
        and previous["method"] == "run_model_scenario_planning"
        and model.get("model_scenario_planning_state")
        == "MODEL_SCENARIO_PLANNING_STATE_COMPLETED"
        and bool(model.get("msp_bq_dataset_id"))
        and not run["mapping"].get("paid_rf_channels")
    )


def request_for(run):
    planned = run["steps"][run["index"] - 1]["result"]["model"]
    trained = next(s["result"] for s in run["steps"] if s["method"] == "get_model")
    if any(
        planned[k] != trained[k]
        for k in ("tenant_project_model_id", "version", "effective_training_period")
    ):
        raise ValueError("规划报告与训练模型不匹配")
    period = trained["effective_training_period"]
    return {
        "name": run["dataset"] + "/models/" + run.get("model_id", "baseline"),
        "dataset": planned["msp_bq_dataset_id"],
        "model": trained["tenant_project_model_id"],
        "version": trained["version"],
        "first": date(**period["first_date"]).isoformat(),
        "last": date(**period["last_date"]).isoformat(),
        "currency": run["config"]["currency"],
        "budget": run["budget"],
    }


def query(project, location, req):
    source = f"{project}.{req['dataset']}"
    if not re.fullmatch(r"[a-z][a-z0-9-]+\.msp_[a-zA-Z0-9_]+", source):
        raise ValueError("规划数据集名称无效")
    types = {
        "first": "DATE",
        "last": "DATE",
        "model": "STRING",
        "version": "INT64",
        "currency": "STRING",
        "budget": "FLOAT64",
    }
    return {
        "query": SQL.replace("__report__", source),
        "requestId": req["request_id"],
        "location": location,
        "useLegacySql": False,
        "useQueryCache": False,
        "maximumBytesBilled": "100000000",
        "timeoutMs": 30000,
        "parameterMode": "NAMED",
        "queryParameters": [
            {
                "name": key,
                "parameterType": {"type": kind},
                "parameterValue": {"value": str(req[key])},
            }
            for key, kind in types.items()
        ],
    }


def execute(run, step):
    project = run["config"]["project"]
    location = run["config"]["location"]
    url = f"https://bigquery.googleapis.com/bigquery/v2/projects/{project}/queries"
    with cloud.AuthorizedSession(cloud.credentials(project)) as session:
        if job := step.get("job_id"):
            res = session.get(f"{url}/{job}", params={"location": location}, timeout=50)
        else:
            if time.time() - step["started"] >= 900:
                raise ValueError("提交状态未确认，请先核实 BigQuery 作业，避免重复提交")
            res = session.post(
                url, json=query(project, location, step["request"]), timeout=65
            )
        res.raise_for_status()
        reply = res.json()
    ref = reply["jobReference"]
    if (
        ref["projectId"] != project
        or ref["location"] != location
        or (job and job != ref["jobId"])
    ):
        raise ValueError("BigQuery 作业与当前任务不匹配")
    step["job_id"] = ref["jobId"]
    if not reply["jobComplete"]:
        return None
    if reply.get("cacheHit") is not False:
        raise ValueError("未确认 Google 重新计算，请核对作业记录")
    if reply.get("totalRows") != "1":
        raise ValueError("未取得与训练期、原花费和渠道限制完全匹配的方案")
    result = json.loads(reply["rows"][0]["f"][0]["v"])
    rows = result["channel_results"]
    channels = sorted(c["channel"] for c in run["config"]["channels"])
    if sorted(r["channel_id"] for r in rows) != channels:
        raise ValueError("规划报告返回的渠道与模型不一致")
    for kind in ("optimized", "non_optimized"):
        metrics = result[kind + "_total_metrics"]
        if metrics["budget"] != run["budget"] or not all(
            math.isfinite(v) for v in metrics.values()
        ):
            raise ValueError("云端汇总金额或收益无效")
    result["source"] = {
        "method": "run_connector",
        "dataset": step["request"]["dataset"],
        "job_id": ref["jobId"],
        "cache_hit": reply["cacheHit"],
        "bytes_processed": int(reply["totalBytesProcessed"]),
        "location": location,
        "project": project,
    }
    return result
