"""Single-user loopback entry point. Run with one worker."""

import csv
import io
import json
import os
import secrets
import shutil
from threading import Lock
from typing import Literal
import uuid
from pathlib import Path

from fastapi import FastAPI, Form, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError, TypeAdapter

import bigquery_tables
import cloud
import google_access
import google_accounts
import mapping
from jobs import Jobs
import planning
import sdk_tools
import workflow
from inputs import Config, FieldMapping, budget_risk, select_csv
from platform_inputs import DimensionRow, prepare_platform

ROOT = Path(__file__).resolve().parent
RUNS = Path(os.getenv("WORKBENCH_DATA", ROOT / ".runs"))
TOKEN = secrets.token_urlsafe()
jobs = Jobs(RUNS)
Mode = Literal["auto", "node"]
app = FastAPI(lifespan=jobs.lifespan, docs_url=None, redoc_url=None, openapi_url=None)


UI = ROOT / "frontend" / "dist"
assets = StaticFiles(directory=UI / "assets")
app.mount(
    "/ui/assets", GZipMiddleware(assets, minimum_size=1024, compresslevel=4), name="ui"
)
app.include_router(bigquery_tables.router)
app.include_router(google_access.router)


@app.post("/api/bigquery/detail")
def table_detail(body: bigquery_tables.Table):
    return bigquery_tables.detail(body, RUNS)


@app.post("/api/bigquery/delete")
def delete_table(body: bigquery_tables.Delete):
    return bigquery_tables.delete(body, RUNS)


@app.middleware("http")
async def local_only(request: Request, call_next):
    host = request.headers.get("host", "")
    local_host = host.partition(":")[0].lower() in {"127.0.0.1", "localhost"}
    local_site = request.headers.get("sec-fetch-site") in {None, "same-origin", "none"}
    # Links from other sites may open the app, but cannot read its API or files.
    entry_navigation = (
        request.method == "GET"
        and request.url.path == "/"
        and request.headers.get("sec-fetch-mode") == "navigate"
        and request.headers.get("sec-fetch-dest") == "document"
    )
    if not local_host or not (local_site or entry_navigation):
        return JSONResponse({"error": "仅允许本机访问"}, 403)
    if request.method == "POST":
        if (
            request.headers.get("x-workbench") != TOKEN
            or request.headers.get("origin", f"http://{host}") != f"http://{host}"
        ):
            return JSONResponse({"error": "请刷新页面后再操作"}, 403)
        if (
            request.url.path not in {"/api/import", "/api/runs", "/api/platform"}
            and int(request.headers.get("content-length", "0")) > 14 * 1024**2
        ):
            return JSONResponse({"error": "请求内容过大"}, 413)
    key = request.headers.get("x-nexus-account", "")
    if key and not google_accounts.known(key):
        return JSONResponse({"error": "账号授权已更新，请刷新页面重新选择"}, 409)
    selection = google_accounts.account.set(key)
    try:
        response = await call_next(request)
    finally:
        google_accounts.account.reset(selection)
    # Only Vite's content-hashed assets can outlive the current session.
    immutable = (
        response.status_code in {200, 304}
        and request.url.path.startswith("/ui/assets/")
        and request.url.path.endswith((".js", ".css", ".woff2"))
    )
    response.headers["Cache-Control"] = (
        "private, max-age=31536000, immutable" if immutable else "no-store"
    )
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; "
        # Astryx 0.7.34 dynamically adds layer positioning and CodeBlock highlighting.
        "style-src-elem 'self' 'sha256-MnwGIBrRXVQHgpLhAt8k0XQB8sY3iNsE7GsoIbc1iaw=' "
        "'sha256-Vl/kHOsgXXVOoitwAJzC/UrsYDjtwG+Tw8C3Z9det8U='"
    )
    return response


@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    first = exc.errors()[0]
    return JSONResponse(
        {"error": " / ".join(map(str, first["loc"][1:])) + " · " + first["msg"]}, 422
    )


@app.exception_handler(ValueError)
async def invalid_value(request, exc):
    return JSONResponse({"error": workflow.error_text(exc)}, 422)


@app.get("/")
def index():
    return FileResponse(UI / "index.html")


