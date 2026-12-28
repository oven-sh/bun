// Tests for `sortImports` in bunfig.toml's `[fmt]` and for `--sort-imports`. On top of oxfmt's `sortImports`, they sort the
// names inside braces and merge imports from the same module. Neither has an option.
import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { endChildren, spawn } from "../children";

afterAll(endChildren);

async function run(cwd: string, args: string[]) {
  await using proc = spawn({
    cmd: [bunExe(), "fmt", "--log-level=warn", ...args],
    env: bunEnv,
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

/** Formats `files` twice. `--debug-check` comes first, which fails if sorting changes what a file imports. */
async function format(files: Record<string, string>, args: string[] = []) {
  using dir = tempDir("bun-format-sort-imports", files);
  const checked = await run(String(dir), [...args, "--debug-check", "."]);
  const written = await run(String(dir), [...args, "."]);
  const first = checked.exitCode === 0 ? written : checked;
  const read = () =>
    Object.fromEntries(Object.keys(files).map(name => [name, readFileSync(join(String(dir), name), "utf8")]));
  const after = read();
  const second = await run(String(dir), [...args, "."]);
  return { ...first, files: after, second: { ...second, files: read() } };
}

const bunfig = { "bunfig.toml": "[fmt]\nsortImports = true\n" };

// oxfmt 0.72.0 moves each of these down with `z`. TypeScript, Flow and Bun only read a pragma that comes before all
// code, and a linter applies `eslint-disable` from its position onward.
const fileComments = [
  "// @ts-nocheck",
  "// @ts-check",
  '/// <reference types="node" />',
  '/// <reference path="./x.d.ts" />',
  '/// <amd-module name="x" />',
  "/* eslint-disable */",
  "/* eslint no-console: 0 */",
  "// oxlint-disable",
  "// biome-ignore-all lint: x",
  "// @flow",
  "/** @jsxImportSource preact */",
  "/** @jsx h */",
  "/** @format */",
  "/** @noprettier */",
  "// @bun",
  "// Copyright 2026 Someone. MIT license.",
  "// SPDX-License-Identifier: MIT",
  "// Licensed under the MIT license.",
  "/*\n * Licensed to the Apache Software Foundation (ASF) under one or more\n */",
  "/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. */",
  "// (c) 2026 Someone",
  "/*\n * The MIT License (MIT)\n *\n * Copyright (c) Someone\n */",
  "// © Someone",
  "/* @license MIT */",
  "/*! x 1.0 */",
  "/** @jest-environment jsdom */",
  "// @vitest-environment happy-dom",
  "/** @file What the file is for. */",
  "/** @fileoverview What the file is for. */",
  "/** @overview What the file is for. */",
  "/** @module x */",
  "/** @packageDocumentation */",
  "// deno-lint-ignore-file",
  "// deno-fmt-ignore-file",
  "// dprint-ignore-file",
];
const unsorted = `import z from "z";\nimport a from "a";\n`;
const sorted = `import a from "a";\nimport z from "z";\n`;

const cases: [name: string, input: string, output: string][] = [
  ...fileComments.map((comment): [string, string, string] => [
    `keeps ${comment} above the imports`,
    `${comment}\n${unsorted}`,
    `${comment}\n${sorted}`,
  ]),
  [
    "keeps a comment about the file above the imports after a shebang",
    `#!/usr/bin/env bun\n// @ts-nocheck\n${unsorted}`,
    `#!/usr/bin/env bun\n// @ts-nocheck\n${sorted}`,
  ],
  [
    "keeps a comment about the file above the imports after a directive",
    `"use client";\n/* eslint-disable */\n${unsorted}`,
    `"use client";\n/* eslint-disable */\n${sorted}`,
  ],
  [
    "keeps every comment above a comment about the file",
    `// Copyright 2026 Someone.\n// See the file LICENSE.\n// @ts-check\n${unsorted}`,
    `// Copyright 2026 Someone.\n// See the file LICENSE.\n// @ts-check\n${sorted}`,
  ],
  [
    "keeps a license on several lines above the imports",
    `// Copyright (c) Someone.\n// Some rights reserved.\n//\n// See the file LICENSE.\n${unsorted}`,
    `// Copyright (c) Someone.\n// Some rights reserved.\n//\n// See the file LICENSE.\n${sorted}`,
  ],
  [
    "moves a directive below a license with the first import",
    `// Copyright (c) Someone.\n// Some rights reserved.\n// @ts-ignore\n${unsorted}`,
    `// Copyright (c) Someone.\n// Some rights reserved.\nimport a from "a";\n// @ts-ignore\nimport z from "z";\n`,
  ],
  [
    "moves Deno's directive below a license with the first import",
    `// Copyright (c) Someone.\n// @deno-types="./z.d.ts"\n${unsorted}`,
    `// Copyright (c) Someone.\nimport a from "a";\n// @deno-types="./z.d.ts"\nimport z from "z";\n`,
  ],
  [
    "moves a comment that's an empty line below a license with the first import",
    `// Copyright (c) Someone.\n\n// first\n${unsorted}`,
    `// Copyright (c) Someone.\n\nimport a from "a";\n// first\nimport z from "z";\n`,
  ],
  [
    "moves a block comment below a license with the first import",
    `// Copyright (c) Someone.\n/* first */\n${unsorted}`,
    `// Copyright (c) Someone.\nimport a from "a";\n/* first */\nimport z from "z";\n`,
  ],
  [
    "moves a list about the first import with it",
    `// (a) one\n// (b) two\n// (c) three\n${unsorted}`,
    `import a from "a";\n// (a) one\n// (b) two\n// (c) three\nimport z from "z";\n`,
  ],
  ["changes nothing if the first import stays first", `// @ts-nocheck\n${sorted}`, `// @ts-nocheck\n${sorted}`],
  [
    "moves a comment about the first import with it",
    `// about z\n${unsorted}`,
    `import a from "a";\n// about z\nimport z from "z";\n`,
  ],
  [
    "moves a comment about the first import with it, below a comment about the file",
    `// @ts-nocheck\n// about z\n${unsorted}`,
    `// @ts-nocheck\nimport a from "a";\n// about z\nimport z from "z";\n`,
  ],
  [
    "moves @ts-expect-error with the first import",
    `// @ts-expect-error\n${unsorted}`,
    `import a from "a";\n// @ts-expect-error\nimport z from "z";\n`,
  ],
  [
    "moves @ts-ignore with the first import",
    `// @ts-ignore\n${unsorted}`,
    `import a from "a";\n// @ts-ignore\nimport z from "z";\n`,
  ],
  [
    "moves eslint-disable-next-line with the first import",
    `// eslint-disable-next-line no-restricted-imports\n${unsorted}`,
    `import a from "a";\n// eslint-disable-next-line no-restricted-imports\nimport z from "z";\n`,
  ],
  [
    "doesn't mistake a package name for a pragma",
    `// the types are in @bun/types\n${unsorted}`,
    `import a from "a";\n// the types are in @bun/types\nimport z from "z";\n`,
  ],
  [
    "doesn't mistake @jest/globals for a pragma",
    `// the mocks are in @jest/globals\n${unsorted}`,
    `import a from "a";\n// the mocks are in @jest/globals\nimport z from "z";\n`,
  ],
  [
    "moves deno-lint-ignore with the first import",
    `// deno-lint-ignore no-explicit-any\n${unsorted}`,
    `import a from "a";\n// deno-lint-ignore no-explicit-any\nimport z from "z";\n`,
  ],
  [
    "sorts names case-insensitively, with numbers in natural order, ignoring inline `type`",
    `import { b, a, C, a10, a2, type T, type d, _e, $f } from "x";
`,
    `import { $f, _e, a, a2, a10, b, C, type d, type T } from "x";
`,
  ],
  [
    "sorts `a as z` by the imported name",
    `import { z as a, b as y, a as z, default as d, c } from "x";
`,
    `import { a as z, b as y, c, default as d, z as a } from "x";
`,
  ],
  [
    "sorts string names by their contents",
    `import { "b-c" as c, "a-b" as b, a } from "x";
`,
    `import { a, "a-b" as b, "b-c" as c } from "x";
`,
  ],
  [
    "sorts names in `import type`",
    `import type { B, a } from "x";
`,
    `import type { a, B } from "x";
`,
  ],
  [
    "merges two imports from the same module",
    `import { b } from "x";
import { a } from "x";
`,
    `import { a, b } from "x";
`,
  ],
  [
    "merges three imports with another module between them",
    `import { c } from "x";
import { y } from "y";
import { a } from "x";
import { b } from "x";
`,
    `import { a, b, c } from "x";
import { y } from "y";
`,
  ],
  [
    "treats 'x' and \"x\" as the same module",
    `import { b } from 'x';
import { a } from "x";
`,
    `import { a, b } from "x";
`,
  ],
  [
    "merges a default import with named imports",
    `import x from "x";
import { a } from "x";
`,
    `import x, { a } from "x";
`,
  ],
  [
    "merges named imports with a later default import",
    `import { a } from "x";
import x from "x";
`,
    `import x, { a } from "x";
`,
  ],
  [
    "merges names into an import that has a default and names",
    `import x, { b } from "x";
import { a } from "x";
`,
    `import x, { a, b } from "x";
`,
  ],
  [
    "keeps two different default imports separate",
    `import x from "x";
import y from "x";
import { a } from "x";
`,
    `import x, { a } from "x";
import y from "x";
`,
  ],
  [
    "doesn't merge a default import with a namespace import",
    `import x from "x";
import * as y from "x";
`,
    `import x from "x";
import * as y from "x";
`,
  ],
  [
    "doesn't merge a namespace import with named imports",
    `import * as y from "x";
import { b, a } from "x";
import { c } from "x";
`,
    `import * as y from "x";
import { a, b, c } from "x";
`,
  ],
  [
    "doesn't merge names into `import x, * as y`",
    `import x, * as y from "x";
import { a } from "x";
`,
    `import x, * as y from "x";
import { a } from "x";
`,
  ],
  [
    "keeps `import type` separate from value imports",
    `import type { B } from "x";
import { a } from "x";
import type { A } from "x";
import { b } from "x";
`,
    `import type { A, B } from "x";
import { a, b } from "x";
`,
  ],
  [
    "merges `{ type B }` with value imports",
    `import { type B } from "x";
import { a } from "x";
`,
    `import { a, type B } from "x";
`,
  ],
  [
    "doesn't merge `import type X` with `import type { A }`",
    `import type X from "x";
import type { A } from "x";
`,
    `import type X from "x";
import type { A } from "x";
`,
  ],
  [
    "drops duplicate names",
    `import { a, b, a } from "x";
import { b } from "x";
`,
    `import { a, b } from "x";
`,
  ],
  [
    "keeps the same name under different aliases",
    `import { a as c } from "x";
import { a as b, a } from "x";
`,
    `import { a, a as b, a as c } from "x";
`,
  ],
  [
    "merges imports with equal import attributes",
    `import { b } from "x" with { type: "json" };
import { a } from "x" with { "type": 'json' };
`,
    `import { a, b } from "x" with { type: "json" };
`,
  ],
  [
    "doesn't merge imports with different import attributes",
    `import b from "x" with { type: "json" };
import { a } from "x";
import { c } from "x" with { type: "css" };
`,
    `import b from "x" with { type: "json" };
import { a } from "x";
import { c } from "x" with { type: "css" };
`,
  ],
  [
    "never moves or merges anything across a side-effect import",
    `import { z } from "z";
import { b } from "x";
import "./setup";
import { a } from "x";
import { c } from "a";
import "./more";
import "./again";
import { d } from "a";
`,
    `import { b } from "x";
import { z } from "z";
import "./setup";
import { c } from "a";
import { a } from "x";
import "./more";
import "./again";
import { d } from "a";
`,
  ],
  [
    "never merges side-effect imports",
    `import "x";
import "x";
import { a } from "x";
`,
    `import "x";
import "x";
import { a } from "x";
`,
  ],
  [
    "merges other imports into the one that has a comment above it",
    `import { c } from "x";
// about b
import { b } from "x";
import { a } from "x";
`,
    `// about b
import { a, b, c } from "x";
`,
  ],
  [
    "doesn't merge two imports that both have a comment above them",
    `// about b
import { b } from "x";
// about a
import { a } from "x";
`,
    `// about b
import { b } from "x";
// about a
import { a } from "x";
`,
  ],
  [
    "merges other imports into the one that has a trailing comment",
    `import { b } from "x"; // about b
import { a } from "x";
`,
    `import { a, b } from "x"; // about b
`,
  ],
  [
    "ignores a comment separated from the import by a blank line",
    `import { b } from "x";

// about nothing

import { a } from "x";
`,
    `import { a, b } from "x";

// about nothing
`,
  ],
  [
    "moves comments inside the braces with their names",
    `import {
  // before c
  c,
  b, // behind b
  /* before a */ a,
} from "x";
`,
    `import {
  /* before a */ a,
  b, // behind b
  // before c
  c,
} from "x";
`,
  ],
  [
    "moves comments inside the braces with their names across a merge",
    `import { d, c /* behind c */ } from "x";
import {
  b, // behind b
  // before a
  a,
} from "x";
`,
    `import {
  // before a
  a,
  b, // behind b
  c /* behind c */,
  d,
} from "x";
`,
  ],
  [
    "keeps a line comment after the last name from swallowing the brace",
    `import { b, // behind b
  a // behind a
} from "x";
`,
    `import {
  a, // behind a
  b, // behind b
} from "x";
`,
  ],
  [
    "keeps a comment before the closing brace at the end after a merge",
    `import {
  b,
  a,
  // the end
} from "x";
import { c } from "x";
`,
    `import {
  a,
  b,
  c,
  // the end
} from "x";
`,
  ],
  [
    "moves comments right outside the braces with the first and last name",
    `import /* why */ { b, a } from "x";
import { c } from "x";
import { e, d } /* why */ from "y";
import { f } from "y";
`,
    `import { a, /* why */ b, c } from "x";
import { d /* why */, e, f } from "y";
`,
  ],
  [
    "wraps a merged import that no longer fits on one line",
    `import { someRatherLongName, anotherRatherLongName } from "some-module";
import { yetAnotherRatherLongName, theLastName } from "some-module";
`,
    `import {
  anotherRatherLongName,
  someRatherLongName,
  theLastName,
  yetAnotherRatherLongName,
} from "some-module";
`,
  ],
  [
    "leaves `export .. from` alone",
    `export { b, a } from "x";
export { c } from "x";
import { e, d } from "x";
`,
    `export { b, a } from "x";
export { c } from "x";
import { d, e } from "x";
`,
  ],
  [
    "leaves a prettier-ignore'd import alone and doesn't merge across it",
    `import { b } from "x";
// prettier-ignore
import { d,   c } from "x";
import { a } from "x";
`,
    `import { b } from "x";
// prettier-ignore
import { d,   c } from "x";
import { a } from "x";
`,
  ],
  [
    "doesn't merge across other statements",
    `import { b } from "x";
f();
import { a } from "x";
`,
    `import { b } from "x";
f();
import { a } from "x";
`,
  ],
  [
    "leaves `import {}` alone and treats `import x, {}` as `import x`",
    `import {} from "x";
import { a } from "x";
import x, {} from "y";
import { b } from "y";
`,
    `import {} from "x";
import { a } from "x";
import x, { b } from "y";
`,
  ],
  [
    "merges imports that share a line",
    `import { b } from "x"; import { a } from "x"; import y from "y";
`,
    `import { a, b } from "x";
import y from "y";
`,
  ],
  [
    "works after a directive and a top-of-file comment",
    `// @ts-check
"use client";
import { b } from "x";
import { a } from "x";
`,
    `// @ts-check
"use client";
import { a, b } from "x";
`,
  ],
  [
    "handles CRLF line endings",
    `import { b } from "x";\r
import {\r
  d, // d\r
  a,\r
} from "x";\r
`,
    `import {
  a,
  b,
  d, // d
} from "x";
`,
  ],
  [
    "groups, sorts names and merges in one pass",
    `import { z } from "./z";
import fs, { readFileSync } from "node:fs";
import { b } from "pkg";
import { existsSync } from "node:fs";
import type { T } from "pkg";
import { a } from "pkg";
import { y } from "./z";
`,
    `import fs, { existsSync, readFileSync } from "node:fs";

import { a, b } from "pkg";
import type { T } from "pkg";

import { y, z } from "./z";
`,
  ],
  [
    "moves comments right outside the braces across a merge",
    `import { c } from "x";
import /* first */ { b, a } /* last */ from "x";
`,
    `import { a /* last */, /* first */ b, c } from "x";
`,
  ],
  [
    "merges two imports that both have a comment before the brace",
    `import /* one */ { d, c } from "x";
import /* two */ { b, a } from "x";
`,
    `import { a, /* two */ b, c, /* one */ d } from "x";
`,
  ],
  [
    "keeps a comment next to a default import in place",
    `import x /* why */ from "x";
import { a } from "x";
import /* why */ y from "y";
import { b } from "y";
`,
    `import x /* why */, { a } from "x";
import /* why */ y, { b } from "y";
`,
  ],
  [
    "keeps a comment next to the module specifier in place",
    `import { b } from /* why */ "x";
import { a } from "x";
`,
    `import { a, b } from /* why */ "x";
`,
  ],
  [
    "moves a line comment before the brace with the first name",
    `import // why
{ b, a } from "x";
import { c } from "x";
`,
    `import {
  a,
  // why
  b,
  c,
} from "x";
`,
  ],
  [
    "keeps a comment before the closing brace",
    `import {
  b,
  a,
  // keep
} from "x";
`,
    `import {
  a,
  b,
  // keep
} from "x";
`,
  ],
  [
    "moves a trailing line comment with its name",
    `import {
  b, // about b
  a,
} from "x";
`,
    `import {
  a,
  b, // about b
} from "x";
`,
  ],
  [
    "moves a block comment after a name with that name",
    `import { c /* about c */, b, a } from "x";
`,
    `import { a, b, c /* about c */ } from "x";
`,
  ],
  [
    "moves a comment on its own line with the name below it",
    `import {
  c,
  // about b
  b,
  a,
} from "x";
`,
    `import {
  a,
  // about b
  b,
  c,
} from "x";
`,
  ],
  [
    "moves a comment before the first name with that name",
    `import {
  // about b
  b,
  a,
} from "x";
`,
    `import {
  a,
  // about b
  b,
} from "x";
`,
  ],
  [
    "keeps a comment before the closing brace when another import merges in",
    `import {
  b,
  a,
  // keep
} from "x";
import { c } from "x";
`,
    `import {
  a,
  b,
  c,
  // keep
} from "x";
`,
  ],
  [
    "keeps a comment before the closing brace of an import that gets merged away",
    `import { c } from "x";
import {
  b,
  a,
  // keep
} from "x";
`,
    `import {
  a,
  b,
  c,
  // keep
} from "x";
`,
  ],
  [
    "moves a trailing line comment with its name across a merge",
    `import { c } from "x";
import {
  b, // about b
  a,
} from "x";
`,
    `import {
  a,
  b, // about b
  c,
} from "x";
`,
  ],
  [
    "moves a block comment after a name with that name across a merge",
    `import { d } from "x";
import { c /* about c */, b, a } from "x";
`,
    `import { a, b, c /* about c */, d } from "x";
`,
  ],
  [
    "moves a comment on its own line with the name below it across a merge",
    `import { d } from "x";
import {
  c,
  // about b
  b,
  a,
} from "x";
`,
    `import {
  a,
  // about b
  b,
  c,
  d,
} from "x";
`,
  ],
  [
    "moves a comment before the first name with that name across a merge",
    `import { c } from "x";
import {
  // about b
  b,
  a,
} from "x";
`,
    `import {
  a,
  // about b
  b,
  c,
} from "x";
`,
  ],
  [
    "keeps comments from both imports when they merge",
    `import {
  // about d
  d,
  c, // about c
} from "x";
import {
  b /* about b */,
  // about a
  a,
} from "x";
`,
    `import {
  // about a
  a,
  b /* about b */,
  c, // about c
  // about d
  d,
} from "x";
`,
  ],
];

describe("sortImports", () => {
  // All cases share one run.
  const name = (index: number) => `${index}.ts`;
  const done = format({ ...bunfig, ...Object.fromEntries(cases.map((it, index) => [name(index), it[1]])) });

  test("formats every case without errors", async () => {
    const { stderr, exitCode, second } = await done;
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    expect(second.stderr).toBe("");
    expect(second.exitCode).toBe(0);
  });

  test.each(cases.map((it, index) => [it[0], index] as const))("%s", async (_, index) => {
    const { files, second } = await done;
    expect(files[name(index)]).toBe(cases[index][2]);
    // No comment gets lost or duplicated.
    const comments = (code: string) => (code.match(/\/\/.*|\/\*.*?\*\//g) ?? []).sort();
    expect(comments(files[name(index)])).toEqual(comments(cases[index][1]));
    // A second run changes nothing.
    expect(second.files[name(index)]).toBe(cases[index][2]);
  });
});

describe.concurrent("sortImports sources", () => {
  const input = `import { c } from "x";\nimport "./setup";\nimport { b, a } from "x";\nimport { d } from "a";\n`;
  const tidy = `import { c } from "x";\nimport "./setup";\nimport { d } from "a";\nimport { a, b } from "x";\n`;
  // oxfmt doesn't sort names or merge, and it keeps a side-effect import at its index while others move around it.
  const asOxfmt = `import { d } from "a";\n\nimport "./setup";\nimport { c } from "x";\nimport { b, a } from "x";\n`;

  test("the key, the table and the flag all sort names and merge", async () => {
    const [key, table, flag] = await Promise.all([
      format({ ...bunfig, "a.ts": input }),
      format({ "bunfig.toml": "[fmt.sortImports]\nnewlinesBetween = false\n", "a.ts": input }),
      format({ "a.ts": input }, ["--sort-imports"]),
    ]);
    expect([key.files["a.ts"], table.files["a.ts"], flag.files["a.ts"]]).toEqual([tidy, tidy, tidy]);
  });

  test("sortImports in .oxfmtrc.json keeps oxfmt's behavior unless --sort-imports is passed", async () => {
    const files = { ".oxfmtrc.json": `{ "sortImports": true }`, "a.ts": input };
    const [oxfmt, flag] = await Promise.all([format(files), format(files, ["--sort-imports"])]);
    expect(oxfmt.files["a.ts"]).toBe(asOxfmt);
    expect(flag.files["a.ts"]).toBe(tidy);
  });

  test("a comment about the file stays above the imports, however sorting is turned on", async () => {
    const files = { "a.ts": `// @ts-nocheck\n${unsorted}` };
    const results = await Promise.all([
      format({ ...bunfig, ...files }),
      format({ "bunfig.toml": "[fmt.sortImports]\nnewlinesBetween = false\n", ...files }),
      format(files, ["--sort-imports"]),
      format({ ".oxfmtrc.json": `{ "sortImports": true }`, ...files }),
    ]);
    for (const result of results) {
      expect(result.files["a.ts"]).toBe(`// @ts-nocheck\n${sorted}`);
      expect(result.second.files).toEqual(result.files);
    }
  });

  test("an import keeps its phase, whichever sorter moves it", async () => {
    const lines = [
      `import source a from "a.wasm";`,
      `import z from "z";`,
      `import source b from "./b.wasm";`,
      `import defer * as d from "./d";`,
      `console.log(a, z, b, d);`,
    ];
    const files = { "a.ts": [1, 2, 3, 0, 4].map(at => `${lines[at]}\n`).join("") };
    const plugin = (name: string, options?: object) => ({
      ".prettierrc": JSON.stringify({ plugins: [name], ...options }),
    });
    const results = await Promise.all([
      format({ ...bunfig, ...files }),
      format({ ".oxfmtrc.json": `{ "sortImports": true }`, ...files }),
      format({ ...plugin("@trivago/prettier-plugin-sort-imports", { importOrder: ["^[./]"] }), ...files }),
      format({ ...plugin("@ianvs/prettier-plugin-sort-imports", { importOrder: ["^[./]"] }), ...files }),
      format({ ...plugin("prettier-plugin-organize-imports"), ...files }),
    ]);
    for (const result of results) {
      expect(result.files["a.ts"].split("\n").filter(Boolean)).toEqual(lines);
      expect(result.second.files).toEqual(result.files);
      expect(result.exitCode).toBe(0);
    }
  });

  test("prettier-plugin-organize-imports keeps what JSX compiles to", async () => {
    // The plugin keeps the names of a factory only if `jsx` is `react`, and never that of a directive.
    const files = {
      "comment.jsx": '/** @jsx h */\n/** @jsxFrag F */\nimport { F, h } from "a";\nexport const b = <></>;\n',
      "runtime.jsx": '/**\n * @jsxRuntime classic\n * @jsx h\n */\nimport { h } from "a";\nexport const b = <c />;\n',
      "fragment.jsx":
        '/** @jsxRuntime classic @jsx h */\nimport { h } from "a";\nimport React from "react";\nexport const b = <></>;\n',
      "later.jsx": 'import { h } from "a";\n/** @jsx h */\nexport const b = <c />;\n',
      "line.jsx": '// @jsx h\nimport { h } from "a";\nexport const b = <c />;\n',
      "client.jsx": '"use client";\n/** @jsx h */\nimport { h } from "a";\nexport const b = <c />;\n',
      "classic.jsx": '/** @jsxRuntime classic */\nimport React from "react";\nexport const b = <c />;\n',
      "directive.tsx": 'import { a } from "a";\nexport const b = <c use:a />;\n',
      "setting/a.tsx": 'import { h } from "a";\nexport const b = <c />;\n',
      "setting/fragment.tsx": 'import { h } from "a";\nimport React from "react";\nexport const b = <></>;\n',
      "setting/tsconfig.json": '{ "compilerOptions": { "jsx": "preserve", "jsxFactory": "h" } }\n',
      "react/a.tsx": 'import React from "react";\nexport const b = <c />;\n',
      "react/tsconfig.json": '{ "compilerOptions": { "jsx": "preserve", "reactNamespace": "React" } }\n',
    };
    const result = await format({
      ".prettierrc": '{ "plugins": ["prettier-plugin-organize-imports"] }\n',
      ...files,
      "unused.tsx": 'import { a } from "a";\nimport React from "react";\nexport const b = <c use:ab />;\n',
    });
    expect(result).toMatchObject({
      files: { ...files, "unused.tsx": "export const b = <c use:ab />;\n" },
      exitCode: 0,
    });
  });

  test("an import with a phase is never merged with another import of the module", async () => {
    const source = `import source a from "./m.wasm";`;
    const deferred = `import defer * as a from "./m";`;
    const pairs = [
      [source, `import { b } from "./m.wasm";`],
      [source, `import * as b from "./m.wasm";`],
      [source, `import b from "./m.wasm";`],
      [source, `import source b from "./m.wasm";`],
      [source, `import type { b } from "./m.wasm";`],
      [deferred, `import { b } from "./m";`],
      [deferred, `import * as b from "./m";`],
      [deferred, `import b from "./m";`],
      [deferred, `import defer * as b from "./m";`],
      [deferred, `import source b from "./m";`],
    ];
    // Which import the others are merged into depends on the order.
    const cases = pairs.flatMap(pair => [pair, pair.toReversed()]);
    const uses = "console.log(a as typeof b);\n";
    const files = Object.fromEntries(cases.map((lines, index) => [`${index}.ts`, `${lines.join("\n")}\n${uses}`]));
    // The imports around it still merge, where the sorter merges.
    const around = [`import { c } from "./m.wasm";`, source, `import { b } from "./m.wasm";`];
    files["around.ts"] = `${around.join("\n")}\nconsole.log(a, b, c);\n`;
    const merged = [`import { b, c } from "./m.wasm";`, source];
    const plugin = (name: string, options?: object) => ({
      ".prettierrc": JSON.stringify({ plugins: [name], ...options }),
    });
    const sorters: [config: Record<string, string>, around: string[]][] = [
      [bunfig, merged],
      [{ ".oxfmtrc.json": `{ "sortImports": true }` }, around],
      [plugin("@trivago/prettier-plugin-sort-imports", { importOrder: ["^[./]"] }), around],
      [plugin("@ianvs/prettier-plugin-sort-imports", { importOrder: ["^[./]"] }), merged],
      [plugin("prettier-plugin-organize-imports"), merged],
    ];
    const results = await Promise.all(sorters.map(([config]) => format({ ...config, ...files })));
    const importsOf = (text: string) =>
      text
        .split("\n")
        .filter(line => line.startsWith("import "))
        .sort();
    for (const [at, result] of results.entries()) {
      expect(result).toMatchObject({ stderr: "", exitCode: 0 });
      const found = cases.map((_, index) => importsOf(result.files[`${index}.ts`]));
      expect(found).toEqual(cases.map(lines => lines.toSorted()));
      expect(importsOf(result.files["around.ts"])).toEqual(sorters[at][1].toSorted());
      expect(result.second).toMatchObject({ stderr: "", exitCode: 0, files: result.files });
    }
  });

  test("with @ianvs's plugin, a name is imported with the attributes that it had", async () => {
    const [z, uses] = [`import z from "z";`, "\nconsole.log(a as typeof b, z);\n"];
    const macro = `import { a } from "./m" with { type: "macro" };`;
    const pairs = [
      [macro, `import { b } from "./m";`],
      [macro, `import b from "./m";`],
      [macro, `import type { b } from "./m";`],
      [macro, `import { b } from "./m" with { type: "text" };`],
    ];
    // Which import the other one is merged into depends on the order.
    const cases = pairs.flatMap(pair => [pair, pair.toReversed()]);
    const files = Object.fromEntries(cases.map((lines, index) => [`${index}.ts`, [z, ...lines, uses].join("\n")]));
    files["same.ts"] = [macro, `import { b } from './m' with { 'type': 'macro' };`, uses].join("\n");
    files["mixed.ts"] = [`import { a, type b } from "./m" with { type: "macro" };`, uses].join("\n");
    const config = (options: object) => ({
      ".prettierrc": JSON.stringify({ plugins: ["@ianvs/prettier-plugin-sort-imports"], ...options }),
    });
    const [merges, splits] = await Promise.all([
      format({ ...config({ importOrderTypeScriptVersion: "5.0.0" }), ...files }),
      format({ ...config({ importOrder: ["<TYPES>", "<THIRD_PARTY_MODULES>"] }), ...files }),
    ]);
    const importsOf = (text: string) =>
      text
        .split("\n")
        .filter(line => line.startsWith("import "))
        .sort();
    for (const result of [merges, splits]) {
      expect(result).toMatchObject({ stderr: "", exitCode: 0 });
      const found = cases.map((_, index) => importsOf(result.files[`${index}.ts`]));
      expect(found).toEqual(cases.map(lines => [z, ...lines].sort()));
      expect(importsOf(result.files["same.ts"])).toEqual([`import { a, b } from "./m" with { type: "macro" };`]);
      expect(result.second).toMatchObject({ stderr: "", exitCode: 0, files: result.files });
    }
    expect(importsOf(splits.files["mixed.ts"])).toEqual([`import type { b } from "./m";`, macro]);
  });

  test("prettier-plugin-organize-imports only merges exports that one declaration can hold", async () => {
    const kept = [
      [`export * as m from "./m";`, `export { a } from "./m";`],
      [`export * as m from "./m";`, `export * as n from "./m";`],
      [`export type * as m from "./m";`, `export type { A } from "./m";`],
      [`export { default as a } from "./m";`, `export { default as b } from "./m" with { type: "text" };`],
      [
        `export type * from "m" with { "resolution-mode": "import" };`,
        `export type * from "m" with { "resolution-mode": "require" };`,
      ],
    ].flatMap(pair => [pair, pair.toReversed()]);
    const cases = [
      ...kept.map(lines => [lines, lines]),
      [[`export type * from "./m";`, `export * from "./m";`], [`export * from "./m";`]],
      [[`export * from "./m";`, `export type * from "./m";`], [`export * from "./m";`]],
      [
        [`export { b } from "./m";`, `export * as m from "./m";`, `export { a } from "./m";`],
        [`export { a, b } from "./m";`, `export * as m from "./m";`],
      ],
    ];
    const texts = (side: number) =>
      Object.fromEntries(cases.map((it, index) => [`${index}.ts`, `${it[side].join("\n")}\n`]));
    const config = { ".prettierrc": `{ "plugins": ["prettier-plugin-organize-imports"] }\n` };
    const result = await format({ ...config, ...texts(0) });
    expect(result).toMatchObject({ stderr: "", exitCode: 0, files: { ...config, ...texts(1) } });
    expect(result.second).toMatchObject({ stderr: "", exitCode: 0, files: result.files });
  });

  test("a Flow file is still a Flow file after its imports are sorted", async () => {
    const code = (imports: string) =>
      `// @flow\n${imports}export function f(x: ?number): %checks {\n  return !!x;\n}\n`;
    const result = await format({ ...bunfig, "a.js": code(unsorted) });
    expect(result).toMatchObject({ stderr: "", exitCode: 0, files: { "a.js": code(sorted) } });
    expect(result.second).toMatchObject({ stderr: "", exitCode: 0, files: { "a.js": code(sorted) } });
  });

  test("prettier-plugin-organize-imports keeps the comments after a statement between two imports", async () => {
    const between = [
      "foo(); /* c\n d */\n",
      "foo(); /* c\n d */ /* e\n f */\n",
      "foo(); /* c */ /* d\n e */ // f\n",
      "foo(); /* c */ // d\n",
    ];
    const rest = "bar(); /* z */\nuse(a, b);\n";
    const cases = between.flatMap(code => [
      [`import b from "b";\n${code}import a from "a";\n`, `import a from "a";\nimport b from "b";\n${code}`],
      [`export * from "b";\n${code}export * from "a";\n`, `export * from "a";\nexport * from "b";\n${code}`],
      [
        `import b from "b"; /* x\n y */\n${code}import a from "a";\n`,
        `import a from "a";\nimport b from "b"; /* x\n y */\n${code}`,
      ],
    ]);
    cases.push([
      `export * from "d";\nimport b from "b"; /* c\n d */ // e\nexport * from "c";\nimport a from "a";\n`,
      `export * from "c";\nexport * from "d";\nimport a from "a";\nimport b from "b"; /* c\n d */ // e\n`,
    ]);
    cases.push([
      `import b from "b";\nfoo(); /* c\n d */ import a from "a";\n`,
      `import a from "a";\nimport b from "b";\nfoo();\n/* c\n d */ `,
    ]);
    const texts = (side: number) => Object.fromEntries(cases.map((it, index) => [`${index}.ts`, it[side] + rest]));
    const config = { ".prettierrc": `{ "plugins": ["prettier-plugin-organize-imports"] }\n` };
    const result = await format({ ...config, ...texts(0) });
    expect(result).toMatchObject({ stderr: "", exitCode: 0, files: { ...config, ...texts(1) } });
    expect(result.second).toMatchObject({ stderr: "", exitCode: 0, files: result.files });
  });

  test("sortSideEffects = true lets side-effect imports move", async () => {
    const result = await format({ "bunfig.toml": "[fmt.sortImports]\nsortSideEffects = true\n", "a.ts": input });
    expect(result.files["a.ts"]).toBe(
      `import { d } from "a";\nimport { c } from "x";\nimport { a, b } from "x";\n\nimport "./setup";\n`,
    );
  });

  test("works in JavaScript, JSX and Vue scripts", async () => {
    const code = `import { b } from "x";\nimport { a } from "x";\n`;
    const merged = `import { a, b } from "x";\n`;
    const result = await format({
      ...bunfig,
      "a.js": code,
      "a.mjs": code,
      "a.jsx": code,
      "a.vue": `<script setup>\n${code}</script>\n`,
      "b.vue": `<script lang="ts">\n${code}</script>\n`,
    });
    expect(result.stderr).toBe("");
    expect(result.files).toMatchObject({
      "a.js": merged,
      "a.mjs": merged,
      "a.jsx": merged,
      "a.vue": `<script setup>\n${merged}</script>\n`,
      "b.vue": `<script lang="ts">\n${merged}</script>\n`,
    });
    expect(result.second.files).toEqual(result.files);
  });

  test("the statements before and after an import stay two statements without it", async () => {
    const starts = ["(() => a + b)()", "[a, b].forEach(f)", "`${a}`.at(b)", "+a.b(b)", "-a.b(b)", "/a/.test(a + b)"];
    const files = Object.fromEntries(
      starts.flatMap((code, index) => [
        [`${index}.ts`, `import b from "b"\nconst x = y\nimport a from "a"\n;${code}\n`],
        [`${index}-same-line.ts`, `import b from "b"\nconst x = y\nimport a from "a";\n${code}\n`],
        [`${index}-more.ts`, `import c from "c"\nconst x = y\nimport b from "b"\n;${code}\nimport a from "a"\nc()\n`],
      ]),
    );
    const codeOf = (texts: Record<string, string>) =>
      Object.keys(files).map(name =>
        texts[name].split("\n").filter(line => line.length > 0 && !line.startsWith("import ")),
      );
    const wanted = starts.flatMap(code => [
      ["const x = y", `;${code}`],
      ["const x = y", `;${code}`],
      ["const x = y", `;${code}`, "c()"],
    ]);
    const plugin = (name: string) => ({ ".prettierrc": JSON.stringify({ plugins: [name], semi: false }) });
    const organize = plugin("prettier-plugin-organize-imports");
    const [unused, ...results] = await Promise.all([
      format({
        ...organize,
        "a.ts": `"use client"\n\nimport a from "a"\n;(() => {})()\n`,
        "b.ts": `const x = y\n\nimport a from "a"\n\nimport b from "b"\n\n;[1].forEach(f)\n`,
        "c.ts": `export * from "b"\nconst x = y\nexport * from "a"\n;[1].forEach(f)\n`,
      }),
      format({ ...organize, ...files }),
      format({ ...plugin("@trivago/prettier-plugin-sort-imports"), ...files }),
      format({ ...plugin("@ianvs/prettier-plugin-sort-imports"), ...files }),
    ]);
    expect(unused).toMatchObject({
      stderr: "",
      exitCode: 0,
      files: {
        "a.ts": `"use client"\n\n;(() => {})()\n`,
        "b.ts": `const x = y\n\n;[1].forEach(f)\n`,
        "c.ts": `export * from "a"\nexport * from "b"\nconst x = y\n;[1].forEach(f)\n`,
      },
    });
    for (const result of results) {
      expect(result).toMatchObject({ stderr: "", exitCode: 0 });
      expect(codeOf(result.files)).toEqual(wanted);
      expect(codeOf(result.second.files)).toEqual(wanted);
    }
  });

  test("a block after an import doesn't become the body of a declaration before it", async () => {
    const declarations = ["declare function f(): void", "export function f(): void", 'declare module "m"'];
    const files = Object.fromEntries(
      declarations.map((it, index) => [`${index}.ts`, `${it}\nimport a from "a"\n{\n  b()\n}\n`]),
    );
    const plugins = ["prettier-plugin-organize-imports", "@trivago/prettier-plugin-sort-imports"];
    plugins.push("@ianvs/prettier-plugin-sort-imports");
    const results = await Promise.all(
      plugins.map(name => format({ ".prettierrc": JSON.stringify({ plugins: [name] }), ...files })),
    );
    for (const result of results) {
      expect(result).toMatchObject({ stderr: "", exitCode: 0 });
      const code = (name: string) => result.files[name].split("\n").filter(it => it && !it.startsWith("import "));
      expect(Object.keys(files).map(code)).toEqual(declarations.map(it => [`${it};`, "{", "  b();", "}"]));
    }
  });

  test("a type cast in a comment stays after an import that moves", async () => {
    const files = {
      "a.js": 'import b from "b";\nfunction f() {}\nimport a from "a";\n/** @type {A} */ (a).b(b);\n',
    };
    const plugins = ["prettier-plugin-organize-imports", "@trivago/prettier-plugin-sort-imports"];
    plugins.push("@ianvs/prettier-plugin-sort-imports");
    const results = await Promise.all(
      plugins.map(name => format({ ".prettierrc": JSON.stringify({ plugins: [name] }), ...files })),
    );
    for (const result of results) {
      expect(result).toMatchObject({ stderr: "", exitCode: 0 });
      expect(result.files["a.js"]).toEndWith("/** @type {A} */ (a).b(b);\n");
    }
  });

  test("skips a file with a syntax error", async () => {
    const code = `import { b, a } from "x";\nimport { from "x";\n`;
    const result = await format({ ...bunfig, "a.ts": code });
    expect(result.files["a.ts"]).toBe(code);
    expect(result.exitCode).toBe(2);
  });
});
