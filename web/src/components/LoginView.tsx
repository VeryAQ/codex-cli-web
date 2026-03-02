import { useEffect, useState } from "react";
import { fetchAdminInitStatus, setupAdminPasswordRequest, type AdminInitStatus } from "../features/admin-init-api";
import { useI18n } from "../i18n/context";
import { themeLabel } from "../features/theme";
import type { AppTheme } from "../types/app";

type BackendReachability = "checking" | "online" | "offline";

export function LoginView(props: {
  mode: "checking" | "unauthed";
  theme: AppTheme;
  error: string | null;
  backendReachability: BackendReachability;
  onToggleTheme: () => void;
  onLoggedIn: (username: string) => void;
}) {
  const { t } = useI18n();
  // 登录账号输入框初始值留空，避免默认预填管理员账号。
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  // admin 初始化状态：用于在登录页提供“首次设置管理员密码”的入口。
  const [adminInitStatus, setAdminInitStatus] = useState<AdminInitStatus | null>(null);
  const [adminInitLoading, setAdminInitLoading] = useState(false);
  const [adminInitError, setAdminInitError] = useState<string | null>(null);

  // 初始化管理员账号输入框默认留空，避免暗示固定用户名。
  const [setupUsername, setSetupUsername] = useState("");
  const [setupPassword, setSetupPassword] = useState("");
  const [setupPasswordConfirm, setSetupPasswordConfirm] = useState("");
  const [setupSubmitting, setSetupSubmitting] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);

  const canSubmit = Boolean(username.trim() && password.trim() && !submitting && !setupSubmitting && props.mode !== "checking");
  const disabled = submitting || setupSubmitting || props.mode === "checking";

  useEffect(() => {
    if (props.mode === "checking") return;
    if (props.backendReachability !== "online") return;

    let canceled = false;
    setAdminInitLoading(true);
    setAdminInitError(null);
    void fetchAdminInitStatus()
      .then((status) => {
        if (canceled) return;
        setAdminInitStatus(status);
      })
      .catch((err) => {
        if (canceled) return;
        setAdminInitStatus(null);
        setAdminInitError(t("login.error.adminInitStatusFailed", { error: String(err) }));
      })
      .finally(() => {
        if (canceled) return;
        setAdminInitLoading(false);
      });

    return () => {
      canceled = true;
    };
  }, [props.backendReachability, props.mode, t]);

  const submit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setLocalError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ username, password }),
      });
      if (!res.ok) {
        setLocalError(t("login.error.invalidCredentials"));
        return;
      }
      props.onLoggedIn(username.trim());
    } catch (err) {
      setLocalError(t("login.error.loginFailed", { error: String(err) }));
    } finally {
      setSubmitting(false);
    }
  };

  const canSetupAdminPassword = Boolean(
    setupUsername.trim() &&
    setupPassword.trim() &&
      setupPasswordConfirm.trim() &&
      setupPassword === setupPasswordConfirm &&
      !setupSubmitting &&
      !submitting &&
      props.mode !== "checking",
  );

  const submitSetupAdminPassword = async () => {
    if (!canSetupAdminPassword) return;
    setSetupSubmitting(true);
    setSetupError(null);
    try {
      await setupAdminPasswordRequest({ username: setupUsername, password: setupPassword });
      // setup 成功后后端已设置 cookie，这里直接切换到“已登录”。
      props.onLoggedIn(setupUsername.trim());
    } catch (err) {
      setSetupError(t("login.error.setupFailed", { error: String(err) }));
    } finally {
      setSetupSubmitting(false);
    }
  };

  const backendStatusText =
    props.backendReachability === "online"
      ? t("login.backend.online")
      : props.backendReachability === "offline"
        ? t("login.backend.offline")
        : t("login.backend.checking");

  return (
    <div className="loginLayout">
      <div className="loginCard" role="form" aria-label="login">
        <div className="loginHeader">
          <div className="loginHeaderLeft">
            <div className="loginTitle">{t("login.title")}</div>
            <div className="loginSubtitle">{t("login.backend", { status: backendStatusText })}</div>
          </div>
          <button className="toggleTheme" onClick={props.onToggleTheme} title={t("login.toggleTheme")} aria-label={t("login.toggleTheme")}>
            {t("sidebar.theme", { theme: themeLabel(props.theme) })}
          </button>
        </div>

        <div className="loginBody">
          {adminInitStatus?.requiresSetup ? (
            <div className="loginInitBox">
              <div className="loginInitTitle">{t("login.init.title")}</div>
              <div className="loginInitHint">{t("login.init.hint")}</div>

              <label className="loginField">
                <div className="loginLabel">{t("login.init.username")}</div>
                <input
                  className="loginInput"
                  value={setupUsername}
                  onChange={(e) => setSetupUsername(e.target.value)}
                  autoComplete="username"
                  disabled={disabled}
                />
              </label>

              <label className="loginField">
                <div className="loginLabel">{t("login.init.newPassword")}</div>
                <input
                  className="loginInput"
                  type="password"
                  value={setupPassword}
                  onChange={(e) => setSetupPassword(e.target.value)}
                  autoComplete="new-password"
                  disabled={disabled}
                />
              </label>

              <label className="loginField">
                <div className="loginLabel">{t("login.init.confirmPassword")}</div>
                <input
                  className="loginInput"
                  type="password"
                  value={setupPasswordConfirm}
                  onChange={(e) => setSetupPasswordConfirm(e.target.value)}
                  autoComplete="new-password"
                  disabled={disabled}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") submitSetupAdminPassword();
                  }}
                />
              </label>

              <button className="loginButton" disabled={!canSetupAdminPassword} onClick={submitSetupAdminPassword}>
                {props.mode === "checking" ? t("login.checking") : setupSubmitting ? t("login.init.submitting") : t("login.init.submit")}
              </button>

              {setupError ? <div className="loginError">{setupError}</div> : null}
              {setupPasswordConfirm && setupPassword !== setupPasswordConfirm ? <div className="loginError">{t("login.init.passwordMismatch")}</div> : null}
            </div>
          ) : null}

          {adminInitLoading ? <div className="loginSubtitle">{t("login.init.loadingStatus")}</div> : null}
          {adminInitError ? <div className="loginError">{adminInitError}</div> : null}

          <label className="loginField">
            <div className="loginLabel">{t("login.username")}</div>
            <input
              className="loginInput"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              disabled={disabled}
            />
          </label>

          <label className="loginField">
            <div className="loginLabel">{t("login.password")}</div>
            <input
              className="loginInput"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              disabled={disabled}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
              }}
            />
          </label>

          <button className="loginButton" disabled={!canSubmit} onClick={submit}>
            {props.mode === "checking" ? t("login.checking") : submitting ? t("login.submitting") : t("login.submit")}
          </button>

          {localError ? <div className="loginError">{localError}</div> : null}
          {props.error ? <div className="loginError">{props.error}</div> : null}
        </div>
      </div>
    </div>
  );
}
