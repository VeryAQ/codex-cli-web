import {
  CollaborationModelModal,
  ExperimentalModal,
  FileChangesModal,
  ModelModal,
  PermissionsModal,
  ResumeModal,
  SkillsModal,
  WorkspaceModal,
} from "./AppModals";
import { AdminUserManagerModal } from "../admin/AdminUserManagerModal";
import { McpManagerModal } from "../admin/McpManagerModal";
import type {
  ChatItem,
  CollaborationMode,
  ExperimentalFeature,
  ModelListItem,
  SkillsByCwd,
  ThreadModelOverride,
  ThreadPermissionsOverride,
  ThreadStartDefaults,
  ThreadSummary,
  WebModelDefaults,
} from "../../types/app";

type AppModalStackProps = {
  showChanges: boolean;
  currentThreadId: string | null;
  currentDiffItems: Array<ChatItem & { diff: NonNullable<ChatItem["diff"]> }>;
  onCloseChanges: () => void;
  showWorkspace: boolean;
  // 当前用户可用的权限根目录（来自 `/api/auth/me.workspaces`）。
  allowedWorkspaceRoots: string[];
  workspaces: string[];
  activeWorkspace: string | null;
  onSwitchWorkspace: (cwd: string | null) => void;
  canRemoveWorkspace?: (cwd: string) => boolean;
  onRemoveWorkspace: (cwd: string) => void;
  onCloseWorkspace: () => void;
  showModel: boolean;
  modelList: ModelListItem[] | null;
  modelListLoading: boolean;
  modelListError: string | null;
  customModels: string[];
  onAddCustomModel: (modelId: string) => boolean;
  onRemoveCustomModel: (modelId: string) => void;
  threadStartDefaults: ThreadStartDefaults;
  threadModelOverrides: Record<string, ThreadModelOverride>;
  webModelDefaults: WebModelDefaults;
  onLoadModels: () => void;
  onSetThreadModelOverride: (threadId: string, next: ThreadModelOverride) => void;
  onClearThreadModelOverride: (threadId: string) => void;
  onSetWebDefaults: (next: WebModelDefaults) => void;
  onClearWebDefaults: () => void;
  onCloseModel: () => void;
  showCollabModel: boolean;
  threadCollaborationOverrides: Record<string, CollaborationMode>;
  onSetThreadCollaborationOverride: (threadId: string, next: CollaborationMode) => void;
  onClearThreadCollaborationOverride: (threadId: string) => void;
  onCloseCollabModel: () => void;
  showPermissions: boolean;
  threadPermissionsOverrides: Record<string, ThreadPermissionsOverride>;
  onSetThreadPermissionsOverride: (threadId: string, next: ThreadPermissionsOverride) => void;
  onClearThreadPermissionsOverride: (threadId: string) => void;
  onNewThread: () => void;
  onClosePermissions: () => void;
  showExperimental: boolean;
  experimentalList: ExperimentalFeature[] | null;
  experimentalLoading: boolean;
  experimentalError: string | null;
  onLoadExperimental: () => Promise<void>;
  onSetExperimentalFeature: (name: string, enabled: boolean) => Promise<void>;
  onCloseExperimental: () => void;
  showSkills: boolean;
  skillsList: SkillsByCwd[] | null;
  skillsLoading: boolean;
  skillsError: string | null;
  onLoadSkills: () => Promise<void>;
  onSetSkillEnabled: (path: string, enabled: boolean) => Promise<void>;
  onInsertSkill: (name: string) => void;
  onCloseSkills: () => void;
  showResume: boolean;
  threads: ThreadSummary[];
  onOpenResume: (id: string) => void;
  onCloseResume: () => void;
  showAdminUsers: boolean;
  onCloseAdminUsers: () => void;
  showMcpManager: boolean;
  onCloseMcpManager: () => void;
};

