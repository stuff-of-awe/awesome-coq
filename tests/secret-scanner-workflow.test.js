// SPDX-License-Identifier: MPL-2.0
// Run with: bun test ./tests/secret-scanner-workflow.test.js
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const reviewed = "metadatastician/standards/.github/workflows/" +
    "secret-scanner-reusable.yml@b8f60511e76c9015d86990317162dce653c92fe1";

const validWorkflow = `on:
  pull_request:
  push:
    branches: [main, master]
permissions:
  contents: read
jobs:
  scan:
    uses: ${reviewed}
`;

function runScanner(yaml) {
    const root = mkdtempSync(join(import.meta.dir, "coq-scanner-test-"));
    try {
        const script = join(root, "tests", "secret-scanner-workflow.js");
        const workflows = join(root, ".github", "workflows");
        mkdirSync(join(root, "tests"));
        mkdirSync(workflows, { recursive: true });
        copyFileSync(join(import.meta.dir, "secret-scanner-workflow.js"), script);
        if (yaml !== undefined) {
            writeFileSync(join(workflows, "secret-scanner.yml"), yaml);
        }
        // Start outside the fixture checkout to exercise script-relative loading.
        const result = spawnSync(process.execPath, [script], {
            cwd: tmpdir(),
            encoding: "utf8",
            timeout: 5000,
        });
        if (result.error) throw result.error;
        return result;
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

const secrets = "caller does not forward secrets";
const permissions = "scanner keeps minimum token permissions";
const jobPermissions = "job cannot override workflow permissions";
const reusable = "scan still calls the reviewed reusable workflow";
const pullRequests = "pull requests remain unfiltered";
const pushes = "pushes to both default branch names remain scanned";

function expectChecks({ stdout, stderr, status }, failures) {
    expect(stderr).toBe("");
    const lines = stdout.trim().split("\n");
    expect(lines.filter((line) => line.startsWith("FAIL  "))).toEqual(
        failures.map((name) => `FAIL  ${name}`),
    );
    expect(lines.filter((line) => line.startsWith("ok    ")).sort()).toEqual(
        [secrets, permissions, jobPermissions, reusable, pullRequests, pushes]
            .filter((name) => !failures.includes(name))
            .map((name) => `ok    ${name}`)
            .sort(),
    );
    expect(lines.at(-1)).toBe(
        failures.length === 0 ? "Ran 6 checks: OK" : `Ran 6 checks: FAILED (failures=${failures.length})`,
    );
    expect(status).toBe(failures.length === 0 ? 0 : 1);
}

test.each([
    ["empty", ""],
    ["empty map", " {}"],
])("accepts a pull_request trigger with an %s value", (_name, value) => {
    expectChecks(runScanner(validWorkflow.replace("pull_request:", `pull_request:${value}`)), []);
});

test.each([
    ["inherited secrets", "  scan:", "  scan:\n    secrets: inherit", secrets],
    ["an empty secret mapping", "  scan:", "  scan:\n    secrets: {}", secrets],
    ["an additional token grant", "  contents: read", "  contents: read\n  issues: write", permissions],
    ["a missing token grant", "  contents: read", "  {}", permissions],
    ["empty job permissions", "  scan:", "  scan:\n    permissions: {}", jobPermissions],
    ["an unreviewed ref", reviewed, reviewed.replace(/@.*/, "@main"), reusable],
    ["local steps", "  scan:", "  scan:\n    steps: []", reusable],
    ["a runner override", "  scan:", "  scan:\n    runs-on: ubuntu-latest", reusable],
    ["a missing PR trigger", "  pull_request:\n", "", pullRequests],
    ["an explicit null PR trigger", "pull_request:", "pull_request: null", pullRequests],
    ["a PR branch filter", "pull_request:", "pull_request: { branches: [main] }", pullRequests],
    ["a false PR value", "pull_request:", "pull_request: false", pullRequests],
    ["a false job condition", "  scan:", "  scan:\n    if: false", pullRequests],
    ["a false continue-on-error value", "  scan:", "  scan:\n    continue-on-error: false", pullRequests],
    ["a missing push branch", "[main, master]", "[main]", pushes],
    ["reordered push branches", "[main, master]", "[master, main]", pushes],
    ["an extra push filter", "branches: [main, master]", "branches: [main, master]\n    paths: [README.adoc]", pushes],
])("rejects %s", (_name, before, after, failedCheck) => {
    expectChecks(runScanner(validWorkflow.replace(before, after)), [failedCheck]);
});

test("reports multiple failures and still runs the remaining checks", () => {
    const yaml = validWorkflow
        .replace("  scan:", "  scan:\n    secrets: inherit")
        .replace("  contents: read", "  contents: write");
    expectChecks(runScanner(yaml), [secrets, permissions]);
});

test.each([
    ["a missing file", undefined],
    ["invalid YAML", "on: [\n"],
])("reports a load error for %s", (_name, yaml) => {
    const { status, stdout, stderr } = runScanner(yaml);
    expect(status).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toMatch(/ERROR: cannot load .*secret-scanner\.yml: .+/);
});
