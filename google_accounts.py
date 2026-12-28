"""Google identities for the local, single-user Nexus Studio server."""

import hashlib
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from contextvars import ContextVar
from pathlib import Path
from threading import Lock

import google.auth
from google.auth.exceptions import DefaultCredentialsError
from google.oauth2.credentials import Credentials

PROFILE = Path.home() / ".config/nexus-studio/gcloud"
CLI = (
    Path(__file__).resolve().parent
    / "vendor/google-cloud-sdk/bin"
    / ("gcloud.cmd" if os.name == "nt" else "gcloud")
)
SCOPES = ["https://www.googleapis.com/auth/cloud-platform"]
account = ContextVar("google_account", default=None)
login_lock = Lock()
_identities = {}


def cli(*args, private=False, login=False):
    env = dict(os.environ)
    env.setdefault("CLOUDSDK_PYTHON", sys.executable)
    env.update(
        CLOUDSDK_COMPONENT_MANAGER_DISABLE_UPDATE_CHECK="true",
        CLOUDSDK_CORE_DISABLE_FILE_LOGGING="true",
        CLOUDSDK_CORE_DISABLE_USAGE_REPORTING="true",
    )
    if private:
        for name in (
            "CLOUDSDK_ACTIVE_CONFIG_NAME",
            "CLOUDSDK_CORE_ACCOUNT",
            "CLOUDSDK_CORE_PROJECT",
            "CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE",
            "CLOUDSDK_AUTH_ACCESS_TOKEN",
            "CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT",
        ):
            env.pop(name, None)
        env["CLOUDSDK_CONFIG"] = str(PROFILE)
    try:
        return subprocess.check_output(
            [CLI, *args, "--quiet"],
            env=env,
            timeout=240 if login else 40,
            stdin=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
    except (OSError, subprocess.SubprocessError):
        raise DefaultCredentialsError("Google 授权不可用，请重新登录") from None


def adc(project):
    return google.auth.default(scopes=SCOPES, quota_project_id=project)


def listed_accounts(private):
    try:
        return json.loads(cli("auth", "list", "--format=json", private=private))
    except (DefaultCredentialsError, ValueError):
        return []


def inventory():
    global _identities
    identities = {}
    preferred = ""
    active = ""
    project = os.getenv("MERIDIAN_PROJECT", "")
    try:
        # Local desktop only. Avoid probing the Compute Engine metadata server at startup.
        config = Path(os.getenv("CLOUDSDK_CONFIG", Path.home() / ".config/gcloud"))
        if (
            not os.getenv("GOOGLE_APPLICATION_CREDENTIALS")
            and not (config / "application_default_credentials.json").is_file()
        ):
            raise DefaultCredentialsError()
        creds, detected = adc(None)
        identities["adc"] = (
            getattr(creds, "service_account_email", None) or "应用默认凭据",
            None,
        )
        preferred = "adc"
        project = project or detected or ""
    except DefaultCredentialsError:
        pass
    installed = CLI.is_file() and os.access(CLI, os.X_OK)
    # Independent gcloud profiles can be read together. Apply them in priority order.
    profiles = [False, True] if PROFILE.is_dir() else [False]
    if not installed:
        profiles = []
    with ThreadPoolExecutor(max_workers=2) as pool:
        listings = list(pool.map(listed_accounts, profiles))
    for private, entries in zip(profiles, listings):
        for item in entries:
            email = item["account"]
            key = hashlib.sha256(email.encode()).hexdigest()[:24]
            identities[key] = (email, private)
            if item["status"] == "ACTIVE":
                if private:
                    active = key
                elif not preferred and not os.getenv("GOOGLE_APPLICATION_CREDENTIALS"):
                    preferred = key
                    if not project:
                        try:
                            project = cli("config", "get-value", "project")
                        except DefaultCredentialsError:
                            pass
    _identities = identities
    return {
        "accounts": [{"id": k, "name": v[0]} for k, v in identities.items()],
        "default": preferred or active,
        "project": project if preferred else "",
        "authorized": active,
        "canLogin": installed,
    }


def login():
    if not login_lock.acquire(blocking=False):
        raise ValueError("已有登录窗口，请先完成授权")
    try:
        PROFILE.mkdir(mode=0o700, parents=True, exist_ok=True)
        # Google handles the OAuth redirect and credential storage in this profile only.
        cli(
            "auth",
            "login",
            "--force",
            "--launch-browser",
            "--brief",
            private=True,
            login=True,
        )
        result = inventory()
        if not result["authorized"]:
            raise ValueError("未获取到 Google 账号，请重新登录")
        return result
    except (DefaultCredentialsError, OSError):
        raise ValueError("Google 登录未完成或已超时，请重试") from None
    finally:
        login_lock.release()


def known(key):
    return bool(key) and key in _identities


def owns(run):
    key = account.get()
    return bool(key) and run.get("account_id") == key


def credentials(project):
    key = account.get()
    if key is None:
        # Direct Python callers have no browser selection.
        key = inventory()["default"]
    selected = _identities.get(key)
    if not selected:
        raise DefaultCredentialsError("请先连接 Google 账号")
    if key == "adc":
        return adc(project)[0]
    email, private = selected
    token = cli("auth", "print-access-token", "--account=" + email, private=private)
    if not token:
        raise DefaultCredentialsError("Google 授权已过期，请重新登录")
    return Credentials(token, quota_project_id=project)