export function AppModalStack(props: AppModalStackProps) {
  return (
    <>
      {props.showAdminUsers ? <AdminUserManagerModal onClose={props.onCloseAdminUsers} /> : null}
      {props.showMcpManager ? <McpManagerModal onClose={props.onCloseMcpManager} /> : null}
      {props.showChanges && props.currentThreadId ? (
        <FileChangesModal threadId={props.currentThreadId} items={props.currentDiffItems} onClose={props.onCloseChanges} />
      ) : null}
      {props.showWorkspace ? (
        <WorkspaceModal
          allowedWorkspaceRoots={props.allowedWorkspaceRoots}
          workspaces={props.workspaces}
          activeWorkspace={props.activeWorkspace}
          onSwitchWorkspace={props.onSwitchWorkspace}
          canRemoveWorkspace={props.canRemoveWorkspace}
          onRemoveWorkspace={props.onRemoveWorkspace}
          onClose={props.onCloseWorkspace}
        />
      ) : null}
      {props.showModel ? (
        <ModelModal
          threadId={props.currentThreadId}
          modelList={props.modelList}
          modelListLoading={props.modelListLoading}
          modelListError={props.modelListError}
          customModels={props.customModels}
          onAddCustomModel={props.onAddCustomModel}
          onRemoveCustomModel={props.onRemoveCustomModel}
          defaults={props.threadStartDefaults}
          overrides={props.threadModelOverrides}
          webDefaults={props.webModelDefaults}
          onLoadModels={props.onLoadModels}
          onSetThreadOverride={props.onSetThreadModelOverride}
          onClearThreadOverride={props.onClearThreadModelOverride}
          onSetWebDefaults={props.onSetWebDefaults}
          onClearWebDefaults={props.onClearWebDefaults}
          onClose={props.onCloseModel}
        />
      ) : null}
      {props.showCollabModel ? (
        <CollaborationModelModal
          threadId={props.currentThreadId}
          threadCollaborationOverrides={props.threadCollaborationOverrides}
          threadModelOverrides={props.threadModelOverrides}
          modelList={props.modelList}
          modelListLoading={props.modelListLoading}
          modelListError={props.modelListError}
          customModels={props.customModels}
          onAddCustomModel={props.onAddCustomModel}
          onRemoveCustomModel={props.onRemoveCustomModel}
          onLoadModels={props.onLoadModels}
          onSetThreadCollaborationOverride={props.onSetThreadCollaborationOverride}
          onClearThreadCollaborationOverride={props.onClearThreadCollaborationOverride}
          onSetThreadOverride={props.onSetThreadModelOverride}
          onClose={props.onCloseCollabModel}
        />
      ) : null}
      {props.showPermissions ? (
        <PermissionsModal
          threadId={props.currentThreadId}
          defaults={props.threadStartDefaults}
          overrides={props.threadPermissionsOverrides}
          onSetThreadOverride={props.onSetThreadPermissionsOverride}
          onClearThreadOverride={props.onClearThreadPermissionsOverride}
          onNewThread={props.onNewThread}
          onClose={props.onClosePermissions}
        />
      ) : null}
      {props.showExperimental ? (
        <ExperimentalModal
          items={props.experimentalList}
          loading={props.experimentalLoading}
          error={props.experimentalError}
          onLoad={props.onLoadExperimental}
          onSet={props.onSetExperimentalFeature}
          onClose={props.onCloseExperimental}
        />
      ) : null}
      {props.showSkills ? (
        <SkillsModal
          items={props.skillsList}
          loading={props.skillsLoading}
          error={props.skillsError}
          onLoad={props.onLoadSkills}
          onSet={props.onSetSkillEnabled}
          onInsert={props.onInsertSkill}
          onClose={props.onCloseSkills}
        />
      ) : null}
      {props.showResume ? (
        <ResumeModal
          threads={props.threads}
          onOpen={props.onOpenResume}
          onClose={props.onCloseResume}
        />
      ) : null}
    </>
  );
}
