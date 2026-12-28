"""BigQuery catalog for the local workbench. File imports always target new tables."""

import json
import re
import secrets
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock, Timer
from uuid import UUID
from typing import Literal
from urllib.parse import quote, urlsplit

from fastapi import APIRouter, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask
from google.auth.exceptions import GoogleAuthError
from pydantic import BaseModel, Field
from requests import RequestException

import bigquery_export
import cloud
from google_accounts import account, owns

router = APIRouter(prefix="/api/bigquery")
connections = {}
guard = Lock()
STALE = "表已变化，请重新打开表详情后再操作。"
EXPIRED = "连接已失效，请重新连接 Google Cloud 项目。"


class Project(BaseModel, extra="forbid"):
    project: str = Field(pattern=r"^[a-z][a-z0-9-]{4,28}[a-z0-9]$")


class Dataset(Project):
    connection: str
    dataset: str = Field(pattern=r"^[a-zA-Z0-9_]{1,1024}$")


class NewDataset(Dataset):
    location: str = Field(pattern=r"^[a-zA-Z][a-zA-Z0-9-]{1,39}$")


def system_dataset(name):
    return name.lower().startswith(("_", "msp_ms_ds_"))


class Table(Dataset):
    table: str = Field(
        pattern=r"^[\p{L}\p{M}\p{N}\p{Pc}\p{Pd}\p{Zs}]+$", max_length=1024
    )

    @property
    def reference(self):
        return {
            "projectId": self.project,
            "datasetId": self.dataset,
            "tableId": self.table,
        }


class Column(BaseModel, extra="forbid"):
    name: str = Field(pattern=r"^[a-zA-Z_][a-zA-Z_0-9]{0,299}$")
    type: Literal[
        "STRING",
        "INTEGER",
        "FLOAT",
        "NUMERIC",
        "BIGNUMERIC",
        "BOOLEAN",
        "DATE",
        "DATETIME",
        "TIMESTAMP",
        "TIME",
        "BYTES",
        "GEOGRAPHY",
        "JSON",
    ]


class Definition(Table):
    name: str
    description: str
    columns: list[Column]


class Update(Definition):
    etag: str = Field(min_length=1)


class Delete(Table):
    etag: str = Field(min_length=1)
    confirmation: str


def request(credentials, project, path="", method="GET", **kwargs):
    url = (
        f"https://bigquery.googleapis.com/bigquery/v2/projects/{project}/datasets{path}"
    )
    response = send(credentials, method, url, **kwargs)
    return {} if method == "DELETE" else response.json()


def send(credentials, method, url, *, allow_missing=False, **kwargs):
    try:
        with cloud.AuthorizedSession(credentials) as session:
            response = session.request(
                method,
                url,
                timeout=90 if method == "PUT" else 35,
                allow_redirects=False,
                **kwargs,
            )
    except GoogleAuthError as exc:
        raise ValueError(EXPIRED) from exc
    except RequestException as exc:
        raise ValueError(
            "未收到 Google 响应，请检查网络并刷新表列表后核对结果。"
        ) from exc
    if allow_missing and response.status_code == 404:
        return None
    if not response.ok or (
        300 <= response.status_code < 400 and response.status_code != 308
    ):
        creating_dataset = method == "POST" and url.endswith("/datasets")
        reason = {
            400: "请检查数据集名称和区域。"
            if creating_dataset
            else "请检查表名、字段和类型是否符合 BigQuery 要求。",
            401: EXPIRED,
            403: "当前账号缺少创建数据集的权限（bigquery.datasets.create）。"
            if creating_dataset
            else "当前账号无权执行此操作，请检查 BigQuery 权限。",
            404: "项目、数据集或表不存在，请刷新列表。",
            409: "数据集已存在，请选择已有数据集或更换名称。"
            if creating_dataset
            else "该表已存在，请更换表名。",
            412: STALE,
            429: "请求过于频繁，请稍后重试。",
        }.get(response.status_code, "请稍后刷新列表，核对操作结果。")
        raise ValueError(f"BigQuery {response.status_code} · {reason}")
    return response


def pages(creds, project, path="", **params):
    while True:
        data = request(creds, project, path, params={**params, "maxResults": 1000})
        yield data
        if not data.get("nextPageToken"):
            break
        params["pageToken"] = data["nextPageToken"]


@router.post("/connect")
def connect(body: Project):
    try:
        creds = cloud.credentials(body.project)
    except GoogleAuthError as exc:
        raise ValueError("请点顶部头像重新连接 Google 账号，再核对项目。") from exc
    datasets = {}
    unreachable = set()
    for page in pages(creds, body.project, all="true"):
        unreachable.update(page.get("unreachable", []))
        for item in page.get("datasets", []):
            datasets[item["datasetReference"]["datasetId"]] = item.get("location", "")
    key = secrets.token_urlsafe()
    now = time.monotonic()
    with guard:
        for old in list(connections):
            if connections[old][0] <= now:
                del connections[old]
        connections[account.get(), key] = (
            now + 3000,
            body.project,
            creds,
            datasets,
            {},
        )
    return {
        "connection": key,
        "datasets": datasets,
        "unreachable": sorted(unreachable),
        "upload": True,
    }


