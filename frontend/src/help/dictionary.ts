export const aliases: Record<string, string> = {
  project: "CreateWorkspaceRequest.parent",
  location: "CreateWorkspaceRequest.parent",
  title: "Workspace.display_name",
  source: "WorkspaceConfigV1.aggregated_bigquery_table",
  time_column: "WorkspaceConfigV1.time_column",
  kpi_column: "WorkspaceConfigV1.kpi_column",
  currency: "WorkspaceConfigV1.currency_code",
  controls: "WorkspaceConfigV1.control_columns",
  treatments: "NonMediaTreatmentChannelSpec.treatment_values_column",
  first: "TrainingPeriod.first_date",
  last: "TrainingPeriod.last_date",
  n_chains: "PosteriorSamplingParameters.n_chains",
  n_adapt: "PosteriorSamplingParameters.n_adapt",
  n_burnin: "PosteriorSamplingParameters.n_burnin",
  n_keep: "PosteriorSamplingParameters.n_keep",
  priorDraws: "PriorSamplingParameters.n_draws",
  priorSeed: "PriorSamplingParameters.seed",
  posteriorSeed: "PosteriorSamplingParameters.seed",
  modelOptions: "Model.model_spec",
  prior: "ModelSpec.prior_tfp_distributions",
  planTarget: "InferParameters.target_roi",
  planMode: "InferParameters.flexible",
  planFirst: "InferParameters.start_date",
  planLast: "InferParameters.end_date",
  planPeriod: "InferParameters.start_date",
  budget: "InferParameters.initial_budget",
  batchLimit: "InferParameters.channel_constraints",
  limits: "InferParameters.channel_constraints",
  lower: "ChannelConstraint.lower_spend_shift_ratio",
  upper: "ChannelConstraint.upper_spend_shift_ratio",
  channel: "PaidMediaChannelSpec.channel",
  spend: "PaidMediaChannelSpec.spend_column",
  impressions: "PaidMediaChannelSpec.impressions_column",
  reach: "PaidReachFrequencyChannelSpec.reach_column",
  frequency: "PaidReachFrequencyChannelSpec.frequency_column",
  selected: "ModelSpec.feature_selection",
  media: "FeatureSelection.paid_media_channels",
  rf: "FeatureSelection.paid_rf_channels",
  alpha: "PriorTfpDistributions.alpha_m",
  slope: "PriorTfpDistributions.slope_m",
  ec: "PriorTfpDistributions.ec_m",
  roiMu: "PriorTfpDistributions.roi_m",
  roiSigma: "PriorTfpDistributions.roi_m",
  ecScale: "PriorTfpDistributions.ec_m",
  ecBounds: "PriorTfpDistributions.ec_m",
  meanPct: "PriorTfpDistributions.contribution_m",
  dev: "PriorTfpDistributions.contribution_m",
};
export const local: Record<string, string> = {
  file: "导入平台 ZIP、配套文件或单份数据表。Nexus 先在本机识别文件，确认任务后再准备云端数据。",
  sheet: "选择包含建模明细的工作表，第一行应是字段名。",
  dimension: "按平台字段字典匹配渠道、花费和其他因素。可在确认识别结果时调整。",
  priorName:
    "用 Prior 文件中的渠道名匹配展示次数渠道。各渠道名称需能唯一对应。",
  planTitle: "用来区分同一模型的多次推演。名称保存在本机，不改变云端模型。",
  planChoice: "选择已完成的预算方案，查看当时的参数和 Google 返回的结果。",
  planBase: "选本次原分配或其他已完成的方案作为对照。切换对照不会重新计算。",
  planMetric:
    "切换渠道对比指标。占比是渠道花费占总额的比例，两个占比之差用百分点表示。",
  versionPick:
    "选择已完成的模型作对照。对比不同日期或不同渠道组合时，请同时核对训练范围。",
  rpcInput: "按当前方法的请求结构填写 JSON。展开请求字段可逐项查看 SDK 定义。",
  cloudAccounts:
    "选择用于访问 Google Cloud 的账号。Nexus 按账号显示对应的任务记录。",
  targetTable:
    "选择已有的 BigQuery 数据集。Nexus 将为导入文件创建数据表，再把表的完整路径交给 Google。",
};
export const plain: Record<string, string> = {
  project:
    "填写存放工作区的 Google Cloud 项目 ID，例如 my-project。它与区域一起确定云端资源路径。",
  location:
    "工作区所在的 Google Cloud 区域，例如 us-central1。项目和区域共同确定工作区的位置。",
  title: "便于识别任务的显示名称。创建工作区时 Nexus 会使用这个名称。",
  source:
    "选择包含建模数据的 BigQuery 表。界面用 数据集.表名，提交时自动补全项目和资源路径。",
  kpi_column:
    "Google 用这一列作为要解释的业务结果。Nexus 当前按销售额建模，请选择与花费同币种的金额列。",
  time_column:
    "选择每一行对应的日期列。例如按周汇总时，使用每周固定一天的日期。",
  currency_code:
    "花费、销售额和预算使用的三字母货币代码，如 USD。选择代码不会自动换算金额。",
  control_columns:
    "帮助解释销售额变化的其他因素，例如季节或节假日。选择与销售有关且不由广告造成的因素。",
  treatment_values_column:
    "想单独评估效果的非广告活动，例如促销。选记录活动是否发生或活动强度的列。",
  channel: "同一模型内唯一的渠道名。即使采用不同的统计方式也不能重名。",
  impressions_column: "该渠道当期广告展示的总次数。同一个人看三次计三次。",
  reach_column: "该渠道当期看过广告的去重人数。同一个人看三次仍计一人。",
  frequency_column:
    "每位触达人群平均看过广告的次数。例如 1,000 次展示、250 人触达，平均频次为 4。",
  spend_column: "该渠道在每个数据周期的投放金额，单位与所选币种一致。",
  feature_selection:
    "本次训练采用的渠道和其他因素。取消勾选会将该渠道排除在这次建模之外。",
  paid_media_channels: "按展示次数和花费建模的付费渠道。",
  paid_rf_channels: "按去重人数、平均频次和花费建模的付费渠道。",
  first_date:
    "训练包含这一天。选择数据中实际存在的日期。留空从数据集第一天开始。",
  last_date:
    "训练包含这一天。选择数据中实际存在的日期。留空使用数据集最后一天。",
  training_period:
    "限定训练使用的数据时段，包含起止两天。未指定时使用整个数据集。",
  max_lag:
    "一次投放的影响最多向后延续多少期。周数据填 8，表示本周还考虑此前最多 8 周的投放。填 0 只考虑当期。",
  hill_before_adstock:
    "决定先计算重复投放带来的效果递减，还是先计算广告影响随时间延续。这个开关不用于触达与频次渠道。",
  media_prior_type:
    "为展示次数渠道选择建模前的假设。可按平均回报、追加投入的回报、贡献占比或回归系数设置。",
  rf_prior_type:
    "为触达与频次渠道单独选择先验类型。ROI 衡量平均回报，mROI 衡量再投入一元带来的回报，也可以选择贡献占比或回归系数。",
  enable_aks:
    "自动选择描述长期趋势的节点数量。开启时请避免再手动指定趋势节点。关闭自动选择仍会建模趋势。",
  force_nonnegative_aggregate_baseline:
    "要求全部地区和全部时间加总后的基线不小于零。个别地区或单期仍可能为负。",
  n_chains: "独立运行的采样链数量。可比较不同链的结果是否趋于一致。",
  n_adapt: "每条链用于调整采样方法的步数，帮助后续采样更稳定。",
  n_burnin: "每条链开始时舍弃的预热样本数。这部分不计入最后保留的样本。",
  n_keep: "每条链最终保留的样本数。4 条链各保留 500 个，共得到 2,000 个样本。",
  n_draws: "从先验分布抽取多少个样本，用来查看模型在学习数据前的假设。",
  priorSeed: "控制先验抽样的随机起点。固定数值有助于复现这一步。",
  posteriorSeed: "控制模型结合数据采样时的随机起点。固定数值有助于复现训练。",
  seed: "设置随机起点，有助于复现抽样结果。",
  prior:
    "建模前对渠道效果的假设。Nexus 按渠道名匹配 Prior 文件，并转换为 Google 的先验分布参数。",
  modelOptions:
    "补充表单没有列出的 ModelSpec 参数。只填写需要调整的项，避免与上方设置重复。",
  hyperparameters: "控制效果延续、饱和、先验类型和时间趋势等建模方式。",
  sampling_parameters:
    "分别设置学习数据前的先验采样，以及结合实际数据后的后验采样。",
  prior_sampling_parameters: "控制从先验分布抽取的样本数量和随机种子。",
  posterior_sampling_parameters:
    "控制训练采样的链数、调整、预热、保留样本及随机种子。",
  prior_tfp_distributions: "指定模型参数在看数据之前采用的概率分布。",
  experiment_prior_calibration: "使用增量实验结果校准渠道先验。",
  flexible:
    "固定预算按给定总额分配。灵活预算按整体 ROI 或边际 ROI 优化，最终金额可以变化。",
  planPeriod:
    "选择模型历史数据中的评估时段。这里只改变本次推演，不改变训练期。",
  start_date: "本次推演的开始日期。留空沿用模型历史范围的起点。",
  end_date: "本次推演的结束日期。留空沿用模型历史范围的终点。",
  initial_budget:
    "所有渠道合计的初始预算。固定模式用它分配，灵活模式允许总额变化。留空使用评估期的历史花费。",
  target_roi:
    "衡量总体投入的平均回报。例如目标为 2，表示每投入 1 元，期望带来 2 元增量销售额。只用于灵活预算。",
  target_mroi:
    "衡量各渠道再投入 1 元带来的增量销售额。只用于灵活预算，与整体 ROI 目标二选一。",
  channel_constraints:
    "按渠道名称分别指定允许减少和增加的幅度。两项都设为 0 表示要求保持基准分配。",
  lower:
    "相对该渠道基准花费，允许减少的最大百分比。填 20 对应接口值 0.2，基准 100 元时下限为 80 元。可填 0 到小于 100 的值。",
  upper:
    "相对该渠道基准花费，允许增加的最大百分比。填 20 对应接口值 0.2，基准 100 元时上限为 120 元。不能填负数。",
  batchLimit:
    "将同一增减范围应用到所有渠道，之后仍可逐个修改。清除限制会恢复云端默认范围。",
  roiMu: "平台的 ROI μ 对应对数正态分布的位置参数，描述取对数后的中心位置。",
  roiSigma: "平台的 ROI σ 对应对数正态分布的尺度参数，值越大表示先验越分散。",
  meanPct:
    "当前接口映射将 mean% 用作 Beta 分布的第一个形状参数 concentration1。",
  dev: "当前接口映射将 dev 用作 Beta 分布的第二个形状参数 concentration0。",
  alpha: "广告效果延续系数的取值范围。Nexus 把两个端点作为均匀分布的上下界。",
  slope: "控制投放效果曲线的陡峭程度。平台将该值作为固定斜率提交。",
  ec: "效果达到饱和值一半时所对应的投放水平。这里设置它的先验分布位置。",
  ecScale: "半饱和位置先验的尺度，控制取值的分散程度。",
  ecBounds: "半饱和位置先验分布允许的最小值和最大值。",
};

