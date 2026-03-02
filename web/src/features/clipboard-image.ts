import type { ClipboardEvent } from "react";

/**
 * 从剪贴板事件中提取图片文件，忽略文本与非图片文件条目。
 */
export function extractImageFilesFromClipboardEvent(event: ClipboardEvent<HTMLTextAreaElement>): File[] {
  // 剪贴板条目可能为空，统一转为数组简化后续过滤逻辑。
  const clipboardItems = Array.from(event.clipboardData?.items ?? []);
  const imageFiles: File[] = [];
  for (const clipboardItem of clipboardItems) {
    if (clipboardItem.kind !== "file") continue;
    if (!clipboardItem.type.startsWith("image/")) continue;
    const imageFile = clipboardItem.getAsFile();
    if (!imageFile) continue;
    imageFiles.push(imageFile);
  }
  return imageFiles;
}