def project_connection(body):
    with guard:
        entry = connections.get((account.get(), body.connection))
    if not entry or entry[0] <= time.monotonic() or entry[1] != body.project:
        raise ValueError(EXPIRED)
    return entry


@router.post("/datasets/create")
def create_dataset(body: NewDataset):
    _, project, creds, datasets, _ = project_connection(body)
    if system_dataset(body.dataset):
        raise ValueError("请使用业务数据集名称，避开 _ 和 msp_ms_ds_ 前缀。")
    if body.dataset in datasets:
        raise ValueError("数据集已存在，请直接选择。")
    ref = {"projectId": project, "datasetId": body.dataset}
    result = request(
        creds,
        project,
        method="POST",
        json={"datasetReference": ref, "location": body.location},
    )
    region = result.get("location", "")
    if result.get("datasetReference") != ref or region.lower() != body.location.lower():
        raise ValueError("Google 返回的数据集与提交内容不一致，请刷新后核对。")
    with guard:
        datasets[body.dataset] = region
    return {"dataset": body.dataset, "location": region}


def active_connection(body):
    entry = project_connection(body)
    if body.dataset not in entry[3]:
        raise ValueError("请从当前项目中选择数据集。")
    return entry


def access(body):
    return active_connection(body)[2], f"/{body.dataset}/tables"


@router.post("/tables")
def tables(body: Dataset):
    creds, path = access(body)
    return [
        {
            "table": t["tableReference"]["tableId"],
            "name": t.get("friendlyName", ""),
            "type": t["type"],
            "created": t.get("creationTime"),
        }
        for page in pages(creds, body.project, path)
        for t in page.get("tables", [])
    ]


def read_table(body):
    creds, path = access(body)
    path += "/" + quote(body.table, safe="")
    data = request(creds, body.project, path)
    if data["tableReference"] != body.reference:
        raise ValueError(STALE)
    return creds, path, data


def writable(data):
    return data["type"] == "TABLE" and not any(
        k in data
        for k in (
            "cloneDefinition",
            "snapshotDefinition",
            "biglakeConfiguration",
            "externalDataConfiguration",
        )
    )


def related(body, runs, *, all_accounts=False):
    for path in runs.glob("*/state.json"):
        run = json.loads(path.read_text())
        if not all_accounts and not owns(run):
            continue
        if (
            run["config"]["project"] == body.project
            and run["table"] == f"{body.dataset}.{body.table}"
        ):
            yield {"title": run["config"]["title"], "status": run["status"]}


def detail(body, runs):
    _, _, data = read_table(body)
    return {
        "name": data.get("friendlyName", ""),
        "description": data.get("description", ""),
        "type": data["type"],
        "rows": data.get("numRows"),
        "bytes": data.get("numBytes"),
        "modified": data.get("lastModifiedTime"),
        "etag": data["etag"],
        "editable": writable(data) and not body.dataset.startswith("_"),
        "fields": data.get("schema", {}).get("fields", []),
        "tasks": list(related(body, runs)),
    }


@router.post("/preview")
def preview(body: Table):
    creds, path = access(body)
    data = request(
        creds,
        body.project,
        path + "/" + quote(body.table, safe="") + "/data",
        params={"maxResults": 10},
    )
    return [[cell.get("v") for cell in row["f"]] for row in data.get("rows", [])]


def definition(body, existing):
    result = {
        "friendlyName": body.name or None,
        "description": body.description or None,
    }
    if body.columns:
        names = {field["name"].casefold() for field in existing}
        fields = existing.copy()
        for column in body.columns:
            if column.name.casefold() in names:
                raise ValueError(f"字段名重复 · {column.name}")
            names.add(column.name.casefold())
            fields.append({**column.model_dump(), "mode": "NULLABLE"})
        result["schema"] = {"fields": fields}
    return result


@router.post("/create")
def create(body: Definition):
    creds, path = access(body)
    if body.dataset.startswith("_"):
        raise ValueError("隐藏数据集仅支持查看。")
    if not re.fullmatch(r"[A-Za-z0-9_-]+", body.table) or not body.columns:
        raise ValueError("表名仅支持英文、数字、下划线和短横线，请至少添加一个字段。")
    payload = definition(body, [])
    payload["tableReference"] = body.reference
    request(creds, body.project, path, "POST", json=payload)
    return {"table": body.table}