export const replacements: Record<string, string> = {
  "Workspace.config": "v1_config",
  "Model.modeling_job_state": "modeling_state",
  "ModelSpec.prior_distributions": "prior_tfp_distributions",
  "MeridianModel.prior_distributions": "prior_tfp_distributions",
  "Hyperparameters.paid_media_prior_type": "media_prior_type、rf_prior_type",
  "Hyperparameters.roi_calibration_period": "roi_calibration_config",
  "Hyperparameters.rf_roi_calibration_period": "rf_roi_calibration_config",
  "Hyperparameters.knots": "n_knots 或 knot_locations",
  "Hyperparameters.baseline_geo_int_deprecated": "baseline_geo_int",
  "Hyperparameters.holdout_id": "holdout_config",
  "Hyperparameters.holdout_ratio": "holdout_config.random_holdout",
  "Hyperparameters.control_population_scaling_id": "population_scaled_controls",
  "Hyperparameters.non_media_population_scaling_id":
    "population_scaled_non_media_channels",
  "Hyperparameters.non_media_baseline_values": "non_media_baseline_values_map",
  "ReviewSummary.overall_state": "overall_status",
  "ReviewSummary.r_hat": "rhat",
  "ReviewSummary.convergence_state": "convergence_case",
  "ModelCheckResult.state": "status",
  "ScenarioPlanningParameters.min_spend_shift_ratio": "lower_spend_shift_ratio",
  "ScenarioPlanningParameters.max_spend_shift_ratio": "upper_spend_shift_ratio",
};
export const sdkNotes: Record<string, string> = {
  parent: "上一级资源的完整名称。",
  force: "可能连同下级资源一起删除，请谨慎使用。",
  n_knots: "按时间均匀分布的趋势节点个数。",
  knot_locations: "直接指定趋势节点的时间位置。",
  media_effects_dist:
    "不同地区的渠道效果采用的分布。全国汇总模型会忽略此设置。",
  global_adstock_decay: "设置全部渠道的广告效果衰减方式。",
  adstock_decay_by_channel: "为各渠道单独设置效果衰减方式。",
  channel_calibrations: "将增量实验结果与对应渠道关联，用于校准先验。",
  request_id: "标识一次请求的编号。重试同一次操作时请沿用原编号。",
  update_mask: "指定这次要更新哪些字段。",
  validate_only: "只做校验，不实际写入。",
  page_token: "使用上一页返回的 next_page_token 继续读取。",
  page_size: "请求一页最多返回的记录数。",
  lower_spend_shift_ratio:
    "相对基准花费允许降低的幅度。接口值 0.2 表示最多减少 20%。",
  upper_spend_shift_ratio:
    "相对基准花费允许增加的幅度。接口值 0.2 表示最多增加 20%。",
  seed: "设置随机起点，有助于复现抽样结果。",
  key: "映射项的键，用于标识对应的值。",
  value_map: "按键保存的一组取值。",
};
export const priorNames: Record<string, string> = {
  knot_values: "时间趋势节点的取值",
  tau_g_excl_baseline: "相对基准地区的地区效应",
  sigma: "模型残差的标准差",
  alpha: "广告影响在后续周期的延续程度",
  ec: "达到一半饱和效果的投放水平",
  slope: "饱和曲线的斜率",
  beta: "渠道效果系数",
  eta: "不同地区间渠道效果的差异",
  gamma: "平均效果系数",
  xi: "不同地区间效果系数的差异",
  roi: "平均投入产出比",
  mroi: "边际投入产出比",
  contribution: "增量贡献占比",
  zeta: "效果随时间变化的尺度",
};
