"""Explicit Meridian RPC catalog and local protobuf validation."""

import inspect
import re
import typing
import uuid
from functools import cache
from pathlib import Path

from google.protobuf.json_format import MessageToDict, ParseDict, ParseError
from google.protobuf.descriptor import FieldDescriptor
from google.protobuf.message_factory import GetMessageClass
from pydantic import BaseModel, Field

from cloud import sdk, credentials

METHODS = {
    "工作区": {
        "list_workspaces": "列出工作区",
        "get_workspace": "查看工作区",
        "create_workspace": "创建工作区",
        "update_workspace": "修改工作区",
        "delete_workspace": "删除工作区",
    },
    "数据集": {
        "generate_datasets": "生成数据范围",
        "create_dataset": "保存数据集",
        "batch_create_datasets": "批量保存数据集",
        "get_dataset": "查看数据集",
        "list_datasets": "列出数据集",
        "preview_dataset": "预览数据",
        "update_dataset": "修改数据集",
        "batch_update_datasets": "批量修改数据集",
        "validate_dataset": "检查数据质量",
        "batch_validate_datasets": "批量检查数据质量",
        "fetch_eda_result": "查看检查明细",
        "fetch_eda_report": "获取数据报告",
        "delete_dataset": "删除数据集",
        "batch_delete_datasets": "批量删除数据集",
    },
    "模型": {
        "create_model": "创建模型",
        "batch_create_models": "批量创建模型",
        "get_model": "查看模型",
        "list_models": "列出模型",
        "download_model_spec": "读取训练参数",
        "download_msp_params": "读取情景规划参数",
        "update_model": "修改模型",
        "train_model": "训练模型",
        "batch_train_models": "批量训练",
        "fetch_main_models": "读取主要模型",
        "delete_model": "删除模型",
    },
    "结果文件": {
        "list_model_artifacts": "列出文件",
        "get_model_artifact": "查看文件信息",
        "create_model_artifact": "登记文件",
        "batch_create_model_artifacts": "批量登记文件",
        "read_artifact_content": "读取文件内容",
    },
    "预算推演": {
        "run_model_scenario_planning": "准备情景规划",
        "infer_model": "计算预算方案",
    },
    "汇总曲线": {
        "create_aggcurve": "创建汇总曲线",
        "batch_create_aggcurves": "批量创建曲线",
        "trigger_aggcurve": "计算汇总曲线",
        "batch_trigger_aggcurves": "批量计算曲线",
        "get_aggcurve": "查看汇总曲线",
        "list_aggcurves": "列出汇总曲线",
        "get_looker_artifact": "查看 Looker 结果",
    },
    "云端操作与区域": {
        "list_operations": "列出云端操作",
        "get_operation": "查询操作进度",
        "cancel_operation": "取消操作",
        "delete_operation": "删除操作记录",
        "get_location": "查看区域",
        "list_locations": "列出区域",
    },
}
READ_PREFIXES = ("get_", "list_", "fetch_", "download_", "preview_", "read_")
RPC = {
    key: getattr(sdk.MeridianClient, key) for group in METHODS.values() for key in group
}
TYPES = {
    key: typing.get_args(inspect.signature(fn).parameters["request"].annotation)[0]
    for key, fn in RPC.items()
}


class Invocation(BaseModel):
    method: str
    task: uuid.UUID | None = None
    project: str | None = Field(default=None, pattern=r"^[a-z][a-z0-9-]{4,28}[a-z0-9]$")
    parameters: dict
    confirm: str = Field(default="", max_length=100)


def pb(obj):
    if isinstance(obj, type):
        return obj.pb() if hasattr(obj, "pb") else obj
    return type(obj).pb(obj) if hasattr(type(obj), "pb") else obj


def parse(cls, parameters):
    try:
        obj = ParseDict(parameters, pb(cls)())
        return cls.wrap(obj) if hasattr(cls, "wrap") else obj
    except (ParseError, TypeError, ValueError) as exc:
        raise ValueError("参数不符合 SDK 定义，" + str(exc)[:320]) from exc


def as_json(obj):
    return MessageToDict(pb(obj), preserving_proto_field_name=True)


def field_docs(descriptor):
    """Match descriptions by declaring message, not just the field name."""
    file = descriptor.file
    path = descriptor.full_name.removeprefix(file.package + ".")
    if file.package == "google.cloud.meridian.v1alpha":
        cls = sdk
        for part in path.split("."):
            cls = getattr(cls, part, None)
        doc = inspect.getdoc(cls) or ""
        attrs = doc.partition("Attributes:\n")[2]
        sections = re.split(r"(?m)^    (\w+) \([^\n]+\):\s*\n", attrs)
        docs = {}
        for name, body in zip(sections[1::2], sections[2::2]):
            body = body.split("This field is a member of")[0]
            body = re.sub(r"={5,}.*?={5,}", "", body)
            docs[name] = " ".join(body.replace("``", "").split())
        return docs
    return proto_comments(file.name).get(path, {})


