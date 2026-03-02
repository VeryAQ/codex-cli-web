import { useCallback, useEffect, useRef, useState } from "react";
import { DiffBlock } from "../chat/DiffBlock";
import { fetchChatMessageDiffDetail } from "../../features/chat-diff-details-api";
import type { ChatItem, DiffData } from "../../types/app";

/**
 * 文件变更弹窗中的单条变更行（支持“展开时按需加载 diff 正文”）。
 */
export function FileChangesEntry(props: { threadId: string; item: ChatItem & { diff: DiffData } }) {
  // loadedDiff：按需接口拉取到的“完整 diff”（包含 patch/output）。
  const [loadedDiff, setLoadedDiff] = useState<DiffData | null>(null);
  // loading：按需加载中状态（用于 DiffBlock 占位反馈）。
  const [loading, setLoading] = useState(false);
  // error：按需加载失败信息（用于 DiffBlock 占位反馈）。
  const [error, setError] = useState("");
  // requestSeqRef：用于丢弃过期请求回调（线程切换/条目切换/重试场景）。
  const requestSeqRef = useRef(0);

  /**
   * 判断 diff 是否已包含正文内容（patch/output 任一存在即可）。
   */
  const hasDiffBody = (diff: DiffData): boolean => {
    const hasPatchBody = diff.changes.some((change) => Boolean(String(change.diff ?? "").trim()));
    const hasOutputBody = Boolean(String(diff.output ?? "").trim());
    return hasPatchBody || hasOutputBody;
  };

  // 当条目切换时，重置按需详情状态，避免跨条目串用。
  useEffect(() => {
    requestSeqRef.current += 1;
    setLoadedDiff(null);
    setLoading(false);
    setError("");
  }, [props.threadId, props.item.id]);

  /**
   * 确保该条变更的完整 diff 已加载：
   * - 未加载时在首次展开触发请求；
   * - 已加载/加载中时不重复请求；
   * - 通过 requestSeqRef 丢弃过期回调。
   */
  const ensureDetails = useCallback(() => {
    // 已加载完成或正在加载：无需重复发起请求。
    if (loadedDiff) return;
    if (loading) return;

    // 若摘要里已经包含正文（极少数兼容/脏数据），则不需要按需加载。
    if (hasDiffBody(props.item.diff)) return;

    const normalizedThreadId = String(props.threadId ?? "").trim();
    const normalizedMessageId = String(props.item.id ?? "").trim();
    if (!normalizedThreadId || !normalizedMessageId) return;

    const requestSeq = requestSeqRef.current + 1;
    requestSeqRef.current = requestSeq;
    setLoading(true);
    setError("");

    void fetchChatMessageDiffDetail({ threadId: normalizedThreadId, messageId: normalizedMessageId })
      .then((diff) => {
        if (requestSeqRef.current !== requestSeq) return;
        setLoadedDiff(diff);
      })
      .catch((e) => {
        if (requestSeqRef.current !== requestSeq) return;
        const message = String((e as Error | null)?.message ?? e ?? "").trim() || "load_failed";
        setError(message);
      })
      .finally(() => {
        if (requestSeqRef.current !== requestSeq) return;
        setLoading(false);
      });
  }, [loadedDiff, loading, props.item.diff, props.item.id, props.threadId]);

  // effectiveDiff：优先使用按需加载到的完整 diff，否则使用摘要 diff。
  const effectiveDiff = loadedDiff ?? props.item.diff;
  // needsDetails：用于驱动 DiffBlock 的“按需加载”占位状态。
  const needsDetails = !hasDiffBody(effectiveDiff);
  const time = new Date(props.item.ts).toLocaleString();
  const title = `${time} · ${effectiveDiff.title || "文件变更"}`;

  return (
    <div className="changesEntry">
      <DiffBlock
        diff={{ ...effectiveDiff, title }}
        streaming={props.item.streaming}
        needsDetails={needsDetails}
        loadingDetails={loading}
        detailsError={error}
        onRequireDetails={ensureDetails}
      />
    </div>
  );
}
