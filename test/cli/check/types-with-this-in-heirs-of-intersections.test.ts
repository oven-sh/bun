import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-types-with-this", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.-]+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const both = `interface A { p: number; d: this["p"]; k: keyof this; c: this extends { p: number } ? 1 : 2; l: this["p"][] }
interface B { p: number; d: this["p"]; k: keyof this; c: this extends { p: number } ? 1 : 2; l: this["p"][] }
export type Both = A & B;
`;

// The types of the properties that A and B share are requested while an heir has only the members that it declares.
describe.each([1, 8])("at %d threads", threads => {
  test("`this` has only the members that the heir of an intersection declares", async () => {
    const files = {
      "both.ts": both,
      "interface.ts": `import type { Both } from "./both";
interface Heir extends Both { y: 1 }
declare const heir: Heir;
export const d: number = heir.d;
export const k: "y" = heir.k;
export const c: 2 = heir.c;
export const l: number[] = heir.l;
`,
      "generic.ts": `import type { Both } from "./both";
interface Heir<T> extends Both { y: T }
declare const heir: Heir<1>;
export const d: number = heir.d;
export const k: "y" = heir.k;
export const c: 2 = heir.c;
export const l: number[] = heir.l;
`,
      "grandchild.ts": `import type { Both } from "./both";
interface Child extends Both { x: 1 }
interface Heir extends Child { y: 1 }
declare const heir: Heir;
export const d: number = heir.d;
export const k: "y" = heir.k;
export const c: 2 = heir.c;
export const l: number[] = heir.l;
`,
      "class.ts": `import type { Both } from "./both";
declare const Base: new () => Both;
class Heir extends Base { declare y: 1 }
declare const heir: Heir;
export const d: number = heir.d;
export const k: "y" = heir.k;
export const c: 2 = heir.c;
export const l: number[] = heir.l;
`,
      "mixin.ts": `const mix = <T extends new (...a: any[]) => {}>(Base: T) =>
  class extends Base { get p() { return 1; } declare d: this["p"]; };
export class Once extends mix(class { b = 1 }) { y = 1 }
export class Twice extends mix(mix(class { b = 1 })) { y = 1 }
`,
    };
    const errors = [
      "class.ts:5:14 TS2322",
      "class.ts:8:14 TS2322",
      "generic.ts:4:14 TS2322",
      "generic.ts:7:14 TS2322",
      "grandchild.ts:5:14 TS2322",
      "grandchild.ts:8:14 TS2322",
      "interface.ts:4:14 TS2322",
      "interface.ts:7:14 TS2322",
      "mixin.ts:4:14 TS2417",
    ];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("`this` has what the heir declares and what it inherits from an earlier base type", async () => {
    const files = {
      "both.ts": both,
      "declared.ts": `import type { Both } from "./both";
interface Heir extends Both { y: 1; p: 1 }
declare const heir: Heir;
export const d: 1 = heir.d;
export const k: "y" | "p" = heir.k;
export const c: 1 = heir.c;
export const l: 1[] = heir.l;
`,
      "earlier.ts": `import type { Both } from "./both";
interface First { p: number }
interface Heir extends First, Both { y: 1 }
declare const heir: Heir;
export const d: number = heir.d;
export const l: number[] = heir.l;
`,
      "not-inherited.ts": `import type { Both } from "./both";
declare const both: Both;
export const d: number = both.d;
export const k: keyof Both = both.k;
export const c: 1 = both.c;
export const l: number[] = both.l;
`,
    };
    expect(await check(files, threads)).toEqual({ errors: [], exitCode: 0 });
  });
});