def task_summary(run):
    """Progress for the dashboard, without request bodies, results or model data."""
    fields = ("group", "method", "label", "finished", "cancel")
    steps = [
        {
            **{k: step[k] for k in fields if k in step},
            "operation": bool(step.get("operation")),
            "error": bool(step.get("error")),
        }
        for step in run["steps"]
    ]
    attempts = run["steps"] + run.get("budget_history", [])
    return {
        "index": run["index"],
        "steps": steps,
        "node_mode": bool(run.get("node_mode")),
        "reuse_workspace": bool(run.get("reuse_workspace")),
        "file_count": len(run["files"]),
        "local": run.get("rows") is not None,
        "budget": bool(run.get("budget")),
        "plans": sum(
            1
            for step in attempts
            if step.get("finished")
            and isinstance(step.get("result"), dict)
            and step["result"].get("channel_results")
        ),
    }


def history_items(*, summaries=0):
    history = []
    for path in sorted(
        RUNS.glob("*/state.json"), key=lambda p: p.stat().st_mtime, reverse=True
    ):
        r = json.loads(path.read_text())
        if not google_accounts.owns(r):
            continue
        history.append(
            {
                "id": r["id"],
                "title": r["config"]["title"],
                "version_root": r.get("version_root", r["id"]),
                "version": r.get("version", 1),
                "plots": any(
                    f["file"].endswith("-model_plots.json") for f in r["files"]
                ),
                "project": r["config"]["project"],
                "table": r["table"],
                "status": r["status"],
                "active": bool(r.get("execution")),
                "training_state": r.get("training_state")
                if r.get("execution")
                else None,
                "created": r["created"],
                "timing": workflow.timing(r),
                "cloud_version": cloud_version(r),
            }
        )
        if len(history) <= summaries:
            history[-1]["summary"] = task_summary(r)
    return history


@app.get("/api/home")
def home():
    return {
        "versioning": True,
        "sdk_available": True,
        "token": TOKEN,
        "history": history_items(summaries=10),
        "project": os.getenv("MERIDIAN_PROJECT", ""),
        "location": os.getenv("MERIDIAN_LOCATION", "us-central1"),
    }


class NewRun(BaseModel):
    config: Config
    csv_text: str = ""
    file_label: str = Field(default="", max_length=512)


class Action(BaseModel):
    mode: Mode = "auto"
    ticket: str | None = None
    pause: bool = False
    index: int
    revision: int
    approve: bool = False
    cancel: bool = False
    use_report: bool = False
    scenario: planning.Scenario | None = None
    budget: float | None = Field(default=None, gt=0, le=1e12, allow_inf_nan=False)


def load(key: uuid.UUID):
    folder = RUNS / key.hex
    if not (folder / "state.json").exists():
        raise HTTPException(404, "找不到任务")
    run = json.loads((folder / "state.json").read_text())
    if not google_accounts.owns(run):
        raise HTTPException(404, "当前账号下找不到该任务")
    return folder, run


def cloud_version(run):
    return run.get("cloud_version") or next(
        (
            s["result"].get("version")
            for s in run["steps"]
            if s["method"] == "create_model" and s.get("result")
        ),
        None,
    )


def describe(run):
    run["timing"] = workflow.timing(run)
    run["cloud_version"] = cloud_version(run)
    run["can_plan"] = planning.can_plan(run)
    run["can_retry_inference"] = workflow.can_retry_inference(run)
    run["can_use_report"] = workflow.can_use_report(run)
    if run["index"] < len(run["steps"]):
        step = run["steps"][run["index"]]
        run["next_request"] = step.get("request") or workflow.request_for(run, step)
    return run


@app.post("/api/mapping")
def suggest_mapping(request: mapping.MappingRequest):
    try:
        return mapping.suggest(request, RUNS)
    except ValueError:
        raise
    except Exception as exc:
        raise HTTPException(422, workflow.error_text(exc)) from exc


@app.post("/api/runs")
def create(new: NewRun, launch: Mode | None = None):
    stream = io.StringIO(new.csv_text.lstrip("\ufeff")) if new.csv_text else None
    return save_run(new.config, stream, new.file_label, launch=launch)


