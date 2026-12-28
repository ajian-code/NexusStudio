# Nexus Studio

Nexus Studio 是一款在本机运行的营销组合建模工具。导入每周销售和广告数据后，可以核对渠道、训练 Google Meridian 模型，再用同一模型比较多份预算方案。

**本机负责整理数据和保存结果，Google Cloud 负责训练和预算推演。** 打开工作台无需登录。提交云端任务前，需要有 Meridian Studio 访问权限的项目和可用的 BigQuery 数据集。云端操作可能产生费用。

[快速启动](#快速启动) · [准备数据](#准备数据) · [第一次建模](#第一次建模) · [预算推演](#预算推演) · [开发与构建](#开发与构建) · [常见问题](#常见问题)

## 快速启动

准备好 [Git](https://git-scm.com/downloads) 和 [uv](https://docs.astral.sh/uv/getting-started/installation/)。仓库已包含构建好的前端和 Meridian Studio v1alpha Python SDK，直接使用时无需安装 Node.js。

```bash
git clone https://github.com/ajian-code/NexusStudio.git
cd NexusStudio
uv run --locked main.py
```

看到 `Uvicorn running` 后，打开 [http://127.0.0.1:8796](http://127.0.0.1:8796/)。终端保持运行，按 `Ctrl+C` 停止服务。macOS 和 Linux 也可以用 `./start.sh` 启动。

首次启动需要联网。uv 按锁文件准备 Python 3.12 和依赖，启动脚本将 Google Cloud CLI 下载到 `vendor/google-cloud-sdk/`，并校验安装包。当前自动安装支持 Apple 芯片 Mac、Linux x86_64 / ARM64 和 Windows x86_64。其他平台需自行将兼容的 CLI 放入该目录。

## 准备数据

建议先汇总订单和广告明细，每周一行，所有渠道使用相同的统计周期、市场范围和币种。表头可以自定义，在「确认识别结果」里指定每一列的用途。

| 数据来源 | 操作 |
| --- | --- |
| CSV、XLSX、XLS | 从首页选取文件。Excel 有多个工作表时，选择包含建模数据的那一张。 |
| 平台导出包 | 拖入 ZIP，或同时选择 Datacube、Dimension、Prior（Config）三份 Excel。它们分别提供每期数据、字段对应关系和渠道先验。 |
| BigQuery | 点击「连接 BigQuery」，选择项目和数据集，找到目标表后点「用于建模」。手动输入时使用 `数据集.表名`。云端表的列名使用英文字母、数字和下划线，且不能以数字开头。 |

下面的两行仅展示表格结构。训练时应使用完整的历史序列，按周汇总时建议准备约三年数据。

```csv
week,revenue,search_spend,search_impressions,video_spend,video_reach,video_frequency,holiday
2025-01-06,128000,4200,210000,6500,80000,2.5,0
2025-01-13,151000,4800,225000,7200,90000,2.8,1
```

| 角色 | 示例字段 | 核对要点 |
| --- | --- | --- |
| 日期 | `week` | 同一周只出现一次。使用 `YYYY-MM-DD` 格式，避免缺周。 |
| 目标指标 | `revenue` | 填全市场当周总销售额。渠道各自归因的销售额不能代替总额。 |
| 曝光渠道 | `search_spend`、`search_impressions` | 每个渠道分别提供花费和曝光量。至少配置一个付费渠道。 |
| 触达频次渠道 | `video_spend`、`video_reach`、`video_frequency` | 分别为花费、当周去重人数和人均展示次数。 |
| 控制变量 | `holiday` | 用来解释节假日、价格等对销售的影响。排除常量和重复列。 |

例如，视频广告一周展示 20 万次，触达 8 万人，平均频次为 **2.5 次**。平台识别可按同期曝光量除以去重触达人数计算频次。每日触达人数直接相加会重复计算同一个人。

## 第一次建模

1. **连接账号。** 点击右上角账号，选择已有账号或使用 Google 登录。选择项目，核对区域和服务检查结果。项目需关联结算账号并开通 Meridian 和 BigQuery 服务。能列出工作区或数据集只说明有读取权限，建表、上传和训练还需要对应的写入权限。
2. **选择来源。** 本地文件需要指定写入的 BigQuery 数据集，例如 `marketing`。已有云端表可直接选择，例如 `marketing.weekly_media`。核对数据集和建模区域是否一致。
3. **确认字段。** 平台文件优先选「平台数据自动识别」。选择 Gemini 时，系统通过当前 Google Cloud 身份将列名和类型发送至 Vertex AI 全球端点，需要相应权限，可能计费。可手动修正识别结果。
4. **检查设置。** 核对训练日期、币种、渠道和先验。预检会提示重复列、日期异常、花费与投放量不匹配等问题。先修复阻断项，再评估警告是否影响结论。
5. **提交并查看结果。** 选择「自动完成」或「按节点执行」，点击「开始建模」。只想保留当前配置时选「仅保存」。任务运行时可以关闭浏览器，保持本机服务运行，稍后从「建模记录」返回。

```mermaid
flowchart LR
    A[本地文件] --> B[识别字段与预检]
    B --> C[(BigQuery)]
    D[已有数据表] --> C
    C --> E[Meridian 工作区与数据检查]
    E --> F[云端训练]
    F --> G[本机查看结果]
    F --> H[情景规划与预算推演]
    H --> G
```

「调整后重跑」会在可复用的工作区和数据集下创建新模型，保留原结果。只调整预算时，直接在已有模型上推演即可。参数旁的问号可查看说明，顶部「使用指南与 SDK」提供操作示例和 SDK 参数详情。

## 预算推演

打开已完成的任务，进入「预算推演」，选择训练期内的日期，设置目标和渠道限制。

- **固定预算**适合总额已确定的场景。金额留空时沿用所选时段的历史花费。
- **目标 ROI 或边际 ROI** 允许总预算变化。前者关注整体回报，后者关注下一元投入的回报。
- **调整并再推演**会保留已有方案。为新方案命名，修改参数，核对后再提交。

原生流程按需调用 `run_model_scenario_planning` 准备情景，再调用 `infer_model`。推演不会实际投放广告。仅有曝光量的数据也能建模，但部分模型可能因缺少频次数据而无法完成原生推演。请根据真实数据补充触达和频次。

## 配置与数据位置

默认只监听本机回环地址，适合单人使用。任务目录可能包含原始数据、配置和模型结果，备份时请保护整个目录。

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `WORKBENCH_PORT` | `8796` | 本机服务端口 |
| `WORKBENCH_DATA` | 项目下的 `.runs/` | 任务、源数据和结果目录。建议使用绝对路径。 |
| `MERIDIAN_PROJECT` | 从账号配置读取 | 默认 Google Cloud 项目 ID，也可以在界面选择。 |
| `MERIDIAN_LOCATION` | `us-central1` | 默认建模区域 |

通过界面新增的账号配置保存在 `~/.config/nexus-studio/gcloud/`。切换账号后只显示该账号的任务。不要将授权文件、任务目录或真实客户数据提交到 Git。

## 开发与构建

后端使用 Python 3.12、FastAPI 和 uv。前端使用 React、TypeScript、Astryx、ECharts 和 Vite。修改前端时，安装 Node.js 和 pnpm。已验证的组合为 Node.js 26.2.0 与 pnpm 11.3.0。

在仓库根目录运行 `uv run --locked main.py`，另开一个终端执行以下命令。

```bash
cd frontend
pnpm install --frozen-lockfile
pnpm dev
```

打开 Vite 输出的地址。开发服务器将 `/api` 转发到 `127.0.0.1:8796`。发布前在 `frontend/` 执行 `pnpm build`，将源码和更新后的 `dist/` 一起提交。后端会直接提供构建产物。

| 入口 | 职责 |
| --- | --- |
| [main.py](main.py) · [server.py](server.py) | 启动服务、提供页面和本机接口 |
| [inputs.py](inputs.py) · [platform_inputs.py](platform_inputs.py) · [mapping.py](mapping.py) | 数据预检、平台文件识别和字段映射 |
| [google_accounts.py](google_accounts.py) · [bigquery_tables.py](bigquery_tables.py) | Google 身份和 BigQuery 管理 |
| [jobs.py](jobs.py) · [workflow.py](workflow.py) · [cloud.py](cloud.py) | 任务调度、云端调用和结果下载 |
| [planning.py](planning.py) | 推演参数与方案管理 |
| [frontend/src](frontend/src) | 工作台、建模向导、分析和推演页面 |

## 常见问题

| 现象 | 处理方式 |
| --- | --- |
| 首次启动停在下载阶段 | Python 依赖和 Cloud CLI 较大。检查终端错误、网络和磁盘空间，恢复后重新运行启动命令。 |
| 端口被占用 | 设置 `WORKBENCH_PORT` 后启动。例如在 macOS 或 Linux 执行 `WORKBENCH_PORT=8797 ./start.sh`。 |
| 项目或数据集列表为空 | 核对当前账号、项目 ID 和区域。手动填写已有资源时，仍需具备访问权限。 |
| 权限检查通过，建模仍失败 | 打开「建模流程」中失败的节点，按错误详情核对目标项目、数据集写入权限和 Meridian 服务访问资格。 |
| 拉取新版本后页面没有变化 | 在仓库根目录执行 `git pull --ff-only` 后重新启动服务并刷新页面。若修改了前端源码，先在 `frontend/` 运行 `pnpm build`。 |

## 许可证

项目沿用 [Apache License 2.0](LICENSE)。第三方组件保留各自的许可条款，参见[前端依赖许可清单](frontend/dist/assets/THIRD_PARTY_LICENSES.txt)和 [vendor](vendor/) 中的随附许可。