def check_write(body):
    creds, path, data = read_table(body)
    if not writable(data) or body.dataset.startswith("_"):
        raise ValueError("此表仅支持查看。")
    if data["etag"] != body.etag:
        raise ValueError(STALE)
    return creds, path, data


@router.post("/update")
def update(body: Update):
    creds, path, data = check_write(body)
    payload = definition(body, data.get("schema", {}).get("fields", []))
    request(
        creds,
        body.project,
        path,
        "PATCH",
        json=payload,
        headers={"If-Match": '"' + body.etag + '"'},
    )
    return {"table": body.table}


def delete(body: Delete, runs):
    if body.confirmation != body.table:
        raise ValueError("确认内容与表名不一致。")
    # Shared tables stay protected even when the active task belongs to another account.
    if any(
        task["status"] in ("running", "sending")
        for task in related(body, runs, all_accounts=True)
    ):
        raise ValueError("有正在运行的任务使用此表，请等任务结束。")
    creds, path, _ = check_write(body)
    request(
        creds, body.project, path, "DELETE", headers={"If-Match": '"' + body.etag + '"'}
    )
    return {"table": body.table}


class ImportFile(Table):
    size: int = Field(gt=0)


class ImportJob(Table):
    job: str = Field(pattern=r"^nexus_[0-9a-f]{32}$")


@router.post("/upload")
def start_upload(body: ImportFile):
    _, project, creds, datasets, uploads = active_connection(body)
    if system_dataset(body.dataset) or not re.fullmatch(r"[a-zA-Z0-9_-]+", body.table):
        raise ValueError("请选择可写数据集，表名使用英文、数字、下划线或短横线。")
    path = f"/{body.dataset}/tables/{body.table}"
    url = (
        f"https://bigquery.googleapis.com/bigquery/v2/projects/{project}/datasets{path}"
    )
    if send(creds, "GET", url, allow_missing=True) is not None:
        raise ValueError("同名表已存在，请修改表名。")
    job = "nexus_" + secrets.token_hex(16)
    load = {
        "destinationTable": body.reference,
        "sourceFormat": "CSV",
        "skipLeadingRows": 1,
        "allowQuotedNewlines": True,
        "autodetect": True,
        "writeDisposition": "WRITE_EMPTY",
    }
    response = send(
        creds,
        "POST",
        f"https://bigquery.googleapis.com/upload/bigquery/v2/projects/{project}/jobs",
        params={"uploadType": "resumable"},
        headers={
            "X-Upload-Content-Type": "application/octet-stream",
            "X-Upload-Content-Length": str(body.size),
        },
        json={
            "jobReference": {
                "projectId": project,
                "jobId": job,
                "location": datasets[body.dataset],
            },
            "configuration": {"load": load},
        },
    )
    url = response.headers.get("Location", "")
    target = urlsplit(url)
    if target.scheme != "https" or target.netloc not in {
        "bigquery.googleapis.com",
        "www.googleapis.com",
    }:
        raise ValueError("未收到有效的 BigQuery 上传地址。")
    with guard:
        uploads[job] = (body.reference, url, body.size, 0)
    return {"job": job}


@router.post("/upload/chunk")
def upload_chunk(chunk: UploadFile, metadata: str = Form(), start: int = Form(ge=0)):
    body = ImportJob.model_validate_json(metadata)
    _, _, creds, _, uploads = active_connection(body)
    with guard:
        pending = uploads.get(body.job)
        if not pending or pending[0] != body.reference or start != pending[3]:
            raise ValueError("上传进度或表名不一致，请刷新后核对。")
        del uploads[body.job]
    ref, url, total, offset = pending
    content = chunk.file.read()
    end = offset + len(content)
    if not content or end > total or (end < total and len(content) % (256 * 1024)):
        raise ValueError("文件分块不完整，请重新选择文件。")
    response = send(
        creds,
        "PUT",
        url,
        data=content,
        headers={
            "Content-Type": "application/octet-stream",
            "Content-Range": f"bytes {offset}-{end - 1}/{total}",
        },
    )
    if response.status_code == 308:
        match = re.fullmatch(r"bytes=0-(\d+)", response.headers.get("Range", ""))
        received = int(match[1]) + 1 if match else 0
        if not offset < received <= end or received >= total:
            raise ValueError("Google 返回的上传进度不一致，请刷新后核对。")
        with guard:
            uploads[body.job] = (ref, url, total, received)
        return {"received": received}
    if end != total or response.json().get("jobReference", {}).get("jobId") != body.job:
        raise ValueError("导入任务编号或文件长度不一致，请刷新后核对。")
    return {"received": total}


