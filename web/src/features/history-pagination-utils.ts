import type { ChatItem } from "../types/app";

/**
 * 判断角色是否属于分页“边界”（仅 user/assistant）。
 */
export function isUaBoundaryRole(role: ChatItem["role"]): boolean {
  return role === "user" || role === "assistant";
}

/**
 * 按“user/assistant 边界数量”截取窗口（升序数组）。
 *
 * 规则：
 * - limit 只统计 user/assistant；
 * - 夹在边界之间的 system/reasoning 等会跟随窗口一起返回；
 * - 若窗口起点落在第一条边界，则需要把其之前的前导非边界一并返回（方案 A）。
 */
export function sliceByUaBoundaryLimit(itemsAsc: ChatItem[], limit: number): ChatItem[] {
  // normalizedLimit：收敛为非负整数，避免出现 NaN/小数导致的意外行为。
  const normalizedLimit = Math.max(0, Math.floor(Number(limit)));
  if (normalizedLimit <= 0) return [];

  // firstBoundaryIndex：第一条 user/assistant 边界的下标（用于判断是否需要并入前导非边界）。
  const firstBoundaryIndex = itemsAsc.findIndex((item) => isUaBoundaryRole(item.role));
  if (firstBoundaryIndex === -1) return itemsAsc;

  // boundaryCount：已累计的 user/assistant 边界数量（从尾部向前扫描）。
  let boundaryCount = 0;
  // startBoundaryIndex：命中的窗口起点边界下标（包含该条消息）；若未命中则保持 null。
  let startBoundaryIndex: number | null = null;

  for (let i = itemsAsc.length - 1; i >= 0; i -= 1) {
    const item = itemsAsc[i];
    if (!isUaBoundaryRole(item.role)) continue;
    boundaryCount += 1;
    if (boundaryCount === normalizedLimit) {
      startBoundaryIndex = i;
      break;
    }
  }

  // 边界不足 limit：直接返回全部（自然包含第一条边界之前的前导非边界）。
  if (startBoundaryIndex === null) return itemsAsc;

  // 若窗口起点落在第一条边界，则需要并入其之前的前导非边界（方案 A）。
  if (startBoundaryIndex === firstBoundaryIndex) return itemsAsc;

  return startBoundaryIndex >= itemsAsc.length ? [] : itemsAsc.slice(startBoundaryIndex);
}

/**
 * 解析下一页 beforeTs 游标。
 *
 * 规则：
 * - 使用“本页最旧时间戳 + 1”作为 before 上界，避免同时间戳边界漏数（重复项由去重逻辑消解）；
 * - 不依赖后端返回顺序（升序/降序都可），直接扫描取最小 ts；
 * - 若无法推进游标（下一游标不小于上一游标）则返回 null，避免死循环。
 */
export function resolveNextBeforeTs(pageItems: ChatItem[], previousBeforeTs: number | null): number | null {
  // oldestTs：本页最旧消息的时间戳（最小 ts）。
  let oldestTs: number | null = null;
  for (const pageItem of pageItems) {
    if (!pageItem || !Number.isFinite(pageItem.ts)) continue;
    const normalizedTs = Math.max(0, Math.floor(pageItem.ts));
    if (normalizedTs <= 0) continue;
    if (oldestTs === null || normalizedTs < oldestTs) oldestTs = normalizedTs;
  }
  if (oldestTs === null) return null;

  const nextBeforeTs = oldestTs + 1;
  if (!Number.isFinite(nextBeforeTs)) return null;
  if (previousBeforeTs !== null && nextBeforeTs >= previousBeforeTs) return null;
  return nextBeforeTs;
}

