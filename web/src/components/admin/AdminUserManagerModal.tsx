import { useEffect, useMemo, useState } from "react";
import type { UserRole } from "../../types/app";
import { assignUserWorkspacesRequest, createUserRequest, fetchAdminUsers, type AdminUser } from "../../features/admin-users-api";

function normalizeWorkspaceList(raw: string): string[] {
  // 支持换行/逗号分隔，便于批量粘贴；去重保序。
  const parts = raw
    .split(/[\n,]+/g)
    .map((v) => v.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    if (seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

export function AdminUserManagerModal(props: { onClose: () => void }) {
  // 用户列表与当前选中用户：用于在同一弹窗里完成“创建 + 分配工作区”。
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [selectedUsername, setSelectedUsername] = useState<string | null>(null);

  // 列表加载状态：首屏与手动刷新复用同一套状态，避免 UI 闪烁。
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 创建用户表单：密码仅在提交时使用，不做本地持久化。
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<UserRole>("member");

  // 工作区分配编辑：用 textarea 承载多行路径输入，便于批量操作。
  const [workspaceText, setWorkspaceText] = useState("");
  const [saving, setSaving] = useState(false);

  const selectedUser = useMemo(() => users.find((u) => u.username === selectedUsername) ?? null, [selectedUsername, users]);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchAdminUsers();
      setUsers(next);
      setSelectedUsername((prev) => {
        if (prev && next.some((u) => u.username === prev)) return prev;
        return next[0]?.username ?? null;
      });
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    // 当选中用户变化时同步 textarea，避免误把上一个用户的工作区分配给当前用户。
    setWorkspaceText(selectedUser ? selectedUser.workspaces.join("\n") : "");
  }, [selectedUser]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props]);

  const canCreate = Boolean(newUsername.trim() && newPassword.trim() && !saving);
  const canSaveWorkspaces = Boolean(selectedUser && !saving);

  const submitCreate = async () => {
    if (!canCreate) return;
    setSaving(true);
    setError(null);
    try {
      const created = await createUserRequest({ username: newUsername.trim(), password: newPassword, role: newRole });
      setUsers((prev) => {
        const next = [...prev];
        next.push(created);
        next.sort((a, b) => a.username.localeCompare(b.username));
        return next;
      });
      setSelectedUsername(created.username);
      setNewUsername("");
      setNewPassword("");
      setNewRole("member");
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  const submitWorkspaces = async () => {
    if (!selectedUser) return;
    if (!canSaveWorkspaces) return;
    setSaving(true);
    setError(null);
    try {
      const nextWorkspaces = normalizeWorkspaceList(workspaceText);
      const updated = await assignUserWorkspacesRequest(selectedUser.username, nextWorkspaces);
      setUsers((prev) => prev.map((u) => (u.username === updated.username ? updated : u)));
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modalOverlay" role="dialog" aria-modal="true">
      <div className="modal adminUsersModal">
        <div className="modalHeader">
          <div className="modalTitle">用户管理</div>
          <button className="modalClose" onClick={props.onClose}>
            关闭
          </button>
        </div>
        <div className="modalSub">仅管理员可见：创建用户、分配可用工作区。</div>

        <div className="modalBody adminUsersBody">
          <div className="adminUsersPanel">
            <div className="adminUsersPanelTitle">
              用户列表 {loading ? <span className="badge">加载中</span> : null}
              <button type="button" className="miniBtn" onClick={() => void load()} disabled={loading || saving} style={{ marginLeft: "auto" }}>
                刷新
              </button>
            </div>
            <div className="adminUsersList" role="list">
              {users.map((u) => {
                const active = u.username === selectedUsername;
                return (
                  <button
                    key={u.username}
                    type="button"
                    className={`adminUsersRow${active ? " adminUsersRowActive" : ""}`}
                    onClick={() => setSelectedUsername(u.username)}
                    title={u.username}
                  >
                    <span className="adminUsersRowName">{u.username}</span>
                    <span className="badge">{u.role}</span>
                    <span className="adminUsersRowMeta">{u.workspaces.length}</span>
                  </button>
                );
              })}
              {!users.length && !loading ? <div style={{ opacity: 0.7, fontSize: 12 }}>暂无用户</div> : null}
            </div>
          </div>

          <div className="adminUsersPanel">
            <div className="adminUsersPanelTitle">创建用户</div>
            <div className="adminUsersForm">
              <label className="loginField">
                <div className="loginLabel">账号</div>
                <input className="loginInput" value={newUsername} onChange={(e) => setNewUsername(e.target.value)} disabled={saving} />
              </label>
              <label className="loginField">
                <div className="loginLabel">密码</div>
                <input
                  className="loginInput"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  disabled={saving}
                />
              </label>
              <label className="loginField">
                <div className="loginLabel">角色</div>
                <select className="loginInput" value={newRole} onChange={(e) => setNewRole(e.target.value === "admin" ? "admin" : "member")} disabled={saving}>
                  <option value="member">member</option>
                  <option value="admin">admin</option>
                </select>
              </label>
              <button type="button" className="loginButton" disabled={!canCreate} onClick={() => void submitCreate()}>
                创建
              </button>
            </div>

            <div style={{ height: 10 }} />

            <div className="adminUsersPanelTitle">分配工作区</div>
            <div style={{ opacity: 0.8, fontSize: 12, marginBottom: 6 }}>
              当前用户：{selectedUser ? `${selectedUser.username} (${selectedUser.role})` : "未选择"}
            </div>
            <textarea
              className="otherInput adminUsersWorkspaces"
              value={workspaceText}
              onChange={(e) => setWorkspaceText(e.target.value)}
              placeholder="每行一个绝对路径，例如：/root/code/repo-a"
              disabled={!selectedUser || saving}
            />
            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              <button type="button" disabled={!canSaveWorkspaces} onClick={() => void submitWorkspaces()}>
                保存分配
              </button>
            </div>
          </div>

          {error ? <div className="loginError" style={{ gridColumn: "1 / -1" }}>{error}</div> : null}
        </div>
      </div>
    </div>
  );
}

