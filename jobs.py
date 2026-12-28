"""Durable per-run execution. One process owns the local run directory."""

import asyncio
import json
import logging
import threading
import time
import uuid
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from types import SimpleNamespace

import google_accounts
import workflow


class Jobs:
    def __init__(self, root):
        self.root = root
        self.locks = defaultdict(threading.Lock)
        self.pending = set()

    @asynccontextmanager
    async def lifespan(self, app):
        self.loop = asyncio.get_running_loop()
        self.pool = ThreadPoolExecutor(thread_name_prefix="nexus")
        self.closing = False
        try:
            recover = []
            for path in self.root.glob("*/state.json"):
                try:
                    run = json.loads(path.read_text())
                    if run.get("execution") and run["id"] == path.parent.name:
                        recover.append(run)
                except (OSError, ValueError, KeyError):
                    logging.exception("Cannot read run %s", path.parent.name)
            if recover:
                await asyncio.to_thread(google_accounts.inventory)
                for run in recover:
                    self._schedule(run["id"], run["execution"]["id"])
            yield
        finally:
            self.closing = True
            for job in list(self.pending):
                job.cancel()
            await asyncio.gather(*self.pending, return_exceptions=True)
            await asyncio.to_thread(self.pool.shutdown, wait=True, cancel_futures=True)

    def start(self, folder, run, mode, *, budget=None, use_report=False, cancel=False):
        step = run["steps"][run["index"]]
        job = {
            "id": uuid.uuid4().hex,
            "group": step["group"] if mode == "node" or step["group"] == 7 else 6,
            "index": run["index"],
            "accepted": run["revision"] + 1,
            "budget": budget,
            "use_report": use_report,
            "cancel": cancel,
        }
        run["execution"] = job
        run["node_mode"] = mode == "node"
        run["revision"] += 1
        workflow.save(folder, run)
        self.loop.call_soon_threadsafe(self._schedule, run["id"], job["id"])

    def _schedule(self, key, ticket):
        if self.closing:
            return
        task = self.loop.create_task(self._drive(key, ticket))
        self.pending.add(task)
        task.add_done_callback(self.pending.discard)

    async def _drive(self, key, ticket):
        try:
            while not self.closing:
                delay = await self.loop.run_in_executor(
                    self.pool, self._step, key, ticket
                )
                if delay is None:
                    break
                await asyncio.sleep(delay)
        except Exception:
            logging.exception("Failed to process run %s", key)

    @staticmethod
    def _finished(run, job):
        if run["index"] >= len(run["steps"]):
            return True
        step = run["steps"][run["index"]]
        return (
            step["group"] > job["group"]
            or job.get("pause_at", run["index"]) != run["index"]
        )

    def _step(self, key, ticket):
        folder = self.root / key
        with self.locks[key]:
            run = json.loads((folder / "state.json").read_text())
            job = run.get("execution")
            if not job or job["id"] != ticket:
                return None
            token = google_accounts.account.set(run["account_id"])
            try:
                if not self._finished(run, job) and not (
                    run["status"] in ("stopped", "error")
                    and run["revision"] != job["accepted"]
                ):
                    self._advance(folder, run, job)
            except Exception as exc:
                run["steps"][run["index"]]["error"] = workflow.error_text(exc)
                run["status"] = "error"
            finally:
                google_accounts.account.reset(token)
            done = self._finished(run, job) or run["status"] in (
                "stopped",
                "error",
                "done",
            )
            if done:
                run.pop("execution", None)
            run["revision"] += 1
            run["updated"] = time.time()
            workflow.save(folder, run)
            if done:
                return None
            return 6 if run["status"] == "running" else 0

    @staticmethod
    def _advance(folder, run, job):
        step = run["steps"][run["index"]]
        first = job["index"] == run["index"]
        action = SimpleNamespace(
            approve=True,
            cancel=job["cancel"] and not step.get("cancel"),
            budget=job["budget"] if first else None,
            use_report=job["use_report"] and first and run["status"] == "stopped",
        )
        if not google_accounts.known(run["account_id"]):
            raise ValueError("请重新连接创建任务的 Google 账号后继续")
        run["revision"] += 1
        workflow.advance(folder, run, action)
