"""Write paged BigQuery rows to local, temporary export files."""

import csv
import json
import math
import re
from datetime import datetime, timedelta, timezone
from itertools import chain, islice
from zipfile import ZIP_DEFLATED, ZipFile

from xlsxwriter import Workbook

PART_ROWS = 1_048_575  # Reserve one Excel row for headers.
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


def record(fields, cells):
    if len(cells) != len(fields):
        raise ValueError("返回的字段数量发生变化，请重新导出。")
    return {
        field["name"]: value(field, cell.get("v"))
        for field, cell in zip(fields, cells, strict=True)
    }


def value(field, raw, repeated=True):
    if raw is None:
        return None
    if repeated and field.get("mode") == "REPEATED":
        return [value(field, cell.get("v"), False) for cell in raw]
    kind = field["type"]
    if kind in {"RECORD", "STRUCT"}:
        return record(field["fields"], raw["f"])
    if kind in {"INTEGER", "INT64"}:
        return int(raw)
    if kind in {"FLOAT", "FLOAT64"}:
        number = float(raw)
        return number if math.isfinite(number) else str(raw)
    if kind in {"BOOLEAN", "BOOL"}:
        return str(raw).lower() == "true"
    if kind == "TIMESTAMP":
        return (
            (EPOCH + timedelta(microseconds=int(raw)))
            .isoformat()
            .replace("+00:00", "Z")
        )
    return raw


def flat(v):
    if isinstance(v, (list, dict)):
        return json.dumps(v, ensure_ascii=False, separators=(",", ":"))
    return v


def csv_value(v):
    v = flat(v)
    if (
        isinstance(v, str)
        and re.match(r"^\s*[=+\-@]", v)
        and not re.fullmatch(r"[+-]?\d+(\.\d+)?", v)
    ):
        return "'" + v
    return v


def unique(label, used, limit):
    label = re.sub(r"[\x00-\x1f\\/:*?\[\]\"<>|]", "_", label).strip(" .'") or "Table"
    name = label[:limit].rstrip(" .'")
    i = 1
    while name.casefold() in used or name.casefold() == "history":
        i += 1
        suffix = f"_{i}"
        name = label[: limit - len(suffix)] + suffix
    used.add(name.casefold())
    return name


def chunks(rows):
    it = iter(rows)
    yield islice(it, PART_ROWS)
    for first in it:
        yield chain([first], islice(it, PART_ROWS - 1))


def excel(path, items):
    used = set()
    with Workbook(
        str(path),
        {
            "tmpdir": str(path.parent),
            "constant_memory": True,
            "strings_to_formulas": False,
            "strings_to_urls": False,
            "use_zip64": True,
        },
    ) as book:
        header = book.add_format(
            {
                "bold": True,
                "font_color": "#FFFFFF",
                "bg_color": "#244666",
                "valign": "vcenter",
            }
        )
        for label, fields, rows in items:
            names = [f["name"] for f in fields]
            if len(names) > 16384:
                raise ValueError("字段数超过 Excel 上限，请改用 JSON 或 Parquet。")
            for part in chunks(rows):
                sheet = book.add_worksheet(unique(label, used, 31))
                sheet.freeze_panes(1, 0)
                sheet.set_row(0, 24)
                sheet.write_row(0, 0, names, header)
                for i, name in enumerate(names):
                    sheet.set_column(i, i, max(16, min(42, len(name) + 5)))
                count = 0
                for count, row in enumerate(part, 1):
                    cells = []
                    for v in row.values():
                        v = flat(v)
                        if type(v) is int and abs(v) >= 10**15:
                            v = str(v)
                        if isinstance(v, str) and len(v) > 32767:
                            raise ValueError(
                                "单元格超过 Excel 字数限制，请改用 JSON 或 Parquet。"
                            )
                        cells.append(v)
                    if sheet.write_row(count, 0, cells):
                        raise ValueError("Excel 写入失败，请改用 JSON 或 Parquet。")
                sheet.autofilter(0, 0, count, len(names) - 1)


def parquet(path, fields, rows):
    import pyarrow as pa
    import pyarrow.parquet as pq

    def column(f):
        if f["type"] in {"RECORD", "STRUCT"}:
            kind = pa.struct([column(sub) for sub in f["fields"]])
        else:
            kind = {
                "INTEGER": pa.int64(),
                "INT64": pa.int64(),
                "BOOLEAN": pa.bool_(),
                "BOOL": pa.bool_(),
                "FLOAT": pa.float64(),
                "FLOAT64": pa.float64(),
            }.get(f["type"], pa.string())
        if f.get("mode") == "REPEATED":
            kind = pa.list_(kind)
        return pa.field(f["name"], kind, metadata={"bigquery_type": f["type"]})

    schema = pa.schema([column(f) for f in fields])
    with pq.ParquetWriter(path, schema, compression="snappy") as writer:
        while batch := list(islice(rows, 4096)):
            writer.write_table(pa.Table.from_pylist(batch, schema=schema))


def write_part(path, fmt, label, fields, rows):
    if fmt == "xlsx":
        excel(path, [(label, fields, rows)])
    elif fmt == "parquet":
        parquet(path, fields, rows)
    elif fmt == "csv":
        with path.open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow([csv_value(f["name"]) for f in fields])
            writer.writerows([csv_value(v) for v in row.values()] for row in rows)
    else:
        with path.open("w", encoding="utf-8") as stream:
            for row in rows:
                stream.write(json.dumps(row, ensure_ascii=False) + "\n")


def build(folder, items, fmt, combine, multiple):
    if combine and multiple:
        path = folder / "BigQuery.xlsx"
        excel(path, items)
        return path
    used = set()
    files = []
    for label, fields, rows in items:
        for part in chunks(rows):
            base = unique(label, used, 54)
            path = folder / f"{base}.{fmt}"
            write_part(path, fmt, label, fields, part)
            files.append(path)
    if not multiple and len(files) == 1:
        return files[0]
    archive = folder / "BigQuery.zip"
    with ZipFile(archive, "w", compression=ZIP_DEFLATED, allowZip64=True) as bundle:
        for path in files:
            bundle.write(path, path.name)
            path.unlink()
    return archive
