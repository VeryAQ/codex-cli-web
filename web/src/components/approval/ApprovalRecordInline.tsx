type ParsedAuditLine = {
  title: string;
  detail: string;
  options: Array<{ label: string; selected: boolean }>;
};

/**
 * 审核结果里的“结论”中文标题。
 */
const APPROVAL_DECISION_TITLE_ZH = "审核结论";

/**
 * 审核结果里的“结论”英文标题（旧格式兼容）。
 */
const APPROVAL_DECISION_TITLE_EN = "decision";

/**
 * 将旧格式详情文本（无 `选项:` 行）兜底为“已选项”列表。
 */
function inferSelectedOptionsFromDetail(detail: string): Array<{ label: string; selected: boolean }> {
  return detail
    .split("/")
    .map((token) => token.trim())
    .filter(Boolean)
    .map((token) => token.replace(/[✓✔]$/u, "").trim())
    .filter(Boolean)
    .map((label) => ({ label, selected: true }));
}

/**
 * 判断当前行标题是否是“审核结论”字段（兼容中英文）。
 */
function isApprovalDecisionTitle(title: string): boolean {
  const normalizedTitle = String(title ?? "").trim();
  if (!normalizedTitle) return false;
  if (normalizedTitle === APPROVAL_DECISION_TITLE_ZH) return true;
  return normalizedTitle.toLowerCase() === APPROVAL_DECISION_TITLE_EN;
}

/**
 * 解析审批审计文本为结构化行。
 */
function parseApprovalAuditText(text: string): { heading: string; lines: ParsedAuditLine[] } {
  const rawLines = String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
  if (!rawLines.length) return { heading: "记录", lines: [] };

  const heading = rawLines[0]!.trim();
  const lines: ParsedAuditLine[] = [];
  for (let index = 1; index < rawLines.length; index += 1) {
    const rawLine = rawLines[index]!;
    const optionMatch = /^选项:\s*(.+)$/u.exec(rawLine.trim());
    if (optionMatch && lines.length) {
      const lastLine = lines[lines.length - 1]!;
      const parsedOptions = optionMatch[1]!
        .split("/")
        .map((option) => option.trim())
        .filter(Boolean)
        .map((option) => {
          const selected = /[✓✔]$/.test(option);
          const label = option.replace(/[✓✔]$/u, "").trim();
          return { label, selected };
        })
        .filter((option) => option.label.length > 0);
      lastLine.options = parsedOptions;
      continue;
    }

    const body = rawLine.replace(/^[-•]\s*/, "").trim();
    if (!body) continue;
    const separatorIndex = body.indexOf(":");
    if (separatorIndex <= 0) {
      lines.push({ title: body, detail: "", options: [] });
      continue;
    }
    const title = body.slice(0, separatorIndex).trim();
    const detail = body.slice(separatorIndex + 1).trim();
    lines.push({ title, detail, options: [] });
  }

  const normalizedHeading = heading.trim();
  for (const line of lines) {
    if (line.options.length || !line.detail) continue;

    if (normalizedHeading === "选择题结果") {
      line.options = inferSelectedOptionsFromDetail(line.detail);
      if (line.options.length) line.detail = "";
      continue;
    }

    if (normalizedHeading === "审核结果" && isApprovalDecisionTitle(line.title)) {
      line.options = inferSelectedOptionsFromDetail(line.detail);
      if (line.options.length) line.detail = "";
    }
  }

  return { heading, lines };
}

export function ApprovalRecordInline(props: { text: string }) {
  const parsed = parseApprovalAuditText(props.text);
  if (!parsed.lines.length) {
    return <pre className="approvalPre">{props.text}</pre>;
  }

  return (
    <div className="approvalInline approvalInlineRecord" data-pending="false">
      <div className="approvalQuestions">
        {parsed.lines.map((line, index) => {
          const key = `${index}:${line.title}`;
          return (
            <div className="approvalQuestion" key={key}>
              <div className="approvalQuestionHeader">{line.title}</div>
              {line.detail ? <div className="approvalQuestionText">{line.detail}</div> : null}
              {line.options.length ? (
                <div className="approvalOptionList" role="listbox" aria-label={line.title}>
                  {line.options.map((option) => (
                    <span
                      className={option.selected ? "approvalOption approvalOptionSelected" : "approvalOption"}
                      key={`${key}:${option.label}`}
                    >
                      <span className="approvalOptionLabel">{option.selected ? `${option.label} ✓` : option.label}</span>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="approvalDesc">{parsed.heading}</div>
    </div>
  );
}
