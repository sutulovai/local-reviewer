import assert from "node:assert/strict";
import { test } from "node:test";

const { childSessionModel, reviewedByLine } = await import("../dist/review-session.js");

test("a session with a model yields that model reference for the child", () => {
  const model = childSessionModel({ model: { id: "glm-5.3-flash", providerID: "zai-coding-plan" } });
  assert.deepEqual(model, { id: "glm-5.3-flash", providerID: "zai-coding-plan" });
});

test("a model variant is carried to the child", () => {
  const model = childSessionModel({ model: { id: "glm-5.3-flash", providerID: "zai-coding-plan", variant: "max" } });
  assert.deepEqual(model, { id: "glm-5.3-flash", providerID: "zai-coding-plan", variant: "max" });
});

test("a session without a model yields undefined so the child uses the host default", () => {
  assert.equal(childSessionModel({}), undefined);
  assert.equal(childSessionModel(undefined), undefined);
});

test("the reviewed-by line names the model that reviewed", () => {
  assert.equal(
    reviewedByLine({ id: "glm-5.3-flash", providerID: "zai-coding-plan" }),
    "Reviewed by zai-coding-plan/glm-5.3-flash in a read-only session.",
  );
});

test("without a model the reviewed-by line states the host default was used and is not recorded", () => {
  assert.equal(
    reviewedByLine(undefined),
    "Reviewed by the host default model, which is not recorded, in a read-only session.",
  );
});
