"""Read-only Google Cloud discovery and capability checks."""

from concurrent.futures import ThreadPoolExecutor

from fastapi import APIRouter
from google.api_core.exceptions import GoogleAPICallError
from google.auth.exceptions import GoogleAuthError
from google.auth.transport.requests import AuthorizedSession
from pydantic import BaseModel, Field
from requests import RequestException

import cloud
import google_accounts
from mapping import MODEL

router = APIRouter(prefix="/api/google")
router.post("/accounts")(google_accounts.inventory)
router.post("/login")(google_accounts.login)

BIGQUERY = "https://bigquery.googleapis.com/bigquery/v2/projects"
RESOURCE_MANAGER = "https://cloudresourcemanager.googleapis.com/v3/projects:search"


class Target(BaseModel):
    project: str = Field(pattern=r"^[a-z][a-z0-9-]{4,28}[a-z0-9]$")
    location: str = Field(pattern=r"^[a-z][a-z0-9-]{1,39}$")


def authorized(project=None):
    try:
        return google_accounts.credentials(project)
    except GoogleAuthError:
        raise ValueError("请先连接 Google 账号，授权过期时请重新登录") from None


@router.post("/projects")
def projects():
    creds = authorized()
    with AuthorizedSession(creds) as session:
        for url in (RESOURCE_MANAGER, BIGQUERY):
            found = {}
            params = {}
            try:
                while True:
                    response = session.get(url, params=params, timeout=12)
                    response.raise_for_status()
                    page = response.json()
                    for item in page.get("projects", []):
                        if item.get("state", "ACTIVE") != "ACTIVE":
                            continue
                        key = item.get("projectId") or item["id"]
                        found[key] = (
                            item.get("displayName") or item.get("friendlyName") or key
                        )
                    if not page.get("nextPageToken"):
                        break
                    params["pageToken"] = page["nextPageToken"]
                if found or url == BIGQUERY:
                    return {
                        "projects": found,
                        "via": "BigQuery" if url == BIGQUERY else "Resource Manager",
                    }
            except (GoogleAuthError, RequestException):
                continue
    raise ValueError("无法获取项目列表，请核对授权或手动填写项目 ID")


def check_service(creds, target, name):
    project = target.project
    try:
        if name == "Meridian Studio":
            parent = f"projects/{project}/locations/{target.location}"
            with cloud.sdk.MeridianClient(
                credentials=creds, transport="rest"
            ) as client:
                client.list_workspaces(
                    request={"parent": parent, "page_size": 1}, retry=None, timeout=20
                )
            return "可列出工作区"
        with AuthorizedSession(creds) as session:
            if name == "BigQuery":
                response = session.get(
                    f"{BIGQUERY}/{project}/datasets",
                    params={"maxResults": 1},
                    timeout=15,
                )
                detail = "可列出数据集"
            elif name == "BigQuery SQL":
                response = session.post(
                    f"{BIGQUERY}/{project}/queries",
                    json={
                        "query": "SELECT 1",
                        "useLegacySql": False,
                        "dryRun": True,
                        "location": target.location,
                    },
                    timeout=15,
                )
                detail = "查询预检通过"
            else:
                response = session.post(
                    f"https://aiplatform.googleapis.com/v1/projects/{project}/locations/global/publishers/google/models/{MODEL}:countTokens",
                    json={"contents": [{"role": "user", "parts": [{"text": "hello"}]}]},
                    timeout=15,
                )
                detail = "模型计数接口可用"
            response.raise_for_status()
            return detail
    except GoogleAuthError:
        return 401
    except GoogleAPICallError as exc:
        if getattr(exc, "reason", None) == "SERVICE_DISABLED":
            return "disabled"
        return exc.code or 0
    except RequestException as exc:
        if exc.response is None:
            return 0
        try:
            details = exc.response.json()["error"].get("details", [])
            if any(d.get("reason") == "SERVICE_DISABLED" for d in details):
                return "disabled"
        except (ValueError, KeyError):
            pass
        return exc.response.status_code


def project_permissions(creds, project):
    # Resource Manager uses the caller's own quota, even when disabled on the target.
    names = [
        "bigquery.tables.create",
        "bigquery.tables.updateData",
        "aiplatform.endpoints.predict",
        "bigquery.datasets.create",
    ]
    try:
        with AuthorizedSession(creds) as session:
            response = session.post(
                f"https://cloudresourcemanager.googleapis.com/v1/projects/{project}:testIamPermissions",
                json={"permissions": names},
                timeout=15,
            )
            response.raise_for_status()
            granted = response.json().get("permissions", [])
    except (GoogleAuthError, RequestException):
        return [
            {"service": "项目权限", "ok": False, "detail": "无法核对写入与预测权限"}
        ]
    write = all(name in granted for name in names[:2])
    predict = "aiplatform.endpoints.predict" in granted
    create = "bigquery.datasets.create" in granted
    return [
        {
            "service": "新建数据集",
            "ok": create,
            "detail": "允许创建" if create else "未确认创建权限，可选择已有数据集",
        },
        {
            "service": "BigQuery 写入",
            "ok": write,
            "detail": "项目允许建表和写入"
            if write
            else "未获项目级建表或写入权限，需按数据集确认",
        },
        {
            "service": "Vertex AI",
            "ok": predict,
            "detail": "项目允许调用预测" if predict else "未确认项目级预测权限",
        },
    ]


@router.post("/check")
def check(target: Target):
    identity = authorized()
    creds = (
        identity.with_quota_project(target.project)
        if hasattr(identity, "with_quota_project")
        else identity
    )
    services = ("Meridian Studio", "BigQuery", "BigQuery SQL", "Gemini")
    messages = {
        401: "请重新登录",
        403: "访问受限，请核对服务权限",
        400: "请核对项目与区域",
        404: "项目、区域或模型不可用",
        429: "请求过多，请稍后重试",
        "disabled": "项目未启用此服务",
    }
    with ThreadPoolExecutor(max_workers=len(services) + 1) as pool:
        permissions = pool.submit(project_permissions, identity, target.project)
        results = pool.map(lambda name: check_service(creds, target, name), services)
        return [
            {
                "service": name,
                "ok": isinstance(result, str) and result != "disabled",
                "detail": messages.get(
                    result,
                    result if isinstance(result, str) else "暂时无法验证，请重试",
                ),
            }
            for name, result in zip(services, results)
        ] + permissions.result()
