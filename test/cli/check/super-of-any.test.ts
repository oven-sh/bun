import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(text: string) {
  using dir = tempDir("check-super-of-any", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "a.ts": text,
  });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  return Array.from(stdout.matchAll(/a\.ts\((\d+,\d+)\): error (TS\d+)/g), m => `${m[1]} ${m[2]}`);
}

test.each(["{ read() { this.push(); } }", "{ read: function () { this.push(); } }"])(
  "`super(%s)` of a base class of type any",
  async arg => {
    const text = `declare const Base: any;\nclass C extends Base {\n  constructor() { super(${arg}); }\n}\n`;
    expect(await check(text)).toEqual([]);
  },
);

test("`this` in an argument of `super` of another base class", async () => {
  const text = `class C extends Array {\n  constructor() { super({ read() { this.push(); } }); }\n}\n`;
  expect(await check(text)).toEqual(["2,25 TS2345", "2,41 TS2339"]);
});
