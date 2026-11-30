import assert from "node:assert/strict";
import { test } from "node:test";

const { reviewPrompt, batchReviewPrompt } = await import("../dist/review-prompt.js");

const LIMIT_COMMENT = {
  path: "src/export.ts",
  line: 7,
  text: "known limitation: at most 100 entries; revisit when the UI supports pagination",
};
const PLAIN_COMMENT = { path: "src/export.ts", line: 3, text: "validate the input first" };

function input(path) {
  return { path, status: "unstaged", patch: "+code", content: null, excluded: null };
}

function batch(paths) {
  return { name: "src", inputs: paths.map(input), context: [], omitted: new Set() };
}

test("the prompt lists limit candidates under their own heading with the revisit rule", () => {
  const prompt = reviewPrompt([], [PLAIN_COMMENT, LIMIT_COMMENT], []);
  const commentsAt = prompt.indexOf("Added comment lines (facts from the diffs):");
  const candidatesAt = prompt.indexOf("Documented-limit candidates (facts from the diffs):");
  assert.ok(candidatesAt > commentsAt);
  assert.ok(prompt.includes(`- ${LIMIT_COMMENT.path}:${LIMIT_COMMENT.line}: ${LIMIT_COMMENT.text}`));
  assert.ok(prompt.includes("meets that revisit condition"));
  assert.ok(prompt.includes("do not report the limit as a defect"));
  assert.ok(prompt.includes("## Notes (not findings)"));
});

test("the prompt has no limit-candidate heading when no comment is a candidate", () => {
  const prompt = reviewPrompt([], [PLAIN_COMMENT], []);
  assert.equal(prompt.includes("Documented-limit candidates"), false);
});

test("the batch prompt lists only the limit candidates of its own paths", () => {
  const otherBatchLimit = { path: "src/other.ts", line: 2, text: "limits concurrency to 4; revisit when the quota doubles" };
  const prompt = batchReviewPrompt(batch(["src/export.ts"]), 1, 2, [PLAIN_COMMENT, LIMIT_COMMENT, otherBatchLimit], [], []);
  assert.ok(prompt.includes(`- ${LIMIT_COMMENT.path}:${LIMIT_COMMENT.line}: ${LIMIT_COMMENT.text}`));
  assert.equal(prompt.includes("src/other.ts:2"), false);
});

test("the diff prompts count a failing project command as a finding", () => {
  const rule = "A command the project defines (build, lint, test, migration) that fails after the change is also a finding: name the command and the file that makes it fail";
  assert.ok(reviewPrompt([], [], []).includes(rule));
  assert.ok(batchReviewPrompt({ name: "a", inputs: [], context: [], omitted: new Set() }, 1, 1, [], [], []).includes(rule));
});

test("the prompts forbid writing a secret's value into the report", () => {
  const rule = "When a changed file holds a credential, token or key, report its path and line and never write its value";
  assert.ok(reviewPrompt([], [], []).includes(rule));
  assert.ok(batchReviewPrompt({ name: "a", inputs: [], context: [], omitted: new Set() }, 1, 1, [], [], []).includes(rule));
});

const DEFINITIONS_WITH_REFERENCES = [
  { definition: { path: "src/export.ts", name: "runJob", line: 20 }, references: [{ path: "src/other.ts", line: 3 }] },
];

test("the prompts tie unused-code claims to the reference search in the facts", () => {
  const rule = "Report a definition as unused or dead only when the search above found no reference for it anywhere in the repository, including tests, fixtures, configuration, and string references";
  const override = "a definition the search lists with references is not unused, and your own narrower reading does not override the search";
  const diffPrompt = reviewPrompt([], [], DEFINITIONS_WITH_REFERENCES);
  const definitionsAt = diffPrompt.indexOf("Changed definitions and their references");
  assert.ok(diffPrompt.includes(rule));
  assert.ok(diffPrompt.includes(override));
  assert.ok(diffPrompt.indexOf(rule) > definitionsAt);
  const batchPrompt = batchReviewPrompt(batch(["src/export.ts"]), 1, 2, [], DEFINITIONS_WITH_REFERENCES, []);
  assert.ok(batchPrompt.includes(rule));
  assert.ok(batchPrompt.includes(override));
});

