import type { SystemToolCallSummary as SystemToolCallSummaryModel } from "../../types/app";
import { useI18n } from "../../i18n/context";

export type SystemToolCallSummaryProps = {
  summary: SystemToolCallSummaryModel;
  streaming: boolean;
};

/**
 * 将解析后的 system 工具调用摘要渲染为“阶段 + 子步骤”结构。
 */
export function SystemToolCallSummary(props: SystemToolCallSummaryProps) {
  const { t } = useI18n();
  // stages：CLI 风格的阶段列表（例如 Explore / Edit / Verify）。
  const stages = props.summary.stages;
  // statusLines：阶段之外的状态行（例如 Planning / Inspecting ...）。
  const statusLines = props.summary.statusLines;

  return (
    <div className="systemToolCallSummary" aria-label="system tool call summary">
      {stages.map((stage, stageIndex) => (
        <section className="systemToolCallStage" key={`stage-${stageIndex}-${stage.title}`}>
          <div className="systemToolCallStageTitle">
            <span className="systemToolCallStageDot" aria-hidden="true">
              •
            </span>
            <span className="systemToolCallStageText">{stage.title}</span>
          </div>
          {stage.steps.length ? (
            <ul className="systemToolCallStepList">
              {stage.steps.map((stepText, stepIndex) => (
                <li className="systemToolCallStepItem" key={`stage-${stageIndex}-step-${stepIndex}-${stepText}`}>
                  <span className="systemToolCallStepArrow" aria-hidden="true">
                    ↳
                  </span>
                  <span className="systemToolCallStepText">{stepText}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ))}

      {statusLines.length ? (
        <div className="systemToolCallStatusList">
          {statusLines.map((statusText, statusIndex) => (
            <div className="systemToolCallStatusItem" key={`status-${statusIndex}-${statusText}`}>
              {statusText}
            </div>
          ))}
        </div>
      ) : null}

      {props.streaming ? <div className="systemToolCallStreaming">{t("chat.systemToolCall.streaming")}</div> : null}
    </div>
  );
}
