import { describe, expect, test } from "vitest";
import { normalizeUserSettings } from "../../web/src/features/user-settings-api";

describe("normalizeUserSettings", () => {
  test("threadCollaborationOverrides 会将非字符串的 developer_instructions/reasoning_effort 归一化为 null", () => {
    // 构造带有非法字段类型的协作模式设置，验证归一化行为。
    const normalizedUserSettings = normalizeUserSettings({
      threadCollaborationOverrides: {
        threadA: {
          mode: "default",
          settings: {
            model: "gpt-5",
            developer_instructions: { invalid: true },
            reasoning_effort: { invalid: true },
          },
        },
      },
    });

    expect(normalizedUserSettings.threadCollaborationOverrides.threadA.settings.developer_instructions).toBeNull();
    expect(normalizedUserSettings.threadCollaborationOverrides.threadA.settings.reasoning_effort).toBeNull();
  });
});