test("the unused-code rule is present when a definition has no references", () => {
  const definitions = [{ definition: { path: "src/export.ts", name: "runJob", line: 20 }, references: [] }];
  assert.ok(reviewPrompt([], [], definitions).includes("only when the search above found no reference"));
});

const SEARCH_INCOMPLETE_NO_REFERENCES = [
  {
    definition: { path: "src/helper.ts", name: "buildTree", line: 10 },
    references: [],
    searchIncomplete: true,
  },
];

test("an incomplete search is not reported as no references elsewhere", () => {
  const prompt = reviewPrompt([], [], SEARCH_INCOMPLETE_NO_REFERENCES);
  assert.ok(prompt.includes("(reference search incomplete: the search failed partway, listed references may not be the whole tree)"));
  assert.equal(prompt.includes("(no references found elsewhere)"), false);
});

const INCOMPLETE_SEARCH_WITH_REFERENCES = [
  {
    definition: { path: "src/export.ts", name: "runJob", line: 20 },
    references: [{ path: "src/other.ts", line: 3 }],
    searchIncomplete: true,
  },
];

test("an incomplete search is stated even when the entry lists references", () => {
  const prompt = reviewPrompt([], [], INCOMPLETE_SEARCH_WITH_REFERENCES);
  const referencesAt = prompt.indexOf("  - src/other.ts:3");
  const noteAt = prompt.indexOf("reference search incomplete: the search failed partway");
  assert.ok(referencesAt >= 0);
  assert.ok(noteAt > referencesAt);
});

const TRUNCATED_REFERENCES = [
  {
    definition: { path: "src/export.ts", name: "runJob", line: 20 },
    references: [
      { path: "src/other.ts", line: 3 },
      { path: "src/more.ts", line: 4 },
    ],
    allReferences: [
      { path: "src/other.ts", line: 3 },
      { path: "src/more.ts", line: 4 },
      { path: "src/x.ts", line: 5 },
      { path: "src/y.ts", line: 6 },
      { path: "src/z.ts", line: 7 },
    ],
  },
];

test("a definition with hidden references states how many were not shown", () => {
  const prompt = reviewPrompt([], [], TRUNCATED_REFERENCES);
  assert.ok(prompt.includes("  … and 3 more references not shown."));
  assert.ok(prompt.includes("  - src/more.ts:4"));
  assert.equal(prompt.includes("src/x.ts:5"), false);
});

test("definitions without the search flags render without the incomplete or hidden-reference marks", () => {
  const prompt = reviewPrompt([], [], DEFINITIONS_WITH_REFERENCES);
  assert.equal(prompt.includes("reference search incomplete"), false);
  assert.equal(prompt.includes("more references not shown"), false);
  assert.ok(prompt.includes("- runJob at src/export.ts:20, referenced at:\n  - src/other.ts:3"));
});

test("the prompts require a failed read to be reported with what exists instead", () => {
  const rule = "When a read, glob or grep you needed fails or returns nothing, say in the Not verified section what path or pattern you tried and what does exist there instead";
  assert.ok(reviewPrompt([], [], []).includes(rule));
  assert.ok(batchReviewPrompt({ name: "a", inputs: [], context: [], omitted: new Set() }, 1, 1, [], [], []).includes(rule));
});

const LINT_FACTS = {
  commands: [{ command: "npm run lint", where: "frontend/app/package.json scripts" }],
  configFiles: ["frontend/app/eslint.config.mjs"],
};

test("both prompts carry the command facts and the rule to state each command's effect", () => {
  const rule = "State for each command the project defines (build, lint, type check, test, migration) whether the change can make it fail";
  const diff = reviewPrompt([], [], [], LINT_FACTS);
  assert.ok(diff.includes(rule));
  assert.ok(diff.includes("Project commands (facts from the changed files):"));
  assert.ok(diff.includes("- npm run lint (defined in frontend/app/package.json scripts)"));
  assert.ok(diff.includes("Changed build or configuration files: frontend/app/eslint.config.mjs"));
  assert.ok(diff.includes("For each listed command, state in the report whether this change can make it fail."));
  const batchPrompt = batchReviewPrompt(batch(["src/a.ts"]), 1, 2, [], [], [], LINT_FACTS);
  assert.ok(batchPrompt.includes(rule));
  assert.ok(batchPrompt.includes("- npm run lint (defined in frontend/app/package.json scripts)"));
});

