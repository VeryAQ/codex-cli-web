import { useEffect } from "react";
import type { TodoPlanState } from "../../types/app";
import { TodoPlanPanel } from "../todo/TodoPlanPanel";

type TodoModalProps = {
  threadId: string | null;
  plan: TodoPlanState | null;
  onClose: () => void;
};

/**
 * TODO/Checklist 展示弹窗：展示当前线程最新的 plan_update（来自 `turn/plan/updated`）。
 */
export function TodoModal(props: TodoModalProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props]);

  return (
    <div className="modalOverlay" role="dialog" aria-modal="true">
      <div className="modal modalTodo">
        <div className="modalHeader">
          <div className="modalTitle">TODO 列表</div>
          <button className="modalClose" onClick={props.onClose}>
            关闭
          </button>
        </div>

        <TodoPlanPanel threadId={props.threadId} plan={props.plan} variant="modal" />
      </div>
    </div>
  );
}
