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
const oxfmtrc = { ".oxfmtrc.json": `{ "sortImports": true }` };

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

type Case = [name: string, input: string, output: string];

// Comments that are about the file by what they say. These stay above the imports with every sorter.
const aboutTheFile: Case[] = [
  ...fileComments.map((comment): Case => [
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
  ["changes nothing if the first import stays first", `// @ts-nocheck\n${sorted}`, `// @ts-nocheck\n${sorted}`],
];

// With `sortImports` from an `.oxfmtrc.json`, any other comment directly above the first import moves with it, as in
// oxfmt 0.72.0.
const oxfmtCases: Case[] = [
  ...aboutTheFile,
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
    "doesn't mistake a package name for a pragma",
    `// the types are in @bun/types\n${unsorted}`,
    `import a from "a";\n// the types are in @bun/types\nimport z from "z";\n`,
  ],
  [
    "doesn't mistake @jest/globals for a pragma",
    `// the mocks are in @jest/globals\n${unsorted}`,
    `import a from "a";\n// the mocks are in @jest/globals\nimport z from "z";\n`,
  ],
];

// A directive for the next line that `bun lint --fix` doesn't list. The built-in sorter goes by how tools name them.
const nextLineDirectives = [
  '// @ts-types="./z.d.ts"',
  "// flowlint-next-line untyped-import:off",
  "// nosemgrep",
  "// cSpell:disable-next-line",
  "// spell-checker: disable-next-line",
  "// Stryker disable next-line all",
  "// type-coverage:ignore-next-line",
  "// trunk-ignore(eslint)",
  "// deno-coverage-ignore",
  "// skipcq: JS-0002",
  "// deepcode ignore SomeRule: a reason",
  "/* why\n   @ts-expect-error */",
];

// With `sortImports` from bunfig.toml, what's above the first import is the file's header, whatever it says. Only a
// directive for the next line goes where the import goes.
const cases: Case[] = [
  ...aboutTheFile,
  ...nextLineDirectives.flatMap((directive): Case[] => [
    [
      `moves ${directive} with the first import`,
      `${directive}\n${unsorted}`,
      `import a from "a";\n${directive}\nimport z from "z";\n`,
    ],
    [
      `moves ${directive} with the first import, below a header`,
      `// The header.\n${directive}\n${unsorted}`,
      `// The header.\nimport a from "a";\n${directive}\nimport z from "z";\n`,
    ],
  ]),
  [
    "moves a directive that a scanner reads below a license with the first import",
    `// Copyright (c) Someone.\n// nosemgrep\n${unsorted}`,
    `// Copyright (c) Someone.\nimport a from "a";\n// nosemgrep\nimport z from "z";\n`,
  ],
  [
    "keeps JetBrains's directive for the file above the imports",
    `// noinspection JSUnusedGlobalSymbols\n${unsorted}`,
    `// noinspection JSUnusedGlobalSymbols\n${sorted}`,
  ],
  [
    "keeps Snyk's directive for the file above the imports",
    `// file deepcode ignore SomeRule: a reason\n${unsorted}`,
    `// file deepcode ignore SomeRule: a reason\n${sorted}`,
  ],
  [
    "keeps Datadog's directive above the imports on the first line, where it's for the file",
    `// no-dd-sa\n${unsorted}`,
    `// no-dd-sa\n${sorted}`,
  ],
  [
    "moves Datadog's directive with the first import below the first line",
    `// The header.\n// no-dd-sa:javascript-code-style/no-default-export\n${unsorted}`,
    `// The header.\nimport a from "a";\n// no-dd-sa:javascript-code-style/no-default-export\nimport z from "z";\n`,
  ],
  [
    "doesn't split a header at a line that only reads like a directive",
    `// Helpers for the stream.\n// Values ignored next to the cursor are dropped.\n// Case-ignore matching of keys.\n// The end.\n${unsorted}`,
    `// Helpers for the stream.\n// Values ignored next to the cursor are dropped.\n// Case-ignore matching of keys.\n// The end.\n${sorted}`,
  ],
  [
    "keeps a directive for the file above the imports, whatever its name ends in",
    `// deno-coverage-ignore-file\n${unsorted}`,
    `// deno-coverage-ignore-file\n${sorted}`,
  ],
  [
    "keeps a comment that's an empty line below a license above the imports",
    `// Copyright (c) Someone.\n\n// first\n${unsorted}`,
    `// Copyright (c) Someone.\n\n// first\n${sorted}`,
  ],
  [
    "keeps a block comment below a license above the imports",
    `// Copyright (c) Someone.\n/* first */\n${unsorted}`,
    `// Copyright (c) Someone.\n/* first */\n${sorted}`,
  ],
  [
    "keeps a list above the first import at the top",
    `// (a) one\n// (b) two\n// (c) three\n${unsorted}`,
    `// (a) one\n// (b) two\n// (c) three\n${sorted}`,
  ],
  ["keeps a comment above the first import at the top", `// about z\n${unsorted}`, `// about z\n${sorted}`],
  [
    "keeps a comment above the first import at the top, below a comment about the file",
    `// @ts-nocheck\n// about z\n${unsorted}`,
    `// @ts-nocheck\n// about z\n${sorted}`,
  ],
  [
    "keeps a header of two lines at the top",
    `// Helpers for reading the input stream.\n// Keeps the decoder state between calls.\nimport { b } from "./b";\nimport { a } from "./a";\n\nexport const x = a + b;\n`,
    `// Helpers for reading the input stream.\n// Keeps the decoder state between calls.\nimport { a } from "./a";\nimport { b } from "./b";\n\nexport const x = a + b;\n`,
  ],
  [
    "keeps a header at the top after a shebang",
    `#!/usr/bin/env bun\n// The header.\n${unsorted}`,
    `#!/usr/bin/env bun\n// The header.\n${sorted}`,
  ],
  [
    "keeps a header at the top after a directive",
    `"use client";\n// The header.\n${unsorted}`,
    `"use client";\n// The header.\n${sorted}`,
  ],
  [
    "keeps a header that's a doc comment at the top",
    `/**\n * The header.\n */\n${unsorted}`,
    `/**\n * The header.\n */\n${sorted}`,
  ],
  [
    "keeps a header at the top when the first import is a side-effect import",
    `// The header.\nimport "./setup";\n${unsorted}`,
    `// The header.\nimport "./setup";\n${sorted}`,
  ],
  [
    "keeps a header at the top and moves the directive below it",
    `// The header.\n// @ts-ignore\n${unsorted}`,
    `// The header.\nimport a from "a";\n// @ts-ignore\nimport z from "z";\n`,
  ],
  [
    "keeps a comment about the file at the top even below a directive",
    `// @ts-ignore\n// @ts-nocheck\n${unsorted}`,
    `// @ts-ignore\n// @ts-nocheck\n${sorted}`,
  ],
  [
    "moves a comment below a directive with the first import",
    `// @ts-ignore\n// the types are in @bun/types\n${unsorted}`,
    `import a from "a";\n// @ts-ignore\n// the types are in @bun/types\nimport z from "z";\n`,
  ],
  [
    "keeps a header at the top below a directive with a comment for the next line on its line",
    `"use client"; // @ts-ignore\n// The header.\n${unsorted}`,
    `"use client"; // @ts-ignore\n// The header.\n${sorted}`,
  ],
  [
    "keeps a comment about the file at the top if it's on the first import's line",
    `"use client"; /* eslint-disable */ import z from "z";\nimport a from "a";\n`,
    `"use client";\n/* eslint-disable */ import a from "a";\nimport z from "z";\n`,
  ],
  [
    "moves a comment on the first import's line with it",
    `/* about z */ import z from "z";\nimport a from "a";\n`,
    `import a from "a";\n/* about z */ import z from "z";\n`,
  ],
  [
    "moves a comment above the first import with it if code comes first",
    `const x = 1;\n// about z\n${unsorted}`,
    `const x = 1;\nimport a from "a";\n// about z\nimport z from "z";\n`,
  ],
  [
    "doesn't take a license on a line of code for the start of a license above the first import",
    `const x = 1; // Copyright (c) Someone.\n// about z\n${unsorted}`,
    `const x = 1; // Copyright (c) Someone.\nimport a from "a";\n// about z\nimport z from "z";\n`,
  ],
  [
    "merges the first import into a later one below a comment about the file, if code comes first",
    `const x = 1;\n// @ts-nocheck\nimport { b1 } from "./b";\n// about b2\nimport { b2 } from "./b";\nimport { a } from "./a";\n`,
    `const x = 1;\n// @ts-nocheck\nimport { a } from "./a";\n// about b2\nimport { b1, b2 } from "./b";\n`,
  ],
  [
    "leaves a header above a first import that's ignored",
    `// The header.\n// prettier-ignore\nimport z   from "z";\nimport a from "a";\n`,
    `// The header.\n// prettier-ignore\nimport z   from "z";\nimport a from "a";\n`,
  ],
  [
    "merges the first import into a later one and keeps the header at the top",
    `// The header.\nimport { b1 } from "./b";\n// about b2\nimport { b2 } from "./b";\nimport { a } from "./a";\n`,
    `// The header.\nimport { a } from "./a";\n// about b2\nimport { b1, b2 } from "./b";\n`,
  ],
  [
    "merges the first import into a later one below a comment about the file",
    `// @ts-nocheck\nimport { b1 } from "./b";\n// about b2\nimport { b2 } from "./b";\nimport { a } from "./a";\n`,
    `// @ts-nocheck\nimport { a } from "./a";\n// about b2\nimport { b1, b2 } from "./b";\n`,
  ],
  [
    "merges the first import into a later one in a file with CRLF line endings",
    `// The header.\r\nimport { b1 } from "./b";\r\n// about b2\r\nimport { b2 } from "./b";\r\nimport { a } from "./a";\r\n`,
    `// The header.\nimport { a } from "./a";\n// about b2\nimport { b1, b2 } from "./b";\n`,
  ],
  [
    "keeps a comment about the file at the top when the first import is merged into the import below it",
    `import { b1 } from "./b";\n/* eslint-disable */\nimport { b2 } from "./b";\nimport { a } from "./a";\n`,
    `/* eslint-disable */\nimport { a } from "./a";\nimport { b1, b2 } from "./b";\n`,
  ],
  [
    "keeps a comment about the file below the header at the top when the first import is merged into the import below it",
    `// The header.\nimport { b1 } from "./b";\n// about b2\n// oxlint-disable\nimport { b2 } from "./b";\nimport { a } from "./a";\n`,
    `// The header.\n// about b2\n// oxlint-disable\nimport { a } from "./a";\nimport { b1, b2 } from "./b";\n`,
  ],
  [
    "doesn't take a later import's comment for a line of the license when the first import is merged into it",
    `// Copyright 2024 Someone\nimport { b1 } from "./b";\n// about b2\nimport { b2 } from "./b";\nimport { a } from "./a";\n`,
    `// Copyright 2024 Someone\nimport { a } from "./a";\n// about b2\nimport { b1, b2 } from "./b";\n`,
  ],
  [
    "keeps a comment about the file below a license at the top when the first import is merged into the import below it",
    `// Copyright 2024 Someone\nimport { b1 } from "./b";\n// about b2\n// oxlint-disable\nimport { b2 } from "./b";\nimport { a } from "./a";\n`,
    `// Copyright 2024 Someone\n// about b2\n// oxlint-disable\nimport { a } from "./a";\nimport { b1, b2 } from "./b";\n`,
  ],
  [
    "doesn't take a later import's comment for the header when the first import is merged into it",
    `import { b1 } from "./b";\n// about b2\nimport { b2 } from "./b";\nimport { a } from "./a";\n`,
    `import { a } from "./a";\n// about b2\nimport { b1, b2 } from "./b";\n`,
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
    "doesn't merge two imports that both have a comment above them when they become the first imports",
    `import { z } from "z";
// about b
import { b } from "x";
// about a
import { a } from "x";
`,
    `// about b
import { b } from "x";
// about a
import { a } from "x";
import { z } from "z";
`,
  ],
  [
    "doesn't merge two imports that both have a comment above them when they move up below a header",
    `// The header.
import z from "z";
// about a
import { a } from "x";
// about b
import { b } from "x";
`,
    `// The header.
// about a
import { a } from "x";
// about b
import { b } from "x";
import z from "z";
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

describe.each([
  ["sortImports", bunfig, cases],
  ["sortImports in .oxfmtrc.json", oxfmtrc, oxfmtCases],
] as const)("%s", (_, config, cases) => {
  // All cases share one run.
  const name = (index: number) => `${index}.ts`;
  const done = format({ ...config, ...Object.fromEntries(cases.map((it, index) => [name(index), it[1]])) });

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
    const files = { ...oxfmtrc, "a.ts": input };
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

  test("a header stays above the imports, however bunfig.toml or the flag turns sorting on", async () => {
    const header = "// Helpers for reading the input stream.\n// Keeps the decoder state between calls.\n";
    const files = { "a.ts": header + unsorted };
    const [key, table, flag, both, oxfmt] = await Promise.all([
      format({ ...bunfig, ...files }),
      format({ "bunfig.toml": "[fmt.sortImports]\nnewlinesBetween = false\n", ...files }),
      format(files, ["--sort-imports"]),
      format({ ...oxfmtrc, ...files }, ["--sort-imports"]),
      format({ ...oxfmtrc, ...files }),
    ]);
    for (const result of [key, table, flag, both]) {
      expect(result.files["a.ts"]).toBe(header + sorted);
      expect(result.second.files).toEqual(result.files);
    }
    // oxfmt moves it, and so does its config.
    expect(oxfmt.files["a.ts"]).toBe(`import a from "a";\n${header}import z from "z";\n`);
    expect(oxfmt.second.files).toEqual(oxfmt.files);
  });

  test("the header stays the first import's comment if no import can move above that import", async () => {
    // The second import has a comment of its own, so the first one is merged into it only if it has none.
    const code = (between: string) =>
      `// The header.\nimport { b1 } from "./b";\n${between}// about b2\nimport { b2 } from "./b";\nimport { a } from "./a";\n`;
    const [moves, stays] = await Promise.all([
      format({ "bunfig.toml": "[fmt.sortImports]\nnewlinesBetween = false\n", "a.ts": code("") }),
      format({
        "bunfig.toml": "[fmt.sortImports]\nnewlinesBetween = false\npartitionByNewline = true\n",
        "a.ts": code("\n"),
      }),
    ]);
    expect(moves.files["a.ts"]).toBe(
      `// The header.\nimport { a } from "./a";\n// about b2\nimport { b1, b2 } from "./b";\n`,
    );
    expect(stays.files["a.ts"]).toBe(
      `// The header.\nimport { b1 } from "./b";\n\nimport { a } from "./a";\n// about b2\nimport { b2 } from "./b";\n`,
    );
    for (const result of [moves, stays]) {
      expect(result).toMatchObject({ stderr: "", exitCode: 0 });
      expect(result.second.files).toEqual(result.files);
    }
  });

  test("a range of a file has no header", async () => {
    // The first import is merged into the second, so the header's end goes from one pass of the sorter to the other.
    // It's not the end of a header in the range, which is formatted as a text of its own.
    const header = "// The header of this file. It is longer than the code before the imports in the range.\n";
    const above = `${header}import { q1 } from "q";\n// about q2\nimport { q2 } from "q";\nimport { p } from "p";\n\n`;
    const range = `const y = "12345";\nconst x = 1;\n\n// @ts-ignore\n${unsorted}`;
    using dir = tempDir("bun-format-sort-imports-range", { "a.ts": above + range });
    const start = String(above.length);
    const { stderr, exitCode } = await run(String(dir), ["--sort-imports", "--range-start", start, "a.ts"]);
    expect(stderr).toBe("");
    expect(readFileSync(join(String(dir), "a.ts"), "utf8")).toBe(
      `${header}// about q2\nimport { q1, q2, } from "q";\nimport { p } from "p";\n\n` +
        `const y = "12345";\nconst x = 1;\n\nimport a from "a";\n// @ts-ignore\nimport z from "z";\n`,
    );
    expect(exitCode).toBe(0);
  });

  test("a range from the top of a file has the file's header", async () => {
    // The first import is merged into the second, whose comment is not the header's.
    const imports = `import { b1 } from "./b";\n// about b2\nimport { b2 } from "./b";\nimport { a } from "./a";\n`;
    const above = `"use client";\n// The header.\n${imports}`;
    const below = `\nconst first = 1;\nconst second = 2;\nconst third = 3;\nconst fourth = 4;\n`;
    using dir = tempDir("bun-format-sort-imports-range", { "a.ts": above + below });
    const end = String(above.length);
    const { stderr, exitCode } = await run(String(dir), ["--sort-imports", "--range-end", end, "a.ts"]);
    expect(stderr).toBe("");
    expect(readFileSync(join(String(dir), "a.ts"), "utf8")).toStartWith(
      `"use client";\n// The header.\nimport { a } from "./a";\n// about b2\nimport { b1, b2 } from "./b";\n\nconst first = 1;\n`,
    );
    expect(exitCode).toBe(0);
  });

  test("a header stays at the top of a Vue script and of a code block in Markdown", async () => {
    const code = `// The header.\nimport { b1 } from "./b";\n// about b2\nimport { b2 } from "./b";\nimport { a } from "./a";\n`;
    const tidy = `// The header.\nimport { a } from "./a";\n// about b2\nimport { b1, b2 } from "./b";\n`;
    const vue = (code: string) => `<script setup lang="ts">\n${code}</script>\n`;
    const markdown = (code: string) => "# Title\n\n```ts\n" + code + "```\n";
    const result = await format({ ...bunfig, "a.vue": vue(code), "a.md": markdown(code) });
    expect(result.stderr).toBe("");
    expect(result.files).toMatchObject({ "a.vue": vue(tidy), "a.md": markdown(tidy) });
    expect(result.second.files).toEqual(result.files);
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

  test("a Flow file is still a Flow file after its imports are sorted", async () => {
    const code = (imports: string) =>
      `// @flow\n${imports}export function f(x: ?number): %checks {\n  return !!x;\n}\n`;
    const result = await format({ ...bunfig, "a.js": code(unsorted) });
    expect(result).toMatchObject({ stderr: "", exitCode: 0, files: { "a.js": code(sorted) } });
    expect(result.second).toMatchObject({ stderr: "", exitCode: 0, files: { "a.js": code(sorted) } });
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

  test("skips a file with a syntax error", async () => {
    const code = `import { b, a } from "x";\nimport { from "x";\n`;
    const result = await format({ ...bunfig, "a.ts": code });
    expect(result.files["a.ts"]).toBe(code);
    expect(result.exitCode).toBe(2);
  });
});