test("the prompt says the commands themselves were not read when no command definition is changed", () => {
  const prompt = reviewPrompt([], [], [], { commands: [], configFiles: ["eslint.config.mjs"] });
  assert.ok(prompt.includes("The commands themselves were not read"));
  assert.equal(prompt.includes("For each listed command"), false);
});

test("the prompts have no command block when no command definition or configuration file changed", () => {
  const prompt = reviewPrompt([], [], [], { commands: [], configFiles: [] });
  assert.equal(prompt.includes("Project commands"), false);
});

const UNCHANGED_FACTS = {
  commands: [
    { command: "npm run dev", where: "frontend/backoffice/package.json scripts" },
    { command: "npm run lint", where: "frontend/app/package.json (unchanged)" },
  ],
  configFiles: ["frontend/backoffice/eslint.config.mjs"],
};

test("both prompts state that unchanged definitions still read the changed files", () => {
  const rule = "These commands read the changed files although their definitions did not change; state for each whether the change can make it fail.";
  const diff = reviewPrompt([], [], [], UNCHANGED_FACTS);
  assert.ok(diff.includes("Project commands (facts from the changed and unchanged definition files):"));
  assert.ok(diff.indexOf(rule) > diff.indexOf("- npm run lint (defined in frontend/app/package.json (unchanged))"));
  const batchPrompt = batchReviewPrompt(batch(["src/a.ts"]), 1, 2, [], [], [], UNCHANGED_FACTS);
  assert.ok(batchPrompt.includes(rule));
});

test("with no comment rule the prompts list no comment facts and ask for no comment findings", () => {
  const noFacts = { commands: [], configFiles: [] };
  const diffPrompt = reviewPrompt([], [PLAIN_COMMENT], [], noFacts, false);
  const batchPrompt = batchReviewPrompt(batch(["src/export.ts"]), 1, 2, [PLAIN_COMMENT], [], [], noFacts, false);
  for (const prompt of [diffPrompt, batchPrompt]) {
    assert.equal(prompt.includes("Added comment lines"), false);
    assert.equal(prompt.includes("does not say why it exists"), false);
    assert.ok(prompt.includes(`- ${PLAIN_COMMENT.path}:${PLAIN_COMMENT.line}`) === false);
  }
});

test("with no comment rule the prompt lists no documented-limit candidates", () => {
  const noFacts = { commands: [], configFiles: [] };
  const diffPrompt = reviewPrompt([], [PLAIN_COMMENT, LIMIT_COMMENT], [], noFacts, false);
  const batchPrompt = batchReviewPrompt(batch(["src/export.ts"]), 1, 2, [PLAIN_COMMENT, LIMIT_COMMENT], [], [], noFacts, false);
  for (const prompt of [diffPrompt, batchPrompt]) {
    assert.equal(prompt.includes("Documented-limit candidates"), false);
    assert.equal(prompt.includes(`- ${LIMIT_COMMENT.path}:${LIMIT_COMMENT.line}: ${LIMIT_COMMENT.text}`), false);
    assert.equal(prompt.includes("meets that revisit condition"), false);
  }
});

test("with a comment rule the documented-limit candidates are listed", () => {
  const prompt = reviewPrompt([], [LIMIT_COMMENT], []);
  assert.ok(prompt.includes("Documented-limit candidates (facts from the diffs):"));
  assert.ok(prompt.includes(`- ${LIMIT_COMMENT.path}:${LIMIT_COMMENT.line}: ${LIMIT_COMMENT.text}`));
});

