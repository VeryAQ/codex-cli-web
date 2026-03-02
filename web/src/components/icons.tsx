export function UpIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path d="M12 19V5" strokeLinecap="round" />
      <path d="M6 11l6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function DownIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path d="M12 5v14" strokeLinecap="round" />
      <path d="M6 13l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function SendIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M2 21l21-9L2 3v7l15 2-15 2v7z" />
    </svg>
  );
}

export function StopIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" focusable="false">
      <rect x="7" y="7" width="10" height="10" rx="2" />
    </svg>
  );
}

export function WsIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path d="M6 12a6 6 0 0 1 12 0" strokeLinecap="round" />
      <path d="M9 12a3 3 0 0 1 6 0" strokeLinecap="round" />
      <circle cx="12" cy="16" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * 菜单图标：用于主区顶部的侧栏开关按钮，和其他操作按钮保持同一尺寸体系。
 */
export function MenuIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path d="M4 7h16" strokeLinecap="round" />
      <path d="M4 12h16" strokeLinecap="round" />
      <path d="M4 17h16" strokeLinecap="round" />
    </svg>
  );
}

/**
 * 刷新图标：用于“手动刷新聊天消息”等仅图标按钮。
 */
export function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      {/* 双向对称路径，减少视觉重心偏移，保证按钮内观感居中。 */}
      <path d="M3 12a9 9 0 0 1 15.3-6.4" strokeLinecap="round" />
      <path d="M18.3 3.6V8h-4.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M21 12a9 9 0 0 1-15.3 6.4" strokeLinecap="round" />
      <path d="M5.7 20.4V16h4.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function CopyIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <rect x="9" y="9" width="10" height="10" rx="2" />
      <path d="M7 15H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v1" strokeLinecap="round" />
    </svg>
  );
}

export function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PlanIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path d="M8 6h13" strokeLinecap="round" />
      <path d="M8 12h13" strokeLinecap="round" />
      <path d="M8 18h9" strokeLinecap="round" />
      <path d="M3.5 12l1.5 1.5L6.8 11" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ModelIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path d="M12 2l8 4-8 4-8-4 8-4z" strokeLinejoin="round" />
      <path d="M4 6v8l8 4 8-4V6" strokeLinejoin="round" />
      <path d="M12 10v8" strokeLinejoin="round" />
    </svg>
  );
}

export function ReasoningIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path d="M5 14a7 7 0 0 1 14 0" strokeLinecap="round" />
      <path d="M12 12l4-2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 21a2 2 0 0 0 2-2H10a2 2 0 0 0 2 2z" strokeLinejoin="round" />
    </svg>
  );
}

type ContextUsageIconProps = {
  usagePercent: number | null;
};

/**
 * 将 usage 百分比规范到 0-100；缺失时返回 null，交给图标走“未知值”样式。
 */
function normalizeUsagePercent(usagePercent: number | null): number | null {
  if (typeof usagePercent !== "number") return null;
  return Math.max(0, Math.min(100, usagePercent));
}

/**
 * 上下文使用率圆环图标：外圈进度直接表达 usage 百分比。
 */
export function ContextUsageIcon(props: ContextUsageIconProps) {
  // 归一化百分比，避免异常值导致圆环错位。
  const safeUsagePercent = normalizeUsagePercent(props.usagePercent);
  // 圆环半径：与 24x24 视口内边距配合，保证描边完整显示。
  const ringRadius = 8;
  // 圆周长用于 dash 计算，控制进度圈“已填充”长度。
  const ringCircumference = 2 * Math.PI * ringRadius;
  // 百分比转比例；未知值时走 0 并配合透明度隐藏进度圈。
  const progressRatio = safeUsagePercent === null ? 0 : safeUsagePercent / 100;
  // 100% 时保留极小缺口，避免视觉上被误判为“背景外圈”。
  const visibleProgressRatio = progressRatio >= 1 ? 0.995 : progressRatio;
  // 从顶部开始顺时针绘制，offset 越小表示进度越高。
  const progressDashOffset = ringCircumference * (1 - visibleProgressRatio);
  // 进度圈透明度：未知值不显示进度圈。
  const progressOpacity = safeUsagePercent === null ? 0 : 0.95;

  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true" focusable="false">
      <circle
        cx="12"
        cy="12"
        r={ringRadius}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        transform="rotate(-90 12 12)"
        strokeDasharray={ringCircumference}
        strokeDashoffset={progressDashOffset}
        opacity={progressOpacity}
        style={{ transition: "stroke-dashoffset 220ms ease, opacity 160ms ease" }}
      />
    </svg>
  );
}

export function AttachmentIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path
        d="M21 11.5l-8.5 8.5a6 6 0 0 1-8.5-8.5L12.5 3a4.5 4.5 0 1 1 6.4 6.4L10.6 17.7a3 3 0 0 1-4.2-4.2L15 5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function AttachmentUploadingIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path d="M12 3v10" strokeLinecap="round" />
      <path d="M8 7l4-4 4 4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 21h14a2 2 0 0 0 2-2v-3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3 16v3a2 2 0 0 0 2 2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function SlashTokenIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path d="M9 21 15 3" strokeLinecap="round" />
    </svg>
  );
}

export function SkillTokenIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path d="M12 3v18" strokeLinecap="round" />
      <path
        d="M16 7c0-1.7-1.8-3-4-3s-4 1.3-4 3 1.8 3 4 3 4 1.3 4 3-1.8 3-4 3-4-1.3-4-3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ArchiveIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path d="M3 7h18" strokeLinecap="round" />
      <rect x="4" y="7" width="16" height="13" rx="2" />
      <path d="M9 12h6" strokeLinecap="round" />
      <path d="M10 3h4" strokeLinecap="round" />
    </svg>
  );
}

export function FolderIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" strokeLinejoin="round" />
      <path d="M3 9h18" strokeLinecap="round" />
    </svg>
  );
}

export function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
      <path d="M12 5v14" strokeLinecap="round" />
      <path d="M5 12h14" strokeLinecap="round" />
    </svg>
  );
}
