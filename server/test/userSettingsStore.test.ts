import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { createAuthDb } from "../src/auth/sqlite/authDb";
import { createUserSettingsStore } from "../src/settings/userSettingsStore";

describe("userSettingsStore", () => {
  test("replace/get user settings by username", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-user-settings-store-"));
    const dbPath = path.join(dir, "auth.db");
    const authDb = createAuthDb({ dbPath });
    const store = await createUserSettingsStore({ authDb });

    const nextAliceSettings = {
      locale: "en-US" as const,
      theme: "dark" as const,
      accentColor: "#112233",
      backgroundColor: "#000000",
      sidebarCollapsed: false,
      compactView: true,
      threadNameOverrides: { t1: "线程一" },
      threadModelOverrides: { t1: { model: "gpt-5", reasoningEffort: "high" } },
      webModelDefaults: { model: "gpt-5", reasoningEffort: "medium" },
      customModels: ["gpt-5", "o3-mini"],
      threadPermissionsOverrides: { t1: { approvalPolicy: "on-request", sandbox: "workspace-write" } },
      threadCollaborationOverrides: {
        t1: {
          mode: "default" as const,
          settings: { model: "gpt-5", developer_instructions: null, reasoning_effort: "high" },
        },
      },
      defaultWorkspace: "/repo/a",
    };

    const initialAlice = await store.getUserSettings("alice");
    expect(initialAlice).toMatchObject({
      locale: "zh-CN",
      theme: "light",
      sidebarCollapsed: true,
      compactView: true,
    });

    const replacedAlice = await store.replaceUserSettings("alice", nextAliceSettings);
    expect(replacedAlice).toEqual(nextAliceSettings);

    const gotAlice = await store.getUserSettings("alice");
    expect(gotAlice).toEqual(nextAliceSettings);

    const initialBob = await store.getUserSettings("bob");
    expect(initialBob).toMatchObject({
      locale: "zh-CN",
      theme: "light",
      threadNameOverrides: {},
      defaultWorkspace: null,
    });
  });
});