@cache
def proto_comments(filename):
    """Some SDK fields are defined in imported protobuf schemas, not Python."""
    if filename == "google/longrunning/operations.proto":
        filename = "google/longrunning/operations_proto.proto"
    path = Path(sdk.__file__).parents[3] / filename
    if not path.is_file():
        return {}
    comments = {}
    scope = []
    pending = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if line.startswith("//"):
            pending.append(line[2:].strip())
            continue
        block = re.match(r"(message|enum|oneof|service)\s+(\w+)\s*\{", line)
        if block and "}" not in line:
            scope.append(block[2] if block[1] == "message" else "")
        elif line.startswith("}") and scope:
            scope.pop()
        elif pending and scope and (field := re.search(r"\b(\w+)\s*=\s*\d+", line)):
            key = ".".join(filter(None, scope))
            comments.setdefault(key, {})[field[1]] = " ".join(pending)
        pending.clear()
    return comments


def accepts_legacy_field(field):
    """A local JSON round trip checks wire compatibility, never server behavior."""
    sample = {
        FieldDescriptor.TYPE_MESSAGE: {},
        FieldDescriptor.TYPE_DOUBLE: 0.2,
        FieldDescriptor.TYPE_INT32: 1,
        FieldDescriptor.TYPE_ENUM: 1,
    }.get(field.type)
    if sample is None:
        return False
    obj = GetMessageClass(field.containing_type)()
    try:
        ParseDict({field.name: [sample] if field.is_repeated else sample}, obj)
        return field.name in as_json(obj)
    except (TypeError, ValueError, ParseError):
        return False


@cache
def catalog():
    schemas = {}
    scalar = {
        getattr(FieldDescriptor, k): k[5:].lower()
        for k in dir(FieldDescriptor)
        if k.startswith("TYPE_")
    }

    def add(d):
        if d.full_name in schemas:
            return d.full_name
        fields = schemas[d.full_name] = []
        docs = field_docs(d)
        for f in d.fields:
            item = {"name": f.name, "type": scalar[f.type]}
            description = docs.get(f.name, "")
            if description:
                item["description"] = description
                if description.startswith("Output only."):
                    item["output"] = True
                if "no longer supported" in description.lower():
                    item["unsupported"] = True
            if f.is_repeated:
                item["many"] = True
            if f.GetOptions().deprecated or re.search(r"\bDeprecated[:.]", description):
                item["deprecated"] = True
                # MeridianModel is reachable only via the output-only Model.meridian_model.
                if d.full_name == "mmm.v1.model.meridian.MeridianModel":
                    item["output"] = True
                if not item.get("output") and not item.get("unsupported"):
                    item["sdk_accepted"] = accepts_legacy_field(f)
            if f.enum_type:
                item["values"] = list(f.enum_type.values_by_name)
            if f.message_type:
                item["ref"] = add(f.message_type)
                if f.message_type.GetOptions().map_entry:
                    item["type"] = "map"
            if f.containing_oneof and not f.containing_oneof.name.startswith("_"):
                item["oneof"] = f.containing_oneof.name
            fields.append(item)
        return d.full_name

    types = {name: add(pb(cls).DESCRIPTOR) for name, cls in TYPES.items()}
    return {
        "groups": METHODS,
        "requests": types,
        "schemas": schemas,
        "model": add(sdk.ModelSpec.pb().DESCRIPTOR),
        "reads": [key for key in RPC if key.startswith(READ_PREFIXES)],
    }


def validate(call, project, number):
    if call.method not in RPC:
        raise ValueError("未支持此 SDK 方法")
    request = parse(TYPES[call.method], call.parameters)
    data = as_json(request)

    allowed = {project}
    if number:
        allowed.add(str(number))

    def check(value):
        if isinstance(value, dict):
            for v in value.values():
                check(v)
        elif isinstance(value, list):
            for v in value:
                check(v)
        elif isinstance(value, str) and value.startswith("projects/"):
            if value.split("/")[1] not in allowed or any(
                x in value for x in ("..", "%", "?", "#")
            ):
                raise ValueError("资源必须属于当前项目且使用完整名称")

    check(data)
    root = call.method.removeprefix("update_")
    target = data.get("name") or data.get("parent") or data.get(root, {}).get("name")
    if not target or not target.startswith("projects/"):
        raise ValueError("请填写当前项目下完整的 name 或 parent")
    if not call.method.startswith(READ_PREFIXES) and call.confirm != call.method:
        raise ValueError("请确认本次云端操作")
    return request


def invoke(call, project, number):
    request = validate(call, project, number)
    with sdk.MeridianClient(
        credentials=credentials(project), transport="rest"
    ) as client:
        result = RPC[call.method](client, request=request, timeout=180, retry=None)
        if hasattr(result, "pages"):
            result = next(result.pages)
        if hasattr(result, "operation"):
            return {"operation": result.operation.name}
        if result is None:
            return {"completed": True}
        return as_json(result)
