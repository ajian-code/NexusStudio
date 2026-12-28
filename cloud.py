"""Google SDK and BigQuery transport. No credentials are stored in run records."""

import json
import re
import time
from urllib.parse import quote

from google.api_core import exceptions
from google.auth.transport.requests import AuthorizedSession
from google.cloud import meridian_v1alpha as sdk
from google.protobuf.json_format import MessageToDict, ParseDict

from google_accounts import credentials

LONG = {
    "create_workspace": sdk.Workspace,
    "generate_datasets": sdk.GenerateDatasetsResponse,
    "create_dataset": sdk.Dataset,
    "validate_dataset": sdk.ValidateDatasetResponse,
    "create_model": sdk.Model,
    "create_model_artifact": sdk.ModelArtifact,
    "train_model": sdk.TrainModelResponse,
    "run_model_scenario_planning": sdk.RunModelScenarioPlanningResponse,
    "infer_model": sdk.InferModelResponse,
}


def as_dict(message):
    return MessageToDict(type(message).pb(message), preserving_proto_field_name=True)


def read_operation(client, name, method):
    # v1alpha REST can return a v1main Any tag. Accept only this method's result.
    transport = client.transport
    response = transport._session.get(
        f"{transport._host}/v1alpha/{quote(name, safe='/')}", timeout=40
    )
    if not response.ok:
        raise exceptions.from_http_response(response)
    data = response.json()
    if data.get("name") != name:
        raise ValueError("云端操作编号不匹配")
    if not data.get("done"):
        return None
    if "error" in data:
        raise OperationFailed(str(data["error"].get("message", "云端任务失败")))
    body = data["response"]
    cls = LONG[method]
    tag = "type.googleapis.com/" + cls.pb().DESCRIPTOR.full_name
    if body.pop("@type", "") not in (tag, tag.replace(".v1alpha.", ".v1main.")):
        raise ValueError("云端操作返回类型不匹配")
    msg = cls()
    ParseDict(body, cls.pb(msg), ignore_unknown_fields=True)
    return as_dict(msg)


class OperationFailed(ValueError):
    pass


def studio_call(run, method, request, receipt):
    project = run["config"]["project"]
    with sdk.MeridianClient(
        credentials=credentials(project), transport="rest"
    ) as client:
        if method == "cancel_operation":
            client.cancel_operation(request=request, timeout=30, retry=None)
            return {}
        if receipt.get("operation"):
            result = read_operation(client, receipt["operation"], method)
            if method == "train_model":
                if result is not None:
                    run["training_state"] = "MODELING_STATE_TRAINED"
                elif time.time() - run.get("training_checked", 0) >= 25:
                    run["training_checked"] = time.time()
                    try:
                        model = client.get_model(
                            request={"name": request["name"]}, timeout=10, retry=None
                        )
                        run["training_state"] = as_dict(model).get("modeling_state")
                    except (exceptions.GoogleAPIError, OSError):
                        # Progress metadata is optional. The original operation is authoritative.
                        run.pop("training_state", None)
            return result
        response = getattr(client, method)(
            request=request,
            timeout=180 if method == "read_artifact_content" else 45,
            retry=None,
        )
        if method in LONG:
            name = response.operation.name
            if not re.fullmatch(
                r"projects/[^/]+/locations/[^/]+/operations/[A-Za-z0-9_.:-]+", name
            ):
                raise ValueError("未收到可追踪的操作编号，请核实云端记录")
            receipt["operation"] = name
            return None
        if method == "list_workspaces":
            return {"count_on_first_page": len(next(response.pages).workspaces)}
        if method == "preview_dataset":
            return as_dict(next(response.pages))
        if method == "list_model_artifacts":
            return {"files": [as_dict(item) for item in response]}
        if method == "read_artifact_content":
            return response.http_body.data
        return as_dict(response)


def table_info(session, project, source):
    dataset, table = source.split(".")
    url = f"https://bigquery.googleapis.com/bigquery/v2/projects/{project}/datasets/{dataset}/tables/{table}"
    res = session.get(url, timeout=30)
    res.raise_for_status()
    info = res.json()
    if info.get("type") != "TABLE":
        raise ValueError("请选择 BigQuery 实体表")
    return info


def bigquery(run, folder, receipt):
    """Use a stable job ID and a new destination table. Never overwrite source data."""
    config = run["config"]
    project = config["project"]
    location = config["location"]
    dataset, table = run["table"].split(".")
    base = f"https://bigquery.googleapis.com/bigquery/v2/projects/{project}"
    with AuthorizedSession(credentials(project)) as session:
        if "." in config["source"]:
            info = table_info(session, project, config["source"])
            columns = {f["name"] for f in info["schema"]["fields"]}
            missing = set(run["columns"]) - columns
            if missing:
                raise ValueError("表中缺少列：" + ", ".join(sorted(missing)))
            return {
                "rows": info.get("numRows"),
                "location": info.get("location"),
                "columns": run["columns"],
            }
        job_id = table
        if not receipt.get("job"):
            destination = {"projectId": project, "datasetId": dataset, "tableId": table}
            job = {
                "jobReference": {
                    "projectId": project,
                    "location": location,
                    "jobId": job_id,
                },
                "configuration": {
                    "load": {
                        "destinationTable": destination,
                        "sourceFormat": "CSV",
                        "skipLeadingRows": 1,
                        "writeDisposition": "WRITE_EMPTY",
                        "schema": {
                            "fields": [
                                {"name": col, "type": "FLOAT" if i else "DATE"}
                                for i, col in enumerate(run["columns"])
                            ]
                        },
                    }
                },
            }
            boundary = "mw_" + run["id"]
            body = (
                (
                    f"--{boundary}\r\nContent-Type: application/json\r\n\r\n{json.dumps(job)}\r\n"
                    f"--{boundary}\r\nContent-Type: text/csv\r\n\r\n"
                ).encode()
                + (folder / run.get("selected_file", "selected.csv")).read_bytes()
                + f"\r\n--{boundary}--\r\n".encode()
            )
            res = session.post(
                f"https://bigquery.googleapis.com/upload/bigquery/v2/projects/{project}/jobs",
                params={"uploadType": "multipart"},
                data=body,
                headers={"Content-Type": f"multipart/related; boundary={boundary}"},
                timeout=90,
            )
            if res.status_code != 409:
                res.raise_for_status()
            receipt["job"] = job_id
            return None
        res = session.get(
            f"{base}/jobs/{job_id}", params={"location": location}, timeout=30
        )
        res.raise_for_status()
        info = res.json()
        status = info["status"]
        if status["state"] != "DONE":
            return None
        if "errorResult" in status:
            raise OperationFailed(status["errorResult"]["message"])
        rows = int(info["statistics"]["load"]["outputRows"])
        if (
            rows != run["rows"]
            or info["configuration"]["load"]["destinationTable"]["tableId"] != table
        ):
            raise ValueError("云端表名或写入行数与本次任务不一致")
        return {"rows": rows, "table": run["table"]}


def project_number(project):
    with AuthorizedSession(credentials(project)) as session:
        params = {"fields": "projects(id,numericId),nextPageToken", "maxResults": 1000}
        while True:
            response = session.get(
                "https://bigquery.googleapis.com/bigquery/v2/projects",
                params=params,
                timeout=30,
            )
            response.raise_for_status()
            page = response.json()
            for entry in page.get("projects", []):
                if entry["id"] == project:
                    return str(entry["numericId"])
            if not page.get("nextPageToken"):
                raise ValueError("未找到当前项目的数字编号")
            params["pageToken"] = page["nextPageToken"]