@app.post("/api/platform")
def recognize_platform(file: UploadFile, dimension: str = Form("[]")):
    try:
        dictionary = TypeAdapter(list[DimensionRow]).validate_json(dimension)
        with io.TextIOWrapper(file.file, encoding="utf-8-sig", newline="") as stream:
            plan = prepare_platform(stream, dictionary)
        FieldMapping.model_validate(plan["mapping"])
        return plan
    except ValidationError as exc:
        raise RequestValidationError(exc.errors()) from exc
    except (csv.Error, UnicodeDecodeError) as exc:
        raise ValueError("无法读取 Datacube，请核对表头和编码") from exc


@app.post("/api/import")
def import_file(
    file: UploadFile,
    config: str = Form(),
    preview: bool = False,
    launch: Mode | None = None,
    file_label: str = Form("", max_length=512),
):
    try:
        parsed = Config.model_validate_json(config)
    except ValidationError as exc:
        raise RequestValidationError(exc.errors()) from exc
    with io.TextIOWrapper(file.file, encoding="utf-8-sig", newline="") as stream:
        return save_run(parsed, stream, file_label, preview=preview, launch=launch)


@app.post("/api/runs/{key}/rerun")
def rerun(
    key: uuid.UUID,
    config: Config,
    preview: bool = False,
    launch: Mode | None = None,
):
    _, original = load(key)
    return save_revision(
        key,
        Revision(config=config, revision=original["revision"], fork=True),
        preview,
        launch,
        rerun=True,
    )


def prepare_run(config, stream, source_names=None, workspace=None):
    if not workspace and ("." in config.source) == (stream is not None):
        raise ValueError("现有表请填写 数据集.表名，导入文件时只填写目标数据集")
    names = config.upload_names() if stream is not None else {}
    if workspace:
        names = {v: k for k, v in workspace.get("source_names", {}).items()}
    storage = config.renamed(names) if names else config
    try:
        selected, rows, notes = (
            select_csv(stream, config, storage.columns, source_names=source_names)
            if stream is not None
            else ("", None, [warning] if (warning := budget_risk(config)) else [])
        )
    except UnicodeDecodeError as exc:
        raise ValueError("请将 CSV 另存为 UTF-8 编码") from exc
    except csv.Error as exc:
        raise ValueError("导入数据格式不正确") from exc
    run = workflow.build_run(storage, uuid.uuid4().hex, rows)
    if names:
        run["source_names"] = {v: k for k, v in names.items()}
        run["source_fields"] = config.model_dump(
            include={"time_column", "kpi_column", "channels", "controls", "treatments"}
        )
    # Check SDK field types locally before any write to Google.
    if workspace:
        workflow.bind_workspace(run, workspace)
        run["rows"] = workspace["rows"]
    else:
        cloud.sdk.CreateWorkspaceRequest(
            **workflow.request_for(run, {"method": "create_workspace"})
        )
    validated = sdk_tools.parse(cloud.sdk.ModelSpec, run["spec"])
    run["spec"] = sdk_tools.as_json(validated)
    if workspace:
        cloud.sdk.CreateModelRequest(
            **workflow.request_for(run, {"method": "create_model"})
        )
    run["data_notes"] = notes
    return run, selected


def save_source(stream, folder, source_names):
    stream.seek(0)
    with (folder / "source.tmp").open("w", newline="") as output:
        if source_names:
            header = next(csv.reader(stream))
            csv.writer(output).writerow([source_names.get(col, col) for col in header])
        shutil.copyfileobj(stream, output)
    (folder / "source.tmp").replace(folder / "source.csv")


def save_run(
    config, stream, file_label, *, source_names=None, preview=False, launch=None
):
    run, selected = prepare_run(config, stream, source_names)
    if preview:
        return {"rows": run["rows"], "notes": run["data_notes"]}
    if not google_accounts.account.get():
        raise HTTPException(403, "保存任务前请先选择 Google 账号")
    run["account_id"] = google_accounts.account.get()
    folder = RUNS / run["id"]
    folder.mkdir(mode=0o700, parents=True)
    if selected:
        save_source(stream, folder, source_names)
        run["file_label"] = file_label
        (folder / "selected.csv").write_text(selected)
    run["revision"] = 0
    if launch:
        jobs.start(folder, run, launch)
    else:
        workflow.save(folder, run)
    return describe(run)


class Revision(BaseModel):
    config: Config
    revision: int
    fork: bool


