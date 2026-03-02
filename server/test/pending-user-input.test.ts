import { describe, expect, test } from "vitest";
import { getPendingMethodLabel, shouldAppendRequiredAuditMessage } from "../../web/src/features/pending-user-input";

describe("pending user input helpers", () => {
  test("shouldAppendRequiredAuditMessage skips request audit for choice input", () => {
    expect(shouldAppendRequiredAuditMessage("item/tool/requestUserInput")).toBe(false);
  });

  test("shouldAppendRequiredAuditMessage skips request audit for approval methods", () => {
    expect(shouldAppendRequiredAuditMessage("item/commandExecution/requestApproval")).toBe(false);
    expect(shouldAppendRequiredAuditMessage("item/fileChange/requestApproval")).toBe(false);
    expect(shouldAppendRequiredAuditMessage("applyPatchApproval")).toBe(false);
    expect(shouldAppendRequiredAuditMessage("execCommandApproval")).toBe(false);
  });

  test("shouldAppendRequiredAuditMessage keeps request audit for unknown methods", () => {
    expect(shouldAppendRequiredAuditMessage("item/unknown/requestApproval")).toBe(true);
  });

  test("getPendingMethodLabel returns friendly label for choice input", () => {
    expect(getPendingMethodLabel("item/tool/requestUserInput")).toBe("选择题");
  });
});
