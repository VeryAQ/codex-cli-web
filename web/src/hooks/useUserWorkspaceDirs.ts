import { useCallback, useEffect, useRef, useState } from "react";
import { sortWorkspacesUnique } from "../features/workspaces";
import { fetchUserWorkspaceDirsRequest, replaceUserWorkspaceDirsRequest } from "../features/user-workspaces-api";

type UseUserWorkspaceDirsInput = {
  auth: "checking" | "authed" | "unauthed";
  username: string | null;
  setError: (message: string | null) => void;
};

export function useUserWorkspaceDirs(input: UseUserWorkspaceDirsInput): {
  workspaceDirs: string[];
  loading: boolean;
  saving: boolean;
  reloadWorkspaceDirs: () => Promise<void>;
  replaceWorkspaceDirs: (workspaceDirs: string[]) => Promise<string[]>;
  addWorkspaceDir: (workspaceDir: string) => Promise<void>;
  removeWorkspaceDir: (workspaceDir: string) => Promise<void>;
} {
  const [workspaceDirs, setWorkspaceDirs] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  // 请求序号：用于忽略过期请求，避免快速登录切换造成旧响应覆盖新状态。
  const requestSeqRef = useRef(0);

  const reloadWorkspaceDirs = useCallback(async (): Promise<void> => {
    if (input.auth !== "authed" || !input.username) {
      setWorkspaceDirs([]);
      return;
    }

    const requestSeq = requestSeqRef.current + 1;
    requestSeqRef.current = requestSeq;
    setLoading(true);
    try {
      const nextWorkspaceDirs = await fetchUserWorkspaceDirsRequest();
      if (requestSeqRef.current !== requestSeq) return;
      setWorkspaceDirs(nextWorkspaceDirs);
    } catch (error) {
      if (requestSeqRef.current !== requestSeq) return;
      setWorkspaceDirs([]);
      input.setError(`加载用户工作目录失败：${String(error)}`);
    } finally {
      if (requestSeqRef.current === requestSeq) {
        setLoading(false);
      }
    }
  }, [input.auth, input.username, input.setError]);

  const replaceWorkspaceDirs = useCallback(
    async (nextWorkspaceDirs: string[]): Promise<string[]> => {
      if (input.auth !== "authed" || !input.username) {
        setWorkspaceDirs([]);
        return [];
      }
      const sortedWorkspaceDirs = sortWorkspacesUnique(nextWorkspaceDirs);
      setSaving(true);
      try {
        const savedWorkspaceDirs = await replaceUserWorkspaceDirsRequest(sortedWorkspaceDirs);
        setWorkspaceDirs(savedWorkspaceDirs);
        return savedWorkspaceDirs;
      } catch (error) {
        input.setError(`保存用户工作目录失败：${String(error)}`);
        return workspaceDirs;
      } finally {
        setSaving(false);
      }
    },
    [input.auth, input.username, input.setError, workspaceDirs],
  );

  const addWorkspaceDir = useCallback(
    async (workspaceDir: string): Promise<void> => {
      const normalizedWorkspaceDir = String(workspaceDir ?? "").trim();
      if (!normalizedWorkspaceDir) return;
      const nextWorkspaceDirs = sortWorkspacesUnique([...workspaceDirs, normalizedWorkspaceDir]);
      await replaceWorkspaceDirs(nextWorkspaceDirs);
    },
    [replaceWorkspaceDirs, workspaceDirs],
  );

  const removeWorkspaceDir = useCallback(
    async (workspaceDir: string): Promise<void> => {
      const normalizedWorkspaceDir = String(workspaceDir ?? "").trim();
      if (!normalizedWorkspaceDir) return;
      const nextWorkspaceDirs = workspaceDirs.filter((item) => item !== normalizedWorkspaceDir);
      await replaceWorkspaceDirs(nextWorkspaceDirs);
    },
    [replaceWorkspaceDirs, workspaceDirs],
  );

  useEffect(() => {
    if (input.auth !== "authed" || !input.username) {
      setWorkspaceDirs([]);
      setLoading(false);
      return;
    }
    void reloadWorkspaceDirs();
  }, [input.auth, input.username, reloadWorkspaceDirs]);

  return {
    workspaceDirs,
    loading,
    saving,
    reloadWorkspaceDirs,
    replaceWorkspaceDirs,
    addWorkspaceDir,
    removeWorkspaceDir,
  };
}