def needs_version(run):
    # Once training may have reached Google, never replace that run.
    return bool(
        run.get("execution")
        or run["status"] in ("running", "sending", "done")
        or run["files"]
        or any(
            (
                s["method"] == "train_model"
                and any(k in s for k in ("request", "operation", "finished"))
            )
            or (s["group"] >= 5 and i < run["index"])
            for i, s in enumerate(run["steps"])
        )
    )


def source_path(folder):
    full = folder / "source.csv"
    if full.exists():
        return full
    selected = folder / "selected.csv"
    if not selected.exists():
        raise HTTPException(409, "本机没有保留这份数据，请从工作台重新导入")
    return selected


def saved_header(stream, run, path):
    header = next(csv.reader(stream), [])
    aliases = run.get("source_names", {}) if path.name == "selected.csv" else {}
    return [aliases.get(name, name) for name in header]


@app.get("/api/runs/{key}/edit")
def edit_source(key: uuid.UUID):
    folder, run = load(key)
    config = run["config"]
    if run.get("dataset") or needs_version(run):
        columns = [
            run.get("source_names", {}).get(name, name)
            for name in run.get("workspace_columns", run["columns"])
        ]
        kind = "table" if run["rows"] is None else "selected"
    elif run["rows"] is None:
        try:
            with cloud.AuthorizedSession(
                cloud.credentials(config["project"])
            ) as session:
                info = cloud.table_info(session, config["project"], config["source"])
            columns = [field["name"] for field in info["schema"]["fields"]]
        except Exception as exc:
            raise HTTPException(
                422, "无法读取原表字段，请检查 BigQuery 表和账号权限。"
            ) from exc
        kind = "table"
    else:
        path = source_path(folder)
        with path.open(encoding="utf-8-sig", newline="") as stream:
            columns = saved_header(stream, run, path)
        kind = "selected" if path.name == "selected.csv" else "file"
    return {
        "columns": columns,
        "kind": kind,
        "fork": needs_version(run),
        "revision": run["revision"],
    }


def validated_revision(folder, run, config, reuse):
    if any(
        getattr(config, k) != run["config"][k]
        for k in ("project", "location", "source")
    ):
        raise HTTPException(409, "修改参数不能切换原始数据源")
    workspace = run if reuse else None
    if run["rows"] is None or (
        reuse
        and not any((folder / f).is_file() for f in ("source.csv", "selected.csv"))
    ):
        return prepare_run(config, None, workspace=workspace)
    path = source_path(folder)
    with path.open(encoding="utf-8-sig", newline="") as stream:
        aliases = run.get("source_names") if path.name == "selected.csv" else None
        return prepare_run(config, stream, aliases, workspace)


version_lock = Lock()


@app.post("/api/runs/{key}/edit")
def revise(key: uuid.UUID, body: Revision, preview: bool = False):
    return save_revision(key, body, preview, None)


def save_revision(key, body, preview, launch, *, rerun=False):
    folder, original = load(key)
    config = body.config
    config.dimension_label = original["config"].get("dimension_label", "")
    reuse = (
        body.fork
        or bool(original.get("dataset"))
        or any(
            s.get("request") and s["method"] == "create_workspace"
            for s in original["steps"]
        )
    )
    updated, selected = validated_revision(folder, original, config, reuse)
    if reuse:
        updated["workspace_columns"] = original.get(
            "workspace_columns", original["columns"]
        )
        updated["file_label"] = original.get("file_label", "")
    if preview:
        return {
            "rows": updated["rows"] if selected else None,
            "notes": updated["data_notes"],
            "reuse_workspace": reuse,
        }
    with jobs.locks[key.hex], version_lock:
        folder, current = load(key)
        protected = needs_version(current)
        if (
            (protected and not body.fork)
            or current["workspace"] != original["workspace"]
            or (current["revision"] != body.revision and not (body.fork and protected))
        ):
            raise HTTPException(409, "任务进度或配置已变化，请重新打开变量与参数")
        root = current.get("version_root", key.hex)
        updated.update(account_id=current["account_id"], version_root=root, revision=0)
        if body.fork:
            siblings = [r for r in history_items() if r["version_root"] == root]
            version = max(r["version"] for r in siblings) + 1
            updated.update(version=version, previous_version=key.hex)
            title = current.get("base_title", current["config"]["title"])
            if rerun and config.title != current["config"]["title"]:
                title = config.title.removesuffix(" · 重跑")
            updated["base_title"] = title
            updated["config"]["title"] = f"{title[:85]} · V{version}"
            destination = RUNS / updated["id"]
            destination.mkdir(mode=0o700)
        else:
            destination = folder
            updated.update(
                id=key.hex, created=current["created"], revision=current["revision"] + 1
            )
            for k in ("version", "previous_version", "base_title"):
                if k in current:
                    updated[k] = current[k]
        if selected:
            updated["file_label"] = current.get("file_label", "")
            path = source_path(folder)
            source = destination / "source.csv"
            if not source.exists():
                if path.name == "selected.csv":
                    with path.open(encoding="utf-8-sig", newline="") as stream:
                        save_source(stream, destination, current.get("source_names"))
                else:
                    os.link(path, source)
            if not reuse:
                updated["selected_file"] = (
                    "selected-" + updated["table"].split(".")[1] + ".csv"
                )
                (destination / updated["selected_file"]).write_text(selected)
        if launch:
            jobs.start(destination, updated, launch)
        else:
            workflow.save(destination, updated)
    return describe(updated)