@router.post("/upload/status")
def upload_status(body: ImportJob):
    _, project, creds, datasets, _ = active_connection(body)
    job = send(
        creds,
        "GET",
        f"https://bigquery.googleapis.com/bigquery/v2/projects/{project}/jobs/{body.job}",
        params={"location": datasets[body.dataset]},
    ).json()
    if (
        job.get("configuration", {}).get("load", {}).get("destinationTable")
        != body.reference
    ):
        raise ValueError("导入任务与目标表不一致。")
    status = job["status"]
    if status["state"] != "DONE":
        return {"done": False}
    if status.get("errorResult"):
        raise ValueError(
            "BigQuery 导入失败 · "
            + status["errorResult"].get("message", "请核对文件格式和权限。")[:320]
        )
    return {"done": True, "rows": int(job["statistics"]["load"]["outputRows"])}


class ExportKey(BaseModel, extra="forbid"):
    id: UUID


class ExportRequest(ExportKey):
    tables: list[Table] = Field(min_length=1)
    format: Literal["xlsx", "csv", "json", "parquet"] = "xlsx"
    combine: bool = False


progress = {}
downloads = {}


def export_rows(body, meta, fields, notify):
    count = 0
    total = None
    creds, path = access(body)
    path += "/" + quote(body.table, safe="")
    params = {"maxResults": 10000, "formatOptions.useInt64Timestamp": "true"}
    while True:
        page = request(creds, body.project, path + "/data", params=params)
        if total is None:
            total = int(page["totalRows"])
        if int(page["totalRows"]) != total:
            raise ValueError(STALE)
        for row in page.get("rows", []):
            yield bigquery_export.record(fields, row["f"])
            count += 1
        notify(count, total)
        token = page.get("pageToken")
        if not token:
            break
        if token == params.get("pageToken"):
            raise ValueError("Google 返回的分页标记重复，请重新导出。")
        params["pageToken"] = token
    if count != total or request(creds, body.project, path)["etag"] != meta["etag"]:
        raise ValueError("导出期间表内容发生变化或行数不符，请重新导出。")


def export_items(tables, state):
    seen = set()
    for i, table in enumerate(tables, 1):
        label = table.dataset + "." + table.table
        if (table.connection, table.project) != (
            tables[0].connection,
            tables[0].project,
        ) or label in seen:
            raise ValueError("请选择同一连接中不同的数据表。")
        seen.add(label)
        state.update(index=i, table=label, rows=0, total=None)
        try:
            _, _, meta = read_table(table)
            if meta["type"] != "TABLE":
                raise ValueError("只支持导出实体表，请取消选择视图和外部表。")
            fields = meta.get("schema", {}).get("fields", [])
            if not fields:
                raise ValueError("缺少表结构，无法导出。")

            def notify(rows, total):
                state.update(rows=rows, total=total)

            yield table.table, fields, export_rows(table, meta, fields, notify)
        except ValueError as exc:
            raise ValueError(f"{label} · {exc}") from exc


@router.post("/export/progress")
def export_progress(body: ExportKey):
    with guard:
        return progress.get((account.get(), body.id), {}).copy()


def expire_download(ticket):
    with guard:
        entry = downloads.pop(ticket, None)
    if entry:
        entry[0].cleanup()


@router.post("/export")
def export_data(body: ExportRequest):
    if body.combine and body.format != "xlsx":
        raise ValueError("仅 Excel 支持合并工作表。")
    key = (account.get(), body.id)
    state = {}
    folder = TemporaryDirectory(prefix="nexus-bq-")
    with guard:
        if key in progress:
            folder.cleanup()
            raise ValueError("导出正在进行中。")
        progress[key] = state
    try:
        result = bigquery_export.build(
            Path(folder.name),
            export_items(body.tables, state),
            body.format,
            body.combine,
            len(body.tables) > 1,
        )
    except Exception as exc:
        folder.cleanup()
        if isinstance(exc, ValueError):
            raise
        raise ValueError(
            f"{state.get('table', '')} · 无法生成文件，请核对字段格式和本机磁盘空间。"
        ) from exc
    finally:
        with guard:
            progress.pop(key, None)
    ticket = secrets.token_urlsafe(32)
    with guard:
        downloads[ticket] = (folder, result, account.get())
    timer = Timer(180, expire_download, args=(ticket,))
    timer.daemon = True
    timer.start()
    return {"download": ticket, "filename": result.name, "bytes": result.stat().st_size}


@router.get("/export/download/{ticket}")
def download_export(ticket: str):
    with guard:
        entry = downloads.get(ticket)
        if not entry or not account.get() or entry[2] != account.get():
            raise HTTPException(404, "当前账号下找不到此文件，请重新导出。")
        folder, result, _ = downloads.pop(ticket)
    return FileResponse(
        result,
        filename=result.name,
        media_type="application/octet-stream",
        background=BackgroundTask(folder.cleanup),
    )
