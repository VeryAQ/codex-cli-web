import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../../i18n/context";
import { addMcpUrlServerRequest, fetchMcpServers, removeMcpServerRequest, type McpServer } from "../../features/admin-mcp-api";

/**
 * MCP 管理弹窗：仅管理员可见，用于调用 `codex mcp list/add/remove`。
 *
 * 目标：
 * - “能调用就行”：提供最小可用的 list/add/remove UI；
 * - 保留 raw 输出：即使 CLI 输出结构变化，仍可在 UI 中查看原始内容。
 */
export function McpManagerModal(props: { onClose: () => void }) {
  const { t } = useI18n();

  // MCP server 列表：从后端 admin API 拉取并展示。
  const [servers, setServers] = useState<McpServer[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 新增 MCP server 表单：name/url 均为受控输入。
  const [newName, setNewName] = useState("");
  const [newUrl, setNewUrl] = useState("");

  // 手动删除输入框：用于无法推断 name 的条目（或用户只想粘贴一个 name）。
  const [removeName, setRemoveName] = useState("");

  /**
   * 拉取 MCP 列表：用于弹窗打开首屏加载与刷新按钮。
   */
  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const nextServers = await fetchMcpServers();
      setServers(nextServers);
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
    // Escape 关闭：与其它 modal 交互保持一致。
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props]);

  const canAdd = useMemo(() => Boolean(newName.trim() && newUrl.trim() && !saving), [newName, newUrl, saving]);
  const canManualRemove = useMemo(() => Boolean(removeName.trim() && !saving), [removeName, saving]);

  /**
   * 新增 MCP URL server：成功后刷新列表。
   */
  const submitAdd = async () => {
    if (!canAdd) return;
    setSaving(true);
    setError(null);
    try {
      await addMcpUrlServerRequest({ name: newName.trim(), url: newUrl.trim() });
      setNewName("");
      setNewUrl("");
      await load();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  /**
   * 删除 MCP server：成功后刷新列表。
   */
  const submitRemove = async (name: string) => {
    const normalizedName = String(name ?? "").trim();
    if (!normalizedName) return;
    setSaving(true);
    setError(null);
    try {
      await removeMcpServerRequest(normalizedName);
      setRemoveName("");
      await load();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  /**
   * 将 raw 配置项格式化为可读文本：以 JSON 为主，失败时回退到 String。
   */
  const formatRaw = (raw: unknown): string => {
    try {
      return JSON.stringify(raw, null, 2);
    } catch {
      return String(raw);
    }
  };

  return (
    <div className="modalOverlay" role="dialog" aria-modal="true">
      <div className="modal mcpModal">
        <div className="modalHeader">
          <div className="modalTitle">{t("modal.mcp.title")}</div>
          <button className="modalClose" onClick={props.onClose}>
            {t("common.close")}
          </button>
        </div>
        <div className="modalSub">{t("modal.mcp.subtitle")}</div>

        <div className="modalBody mcpBody">
          <div className="mcpPanel">
            <div className="mcpPanelTitle">
              {t("modal.mcp.list")} {loading ? <span className="badge">{t("common.loading")}</span> : null}
              <button
                type="button"
                className="miniBtn"
                onClick={() => void load()}
                disabled={loading || saving}
                style={{ marginLeft: "auto" }}
                title={t("sidebar.refresh")}
              >
                {t("sidebar.refresh")}
              </button>
            </div>

            {error ? <div className="inlineError">{error}</div> : null}

            <div className="mcpList" role="list">
              {servers.map((server, index) => {
                const key = server.name ? `mcp-${server.name}` : `mcp-idx-${index}`;
                return (
                  <div key={key} className="mcpRow" role="listitem">
                    <div className="mcpRowHeader">
                      <div className="mcpRowName" title={server.name || t("common.unknown")}>
                        {server.name || t("common.unknown")}
                      </div>
                      {server.name ? (
                        <button
                          type="button"
                          className="miniBtn dangerBtn"
                          onClick={() => void submitRemove(server.name)}
                          disabled={saving}
                          title={t("modal.mcp.removeWithName", { name: server.name })}
                        >
                          {t("modal.mcp.remove")}
                        </button>
                      ) : null}
                    </div>
                    <pre className="mcpRowRaw">{formatRaw(server.raw)}</pre>
                  </div>
                );
              })}
              {!servers.length && !loading ? <div style={{ opacity: 0.7, fontSize: 12 }}>{t("modal.mcp.empty")}</div> : null}
            </div>
          </div>

          <div className="mcpPanel">
            <div className="mcpPanelTitle">{t("modal.mcp.add")}</div>
            <label className="formRow">
              <span className="formLabel">{t("modal.mcp.name")}</span>
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="openaiDeveloperDocs" spellCheck={false} />
            </label>
            <label className="formRow">
              <span className="formLabel">{t("modal.mcp.url")}</span>
              <input value={newUrl} onChange={(e) => setNewUrl(e.target.value)} placeholder="https://example.com/mcp" spellCheck={false} />
            </label>
            <button type="button" onClick={() => void submitAdd()} disabled={!canAdd}>
              {saving ? t("common.loading") : t("modal.mcp.add")}
            </button>

            <div className="mcpDivider" />

            <div className="mcpPanelTitle">{t("modal.mcp.remove")}</div>
            <label className="formRow">
              <span className="formLabel">{t("modal.mcp.name")}</span>
              <input value={removeName} onChange={(e) => setRemoveName(e.target.value)} placeholder="server-name" spellCheck={false} />
            </label>
            <button type="button" className="dangerBtn" onClick={() => void submitRemove(removeName)} disabled={!canManualRemove}>
              {saving ? t("common.loading") : t("modal.mcp.remove")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