@app.get("/api/sdk")
def sdk_catalog():
    return sdk_tools.catalog()


@app.post("/api/sdk")
def call_sdk(call: sdk_tools.Invocation):
    project = call.project
    number = None
    if call.task:
        run = load(call.task)[1]
        project = run["config"]["project"]
        number = run.get("project_number")
    if not project:
        raise HTTPException(422, "请先打开一个已配置项目的任务")
    try:
        return sdk_tools.invoke(call, project, number)
    except Exception as exc:
        raise HTTPException(422, workflow.error_text(exc)) from exc


@app.get("/api/runs/{key}")
def inspect(key: uuid.UUID):
    return describe(load(key)[1])


@app.post("/api/runs/{key}")
def step(key: uuid.UUID, action: Action):
    with jobs.locks[key.hex]:
        folder, run = load(key)
        job = run.get("execution")
        if job:
            if action.ticket != job["id"] or not (action.pause or action.cancel):
                raise HTTPException(409, "任务已在后台运行")
            step = run["steps"][run["index"]]
            if action.cancel:
                if not step.get("operation") or step.get("cancel"):
                    raise HTTPException(409, "当前没有可取消的操作")
                job["cancel"] = True
            elif run["status"] == "ready":
                run.pop("execution")
            else:
                job["pause_at"] = run["index"]
            run["revision"] += 1
            workflow.save(folder, run)
            return describe(run)
        if action.ticket or action.pause:
            raise HTTPException(409, "任务状态已变化，请查看最新进度")
        if (run["index"], run["revision"]) != (action.index, action.revision):
            raise HTTPException(409, "任务已更新，请刷新")
        if action.scenario:
            if (
                not action.approve
                or action.cancel
                or action.use_report
                or action.budget is not None
            ):
                raise HTTPException(409, "请单独确认新方案")
            planning.begin(run, action.scenario)
        elif run["status"] == "done" or (
            run["status"] == "stopped" and not workflow.can_retry_inference(run)
        ):
            raise HTTPException(409, "任务已更新，请刷新")
        current = run["steps"][run["index"]]
        if action.cancel and run["status"] not in {"running", "error"}:
            raise HTTPException(409, "当前没有可取消的操作")
        if (
            not action.cancel
            and current["method"] in {"list_workspaces", "train_model", "infer_model"}
            and not current.get("operation")
            and not action.approve
        ):
            raise HTTPException(409, "请确认云端操作")
        if (
            current["group"] == 7
            and not action.cancel
            and not action.approve
            and not current.get("operation")
        ):
            raise HTTPException(409, "请确认预算推演")
        if (
            current["group"] < 7
            and action.mode == "auto"
            and not action.approve
            and not current.get("operation")
        ):
            raise HTTPException(409, "请确认自动建模")
        jobs.start(
            folder,
            run,
            action.mode,
            budget=action.budget,
            use_report=action.use_report,
            cancel=action.cancel,
        )
        return describe(run)


@app.get("/api/runs/{key}/files/{name}")
def file(key: uuid.UUID, name: str):
    folder, run = load(key)
    if name not in {x["file"] for x in run["files"]}:
        raise HTTPException(404)
    return FileResponse(
        folder / name, media_type="application/octet-stream", filename=name
    )
