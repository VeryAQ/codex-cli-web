import { describe, expect, test } from "vitest";
import { hashPassword, verifyPassword } from "../src/auth/password";

describe("password", () => {
  test("hashPassword/verifyPassword roundtrip", async () => {
    const hash = await hashPassword("p@ss");
    await expect(verifyPassword("p@ss", hash)).resolves.toBe(true);
    await expect(verifyPassword("wrong", hash)).resolves.toBe(false);
  });
});

