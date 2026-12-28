-- The Studio report shares its optimizer and weekly response grid with the project.
-- For spend/impressions models there are no reach or frequency records.
WITH settings AS (
  SELECT start_date, end_date, GREATEST(0.01, POW(10, FLOOR(LOG10(@budget)) - 3)) AS unit
  FROM `__report__.Metadata`
  WHERE model_id = @model AND model_version = @version AND currency_code = @currency
    AND start_date = @first AND end_date = @last AND NOT use_kpi AND use_posterior
    AND COALESCE(paid_rf_channel_list, '') = ''
    AND NOT EXISTS (SELECT 1 FROM `__report__.rf_incremental_outcome`)
),
spec AS (
  SELECT Channel, ROUND(SUM(Initial_Channel_Spend), 2) AS base,
    SUM(Channel_Spend_Min) AS low, SUM(Channel_Spend_Max) AS high, MIN(currencyCode) AS currencyCode
  FROM `__report__.nonoptimized_spend`, settings
  WHERE DATE(time) BETWEEN start_date AND end_date
  GROUP BY Channel
),
grid AS (
  SELECT g.channel, g.spend_multiplier * s.base AS spend,
    SUM(g.incremental_outcome) AS incrementalOutcome
  FROM `__report__.weekly_optimization_grid` g JOIN spec s USING (Channel)
  CROSS JOIN settings
  WHERE DATE(g.time) BETWEEN start_date AND end_date
  GROUP BY g.channel, g.spend_multiplier, s.base
),
inputs AS (
  SELECT unit,
    ARRAY(SELECT AS STRUCT channel, spend, incrementalOutcome FROM grid ORDER BY channel, spend) AS curves,
    -- Anchor each channel's allowed moves to its initial spend, within the Studio bounds.
    ARRAY(SELECT AS STRUCT start_date AS time, Channel, base AS Initial_Channel_Spend,
      low AS Channel_Spend_Min, high AS Channel_Spend_Max,
      base - FLOOR((base - low) / unit) * unit AS Optimization_Lower_Bound,
      base + FLOOR((high - base) / unit) * unit AS Optimization_Upper_Bound, currencyCode
      FROM spec ORDER BY Channel) AS specs
  FROM settings
  WHERE (SELECT ROUND(SUM(base), 2) FROM spec) = @budget
),
allocation AS (
  SELECT DISTINCT unit, a.mediaChannelName AS channel_id,
    a.initialSpend AS non_optimized_spend, a.optimalSpend AS optimized_spend,
    a.initialIncrementalOutcome AS non_optimized_outcome, a.optimizedIncrementalOutcome AS optimized_outcome,
    a.initialRoi AS non_optimized_roi, a.optimizedRoi AS optimized_roi
  FROM inputs, UNNEST(`__report__.run_connector`(
    JSON_OBJECT('mode', 'BUDGET_OPTIMIZATION', 'initialBudget', @budget, 'budgetConstraintType', 'Fixed'),
    curves, specs, curves,
    ARRAY<STRUCT<channel STRING, optimalAvgFrequency FLOAT64, optimalRoi FLOAT64, optimalMRoi FLOAT64, isRevenueKpi BOOL>>[],
    ARRAY<STRUCT<channel STRING, frequency FLOAT64, roi FLOAT64>>[]
  )) AS a
  WHERE a.budgetConstraintType = 'Fixed'
)
SELECT TO_JSON_STRING(STRUCT(
  ANY_VALUE(unit) AS adjustment_unit,
  ARRAY_AGG(a ORDER BY a.channel_id) AS channel_results,
  STRUCT(ROUND(SUM(non_optimized_spend), 2) AS budget, SUM(non_optimized_outcome) AS outcome,
    SUM(non_optimized_outcome) / SUM(non_optimized_spend) AS roi) AS non_optimized_total_metrics,
  STRUCT(ROUND(SUM(optimized_spend), 2) AS budget, SUM(optimized_outcome) AS outcome,
    SUM(optimized_outcome) / SUM(optimized_spend) AS roi) AS optimized_total_metrics
)) AS result
FROM allocation a JOIN spec s ON s.Channel = a.channel_id
HAVING LOGICAL_AND(optimized_spend BETWEEN low AND high)
  AND COUNT(*) = (SELECT COUNT(*) FROM spec)
  AND ABS(SUM(optimized_spend) - @budget) < 0.005
  AND SUM(ROUND(CAST(optimized_spend AS NUMERIC), 2)) = CAST(@budget AS NUMERIC)