test("both prompts require one finding when a documented-limit candidate contradicts a spec", () => {
  const required = [
    "contradicts a requirement in the repository's specifications",
    "the limit and the spec disagree and which of the two the change must update",
    "citing the comment's path and line",
    "do not then name that comment under the notes heading as a documented limit whose revisit condition is not met",
  ];
  const diffPrompt = reviewPrompt([], [LIMIT_COMMENT], []);
  const batchPrompt = batchReviewPrompt(batch(["src/export.ts"]), 1, 2, [LIMIT_COMMENT], [], []);
  const candidatesAt = diffPrompt.indexOf("Documented-limit candidates (facts from the diffs):");
  for (const prompt of [diffPrompt, batchPrompt]) {
    for (const part of required) assert.ok(prompt.includes(part));
  }
  assert.ok(diffPrompt.indexOf(required[0]) > candidatesAt);
});

test("the unchanged-definitions sentence is absent when every command comes from changed files", () => {
  const prompt = reviewPrompt([], [], [], LINT_FACTS);
  assert.equal(prompt.includes("although their definitions did not change"), false);
  assert.ok(prompt.includes("Project commands (facts from the changed files):"));
});

const STAGED_INPUT = {
  path: "src/export.ts",
  status: "staged",
  patch: "[staged: index against HEAD]\ndiff --git a/src/export.ts b/src/export.ts\n",
  content: null,
  excluded: null,
};

test("the prompts tie staged patch coordinates to the index side", () => {
  const parts = [
    "Patch sections are labeled by side:",
    "a staged section holds index positions (the state as staged), not current worktree lines",
    "must not be presented as current worktree evidence",
    "an unstaged section holds current worktree positions",
  ];
  const diffPrompt = reviewPrompt([STAGED_INPUT], [], []);
  const batchPrompt = batchReviewPrompt({ name: "src", inputs: [STAGED_INPUT], context: [], omitted: new Set() }, 1, 2, [], [], []);
  for (const prompt of [diffPrompt, batchPrompt]) {
    for (const part of parts) assert.ok(prompt.includes(part));
    assert.ok(prompt.includes("[staged: index against HEAD]"));
  }
});

test("reviewPrompt omits the patches named by the plan's omission set and directs the reviewer to the file", () => {
  const big = { path: "big.ts", status: "unstaged", patch: "+".repeat(60_000), content: null, excluded: null };
  const prompt = reviewPrompt([big, input("small.ts")], [], [], undefined, true, new Set([big.path]));
  assert.ok(prompt.includes("- big.ts: patch omitted (total diff size limit); read the file with the read tool"), prompt);
  assert.ok(!prompt.includes("+".repeat(60_000)), prompt);
  assert.ok(prompt.includes("- small.ts (unstaged)"), prompt);
});

test("reviewPrompt keeps every patch when no omission set is given", () => {
  const big = { path: "big.ts", status: "unstaged", patch: "+".repeat(60_000), content: null, excluded: null };
  const prompt = reviewPrompt([big], [], []);
  assert.ok(prompt.includes("+".repeat(60_000)), prompt);
});

test("an untracked input without a patch instructs the reviewer to read it or disclose it unread", () => {
  const untracked = { path: "new.ts", status: "untracked", patch: null, content: null, excluded: null };
  const prompt = reviewPrompt([untracked], [], []);
  assert.ok(prompt.includes("- new.ts (untracked)"), prompt);
  assert.ok(prompt.includes("the file is untracked, so it has no patch"), prompt);
  assert.match(prompt, /read the file with the read tool/);
  assert.match(prompt, /Not verified/);
});

test("a batch prompt carries the same untracked read-or-disclose instruction", () => {
  const untracked = { path: "new.ts", status: "untracked", patch: null, content: null, excluded: null };
  const prompt = batchReviewPrompt({ name: "src", inputs: [untracked], context: [], omitted: new Set() }, 1, 1, [], [], []);
  assert.ok(prompt.includes("the file is untracked, so it has no patch"), prompt);
  assert.match(prompt, /read the file with the read tool/);
});

test("both prompts mandate the exact affirmative no-findings line as the completion contract", () => {
  const prompts = [
    reviewPrompt([input("src/a.ts")], [], []),
    batchReviewPrompt({ name: "src", inputs: [input("src/a.ts")], context: [], omitted: new Set() }, 1, 1, [], [], []),
  ];
  for (const prompt of prompts) {
    assert.ok(prompt.includes('- If you find no defects, make the line "No defects found." one of the report\'s lines'), prompt);
    assert.ok(prompt.includes("is not a usable review result"), prompt);
  }
});
