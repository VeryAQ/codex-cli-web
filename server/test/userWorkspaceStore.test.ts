import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { createUserWorkspaceStore } from "../src/workspace/userWorkspaceStore";

describe("userWorkspaceStore", () => {
  test("replace/list workspace dirs by username", async () => {
    // 测试隔离目录：每个用例独立文件，避免跨用例污染。
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-user-workspaces-"));
    // 存储文件路径：模拟部署时注入的 JSON 文件位置。
    const filePath = path.join(dir, "user-workspaces.json");
    const store = await createUserWorkspaceStore({ filePath });

    await store.replaceUserWorkspaceDirs("alice", ["/repo/a", "/repo/b"]);
    await store.replaceUserWorkspaceDirs("bob", ["/repo/x"]);

    await expect(store.listUserWorkspaceDirs("alice")).resolves.toEqual(["/repo/a", "/repo/b"]);
    await expect(store.listUserWorkspaceDirs("bob")).resolves.toEqual(["/repo/x"]);
  });
});
