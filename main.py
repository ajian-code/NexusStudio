"""Start Nexus Studio with uv run --locked main.py."""

import hashlib
import os
import platform
import sys
import tarfile
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import requests
import uvicorn

from google_accounts import CLI

# Hash the versioned archives. The rolling tarballs have different gzip headers.
GCLOUD_VERSION = "596.0.2"
SHA256 = {
    "linux-x86_64": "afa23b16c3c9fafd20eaab4b538d945584d8d5696adcd4a4183f0cc878ca974b",
    "linux-arm": "30a6304684631dde78e612c28a341bb96428b88a119f988f026e5ed8c4212868",
    "darwin-arm": "eed9504e0197f6cd0c49269ddd6118a2dbc0318dcea1aa7596aa108194034be0",
    "windows-x86_64": "5be7c23d6554e82eb2544e19760243b1805edfcadbbd878bda958c0a571b1e1c",
}


def install_gcloud():
    if CLI.is_file() and os.access(CLI, os.X_OK):
        return
    sdk = CLI.parents[1]
    if sdk.exists():
        raise SystemExit(
            f"Incomplete Google Cloud CLI at {sdk}. Check {CLI} before retrying."
        )

    machine = platform.machine().lower()
    arch = {"arm64": "arm", "aarch64": "arm", "amd64": "x86_64"}.get(machine, machine)
    target = f"{platform.system().lower()}-{arch}"
    if target not in SHA256:
        raise SystemExit(f"No bundled Google Cloud CLI installer for {target}.")
    extension = "zip" if os.name == "nt" else "tar.gz"
    filename = f"google-cloud-cli-{GCLOUD_VERSION}-{target}.{extension}"
    url = f"https://dl.google.com/dl/cloudsdk/channels/rapid/downloads/{filename}"
    print(f"Installing Google Cloud CLI {GCLOUD_VERSION} for {target}…", flush=True)
    with TemporaryDirectory(dir=sdk.parent, prefix=".gcloud-") as tmp:
        archive = Path(tmp) / filename
        digest = hashlib.sha256()
        try:
            with requests.get(url, stream=True, timeout=(15, 90)) as response:
                response.raise_for_status()
                with archive.open("wb") as stream:
                    for block in response.iter_content(1024 * 1024):
                        digest.update(block)
                        stream.write(block)
        except requests.RequestException as exc:
            raise SystemExit(
                f"Cannot download {url}. Check your network and retry. {exc}"
            ) from exc
        if digest.hexdigest() != SHA256[target]:
            raise SystemExit(f"Checksum mismatch for {filename}. Installation stopped.")
        if extension == "zip":
            with ZipFile(archive) as package:
                package.extractall(tmp)
        else:
            with tarfile.open(archive) as package:
                package.extractall(tmp, filter="data")
        extracted = Path(tmp) / sdk.name
        if not (extracted / "bin" / CLI.name).is_file():
            raise SystemExit(f"Missing {CLI.name} in {filename}.")
        extracted.rename(sdk)


if __name__ == "__main__":
    os.umask(0o077)
    install_gcloud()
    # google-auth also invokes gcloud by name to resolve the default project.
    os.environ["PATH"] = str(CLI.parent) + os.pathsep + os.environ["PATH"]
    os.environ["CLOUDSDK_PYTHON"] = sys.executable
    uvicorn.run(
        "server:app",
        host="127.0.0.1",
        port=int(os.getenv("WORKBENCH_PORT", "8796")),
        access_log=False,
    )
