import type { MutableRefObject } from "react";
import { ApprovalInline } from "../approval/ApprovalInline";
import type { PendingRequest, PendingUserInputDraft } from "../../types/app";

export type ChatPendingRequestRowProps = {
  pending: PendingRequest;
  draftKey: string;
  draftStoreRef: MutableRefObject<Record<string, PendingUserInputDraft>>;
  onCancel: () => void;
  onSubmit: (response: unknown) => void;
};

/**
 * 统一的聊天内请求卡片：承接 command approval 与 user input 两类待响应请求。
 */
export function ChatPendingRequestRow(props: ChatPendingRequestRowProps) {
  return (
    <ApprovalInline
      pending={props.pending}
      draftKey={props.draftKey}
      draftStoreRef={props.draftStoreRef}
      onCancel={props.onCancel}
      onSubmit={props.onSubmit}
    />
  );
}
