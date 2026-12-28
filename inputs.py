"""Input checks and immutable Studio request settings."""

import csv
import io
import math
import re
import sys
from datetime import date
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints, model_validator

from platform_inputs import PriorRow, prior_spec

csv.field_size_limit(sys.maxsize)

CLOUD_COLUMN = re.compile(r"[a-zA-Z_][a-zA-Z0-9_]{0,299}")
Column = Annotated[
    str, StringConstraints(min_length=1, max_length=300, pattern=r"^[^,，\r\n]+$")
]


class Channel(BaseModel, extra="forbid"):
    channel: str = Field(min_length=1, max_length=100, pattern=r"^[^\r\n\t]+$")
    spend_column: Column


class MediaChannel(Channel):
    impressions_column: Column


class ReachFrequencyChannel(Channel):
    reach_column: Column
    frequency_column: Column


class Source(BaseModel):
    project: str = Field(pattern=r"^[a-z][a-z0-9-]{4,28}[a-z0-9]$")
    location: str = Field(pattern=r"^[a-z][a-z0-9-]{1,39}$")
    source: str = Field(pattern=r"^[a-zA-Z0-9_]{1,1024}(\.[a-zA-Z0-9_-]{1,1024})?$")


class FieldMapping(BaseModel):
    time_column: Column
    kpi_column: Column
    channels: list[MediaChannel | ReachFrequencyChannel] = Field(
        min_length=1, max_length=100
    )
    controls: list[Column] = Field(default_factory=list, max_length=100)

    treatments: list[Column] = Field(default_factory=list)

    @property
    def columns(self):
        return [
            self.time_column,
            self.kpi_column,
            *self.controls,
            *self.treatments,
            *(
                key
                for c in self.channels
                for key in c.model_dump(exclude={"channel"}).values()
            ),
        ]

    def renamed(self, names):
        def rename(col):
            return names.get(col, col)

        return self.model_copy(
            update={
                "time_column": rename(self.time_column),
                "kpi_column": rename(self.kpi_column),
                "controls": [rename(col) for col in self.controls],
                "treatments": [rename(col) for col in self.treatments],
                "channels": [
                    ch.model_copy(
                        update={
                            key: rename(col)
                            for key, col in ch.model_dump(exclude={"channel"}).items()
                        }
                    )
                    for ch in self.channels
                ],
            }
        )

    @model_validator(mode="after")
    def validate_mapping(self):
        if len(set(k.casefold() for k in self.columns)) != len(self.columns):
            raise ValueError("日期、指标、控制变量和渠道的列不能重复")
        if any(c.channel.strip() != c.channel for c in self.channels):
            raise ValueError("渠道名首尾不能带空格")
        names = [c.channel.casefold() for c in self.channels] + [
            t.casefold() for t in self.treatments
        ]
        if len(set(names)) != len(names):
            raise ValueError("渠道名不能重复")
        return self


