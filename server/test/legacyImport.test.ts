import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { hashPassword, verifyPassword } from "../src/auth/password";
import { createAuthDb } from "../src/auth/sqlite/authDb";
import { maybeImportLegacyJsonSettings } from "../src/auth/sqlite/legacyImport";
import { createUserStore } from "../src/auth/userStore";
import { createUserWorkspaceStore } from "../src/workspace/userWorkspaceStore";

describe("legacyImport", () => {
  test("imports users and workspace dirs from legacy json when auth db is empty", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-legacy-import-"));
    const usersFilePath = path.join(tmpDir, "users.json");
    const userWorkspacesFilePath = path.join(tmpDir, "user-workspaces.json");
    const authDbPath = path.join(tmpDir, "auth.db");

    const passwordHash = await hashPassword("legacy-password");
    await fs.writeFile(
      usersFilePath,
      JSON.stringify(
        {
          schemaVersion: 1,
          users: [
            {
              username: "alice",
              role: "member",
              passwordHash,
              workspaces: ["/repo/a", "/repo/b"],
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );

    await fs.writeFile(
      userWorkspacesFilePath,
      JSON.stringify(
        {
          schemaVersion: 1,
          users: [
            {
              username: "alice",
              workspaceDirs: ["./relative-cwd", "/repo/a/project-a"],
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );

    const authDb = createAuthDb({ dbPath: authDbPath });
    const importResult = await maybeImportLegacyJsonSettings({
      authDb,
      usersFilePath,
      userWorkspacesFilePath,
    });
    expect(importResult.imported).toBe(true);
    expect(importResult.importedUsers).toBe(1);
    expect(importResult.importedAssignedWorkspaces).toBe(2);
    expect(importResult.importedWorkspaceDirs).toBe(2);

    const userStore = await createUserStore({ authDb });
    const workspaceStore = await createUserWorkspaceStore({ authDb });

    const storedUser = await userStore.getUserByUsername("alice");
    expect(storedUser?.workspaces).toEqual(["/repo/a", "/repo/b"]);
    expect(await verifyPassword("legacy-password", String(storedUser?.passwordHash ?? ""))).toBe(true);
    expect(storedUser?.passwordHash).toBe(passwordHash);

    const workspaceDirs = await workspaceStore.listUserWorkspaceDirs("alice");
    expect(workspaceDirs).toEqual([path.resolve("./relative-cwd"), "/repo/a/project-a"]);
  });

  test("skips legacy import when auth db already has users", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-legacy-import-"));
    const usersFilePath = path.join(tmpDir, "users.json");
    const userWorkspacesFilePath = path.join(tmpDir, "user-workspaces.json");
    const authDbPath = path.join(tmpDir, "auth.db");

    const authDb = createAuthDb({ dbPath: authDbPath });
    const userStore = await createUserStore({ authDb });
    await userStore.createUser({ username: "admin", password: "123456", role: "admin" });

    await fs.writeFile(
      usersFilePath,
      JSON.stringify(
        {
          schemaVersion: 1,
          users: [{ username: "alice", role: "member", passwordHash: "hash", workspaces: ["/repo/a"] }],
        },
        null,
        2,
      ),
      "utf8",
    );
    await fs.writeFile(userWorkspacesFilePath, JSON.stringify({ schemaVersion: 1, users: [] }, null, 2), "utf8");

    const importResult = await maybeImportLegacyJsonSettings({
      authDb,
      usersFilePath,
      userWorkspacesFilePath,
    });
    expect(importResult.imported).toBe(false);
    expect(importResult.importedUsers).toBe(0);

    const aliceUser = await userStore.getUserByUsername("alice");
    expect(aliceUser).toBeNull();
  });
});
