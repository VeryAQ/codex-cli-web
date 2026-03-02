type CodexLogoMarkProps = {
  /**
   * 图标尺寸（像素）。
   */
  size?: number;
  /**
   * 组件额外类名。
   */
  className?: string;
  /**
   * 可访问性标题；传空字符串可隐藏朗读。
   */
  title?: string;
};

/**
 * 项目品牌图标：终端窗口 + C 形轨道 + 光标点。
 */
export function CodexLogoMark(props: CodexLogoMarkProps) {
  // 默认尺寸：适配侧栏标题区的紧凑布局。
  const markSize = props.size ?? 18;
  // 默认标题：用于屏幕阅读器描述图标语义。
  const markTitle = props.title ?? "codex-cli-web";

  return (
    <svg
      viewBox="0 0 64 64"
      width={markSize}
      height={markSize}
      className={props.className}
      role="img"
      aria-label={markTitle}
      focusable="false"
    >
      <rect x="4" y="4" width="56" height="56" rx="14" className="codexLogoShell" />
      <rect x="12" y="12" width="40" height="9" rx="4.5" className="codexLogoTopBar" />
      <circle cx="18" cy="16.5" r="1.6" className="codexLogoTopDot" />
      <circle cx="23" cy="16.5" r="1.6" className="codexLogoTopDot codexLogoTopDotDim" />
      <circle cx="28" cy="16.5" r="1.6" className="codexLogoTopDot codexLogoTopDotFaint" />
      <path
        d="M45 23.5C42.3 20 38 17.8 33.3 17.8C25 17.8 18.3 24.5 18.3 32.8C18.3 41.1 25 47.8 33.3 47.8C38 47.8 42.3 45.6 45 42.1"
        className="codexLogoTrack"
      />
      <circle cx="45.4" cy="32.8" r="3.1" className="codexLogoCursor" />
    </svg>
  );
}
