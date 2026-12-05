// Which file of a program is checked first depends on the timing of the threads. `--aot-testing=CheckOrder=<odd number>` sets the order.
// The type errors must be the same in every order.
import { describe, expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { slot, spawned, unsupported } from "./harness/commands";
import { test } from "./harness/default-timeout";

const env = { ...bunEnv, NO_COLOR: "1" };
const build = (folder: string, ...words: string[]) =>
  spawned(
    [
      bunExe(),
      "build",
      "--compile",
      "--aot",
      ...["NoExecutable", ...words].map(word => `--aot-testing=${word}`),
      "./main.ts",
    ],
    folder,
    env,
  );

const files = {
  "tsconfig.json": JSON.stringify({
    compilerOptions: { strict: true, target: "esnext", module: "esnext", moduleResolution: "bundler", noEmit: true },
  }),
  "main.ts": `import "sizes";
import { left } from "./left";
export const all = [left];
`,
  // The build compiles the TypeScript of a package and doesn't check it. So the first request for the types of measure.ts may come
  // from the code generated for this file.
  "node_modules/sizes/package.json": JSON.stringify({ name: "sizes", version: "1.0.0", main: "index.ts" }),
  "node_modules/sizes/index.ts": `import { countArguments, measure } from "../../measure";
export async function print() {
  console.log((await measure()) + 1, (await countArguments()) + 1);
}
await print();
`,
  "measure.ts": `import { take, within } from "./take";
export async function measure() {
  const taken = await within(() => take({ read: async () => 1 }));
  return taken.size;
}
export async function countArguments() {
  const taken = await within(() => take({ read: async () => "" }, 2));
  return taken.size;
}
`,
  "take.ts": `export async function take(options: { read: () => Promise<string> }): Promise<{ size: number }> {
  return { size: (await options.read()).length };
}
export function within<T>(run: () => Promise<T>): Promise<T> {
  return run();
}
`,
  "left.ts": `import { right } from "./right";
export const left = () => right();
`,
  "right.ts": `import { left } from "./left";
export const right = () => left();
`,
};

// TypeScript keeps one type per loop for the expression `box.w` and for the name `box.w` in `typeof box.w`, from whichever it
// gets to first. The check of a.ts gets to the expression first, and main.ts asks for the type of `q`, which is the name:
// the chain above the loop has to narrow both alike. Outside of a loop, the name keeps `undefined` behind the chain. Where
// a loop is on one way to the name only, the name keeps `undefined` on the other way, and the expression has it on neither.
// The same holds behind a `finally` block, and for a test that a constant keeps, which narrows the expression alone.
const filesWithATypeQueryInALoop = {
  "tsconfig.json": files["tsconfig.json"],
  "main.ts": `import * as a from "./a";
export const inLoop: never = a.inALoop({}, 1);
export const behindChain: never = a.behindAChain({});
export const oneWay: never = a.loopOnOneWay({}, true);
export const otherWay: never = a.loopOnTheOtherWay({}, true);
export const behindFinally: never = a.loopOnTheOtherWayBehindAFinallyBlock({}, true);
export const constantOneWay: never = a.constantAndLoopOnOneWay(null!, true);
export const constantOtherWay: never = a.constantAndLoopOnTheOtherWay(null!, true);
export const afterACall: never = a.callAboveALoop(null!, null!, 0);
`,
  "a.ts": `export type W = { kind: "a"; n: number } | { kind: "b"; s: string };
export type Box = { w?: W };
declare function get(): W | undefined;
declare function more(): boolean;
export function inALoop(box: Box, n: number) {
  if (box.w?.kind !== "a") throw 0;
  while (n--) {
    const e = box.w;
    const q = null! as typeof box.w;
    box.w = get();
    if (box.w?.kind !== "a") return q;
  }
  throw 0;
}
export function behindAChain(box: Box) {
  if (box.w?.kind !== "a") throw 0;
  return null! as typeof box.w;
}
export function loopOnOneWay(box: Box, c: boolean) {
  if (box.w?.kind !== "a") throw 0;
  if (c) {
    while (more()) {}
  }
  const e = box.w;
  return null! as typeof box.w;
}
export function loopOnTheOtherWay(box: Box, c: boolean) {
  if (box.w?.kind !== "a") throw 0;
  if (c) {
  } else {
    while (more()) {}
  }
  const q = null! as typeof box.w;
  return box.w;
}
export function loopOnTheOtherWayBehindAFinallyBlock(box: Box, c: boolean) {
  if (box.w?.kind !== "a") throw 0;
  try {
    more();
  } finally {
    more();
  }
  if (c) {
  } else {
    while (more()) {}
  }
  const q = null! as typeof box.w;
  return box.w;
}
export function constantAndLoopOnOneWay(box: { readonly w: W }, c: boolean) {
  const isA = box.w.kind === "a";
  if (!isA) throw 0;
  if (c) {
    while (more()) {}
  }
  const e = box.w;
  return null! as typeof box.w;
}
export function constantAndLoopOnTheOtherWay(box: { readonly w: W }, c: boolean) {
  const isA = box.w.kind === "a";
  if (!isA) throw 0;
  if (c) {
  } else {
    while (more()) {}
  }
  const q = null! as typeof box.w;
  return box.w;
}
export type S = { kind: "a"; is(x: unknown): x is string } | { kind: "b"; is(x: unknown): x is number };
// The method of the call is that of \`o.w\` behind the assignment, whichever of the name and the expression asks first.
export function callAboveALoop(o: { w: S }, other: { w: S }, y: unknown) {
  if (o.w.kind !== "a") throw 0;
  o = other;
  if (!o.w.is(y)) throw 0;
  const narrowed: never = y;
  while (more()) {
    var v: typeof o.w = null!;
    if (more()) return v;
  }
  throw 0;
}
`,
};

describe.skipIf(!!unsupported)("--aot-testing=CheckOrder", () => {
  const orders = [1, 4294967295, 2654435769, 1234567891];
  const words = [...orders.map(order => [`CheckOrder=${order}`]), ["CheckOrder=4294967295", "DiscardsFirstVisits"]];

  test("the type errors are the same in every order", () =>
    slot(async () => {
      using dir = tempDir("aot-check-order", files);
      const reported: Record<string, string[]> = {};
      for (const each of words) {
        const { stderr } = await build(String(dir), ...each);
        const errors = [...stderr.matchAll(/^error: (TS\d+): .*(?:\n  .*)*\n +at .*?(\w+\.ts):(\d+)/gm)];
        reported[each.join()] = errors.map(([, code, file, line]) => `${file}:${line} ${code}`).sort();
      }
      const expected = ["left.ts:2 TS7023", "measure.ts:3 TS2322", "measure.ts:7 TS2554", "right.ts:2 TS7023"];
      expect(reported).toEqual(Object.fromEntries(words.map(each => [each.join(), expected])));
    }));

  test("a chain or a constant above a loop narrows a type query and the expression the same in every order", () =>
    slot(async () => {
      using dir = tempDir("aot-check-order-type-query", filesWithATypeQueryInALoop);
      const reported: Record<string, string[]> = {};
      for (const each of words) {
        const { stderr } = await build(String(dir), ...each);
        const errors = [
          ...stderr.matchAll(/^error: TS2322: Type '(.*)' is not assignable.*(?:\n  .*)*\n +at .*?(\w+)\.ts:(\d+)/gm),
        ];
        reported[each.join()] = errors.map(([, type, file, line]) => `${file} ${line}: ${type}`).sort();
      }
      // As `tsc --singleThreaded` reports them, but for lines 5 and 6 of main.ts. In those two functions it gets to the
      // name first, and then the expression has the type of the name: it adds `| undefined`.
      const expected = [
        "a 75: string | number",
        'main 2: { kind: "a"; n: number; }',
        'main 3: { kind: "a"; n: number; } | undefined',
        'main 4: { kind: "a"; n: number; } | undefined',
        'main 5: { kind: "a"; n: number; }',
        'main 6: { kind: "a"; n: number; }',
        "main 7: W",
        'main 8: { kind: "a"; n: number; }',
        'main 9: { kind: "a"; is(x: unknown): x is string; }',
      ];
      expect(reported).toEqual(Object.fromEntries(words.map(each => [each.join(), expected])));
    }));

  // The two walks keep the type of that loop under one key, and only the walk for the expression ends at the assignment
  // to `box`. So the type there still depends on which of them gets to the loop first.
  test.failing("a type query behind an assignment to its object, above a loop, has one type in every order", () =>
    slot(async () => {
      using dir = tempDir("aot-check-order-type-query-object", {
        "tsconfig.json": files["tsconfig.json"],
        "main.ts": `import { expressionFirst, nameFirst } from "./a";
export const ofTheName: never = expressionFirst({}, {});
export const ofTheExpression: never = nameFirst({}, {});
`,
        "a.ts": `export type W = { kind: "a"; n: number } | { kind: "b"; s: string };
export type Box = { w?: W };
declare function more(): boolean;
export function expressionFirst(box: Box, other: Box) {
  if (box.w?.kind !== "a") throw 0;
  box = other;
  while (more()) {
    const e = box.w;
    const q = null! as typeof box.w;
    if (more()) return q;
  }
  throw 0;
}
export function nameFirst(box: Box, other: Box) {
  if (box.w?.kind !== "a") throw 0;
  box = other;
  while (more()) {
    const q = null! as typeof box.w;
    const e = box.w;
    if (more()) return e;
  }
  throw 0;
}
`,
      });
      const reported = new Set<string>();
      for (const each of words.slice(0, 2)) {
        const { stderr } = await build(String(dir), ...each);
        const errors = [
          ...stderr.matchAll(/^error: TS2322: Type '(.*)' is not assignable.*(?:\n  .*)*\n +at .*?main\.ts:(\d+)/gm),
        ];
        reported.add(
          errors
            .map(([, type, line]) => `${line}: ${type}`)
            .sort()
            .join("\n"),
        );
      }
      expect(reported.size).toBe(1);
    }),
  );

  for (const order of ["", "0", "2", "first"]) {
    test(`CheckOrder=${order} is refused`, () =>
      slot(async () => {
        using dir = tempDir("aot-check-order", files);
        const { stderr, exitCode } = await build(String(dir), `CheckOrder=${order}`);
        expect(stderr).toContain(`CheckOrder=${order}: takes an odd number`);
        expect(exitCode).toBe(1);
      }));
  }
});
