#!/usr/bin/env bun
// SPDX-License-Identifier: MPL-2.0
// Configuration checks for the secret scanner caller
// (.github/workflows/secret-scanner.yml). They read the workflow file only;
// they do not invoke GitHub Actions or the remote scanner.
//
// Run from anywhere with:
//     bun tests/secret-scanner-workflow.js
// Exit 0 when every check passes, 1 when any fails.
// Install the test parser with: (cd tests && bun install --frozen-lockfile)

import { parse } from "yaml";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const WORKFLOW_PATH = join(dirname(import.meta.path), "..", ".github", "workflows", "secret-scanner.yml");

// The failsafe schema preserves scalar spelling, including explicit null.
function isMap(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function equal(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => equal(x, b[i]));
  }
  if (isMap(a) || isMap(b)) {
    if (!isMap(a) || !isMap(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]));
  }
  return a === b;
}

function sameSet(a, b) {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((value) => right.has(value));
}

const show = (v) => JSON.stringify(v);
function assert(ok, message) {
  if (!ok) throw new Error(message);
}
const assertEqual = (actual, expected) =>
  assert(equal(actual, expected), `${show(actual)} != ${show(expected)}`);
const assertIn = (member, container) =>
  assert(
    Array.isArray(container) ? container.some((x) => equal(x, member))
      : isMap(container) ? Object.hasOwn(container, member)
      : String(container).includes(member),
    `${show(member)} not found in ${show(container)}`,
  );
const assertNotIn = (member, container) =>
  assert(
    !(Array.isArray(container) ? container.some((x) => equal(x, member))
      : isMap(container) ? Object.hasOwn(container, member)
      : String(container).includes(member)),
    `${show(member)} unexpectedly found in ${show(container)}`,
  );
const get = (map, key, fallback) => (isMap(map) && Object.hasOwn(map, key) ? map[key] : fallback);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

let workflow;
try {
  workflow = parse(readFileSync(WORKFLOW_PATH, "utf8"), { schema: "failsafe" });
} catch (e) {
  console.error(`ERROR: cannot load ${WORKFLOW_PATH}: ${e.message}`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
const scan = () => workflow.jobs.scan;

test("caller does not forward secrets", () => {
  // Reject both `inherit` and explicit mappings, including empty ones:
  // removing the key is the contract introduced by PR #13.
  assertNotIn("secrets", scan());
});

test("scanner keeps minimum token permissions", () => {
  assertEqual(workflow.permissions, { contents: "read" });
});

test("job cannot override workflow permissions", () => {
  // A job-level grant can widen the token despite the workflow default.
  assertNotIn("permissions", scan());
});

test("scan still calls the reviewed reusable workflow", () => {
  assertEqual(
    scan().uses,
    "metadatastician/standards/.github/workflows/" +
      "secret-scanner-reusable.yml@" +
      "b8f60511e76c9015d86990317162dce653c92fe1",
  );
  // Preserve the reusable job rather than replacing it with local steps.
  assertNotIn("steps", scan());
  assertNotIn("runs-on", scan());
});

test("pull requests remain unfiltered", () => {
  const events = workflow.on;
  assertIn("pull_request", events);
  // No branch/path filters that could silently omit a required PR scan.
  assertIn(events.pull_request, ["", {}]);
  assertNotIn("if", scan());
  assertNotIn("continue-on-error", scan());
});

test("pushes to both default branch names remain scanned", () => {
  assertEqual(workflow.on.push, { branches: ["main", "master"] });
});
// ---------------------------------------------------------------------------

let failures = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`ok    ${name}`);
  } catch (e) {
    failures++;
    console.log(`FAIL  ${name}\n      ${e.message}`);
  }
}
console.log(`\nRan ${tests.length} checks: ${failures === 0 ? "OK" : `FAILED (failures=${failures})`}`);
process.exit(failures === 0 ? 0 : 1);
