import type { AppTheme } from "../types/app";

type RgbColor = {
  r: number;
  g: number;
  b: number;
};

/**
 * 统一主题本地存储键，避免散落硬编码字符串。
 */
export const APP_THEME_STORAGE_KEY = "theme";

/**
 * 自定义突出色的本地存储键。
 */
export const APP_ACCENT_COLOR_STORAGE_KEY = "accentColor";

/**
 * 自定义背景色的本地存储键。
 */
export const APP_BACKGROUND_COLOR_STORAGE_KEY = "backgroundColor";

/**
 * 允许的十六进制颜色格式（#RGB / #RRGGBB）。
 */
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * 允许的 RGB 颜色格式（rgb(r, g, b)）。
 */
const RGB_COLOR_RE = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i;

/**
 * 将任意数值夹紧到 0-255，避免颜色通道越界。
 */
function clampColorChannel(channelValue: number): number {
  if (!Number.isFinite(channelValue)) return 0;
  return Math.min(255, Math.max(0, Math.round(channelValue)));
}

/**
 * 将 0-255 的通道值转为两位十六进制字符串。
 */
function channelToHex(channelValue: number): string {
  const normalizedChannel = clampColorChannel(channelValue);
  return normalizedChannel.toString(16).padStart(2, "0");
}

/**
 * 将 `#rrggbb` 解析为 RGB；非法输入返回 null。
 */
function parseHexColorToRgb(value: string): RgbColor | null {
  const normalizedHexColor = normalizeHexColor(value);
  if (!normalizedHexColor) return null;
  const red = Number.parseInt(normalizedHexColor.slice(1, 3), 16);
  const green = Number.parseInt(normalizedHexColor.slice(3, 5), 16);
  const blue = Number.parseInt(normalizedHexColor.slice(5, 7), 16);
  const channels = [red, green, blue];
  const areChannelsValid = channels.every((channel) => Number.isFinite(channel));
  if (!areChannelsValid) return null;
  return { r: red, g: green, b: blue };
}

/**
 * 把 RGB 对象转回 `#rrggbb`。
 */
function rgbToHex(color: RgbColor): string {
  return `#${channelToHex(color.r)}${channelToHex(color.g)}${channelToHex(color.b)}`;
}

/**
 * 在两种颜色之间做线性混合，mixRatio=0 表示 base，1 表示 target。
 */
function mixRgbColor(baseColor: RgbColor, targetColor: RgbColor, mixRatio: number): RgbColor {
  const normalizedMixRatio = Math.min(1, Math.max(0, mixRatio));
  const keepRatio = 1 - normalizedMixRatio;
  return {
    r: clampColorChannel(baseColor.r * keepRatio + targetColor.r * normalizedMixRatio),
    g: clampColorChannel(baseColor.g * keepRatio + targetColor.g * normalizedMixRatio),
    b: clampColorChannel(baseColor.b * keepRatio + targetColor.b * normalizedMixRatio),
  };
}

/**
 * 计算颜色相对亮度（0-1），用于区分浅色背景和深色背景。
 */
function relativeLuminance(color: RgbColor): number {
  const normalizeChannel = (channelValue: number): number => {
    const linearChannel = channelValue / 255;
    if (linearChannel <= 0.03928) return linearChannel / 12.92;
    return ((linearChannel + 0.055) / 1.055) ** 2.4;
  };

  const red = normalizeChannel(color.r);
  const green = normalizeChannel(color.g);
  const blue = normalizeChannel(color.b);
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

/**
 * 解析 `rgb(r, g, b)` 为 `#rrggbb`；非法输入返回 null。
 */
function normalizeRgbColor(value: string): string | null {
  const matchedGroups = RGB_COLOR_RE.exec(value);
  if (!matchedGroups) return null;

  const red = Number.parseInt(matchedGroups[1] ?? "", 10);
  const green = Number.parseInt(matchedGroups[2] ?? "", 10);
  const blue = Number.parseInt(matchedGroups[3] ?? "", 10);
  const colorChannels = [red, green, blue];
  const areChannelsValid = colorChannels.every((channel) => Number.isInteger(channel) && channel >= 0 && channel <= 255);
  if (!areChannelsValid) return null;

  return `#${channelToHex(red)}${channelToHex(green)}${channelToHex(blue)}`;
}

/**
 * 可用主题白名单，切换与校验都基于这份定义。
 */
const APP_THEME_LIST: readonly AppTheme[] = ["light", "dark"];

/**
 * 浏览器 UI（如移动端地址栏）使用的主题色映射。
 */
const APP_THEME_BROWSER_COLOR_MAP: Record<AppTheme, string> = {
  light: "#ffffff",
  dark: "#0d1422",
};

/**
 * 判断传入值是否为受支持的主题枚举。
 */
export function isAppTheme(value: unknown): value is AppTheme {
  return typeof value === "string" && APP_THEME_LIST.includes(value as AppTheme);
}

/**
 * 从 localStorage 读取主题；读取失败或值非法时回退到 light。
 */
export function readPersistedTheme(): AppTheme {
  const rawTheme = localStorage.getItem(APP_THEME_STORAGE_KEY);
  return isAppTheme(rawTheme) ? rawTheme : "light";
}

/**
 * 将输入颜色规范化为 `#rrggbb`；非法输入返回 null。
 */
export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const rawColor = value.trim();
  if (HEX_COLOR_RE.test(rawColor)) {
    if (rawColor.length === 7) return rawColor.toLowerCase();
    const short = rawColor.slice(1).toLowerCase();
    const normalizedColor = `#${short[0]}${short[0]}${short[1]}${short[1]}${short[2]}${short[2]}`;
    return normalizedColor;
  }
  return normalizeRgbColor(rawColor);
}

