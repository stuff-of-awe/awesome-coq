// SPDX-License-Identifier: MPL-2.0
// Run from the repository root: bun test ./tests/mise-config.test.js

import { expect, test } from "bun:test";

const source = await Bun.file(new URL("../mise.toml", import.meta.url)).text();
const config = Bun.TOML.parse(source);

test("mise does not provision the removed runtimes, package managers, or tools", () => {
    const removed = new Set([
        "node", "python", "go", "java", "npm", "yarn", "pip", "make",
        "gofmt", "black", "isort", "ruff", "pytest", "jest", "prettier",
    ]);
    const configured = Object.keys(config.tools);

    expect(configured.filter((tool) => removed.has(tool))).toEqual([]);
    // The former standalone formatter must not come back through the npm backend.
    expect(configured).not.toContain("npm:prettier");
});

test("mise still provisions the retained toolchain, including Bun", () => {
    const retained = [
        "rust", "zig", "bun", "deno", "pnpm", "just", "shfmt", "stylua",
        "cmake", "ninja",
    ];

    expect(retained.filter((tool) => !Object.hasOwn(config.tools, tool))).toEqual([]);
});

test("mise does not export Node or Python environment settings", () => {
    const variables = Object.keys(config.env ?? {});

    expect(variables.filter((key) => key === "NODE_ENV" || key.startsWith("PYTHON")))
        .toEqual([]);
});

test("the legacy build commands remain examples instead of active aliases or tasks", () => {
    const legacy = ["build", "test", "lint", "fmt"];

    for (const section of ["alias", "tool_alias", "tasks"]) {
        expect(Object.keys(config[section] ?? {}).filter((name) => legacy.includes(name)))
            .toEqual([]);
    }
});

test.each([
    ["lint", "--check"],
    ["fmt", "--write"],
])("the commented %s example runs a pinned Prettier version through Bun", (name, flag) => {
    const example = source.match(new RegExp(`^#\\s+${name}\\s*=\\s*"([^"\\n]+)"`, "m"));
    const commands = (example?.[1] ?? "").split("||").map((command) => command.trim());
    const prettier = commands.filter((command) => /\bprettier\b/.test(command));
    const pinned = new RegExp(`^bunx --bun prettier@\\d+\\.\\d+\\.\\d+ ${flag} \\.$`);

    expect(prettier).toHaveLength(1);
    expect(prettier[0]).toMatch(pinned);
});