class Config(Source, FieldMapping):
    title: str = Field(min_length=1, max_length=100)
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    first: date | None = None
    last: date | None = None
    sampling: dict[str, int] = Field(default_factory=dict)
    model_options: dict = Field(default_factory=dict)

    platform_prior: list[PriorRow] | None = Field(default=None, min_length=1)
    dimension_label: str = Field(default="", max_length=512)
    prior_label: str = Field(default="", max_length=512)

    def upload_names(self):
        # Keep legal source names. Reserve all of them before generating aliases.
        used = {col.casefold() for col in self.columns}
        names = {}
        number = 1
        for col in self.columns:
            if CLOUD_COLUMN.fullmatch(col):
                continue
            while f"nexus_col_{number}" in used:
                number += 1
            names[col] = f"nexus_col_{number}"
            number += 1
        return names

    @model_validator(mode="after")
    def validate_config(self):
        if "." in self.source and self.upload_names():
            raise ValueError(
                "BigQuery 列名须使用英文字母、数字和下划线，且不能以数字开头"
            )
        if self.first and self.last and self.first > self.last:
            raise ValueError("开始日期晚于结束日期")
        for key, v in self.sampling.items():
            if (
                key not in {"n_chains", "n_adapt", "n_burnin", "n_keep"}
                or not 1 <= v <= 2147483647
            ):
                raise ValueError("训练参数须为正整数")
        return self

    def requests(self, ident):
        table = self.source if "." in self.source else f"{self.source}.mw_{ident}"
        dataset, name = table.split(".")
        mapping = {
            "aggregated_bigquery_table": f"projects/{self.project}/datasets/{dataset}/tables/{name}",
            "time_column": self.time_column,
            "kpi_column": self.kpi_column,
            "control_columns": self.controls,
            "currency_code": self.currency,
            "default_unmatched_action": "INCLUDE",
        }
        selection = {}
        for channel in self.channels:
            key = (
                "paid_rf_channels"
                if isinstance(channel, ReachFrequencyChannel)
                else "paid_media_channels"
            )
            mapping.setdefault(key, []).append(channel.model_dump())
            selection.setdefault(key, []).append(channel.channel)
        if self.treatments:
            mapping["non_media_treatment_channels"] = [
                {"channel": key, "treatment_values_column": key}
                for key in self.treatments
            ]
            selection["non_media_treatment_channels"] = self.treatments
        spec = {"feature_selection": selection}
        if self.controls:
            spec["feature_selection"]["control_columns"] = self.controls
        if self.sampling:
            spec["sampling_parameters"] = {
                "posterior_sampling_parameters": self.sampling
            }
        if self.first or self.last:
            spec["training_period"] = {
                k: {"year": v.year, "month": v.month, "day": v.day}
                for k, v in [("first_date", self.first), ("last_date", self.last)]
                if v
            }

        def merge(target, extra):
            for key, value in extra.items():
                if key not in target:
                    target[key] = value
                elif isinstance(target[key], dict) and isinstance(value, dict):
                    merge(target[key], value)
                elif target[key] != value:
                    raise ValueError(f"参数 {key} 与上方表单重复，请只保留一处设置")

        if self.platform_prior:
            merge(
                spec,
                prior_spec(
                    self.platform_prior,
                    selection.get("paid_media_channels", []),
                    self.model_options,
                ),
            )
        merge(spec, self.model_options)
        return mapping, spec


def review_series(dates, constant, config):
    days = sorted(
        d
        for d in dates
        if (not config.first or config.first <= d)
        and (not config.last or d <= config.last)
    )
    notes = []
    gaps = {(b - a).days for a, b in zip(days, days[1:])}
    if gaps == {7} and len(days) < 156:
        notes.append(
            f"训练期有 {len(days)} 周。整体建模建议准备约 3 年周数据，便于区分季节变化与广告效果。"
        )
    elif len(gaps) > 1 and not gaps.issubset({28, 29, 30, 31}):
        notes.append("日期间隔不一致。请检查是否漏报，或混用了不同的统计周期。")
    if constant:
        notes.append(
            "训练期内这些列的数值始终不变，请检查是否漏报或改选有变化的指标："
            + "、".join(sorted(constant))
        )
    return notes


def budget_risk(config):
    if not any(isinstance(c, ReachFrequencyChannel) for c in config.channels):
        return "仅使用曝光渠道。Google 原生预算推演曾因空频次表报错，仍可建模。有同口径的曝光和触达数据时，可改用触达频次。"
    return ""


