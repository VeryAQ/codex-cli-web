import { describe, expect, test } from "vitest";
import { createThreadListServerCache } from "../src/threadList/threadListServerCache";

describe("thread list server cache", () => {
  test("returns null before first set", () => {
    const cache = createThreadListServerCache<string>();
    expect(cache.get()).toBeNull();
  });

  test("returns cached threads within ttl", () => {
    let nowMs = 1_000;
    const cache = createThreadListServerCache<string>({
      ttlMs: 30_000,
      nowMs: () => nowMs,
    });

    cache.set(["t1", "t2"]);
    nowMs = 10_000;
    const cachedThreads = cache.get();
    expect(cachedThreads).toEqual(["t1", "t2"]);

    cachedThreads?.push("mutated");
    expect(cache.get()).toEqual(["t1", "t2"]);
  });

  test("expires cache after ttl", () => {
    let nowMs = 1_000;
    const cache = createThreadListServerCache<string>({
      ttlMs: 5_000,
      nowMs: () => nowMs,
    });

    cache.set(["t1"]);
    nowMs = 6_000;
    expect(cache.get()).toEqual(["t1"]);

    nowMs = 6_001;
    expect(cache.get()).toBeNull();
  });

  test("clear invalidates cache immediately", () => {
    const cache = createThreadListServerCache<string>();
    cache.set(["t1"]);
    cache.clear();
    expect(cache.get()).toBeNull();
  });
});
