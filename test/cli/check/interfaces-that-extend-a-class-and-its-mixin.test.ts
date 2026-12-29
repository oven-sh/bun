import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(text: string) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  const files = { "a.ts": text, "tsconfig.json": JSON.stringify({ compilerOptions }) };
  using dir = tempDir("check-interfaces-of-mixins", files);
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const mixin = (member: string, body = "") =>
  `class B { ${member} }
type Constructor = new (...a: any[]) => B;
function mix<X extends Constructor>(Base: X) { class M extends Base { ${body} } return M; }
class D extends mix(B) {}
`;

test.each([
  ["a protected property", mixin("protected x = 1;") + "export interface H extends B, D {}\n"],
  ["a private property", mixin("private x = 1;") + "export interface H extends D, B {}\n"],
  ["a private method", mixin("private x() { return this; }") + "export interface H extends B, D {}\n"],
  ["a private accessor", mixin("private get x() { return 1; }") + "export interface H extends B, D {}\n"],
  [
    "a mixin of a mixin",
    mixin("protected x = 1;") +
      "class E extends mix(D) {}\nclass F extends mix(mix(B)) {}\nexport interface H extends B, D, E, F {}\nexport interface J extends F, E {}\n",
  ],
  [
    "a mixin of a mixin of a generic class",
    "class B<T> { private x: T = null!; }\ntype Constructor = new (...a: any[]) => B<any>;\nfunction mix<X extends Constructor>(Base: X) { class M extends Base {} return M; }\nclass D extends mix(B<any>) {}\nclass E extends mix(D) {}\nexport interface H extends D, E {}\n",
  ],
  [
    "two classes of a mixin with its own protected property",
    mixin("protected x = 1;", "protected x = 2;") + "class E extends mix(B) {}\nexport interface H extends D, E {}\n",
  ],
  [
    "an intersection of two classes of a mixin with its own protected property",
    mixin("protected x = 1;", "protected x = 2;") +
      "class E extends mix(D) {}\nclass F extends mix(D) {}\ntype I = F & E;\nexport interface H extends I, E {}\n",
  ],
  [
    "an intersection of a class and its mixin with a readonly property",
    mixin("protected readonly x = 1;") +
      "class E extends mix(D) {}\ntype I = D & E;\nexport interface H extends B, I {}\n",
  ],
  [
    "an intersection",
    "class B { protected x = 1; }\nclass E extends B {}\ntype I = B & E;\nexport interface H extends I, B, E {}\n",
  ],
])("an interface may extend a class and its mixin: %s", async (_, text) => {
  expect(await check(text)).toEqual({ errors: [], exitCode: 0 });
});

test("a mixin's own protected member is another member", async () => {
  const text = mixin("protected x = 1;", "protected x = 2;") + "export interface H extends B, D {}\n";
  expect(await check(text)).toEqual({ errors: ["a.ts:5:18 TS2320"], exitCode: 1 });
});

test("another class's protected member is another member", async () => {
  const text = mixin("protected x = 1;") + "class C { protected x = 1; }\nexport interface H extends C, D {}\n";
  expect(await check(text)).toEqual({ errors: ["a.ts:6:18 TS2320"], exitCode: 1 });
});