def select_csv(source, config, output_columns, *, source_names=None):
    reader = csv.reader(source, strict=True)
    header = next(reader, [])
    if source_names:
        header = [source_names.get(name, name) for name in header]
    columns = config.columns
    missing = [col for col in columns if header.count(col) != 1]
    if missing:
        raise ValueError("文件列缺失或重复：" + ", ".join(missing))
    indexes = [header.index(col) for col in columns]
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(output_columns)
    rf = [c for c in config.channels if isinstance(c, ReachFrequencyChannel)]
    dates = set()
    controls = {key: [] for key in [config.kpi_column, *config.controls]}
    mismatch = {c.channel: [] for c in config.channels}
    frequency_values = {c.channel: [] for c in rf}
    for c in rf:
        if re.search(
            r"(?:^|[_@])(imp|impressions?|reach|clicks?|spend|spd)$",
            c.frequency_column,
            re.I,
        ):
            raise ValueError(
                f"{c.channel} 的平均频次不能直接使用 {c.frequency_column}，请用曝光量除以触达人数"
            )
    constant = None
    for row in reader:
        if not row:
            continue
        try:
            if len(row) != len(header):
                raise ValueError("列数与表头不一致")
            selected = [row[i].strip() for i in indexes]
            try:
                day = date.fromisoformat(selected[0])
            except ValueError:
                raise ValueError(
                    f"{columns[0]} 请使用有效日期，例如 2024-01-01"
                ) from None
            if day in dates:
                raise ValueError(
                    f"{day} 日期重复，请先将同一天或同一周的数据汇总为一行"
                )
            record = {}
            for name, value in zip(columns[1:], selected[1:], strict=True):
                try:
                    number = float(value)
                except ValueError:
                    raise ValueError(
                        f"{name} 为空或不是数字。公式请先计算并保存"
                    ) from None
                if not math.isfinite(number):
                    raise ValueError(f"{name} 不是有效数字")
                if (
                    name not in config.controls
                    and name not in config.treatments
                    and number < 0
                ):
                    raise ValueError(f"{name} 不能为负数")
                record[name] = number
            if (not config.first or config.first <= day) and (
                not config.last or day <= config.last
            ):
                for key, history in controls.items():
                    history.append(record[key])
                for ch in config.channels:
                    metric = (
                        ch.reach_column
                        if isinstance(ch, ReachFrequencyChannel)
                        else ch.impressions_column
                    )
                    if (record[metric] > 0) != (record[ch.spend_column] > 0):
                        mismatch[ch.channel].append(day.isoformat())
                for ch in rf:
                    if record[ch.reach_column] > 0:
                        frequency_values[ch.channel].append(record[ch.frequency_column])
                if constant is None:
                    constant = record
                elif constant:
                    constant = {k: v for k, v in constant.items() if record[k] == v}
            if rf:
                for channel in rf:
                    reach = record[channel.reach_column]
                    frequency = record[channel.frequency_column]
                    if (reach > 0 and frequency < 1) or (reach == 0 and frequency != 0):
                        raise ValueError(
                            f"{channel.channel} 有触达时平均频次至少为 1，无触达时为 0"
                        )
        except ValueError as exc:
            raise ValueError(f"第 {reader.line_num} 行：{exc}") from exc
        dates.add(day)
        writer.writerow([day.isoformat(), *selected[1:]])
    if not dates or any(t and t not in dates for t in [config.first, config.last]):
        raise ValueError("文件无数据或训练起止日期不在表内")
    seen = {}
    for name, values in controls.items():
        signature = tuple(values)
        if len(values) < 2:
            raise ValueError("训练范围至少需要两个日期")
        if name in constant:
            raise ValueError(f"训练范围内 {name} 数值不变，请更换变量或扩大时间范围")
        if signature in seen:
            raise ValueError(
                f"{name} 与 {seen[signature]} 在训练期内完全相同，请移除重复的控制变量"
            )
        seen[signature] = name
    notes = review_series(dates, constant, config)
    if warning := budget_risk(config):
        notes.insert(0, warning)
    for ch in rf:
        values = frequency_values[ch.channel]
        if not values:
            raise ValueError(
                f"{ch.channel} 在训练范围内没有触达记录，请取消该渠道或调整日期"
            )
        distinct = len(set(values))
        if distinct <= 2 or len(values) * 10 < len(controls[config.kpi_column]):
            notes.insert(
                0,
                f"{ch.channel} 仅 {len(values)} 期有触达，平均频次有 {distinct} 种取值，预算建议需谨慎使用。",
            )
    for name, days in mismatch.items():
        if days:
            notes.append(
                f"{name} 有 {len(days)} 期花费与投放量不匹配（{'、'.join(days[:3])}{' 等' if len(days) > 3 else ''}）。请核对漏报或补记。"
            )
    return output.getvalue(), len(dates), notes
