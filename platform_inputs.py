"""Translate the platform's column dictionary and per-channel priors to Studio."""

import csv
import io
import math
import re
from collections import defaultdict

from pydantic import BaseModel, ConfigDict, Field, model_validator


class DimensionRow(BaseModel):
    sheet: str
    varname: str
    mappingname: str = ""
    spdname: str = ""
    datatype: str = ""
    unit: str = ""


METRICS = {
    "impression": "impressions_column",
    "impressions": "impressions_column",
    "imp": "impressions_column",
    "reach": "reach_column",
    "frequency": "frequency_column",
    "freq": "frequency_column",
    "spend": "spend_column",
    "spd": "spend_column",
}


def platform_mapping(columns, dimension, *, series=None):
    by_role = defaultdict(lambda: defaultdict(set))
    controls, treatments, notes = [], [], []
    macros, trends, aliases = [], [], []
    derived, alternatives = {}, {}
    names = {key.casefold(): key for key in columns}
    if len(names) != len(columns):
        raise ValueError("请先区分仅大小写不同的列名")
    if dimension:
        missing = set()
        for row in dimension:
            key = row.varname
            if key not in columns:
                missing.add(key)
                continue
            if row.sheet != "media":
                kind = row.datatype.casefold().replace("_", " ").replace("-", " ")
                if kind in {"control", "controls", "control variable"}:
                    controls.append(key)
                elif kind == "macro":
                    macros.append(key)
                elif kind in {"trends", "trend"}:
                    trends.append(key)
                elif kind in {"non media treatment", "treatment"}:
                    treatments.append(key)
                continue
            channel = row.mappingname
            if not channel or channel.strip() != channel:
                raise ValueError(f"请核对 {key} 的 Dimension 渠道名")
            if row.spdname and row.spdname not in columns:
                missing.add(row.spdname)
            unit = row.unit.casefold()
            if unit in {"click", "clicks", "clk"}:
                continue
            role = METRICS.get(unit) or METRICS.get(
                re.split("[_@]", key)[-1].casefold()
            )
            if role:
                by_role[channel][role].add(key)
                if row.spdname:
                    by_role[channel]["spend_column"].add(row.spdname)
            else:
                aliases.append(key)
        if missing:
            raise ValueError(
                "Dimension 与 Datacube 不匹配，缺少列："
                + "、".join(sorted(missing)[:6])
            )
    else:
        for key in columns:
            match = re.fullmatch(r"(.+)[_@]([^_@]+)", key)
            if match and (role := METRICS.get(match[2].casefold())):
                by_role[match[1]][role].add(key)
    channels = []
    for name, roles in by_role.items():
        if any(len(v) > 1 for v in roles.values()):
            raise ValueError(f"{name} 对应多列同类指标，请在 Dimension 中保留唯一映射")
        values = {k: next(iter(v)) for k, v in roles.items()}
        cost = values.get("spend_column")
        imp = values.get("impressions_column")
        reach = values.get("reach_column")
        freq = values.get("frequency_column")
        if series is not None and cost and reach and imp and not freq:
            try:
                frequencies = average_frequency(series[imp], series[reach])
            except ValueError as exc:
                notes.append(f"{name} {exc}，已保留曝光建模")
            else:
                freq = f"{name}_frequency"
                while freq.casefold() in names:
                    freq += "_derived"
                names[freq.casefold()] = freq
                derived[freq] = frequencies
        if cost and reach and freq:
            channels.append(
                dict(
                    channel=name,
                    spend_column=cost,
                    reach_column=reach,
                    frequency_column=freq,
                )
            )
            if imp:
                alternatives[name] = {
                    "impressions_column": imp,
                    "reach_column": reach,
                    "frequency_column": freq,
                }
        elif cost and imp:
            channels.append(
                dict(channel=name, spend_column=cost, impressions_column=imp)
            )
            if reach and series is None:
                notes.append(f"{name} 缺少频次，按曝光建模")
        else:
            notes.append(f"{name} 缺少完整投放指标，暂未加入")

    def find(*keys):
        return next((names[k] for k in keys if k in names), "")

    target = find("kpi_revenue", "revenue", "sales", "kpi")
    if not target or not channels or not find("date", "week", "time"):
        raise ValueError("未能配齐日期、销售额和投放渠道，请核对文件或手动分配")
    excluded = []
    duplicates = 0
    if series is not None:
        controls, excluded, duplicates = choose_controls(
            series, controls, macros, trends, aliases, by_role, target
        )
    return {
        "derived": derived,
        "alternatives": alternatives,
        "excluded": excluded,
        "duplicate_count": duplicates,
        "mapping": {
            "time_column": find("date", "week", "time"),
            "kpi_column": target,
            "channels": channels,
            "controls": controls,
            "treatments": treatments,
        },
        "title": "Dimension 渠道字典" if dimension else "平台列名规则",
        "note": "。".join(notes),
    }


def average_frequency(impressions, reaches):
    result = []
    for i, (raw_imp, raw_reach) in enumerate(zip(impressions, reaches, strict=True), 2):
        try:
            imp, reach = float(raw_imp), float(raw_reach)
        except ValueError:
            raise ValueError(f"第 {i} 行曝光或触达缺失") from None
        if not (math.isfinite(imp) and math.isfinite(reach) and 0 <= reach <= imp) or (
            reach == 0 and imp != 0
        ):
            raise ValueError(f"第 {i} 行触达与曝光不匹配")
        value = imp / reach if reach else 0
        if not math.isfinite(value):
            raise ValueError(f"第 {i} 行无法计算频次")
        result.append(value)
    return result


