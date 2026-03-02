type JsonResponse = { ok?: boolean; error?: unknown; details?: unknown };

export type AdminInitStatus = {
  // admin 是否存在。
  adminExists: boolean;
  // 是否存在仍使用历史默认口令（pass）的 admin。
  isDefaultPassword: boolean;
  // 是否建议/需要执行初始化设置。
  requiresSetup: boolean;
};

async function fetchJson(url: string, init?: RequestInit): Promise<{ res: Response; data: JsonResponse }> {
  // 对后端统一走 same-origin cookie（便于 setup 成功后直接建立会话）。
  const res = await fetch(url, { credentials: "same-origin", ...(init ?? {}) });
  const data = (await res.json()) as JsonResponse;
  return { res, data };
}

export async function fetchAdminInitStatus(): Promise<AdminInitStatus> {
  const { res, data } = await fetchJson("/api/auth/bootstrap-admin/status");
  if (!res.ok || !data?.ok) {
    throw new Error(data?.details ? String(data.details) : `HTTP ${res.status}`);
  }

  const raw = data as any;
  return {
    adminExists: Boolean(raw.adminExists),
    isDefaultPassword: Boolean(raw.isDefaultPassword),
    requiresSetup: Boolean(raw.requiresSetup),
  };
}

export async function setupAdminPasswordRequest(input: { username: string; password: string }): Promise<void> {
  // 管理员账号：由首次初始化流程指定。
  const username = String(input.username ?? "");
  // 管理员新密码：仅用于首次设置，不做本地存储。
  const password = String(input.password ?? "");
  const { res, data } = await fetchJson("/api/auth/bootstrap-admin/setup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  });

  if (!res.ok || !data?.ok) {
    const message = data?.details ? String(data.details) : data?.error ? String(data.error) : `HTTP ${res.status}`;
    throw new Error(message);
  }
}
