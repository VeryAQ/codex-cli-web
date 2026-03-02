import { useState } from "react";

type FileChange = {
  path: string;
  kind: string;
  diff: string;
};

type DiffData = {
  title: string;
  changes: FileChange[];
  output?: string;
};

type DiffBlockProps = {
  diff: DiffData;
  streaming?: boolean;
  needsDetails?: boolean;
  loadingDetails?: boolean;
  detailsError?: string;
  onRequireDetails?: () => void;
};

function diffKindLabel(kind: string): string {
  const normalizedKind = kind.trim();
  // 历史脏数据兜底：避免在 UI 上显示 `[object Object]`。
  if (!normalizedKind || normalizedKind.toLowerCase() === "[object object]") return "变更";

  const k = normalizedKind.toLowerCase();
  if (k === "create" || k === "add" || k === "added") return "新增";
  if (k === "delete" || k === "remove" || k === "removed") return "删除";
  if (k === "rename") return "重命名";
  if (k === "update" || k === "edit" || k === "modified") return "修改";
  return normalizedKind;
}

function DiffCode(props: { diff: string }) {
  const lines = props.diff.replace(/\r\n/g, "\n").split("\n");
  return (
    <pre className="diffCode">
      <code>
        {lines.map((line, idx) => {
          const cls =
            line.startsWith("+") ? "diffLine diffLineAdd" : line.startsWith("-") ? "diffLine diffLineDel" : "diffLine";
          return (
            <span className={cls} key={idx}>
              {line}
              {"\n"}
            </span>
          );
        })}
      </code>
    </pre>
  );
}

/**
 * 生成“空 diff 区域”的占位文案。
 */
function resolveEmptyDiffPlaceholder(input: {
  needsDetails: boolean;
  loadingDetails: boolean;
  detailsError: string;
}): string {
  if (input.loadingDetails) return "（正在加载 diff 内容…）";
  if (input.detailsError) return "（加载失败，再次展开可重试）";
  if (input.needsDetails) return "（点击展开时按需加载）";
  return "（无 diff 内容）";
}

export function DiffBlock(props: DiffBlockProps) {
  const [openByKey, setOpenByKey] = useState<Record<string, boolean>>({});
  const keys = props.diff.changes.map((c, idx) => `${c.kind}:${c.path}:${idx}`);
  const expandedCount = keys.reduce((acc, k) => acc + (openByKey[k] ? 1 : 0), 0);
  const needsDetails = Boolean(props.needsDetails);
  const loadingDetails = Boolean(props.loadingDetails);
  const detailsError = String(props.detailsError ?? "").trim();
  const emptyDiffPlaceholder = resolveEmptyDiffPlaceholder({
    needsDetails,
    loadingDetails,
    detailsError,
  });

  /**
   * 首次展开文件时触发按需详情拉取。
   */
  const maybeRequireDetails = () => {
    if (!needsDetails) return;
    props.onRequireDetails?.();
  };

  const setAll = (open: boolean) => {
    if (open) maybeRequireDetails();
    const next: Record<string, boolean> = {};
    for (const k of keys) next[k] = open;
    setOpenByKey(next);
  };

  return (
    <div className="diffBlock">
      <div className="diffHeader">
        <div className="diffTitle">
          {props.diff.title}
          {props.streaming ? <span className="diffStreaming">（进行中）</span> : null}
        </div>
        <div className="diffHeaderRight">
          <span className="diffMeta">
            {props.diff.changes.length} 个文件{expandedCount ? ` · 已展开 ${expandedCount}` : ""}
          </span>
          {props.diff.changes.length > 1 ? (
            <>
              <button type="button" className="diffBtn" onClick={() => setAll(true)} title="展开全部">
                展开全部
              </button>
              <button type="button" className="diffBtn" onClick={() => setAll(false)} title="收起全部">
                收起全部
              </button>
            </>
          ) : null}
        </div>
      </div>

      <div className="diffFiles">
        {props.diff.changes.map((c, idx) => {
          const k = `${c.kind}:${c.path}:${idx}`;
          const open = Boolean(openByKey[k]);
          const label = diffKindLabel(c.kind);
          const kindClass = c.kind.trim().toLowerCase() || "change";
          return (
            <details
              key={k}
              className="diffFile"
              open={open}
              onToggle={(e) => {
                const el = e.currentTarget;
                if (el.open) maybeRequireDetails();
                setOpenByKey((prev) => ({ ...prev, [k]: el.open }));
              }}
            >
              <summary className="diffSummary">
                <span className={`diffKind diffKind-${kindClass}`}>{label}</span>
                <span className="diffPath">{c.path}</span>
              </summary>
              <div className="diffBody">{c.diff ? <DiffCode diff={c.diff} /> : <pre className="diffEmpty">{emptyDiffPlaceholder}</pre>}</div>
            </details>
          );
        })}
      </div>

      {props.diff.output?.trim() ? (
        <details className="diffOutput">
          <summary className="diffSummary">工具输出</summary>
          <pre className="diffOutputText">{props.diff.output.trimEnd()}</pre>
        </details>
      ) : null}
    </div>
  );
}