def choose_controls(series, explicit, macros, trends, aliases, channels, target):
    """Compare complete series. Prefer the non-media dictionary over media aliases."""
    selected, excluded = [], []
    duplicates = 0
    seen = {}

    def canonical(key):
        return re.sub(r"[ _-]", "", key.casefold())

    paid = {canonical(name) for name in channels}
    for key in dict.fromkeys([target, *explicit, *macros, *trends, *aliases]):
        try:
            values = tuple(map(float, series[key]))
        except ValueError:
            values = ()
        if not values or not all(map(math.isfinite, values)):
            if key in explicit or key in macros:
                excluded.append([key, "包含空值或非数字"])
            continue
        if key == target:
            seen[values] = key
            continue
        if values in seen:
            duplicates += 1
            excluded.append([key, "与 " + seen[values] + " 完全相同"])
            continue
        seen[values] = key
        if key in aliases:
            continue
        if min(values) == max(values):
            excluded.append([key, "所有行数值相同"])
        elif key in trends or (key in macros and canonical(key) in paid):
            excluded.append([key, "趋势或同名渠道指标，可手动加入"])
        else:
            selected.append(key)
    return selected, excluded, duplicates


def prepare_platform(stream, dimension):
    reader = csv.reader(stream, strict=True)
    header = next(reader, [])
    if (
        not header
        or any(not key.strip() for key in header)
        or len(set(header)) != len(header)
    ):
        raise ValueError("Datacube 表头为空或重复")
    rows = [row for row in reader if row]
    if not rows or any(len(row) != len(header) for row in rows):
        raise ValueError("Datacube 无数据或列数不一致")
    series = dict(zip(header, zip(*rows, strict=True), strict=True))
    plan = platform_mapping(header, dimension, series=series)
    derived = plan.pop("derived")
    plan["frequency_ranges"] = {}
    for key, values in derived.items():
        active = [v for v in values if v > 0]
        plan["frequency_ranges"][key] = [min(active), max(active)] if active else [0, 0]
    plan["columns"] = [*header, *derived]
    plan["rows"] = len(rows)
    if derived:
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow(plan["columns"])
        for row, values in zip(rows, zip(*derived.values(), strict=True), strict=True):
            writer.writerow([*row, *values])
        plan["csv"] = output.getvalue()
    return plan


class PriorRow(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    varname: str = Field(min_length=1)
    roi_m_mu: float
    roi_m_sigma: float = Field(gt=0)
    alpha_m_left: float = Field(ge=0)
    alpha_m_right: float = Field(le=1)
    slope_m_loc: float
    ec_m_loc: float
    ec_m_scale: float = Field(gt=0)
    ec_m_low: float
    ec_m_high: float
    mean_pct: float | None = Field(default=None, gt=0)
    dev: float | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def bounds(self):
        if (
            self.varname.strip() != self.varname
            or self.alpha_m_left >= self.alpha_m_right
            or self.ec_m_low >= self.ec_m_high
        ):
            raise ValueError(f"请核对 {self.varname} 的名称及先验上下界")
        if (self.mean_pct is None) != (self.dev is None):
            raise ValueError(f"{self.varname} 的 mean% 和 dev 需要成对填写")
        return self


def prior_spec(rows, channels, options):
    if any(
        k in options
        for k in (
            "prior_distributions",
            "priorDistributions",
            "prior_tfp_distributions",
            "priorTfpDistributions",
        )
    ):
        raise ValueError("已导入 Prior，请移除 JSON 中的先验设置")
    params = options.get("hyperparameters", {})
    mode = params.get("media_prior_type", "ROI")
    if mode not in ("ROI", "CONTRIBUTION") or any(
        k in params
        for k in ("paid_media_prior_type", "paidMediaPriorType", "mediaPriorType")
    ):
        raise ValueError("平台 Prior 支持 ROI 或贡献占比，请核对曝光渠道先验")
    index = {row.varname: row for row in rows}
    if len(index) != len(rows):
        raise ValueError("Prior 中的 VarName 重复")
    ordered = []
    for name in channels:
        row = index.get(name)
        if not row:
            candidates = [
                r for k, r in index.items() if k.casefold() == name.casefold()
            ]
            if len(candidates) != 1:
                raise ValueError(f"Prior 未能唯一匹配渠道 {name}")
            row = candidates[0]
        ordered.append(row)
    if not ordered:
        raise ValueError("平台 Prior 仅适用于曝光渠道，请移除该文件")

    def dist(name, kind, **fields):
        # TFP constructor parameters are ordered by the selected media channels.
        parameters = {"name": {"string_value": name}}
        for parameter, column in fields.items():
            parameters[parameter] = {
                "list_value": {
                    "values": [
                        {"scalar_value": getattr(row, column)} for row in ordered
                    ]
                }
            }
        return {"distribution_type": kind, "parameters": parameters}

    distributions = {
        "alpha_m": dist("alpha_m", "Uniform", low="alpha_m_left", high="alpha_m_right"),
        "slope_m": dist("slope_m", "Deterministic", loc="slope_m_loc"),
        "ec_m": dist(
            "ec_m",
            "TruncatedNormal",
            loc="ec_m_loc",
            scale="ec_m_scale",
            low="ec_m_low",
            high="ec_m_high",
        ),
    }
    if mode == "ROI":
        distributions["roi_m"] = dist(
            "roi_m", "LogNormal", loc="roi_m_mu", scale="roi_m_sigma"
        )
    else:
        if any(row.mean_pct is None for row in ordered):
            raise ValueError("贡献占比模式需要每个曝光渠道的 mean% 和 dev")
        distributions["contribution_m"] = dist(
            "contribution_m", "Beta", concentration1="mean_pct", concentration0="dev"
        )
    return {
        "hyperparameters": {"media_prior_type": mode},
        "prior_tfp_distributions": distributions,
    }
