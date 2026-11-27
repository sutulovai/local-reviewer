import assert from "node:assert/strict";
import { test } from "node:test";

const { reviewToolViolation } = await import("../dist/review-guard.js");

test("a review session allows only the read tools", () => {
  for (const tool of ["read", "glob", "grep"]) {
    assert.equal(reviewToolViolation(tool, true), null);
  }
});

test("a review session blocks every other tool", () => {
  for (const tool of ["write", "edit", "shell", "bash", "subagent", "webfetch"]) {
    const violation = reviewToolViolation(tool, true);
    assert.ok(violation !== null, `expected a violation message for ${tool}`);
    assert.match(violation, /read-only/);
    assert.match(violation, new RegExp(`'${tool}'`));
  }
});

test("a non-review session is never restricted", () => {
  for (const tool of ["read", "glob", "grep", "write", "edit", "shell", "bash", "subagent", "webfetch"]) {
    assert.equal(reviewToolViolation(tool, false), null);
  }
});
