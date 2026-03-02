import { useMemo } from "react";
import { PlusIcon } from "../icons";
import { sortWorkspacesUnique, workspaceInitial } from "../../features/workspaces";
import { useI18n } from "../../i18n/context";

export function WorkspaceRail(props: {
  workspaces: string[];
  activeWorkspace: string | null;
  onSwitchWorkspace: (cwd: string | null) => void;
  onAddWorkspace: () => void;
  // 是否允许打开“工作区/工作目录”弹窗（member 需要先被分配工作区根目录）。
  canAddWorkspace?: boolean;
}) {
  const { t } = useI18n();
  const sortedWorkspaces = useMemo(() => sortWorkspacesUnique(props.workspaces), [props.workspaces]);

  return (
    <nav className="workspaceRail" aria-label={t("workspace.aria.nav")}>
      <div className="workspaceRailItems" role="list" aria-label={t("workspace.aria.list")}>
        {sortedWorkspaces.map((cwd) => {
          const active = props.activeWorkspace === cwd;
          return (
            <button
              key={cwd}
              type="button"
              className={`workspaceRailBtn${active ? " workspaceRailBtnActive" : ""}`}
              onClick={() => props.onSwitchWorkspace(cwd)}
              title={cwd}
              aria-label={cwd}
            >
              <span aria-hidden="true">{workspaceInitial(cwd)}</span>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        className="workspaceRailBtn workspaceRailBtnAdd"
        onClick={props.onAddWorkspace}
        disabled={props.canAddWorkspace === false}
        title={t("workspace.add")}
        aria-label={t("workspace.add")}
      >
        <PlusIcon />
      </button>
    </nav>
  );
}
