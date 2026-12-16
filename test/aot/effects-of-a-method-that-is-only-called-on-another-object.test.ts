import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// Link's effects of m, whose receiver is another object than the literal that it is written in, are taken to leave out what it does on that.
const methods = {
  "(CallDirect) may write outside of objects": ["set v(x) { n += x + 1; }", "this.v = a;", "WhatIsSeen"],
  "(CallDirect) may throw": ["get v() { n += 10; return 1; }", "return this.v;", "ThrowsByRule"],
};
for (const [problem, [member, body, part]] of Object.entries(methods)) {
  test(`what a method does on the only object that it is called on has to be counted: ${problem}`, async () => {
    using dir = tempDir("aot-only-called-on-another-object", {
      "main.mjs": `let n = 0;
const other = { ${member} };
const functions = [{ m(a) { ${body} } }.m];
function run(f, turns) {
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    f.call(other, i);
    sum += n;
  }
  return sum;
}
for (const f of functions) console.log(run(f, 6), n);
`,
    });
    const build = (...flags: string[]) =>
      run(
        [
          bunExe(),
          "build",
          "--compile",
          "--aot",
          "--aot-harden=proof-checks",
          ...flags,
          "main.mjs",
          "--outfile",
          "compiled",
        ],
        String(dir),
        bunEnv,
      );
    expect((await build()).exitCode).toBe(0);
    const refusals: string[] = [];
    for (let id = 0; id < 5; id++) {
      const built = await build(`--aot-testing=UnderstateEffects:Summary/f${id}/${part}`);
      if (built.exitCode) refusals.push(built.stdout + built.stderr);
    }
    const ofMethod = refusals.filter(said => said.includes("function 'm'"));
    expect(ofMethod).toHaveLength(1);
    expect(ofMethod[0]).toContain("EffectsNotCounted");
    expect(ofMethod[0]).toContain(problem);
  });
}
