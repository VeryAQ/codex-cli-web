import { describe, expect, test } from "vitest";
import { isAuthExpiredStatus, shouldEmitAuthExpired } from "../../web/src/features/fetch-with-auth";

describe("isAuthExpiredStatus", () => {
  test("401 和 304 都视为登录失效", () => {
    expect(isAuthExpiredStatus(401)).toBe(true);
    expect(isAuthExpiredStatus(304)).toBe(true);
  });

  test("其他状态码不视为登录失效", () => {
    expect(isAuthExpiredStatus(200)).toBe(false);
    expect(isAuthExpiredStatus(500)).toBe(false);
  });
});

describe("shouldEmitAuthExpired", () => {
  test("/api/auth/* 即使 304 也不触发登录失效事件", () => {
    expect(shouldEmitAuthExpired({ status: 304, rawUrl: "/api/auth/me" })).toBe(false);
  });

  test("业务接口 304 会触发登录失效事件", () => {
    expect(shouldEmitAuthExpired({ status: 304, rawUrl: "/api/history/threads/t1/messages" })).toBe(true);
  });
});
