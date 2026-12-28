import { Collapsible } from "@astryxdesign/core/Collapsible";
import { invalidPlanningTable } from "./model";

export function PlanFailure({ error }: { error: string }) {
  if (!invalidPlanningTable(error)) return <p role="alert">{error}</p>;
  return (
    <>
      <p role="alert">
        Google
        规划表中的收益列被识别成文本，无法求和。调整预算或渠道比例不能修复列类型。已训练的模型仍可查看。
      </p>
      <Collapsible trigger="Google 错误详情" defaultIsOpen={false}>
        <p>{error}</p>
      </Collapsible>
    </>
  );
}
