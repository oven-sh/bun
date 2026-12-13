import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, options: Record<string, unknown> = {}) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [], ...options };
  using dir = tempDir("check-named-in-body", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

function expected(errors: string[]) {
  return { errors: [...errors].sort(), exitCode: errors.length ? 1 : 0 };
}

const union = "type U = { kind: boolean; v: 1 } | { kind: []; w: 2 };\n";

describe("a missing property of the function before its first `return`", () => {
  test.each([
    ["export function f(u: U) { if (u.kind === f.a) { return u.kind; } return 1; }\n", ["a.ts:2:44 TS2339"]],
    ["export function f(u: U) { while (u.kind === f.a) { return u.kind; } return 0; }\n", ["a.ts:2:47 TS2339"]],
    ["export function f(u: U) { switch (u.kind) { case f.a: return u; default: return 1; } }\n", ["a.ts:2:52 TS2339"]],
    [
      "export class K { f(u: U) { if (u.kind === k.f.a) { return u.kind; } return 1; } }\ndeclare const k: K;\n",
      ["a.ts:2:47 TS2339"],
    ],
    [
      "export class K { static f(u: U) { if (u.kind === K.f.a) { return u.kind; } return 1; } }\n",
      ["a.ts:2:54 TS2339"],
    ],
    [
      "export function f(u: U) { try { if (u.kind === f.a) throw 1; } finally { } return u.kind; }\n",
      ["a.ts:2:50 TS2339"],
    ],
  ])("%j", async (text, errors) => {
    expect(await check({ "a.ts": union + text })).toEqual(expected(errors));
  });
});

// The errors are those of TypeScript 7.1, which reports TS2339 when the file has been checked. 7.0.2 reports it where
// the property is read, here while the return type is inferred, so it also has TS7023 for the function.
describe("after a `return`, or in a function whose return type is resolved first", () => {
  test.each([
    [
      "export function f(u: U) { if (!u) return 0; if (u.kind === f.a) { return u.kind; } return 2; }\n",
      ["a.ts:2:62 TS2339"],
    ],
    ["export function f(u: U) { return u.kind === f.a ? u.kind : 3; }\n", ["a.ts:2:47 TS2339"]],
    ["export const f = (u: U) => { if (u.kind === f.a) { return u.kind; } return 1; };\n", ["a.ts:2:47 TS2339"]],
    ["export const f = function g(u: U) { if (u.kind === g.a) { return u.kind; } return 1; };\n", ["a.ts:2:54 TS2339"]],
    ["export const o = { f(u: U) { if (u.kind === o.f.a) { return u.kind; } return 1; } };\n", ["a.ts:2:49 TS2339"]],
    ["export const f = (u: U) => { if (u.kind) { return f.a; } return 1; };\n", ["a.ts:2:53 TS2339"]],
  ])("%j", async (text, errors) => {
    expect(await check({ "a.ts": union + text })).toEqual(expected(errors));
  });
});
