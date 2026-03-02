import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { DiffBlock } from "../chat/DiffBlock";
import { getPendingMethodLabel } from "../../features/pending-user-input";
import { useI18n } from "../../i18n/context";

type FileChange = {
  path: string;
  kind: string;
  diff: string;
};

type PendingRequest = {
  requestId: string | number;
  threadId: string | null;
  method: string;
  params: any;
  fileChanges?: FileChange[];
};

type PendingUserInputDraft = {
  answers: Record<string, string>;
  remembered: Record<string, string>;
};

function normalizeUserInputText(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeUserInputOptionLabel(value: unknown): string {
  // Be tolerant of UIs/agents that decorate labels (e.g. "(Recommended)"), while keeping the original label for submission.
  let s = normalizeUserInputText(value);
  s = s.replace(/\s*\((?:recommended|推荐)\)\s*$/i, "").trim();
  s = s.replace(/\s*（(?:recommended|推荐)）\s*$/i, "").trim();
  return s;
}

function userInputQuestionFingerprint(question: unknown): string {
  const q = question as any;
  const header = normalizeUserInputText(q?.header ?? "");
  const text = normalizeUserInputText(q?.question ?? "");
  const isOther = Boolean(q?.isOther);
  const isSecret = Boolean(q?.isSecret);
  const options = Array.isArray(q?.options) ? (q.options as unknown[]) : [];
  const optionLabels = options
    .map((o) => normalizeUserInputOptionLabel((o as any)?.label ?? ""))
    .filter(Boolean)
    .sort()
    .join(",");
  return `${header}|${text}|${isOther ? 1 : 0}|${isSecret ? 1 : 0}|${optionLabels}`;
}

function userInputQuestionFingerprintLoose(question: unknown): string {
  const q = question as any;
  const header = normalizeUserInputText(q?.header ?? "");
  const isOther = Boolean(q?.isOther);
  const isSecret = Boolean(q?.isSecret);
  const options = Array.isArray(q?.options) ? (q.options as unknown[]) : [];
  const optionLabels = options
    .map((o) => normalizeUserInputOptionLabel((o as any)?.label ?? ""))
    .filter(Boolean)
    .sort()
    .join(",");
  return `${header}|${isOther ? 1 : 0}|${isSecret ? 1 : 0}|${optionLabels}`;
}

function userInputQuestionsKey(rawQuestions: unknown): string {
  const questions = Array.isArray(rawQuestions) ? rawQuestions : [];
  return questions.map((q) => userInputQuestionFingerprint(q)).sort().join("\n");
}

function matchOptionLabel(rawOptions: unknown, value: unknown): string | null {
  const target = normalizeUserInputOptionLabel(value);
  if (!target) return null;
  const options = Array.isArray(rawOptions) ? rawOptions : [];
  for (const opt of options) {
    const label = String((opt as any)?.label ?? "");
    if (!label) continue;
    if (normalizeUserInputOptionLabel(label) === target) return label;
  }
  return null;
}

function reconcileUserInputAnswers(
  prev: Record<string, string>,
  rawQuestions: unknown,
  rememberedByFingerprint: Record<string, string>,
): Record<string, string> {
  const questions = Array.isArray(rawQuestions) ? rawQuestions : [];
  const next: Record<string, string> = {};

  for (const q of questions) {
    const qq = q as any;
    const id = String(qq?.id ?? "").trim();
    if (!id) continue;
    if (Boolean(qq?.isSecret)) continue;

    const strictFingerprint = userInputQuestionFingerprint(qq);
    const looseFingerprint = userInputQuestionFingerprintLoose(qq);
    const remembered = rememberedByFingerprint[`s:${strictFingerprint}`] ?? rememberedByFingerprint[`l:${looseFingerprint}`];
    const options = Array.isArray(qq?.options) ? (qq.options as unknown[]) : [];
    const isOther = Boolean(qq?.isOther) || !options.length;

    const keptOption = options.length ? matchOptionLabel(options, prev[id]) : null;
    if (keptOption) {
      next[id] = keptOption;
      continue;
    }

    const keptRememberedOption = options.length ? matchOptionLabel(options, remembered) : null;
    if (keptRememberedOption) {
      next[id] = keptRememberedOption;
      continue;
    }

    if (!isOther) continue;
    const free = normalizeUserInputText(prev[id]) ? String(prev[id]) : normalizeUserInputText(remembered) ? String(remembered) : "";
    if (!free) continue;
    next[id] = free;
  }

  const prevKeys = Object.keys(prev);
  const nextKeys = Object.keys(next);
  if (prevKeys.length !== nextKeys.length) return next;
  for (const k of nextKeys) {
    if (prev[k] !== next[k]) return next;
  }
  return prev;
}

function filterUserInputAnswers(prev: Record<string, string>, rawQuestions: unknown): Record<string, string> {
  return reconcileUserInputAnswers(prev, rawQuestions, {});
}

export function ApprovalInline(props: {
  pending: PendingRequest;
  draftKey: string;
  draftStoreRef: MutableRefObject<Record<string, PendingUserInputDraft>>;
  onCancel: () => void;
  onSubmit: (response: unknown) => void;
}) {
  const { t } = useI18n();
  const { pending } = props;

  const isUserInput = pending.method === "item/tool/requestUserInput";
  const isLegacyApproval = pending.method === "applyPatchApproval" || pending.method === "execCommandApproval";
  const isCommandApproval = pending.method === "item/commandExecution/requestApproval";
  const isFileApproval = pending.method === "item/fileChange/requestApproval";
  const questions = (pending.params?.questions ?? []) as Array<{
    id: string;
    header: string;
    question: string;
    isOther: boolean;
    isSecret: boolean;
    options: Array<{ label: string; description: string }> | null;
  }>;

  const initialDraft = props.draftStoreRef.current[props.draftKey];
  const [answers, setAnswers] = useState<Record<string, string>>(() => initialDraft?.answers ?? {});
  const [decisionIdx, setDecisionIdx] = useState(0);
  const rememberedByFingerprintRef = useRef<Record<string, string>>(initialDraft?.remembered ?? {});

  const questionsKey = useMemo(() => userInputQuestionsKey(questions), [questions]);
  const resetKey = isUserInput ? `user_input:${questionsKey}` : `${pending.requestId}:${pending.method}`;

  useEffect(() => {
    // Only re-sync answers when the logical question set changes, not on transient object re-creation.
    setAnswers((prev) => (isUserInput ? reconcileUserInputAnswers(prev, questions, rememberedByFingerprintRef.current) : {}));
    setDecisionIdx(0);
  }, [resetKey]);

  useEffect(() => {
    if (!isUserInput) return;
    props.draftStoreRef.current[props.draftKey] = {
      answers,
      remembered: { ...rememberedByFingerprintRef.current },
    };
  }, [answers, isUserInput, props.draftKey, props.draftStoreRef]);

  const effectiveAnswers = useMemo(() => {
    if (!isUserInput) return answers;
    return reconcileUserInputAnswers(answers, questions, rememberedByFingerprintRef.current);
  }, [answers, isUserInput, questions]);

  const buildUserInputPayload = (current: Record<string, string>) => {
    const payload: Record<string, string[]> = {};
    for (const q of questions) {
      const a = current[q.id]?.trim();
      if (!a) continue;
      payload[q.id] = [a];
    }
    return payload;
  };

  const submitUserInputWith = (current: Record<string, string>) => {
    props.onSubmit({ answers: buildUserInputPayload(current) });
  };

  const submitUserInput = () => submitUserInputWith(effectiveAnswers);

  const submitLegacyApproval = (decision: "approved" | "approved_for_session" | "denied" | "abort") => {
    props.onSubmit({ decision });
  };

  const submitItemApproval = (decision: unknown) => {
    props.onSubmit({ decision });
  };

  const submitCommandWithAmendment = () => {
    const proposed = (pending.params?.proposedExecpolicyAmendment ?? null) as unknown;
    const amendment = Array.isArray(proposed) ? proposed.map(String) : null;
    if (!amendment?.length) {
      props.onSubmit({ decision: "accept" });
      return;
    }
    props.onSubmit({
      decision: { acceptWithExecpolicyAmendment: { execpolicy_amendment: amendment } },
    });
  };

  const prettyParams = useMemo(() => {
    try {
      return JSON.stringify(pending.params, null, 2);
    } catch {
      return String(pending.params ?? "");
    }
  }, [pending.params]);

  type DecisionOption = {
    key: string;
    label: string;
    description: string;
    danger?: boolean;
    onPick: () => void;
  };

  const decisionOptions: DecisionOption[] = [];
  if (!isUserInput) {
    if (isLegacyApproval) {
      decisionOptions.push(
        { key: "approved", label: t("approval.choice.approve"), description: t("approval.choice.approveDesc"), onPick: () => submitLegacyApproval("approved") },
        {
          key: "approved_for_session",
          label: t("approval.choice.approveSession"),
          description: t("approval.choice.approveSessionDesc"),
          onPick: () => submitLegacyApproval("approved_for_session"),
        },
        { key: "denied", label: t("approval.choice.deny"), description: t("approval.choice.denyDesc"), danger: true, onPick: () => submitLegacyApproval("denied") },
        { key: "abort", label: t("approval.choice.abort"), description: t("approval.choice.abortDesc"), danger: true, onPick: () => submitLegacyApproval("abort") },
      );
    } else if (isCommandApproval) {
      const hasAmendment =
        Array.isArray(pending.params?.proposedExecpolicyAmendment) && pending.params.proposedExecpolicyAmendment.length > 0;
      decisionOptions.push(
        { key: "accept", label: t("approval.choice.accept"), description: t("approval.choice.acceptCommandDesc"), onPick: () => submitItemApproval("accept") },
        {
          key: "acceptForSession",
          label: t("approval.choice.acceptSession"),
          description: t("approval.choice.acceptSessionCommandDesc"),
          onPick: () => submitItemApproval("acceptForSession"),
        },
      );
      if (hasAmendment) {
        decisionOptions.push({
          key: "acceptWithRule",
          label: t("approval.choice.acceptWithRule"),
          description: t("approval.choice.acceptWithRuleDesc"),
          onPick: submitCommandWithAmendment,
        });
      }
      decisionOptions.push(
        { key: "decline", label: t("approval.choice.decline"), description: t("approval.choice.declineCommandDesc"), danger: true, onPick: () => submitItemApproval("decline") },
        { key: "cancel", label: t("approval.choice.cancel"), description: t("approval.choice.cancelDesc"), danger: true, onPick: () => submitItemApproval("cancel") },
      );
    } else if (isFileApproval) {
      decisionOptions.push(
        { key: "accept", label: t("approval.choice.accept"), description: t("approval.choice.acceptFileDesc"), onPick: () => submitItemApproval("accept") },
        {
          key: "acceptForSession",
          label: t("approval.choice.acceptSession"),
          description: t("approval.choice.acceptSessionFileDesc"),
          onPick: () => submitItemApproval("acceptForSession"),
        },
        { key: "decline", label: t("approval.choice.decline"), description: t("approval.choice.declineFileDesc"), danger: true, onPick: () => submitItemApproval("decline") },
        { key: "cancel", label: t("approval.choice.cancel"), description: t("approval.choice.cancelDesc"), danger: true, onPick: () => submitItemApproval("cancel") },
      );
    } else {
      decisionOptions.push(
        { key: "accept", label: t("approval.choice.accept"), description: t("approval.choice.acceptContinueDesc"), onPick: () => submitItemApproval("accept") },
        { key: "decline", label: t("approval.choice.decline"), description: t("approval.choice.declineContinueDesc"), danger: true, onPick: () => submitItemApproval("decline") },
      );
    }
  }

  const activeDecision = decisionOptions.length ? decisionOptions[Math.max(0, Math.min(decisionIdx, decisionOptions.length - 1))] : null;
  const cycleDecision = () => setDecisionIdx((prev) => (decisionOptions.length ? (prev + 1) % decisionOptions.length : 0));
  // 命令审批需要直接展示全部可选项，避免“下一个选项”轮播导致选项被折叠。
  const showAllDecisionOptions = isCommandApproval;
  const pendingMethodLabel = getPendingMethodLabel(pending.method);

  return (
    <div className="msg msg-system approvalInline" data-pending="true">
      <div className="msgMeta">
        <span className="msgRole">{isUserInput ? t("approval.role.needInput") : t("approval.role.needApproval")}</span>
        <div className="msgMetaRight">
          <span className="approvalMethod" title={pending.method}>
            {pendingMethodLabel}
          </span>
          <button type="button" className="approvalCancel" onClick={props.onCancel} title={t("approval.cancel")}>
            {t("approval.cancel")}
          </button>
        </div>
      </div>

      <div className="msgBody">
	        {isUserInput ? (
		          <div className="approvalQuestions">
			            {questions.map((q) => {
			              const strictFingerprint = userInputQuestionFingerprint(q);
			              const looseFingerprint = userInputQuestionFingerprintLoose(q);
			              const options = q.options ?? [];
			              const picked = effectiveAnswers[q.id] ?? "";
			              return (
			                <div className="approvalQuestion" key={q.id}>
			                  <div className="approvalQuestionHeader">{q.header}</div>
			                  <div className="approvalQuestionText">{q.question}</div>

	                  {options.length ? (
		                    <div className="approvalOptionList" role="listbox" aria-label={q.header || q.id}>
		                      {options.map((opt) => {
		                        const selected =
		                          normalizeUserInputOptionLabel(picked) === normalizeUserInputOptionLabel(opt.label);
		                        return (
		                          <button
		                            key={opt.label}
		                            type="button"
		                            className={selected ? "approvalOption approvalOptionSelected" : "approvalOption"}
		                            onClick={() => {
		                              if (!q.isSecret) {
		                                rememberedByFingerprintRef.current[`s:${strictFingerprint}`] = opt.label;
		                                rememberedByFingerprintRef.current[`l:${looseFingerprint}`] = opt.label;
		                              }
		                              setAnswers((prev) => ({ ...prev, [q.id]: opt.label }));
		                            }}
		                            aria-selected={selected}
		                            title={opt.description || opt.label}
		                          >
                            <span className="approvalOptionLabel">{opt.label}</span>
                            {opt.description ? <span className="approvalOptionDesc">{opt.description}</span> : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

		                  {q.isOther || !options.length ? (
		                    <input
			                      className="otherInput"
			                      type={q.isSecret ? "password" : "text"}
				                      placeholder={t("approval.input.other")}
				                      value={effectiveAnswers[q.id] ?? ""}
			                      onChange={(e) => {
			                        const v = e.target.value;
			                        if (!q.isSecret) {
			                          rememberedByFingerprintRef.current[`s:${strictFingerprint}`] = v;
			                          rememberedByFingerprintRef.current[`l:${looseFingerprint}`] = v;
			                        }
			                        setAnswers((prev) => ({ ...prev, [q.id]: v }));
		                      }}
		                    />
		                  ) : null}
	                </div>
	              );
	            })}

	            <div className="approvalActions">
	              <button
		                type="button"
		                className="approvalPrimary"
		                onClick={submitUserInput}
		                disabled={questions.every((q) => !(effectiveAnswers[q.id] ?? "").trim())}
		                title={t("approval.submitAnswersTitle")}
		              >
	                {t("approval.submitAnswers")}
	              </button>
	            </div>
          </div>
        ) : activeDecision ? (
          <div className="approvalDecision">
            {showAllDecisionOptions ? (
              <div className="approvalDecisionList" role="group" aria-label={t("approval.options")}>
                {decisionOptions.map((decision) => (
                  <button
                    key={decision.key}
                    type="button"
                    className={decision.danger ? "approvalDecisionOption approvalPrimaryDanger" : "approvalDecisionOption"}
                    onClick={decision.onPick}
                    title={decision.description || decision.label}
                  >
                    <span className="approvalOptionLabel">{decision.label}</span>
                    {decision.description ? <span className="approvalOptionDesc">{decision.description}</span> : null}
                  </button>
                ))}
              </div>
            ) : (
              <>
                <div className="approvalChoiceRow">
                  <button
                    type="button"
                    className={activeDecision.danger ? "approvalPrimary approvalPrimaryDanger" : "approvalPrimary"}
                    onClick={activeDecision.onPick}
                    title={activeDecision.label}
                  >
                    {activeDecision.label}
                  </button>
                  {decisionOptions.length > 1 ? (
                    <button type="button" className="approvalNext" onClick={cycleDecision} title={t("approval.nextOptionTitle")}>
                      {t("approval.nextOption", {
                        index: Math.min(decisionIdx + 1, decisionOptions.length),
                        total: decisionOptions.length,
                      })}
                    </button>
                  ) : null}
                </div>
                {activeDecision.description ? <div className="approvalDesc">{activeDecision.description}</div> : null}
              </>
            )}

            <details className="approvalDetails">
              <summary>{t("approval.details")}</summary>
              {isFileApproval ? (
                (() => {
                  const p = pending.params as any;
                  const changes = Array.isArray(pending.fileChanges) ? pending.fileChanges : [];
                  if (changes.length) {
                    const title = t("approval.pendingFileChanges");
                    return <DiffBlock diff={{ title, changes, output: typeof p?.details === "string" ? p.details : undefined }} />;
                  }
                  return <pre className="approvalPre">{prettyParams}</pre>;
                })()
              ) : (
                <pre className="approvalPre">{prettyParams}</pre>
              )}
            </details>
          </div>
        ) : (
          <pre className="approvalPre">{prettyParams}</pre>
        )}
      </div>
    </div>
  );
}
