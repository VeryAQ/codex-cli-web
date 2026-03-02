import { describe, expect, test } from "vitest";
import { resolveNextAuthPath } from "../../web/src/features/auth-routes";

describe("resolveNextAuthPath", () => {
  test("checking 阶段不改写路径", () => {
    expect(resolveNextAuthPath({ auth: "checking", pathname: "/login" })).toBeNull();
    expect(resolveNextAuthPath({ auth: "checking", pathname: "/session" })).toBeNull();
  });

  test("未登录时强制登录路径", () => {
    expect(resolveNextAuthPath({ auth: "unauthed", pathname: "/session" })).toBe("/login");
    expect(resolveNextAuthPath({ auth: "unauthed", pathname: "/login" })).toBeNull();
  });

  test("已登录时跳转会话路径", () => {
    expect(resolveNextAuthPath({ auth: "authed", pathname: "/login" })).toBe("/session");
    expect(resolveNextAuthPath({ auth: "authed", pathname: "/" })).toBe("/session");
    expect(resolveNextAuthPath({ auth: "authed", pathname: "/session" })).toBeNull();
  });
});