/**
 * 将输入突出色规范化为 `#rrggbb`；非法输入返回 null。
 */
export function normalizeAccentColor(value: unknown): string | null {
  return normalizeHexColor(value);
}

/**
 * 将输入背景色规范化为 `#rrggbb`；非法输入返回 null。
 */
export function normalizeBackgroundColor(value: unknown): string | null {
  return normalizeHexColor(value);
}

/**
 * 判断传入值是否为合法突出色格式。
 */
export function isAccentColor(value: unknown): value is string {
  return normalizeAccentColor(value) !== null;
}

/**
 * 从 localStorage 读取突出色；值非法时回退为 null（即使用主题默认色）。
 */
export function readPersistedAccentColor(): string | null {
  const rawAccentColor = localStorage.getItem(APP_ACCENT_COLOR_STORAGE_KEY);
  return normalizeAccentColor(rawAccentColor);
}

/**
 * 从 localStorage 读取背景色；值非法时回退为 null（即使用主题默认背景色）。
 */
export function readPersistedBackgroundColor(): string | null {
  const rawBackgroundColor = localStorage.getItem(APP_BACKGROUND_COLOR_STORAGE_KEY);
  return normalizeBackgroundColor(rawBackgroundColor);
}

/**
 * 获取下一个主题，实现按钮循环切换。
 */
export function nextTheme(currentTheme: AppTheme): AppTheme {
  const currentIndex = APP_THEME_LIST.indexOf(currentTheme);
  if (currentIndex < 0) return "light";
  const nextIndex = (currentIndex + 1) % APP_THEME_LIST.length;
  return APP_THEME_LIST[nextIndex] ?? "light";
}

/**
 * 将主题值映射为 UI 展示文案。
 */
export function themeLabel(theme: AppTheme): string {
  if (theme === "light") return "Light";
  return "Dark";
}

/**
 * 返回用于 `meta[name="theme-color"]` 的浏览器栏位颜色。
 */
export function themeBrowserColor(theme: AppTheme): string {
  return APP_THEME_BROWSER_COLOR_MAP[theme] ?? APP_THEME_BROWSER_COLOR_MAP.light;
}

/**
 * 基于背景色推导滚动条配色，确保浅/深背景下都具备可见层次。
 */
export function resolveScrollbarColors(backgroundHexColor: string): {
  track: string;
  thumb: string;
  thumbHover: string;
} {
  const parsedBackgroundColor = parseHexColorToRgb(backgroundHexColor);
  if (!parsedBackgroundColor) {
    return {
      track: "#f1f2f4",
      thumb: "#c8cdd6",
      thumbHover: "#adb4c0",
    };
  }

  const whiteColor: RgbColor = { r: 255, g: 255, b: 255 };
  const blackColor: RgbColor = { r: 0, g: 0, b: 0 };
  const backgroundLuminance = relativeLuminance(parsedBackgroundColor);
  const isLightBackground = backgroundLuminance >= 0.58;

  if (isLightBackground) {
    const trackColor = mixRgbColor(parsedBackgroundColor, whiteColor, 0.2);
    const thumbColor = mixRgbColor(parsedBackgroundColor, blackColor, 0.18);
    const thumbHoverColor = mixRgbColor(parsedBackgroundColor, blackColor, 0.3);
    return {
      track: rgbToHex(trackColor),
      thumb: rgbToHex(thumbColor),
      thumbHover: rgbToHex(thumbHoverColor),
    };
  }

  const trackColor = mixRgbColor(parsedBackgroundColor, blackColor, 0.18);
  const thumbColor = mixRgbColor(parsedBackgroundColor, whiteColor, 0.28);
  const thumbHoverColor = mixRgbColor(parsedBackgroundColor, whiteColor, 0.4);
  return {
    track: rgbToHex(trackColor),
    thumb: rgbToHex(thumbColor),
    thumbHover: rgbToHex(thumbHoverColor),
  };
}
