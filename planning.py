"""One approved budget scenario maps to one native Studio inference request."""

from datetime import date
from typing import Literal

from pydantic import BaseModel, Field


class Bounds(BaseModel, extra="forbid"):
    lower_spend_shift_ratio: float | None = Field(
        default=None, ge=0, lt=1, allow_inf_nan=False
    )
    upper_spend_shift_ratio: float | None = Field(
        default=None, ge=0, allow_inf_nan=False
    )


class Scenario(BaseModel, extra="forbid", str_strip_whitespace=True):
    title: str = Field(min_length=1, max_length=90)
    mode: Literal["fixed", "roi", "mroi"]
    initial_budget: float | None = Field(
        default=None, gt=0, le=1e12, allow_inf_nan=False
    )
    target: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    first: date | None = None
    last: date | None = None
    constraints: dict[str, Bounds] = Field(default_factory=dict)

    def parameters(self, run):
        flexible = self.mode != "fixed"
        if flexible != (self.target is not None):
            raise ValueError("固定预算无需回报目标，灵活预算需指定一项回报目标。")
        params = {"flexible": flexible}
        if flexible:
            params["target_" + self.mode] = self.target
        if self.initial_budget is not None:
            if round(self.initial_budget, 2) != self.initial_budget:
                raise ValueError("预算最多填写两位小数。")
            params["initial_budget"] = self.initial_budget
        if self.first or self.last:
            model = next(
                s["result"] for s in run["steps"] if s["method"] == "get_model"
            )
            period = model.get("effective_training_period")
            if not (
                period
                and self.first
                and self.last
                and date(**period["first_date"])
                <= self.first
                <= self.last
                <= date(**period["last_date"])
            ):
                raise ValueError("请选择训练期内的起止日期。")
            for key, d in (("start_date", self.first), ("end_date", self.last)):
                params[key] = {"year": d.year, "month": d.month, "day": d.day}
        if self.constraints:
            channels = {ch["channel"] for ch in run["config"]["channels"]}
            if self.constraints.keys() - channels:
                raise ValueError("渠道与当前模型不匹配。")
            params["channel_constraints"] = {
                name: b.model_dump(exclude_none=True)
                for name, b in self.constraints.items()
                if b.lower_spend_shift_ratio is not None
                or b.upper_spend_shift_ratio is not None
            }
        return params


def can_plan(run):
    if (
        not run["files"]
        or not run["steps"]
        or run["steps"][-1]["method"] not in ("infer_model", "run_connector")
    ):
        return False
    if run["status"] == "done":
        return run["index"] == len(run["steps"]) and bool(
            run["steps"][-1].get("finished")
        )
    step = run["steps"][run["index"]]
    if step["group"] != 7:
        return False
    if run["status"] == "ready":
        return step["method"] == "infer_model" and not step.get("request")
    # An unknown submission or polling failure must resume the original operation.
    return run["status"] == "stopped" or (run["status"] == "error" and "result" in step)


def begin(run, scenario):
    if not can_plan(run):
        raise ValueError("当前任务尚未就绪，请先核对云端进度。")
    params = scenario.parameters(run)
    start = min(run["index"], len(run["steps"]) - 1)
    for step in run["steps"][start:]:
        if "request" in step:
            run.setdefault("budget_history", []).append(step)
    run["steps"][start:] = [
        {
            "group": 7,
            "method": "infer_model",
            "label": scenario.title,
            "parameters": params,
        }
    ]
    run.update(index=start, status="ready", budget=scenario.initial_budget)
