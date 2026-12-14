import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

// Two calls of import() whose loads overlap: the second comes to modules that the first one is still loading, so the loader goes through it module by
// module. That makes no record, registry entry or promise for a module until something else asks for it.
// What runs when must not depend on it. BUN_JSC_moduleLoadingRandomSeed makes them at random steps.
const suffix = isWindows ? ".exe" : "";

async function build(files: Record<string, string>) {
  const dir = tempDir("loads-that-overlap", { "package.json": `{ "type": "module" }`, ...files });
  const { stderr, exitCode } = await run(
    [bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile", "main"],
    String(dir),
  );
  expect({ stderr: exitCode ? stderr : "", exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return dir;
}

async function outputs(dir: string) {
  const seeds = [undefined, "1", "7", "40", "99"];
  return await Promise.all(
    seeds.map(async seed => {
      const env = seed ? { ...bunEnv, BUN_JSC_moduleLoadingRandomSeed: seed } : bunEnv;
      const { stdout, stderr, exitCode } = await run([join(dir, "main" + suffix)], dir, env);
      return { seed, stdout, stderr: exitCode ? stderr : "", exitCode };
    }),
  );
}

const jobs = `let job = 0;
const next = () => { if (++job < 400) Promise.resolve().then(next); };
next();
globalThis.say = (...words) => console.log(job, ...words);
globalThis.later = async (jobs, name, load) => {
  for (let i = 0; i < jobs; ++i) await null;
  await load().then(module => say(name, "loaded", module.value), error => say(name, "failed", error.message));
};
`;

const moduleText = (name: string, imports: string[], rest = "") =>
  imports.map(file => `import "./${file}";\n`).join("") + `say("${name}");\nexport const value = "${name}";\n${rest}`;

test.concurrent(
  "a CommonJS file imports, requires and throws while the loader goes through the load that comes to it",
  async () => {
    const imports: Record<string, string[]> = {
      w0: ["w1", "w2"],
      w1: ["w3"],
      w2: ["w4", "w5"],
      w3: ["w6", "s1"],
      w4: ["w7", "c.cjs"],
      w5: ["w7", "w8"],
      w6: ["w9"],
      w7: ["w9", "s3"],
      w8: [],
      w9: [],
      s0: ["s1"],
      s1: ["s2"],
      s2: ["s3"],
      s3: ["s4"],
      s4: [],
    };
    const files: Record<string, string> = {
      "c.cjs": `say("c");
import("./w9.mjs").then(module => say("c imported", module.value));
try { say("c required", require("./w5.mjs").value); } catch (error) { say("c failed to require", error.message); }
throw new Error("c throws");
`,
      "main.mjs": `${jobs}
later(0, "s0", () => import("./s0.mjs"));
later(0, "w0", () => import("./w0.mjs"));
later(1, "w7", () => import("./w7.mjs"));
later(11, "w9", () => import("./w9.mjs"));
later(11, "s2", () => import("./s2.mjs"));
`,
    };
    for (const [name, of] of Object.entries(imports))
      files[name + ".mjs"] = moduleText(
        name,
        of.map(each => (each.includes(".") ? each : each + ".mjs")),
      );
    using dir = await build(files);
    const [first, ...others] = await outputs(String(dir));
    expect({ ...first, stdout: first.stdout.replace(/^\d+ /gm, "").trim().split("\n") }).toEqual({
      seed: undefined,
      stdout: [
        "w9",
        "s4",
        "s3",
        "s2",
        "w9 loaded w9",
        "w6",
        "s1",
        "w3",
        "w1",
        "w7",
        "c",
        "w8",
        "w5",
        "c required w5",
        "s2 loaded s2",
        "s0",
        "w0 failed c throws",
        "w7 loaded w7",
        "c imported w9",
        "s0 loaded s0",
      ],
      stderr: "",
      exitCode: 0,
    });
    for (const other of others) expect(other).toEqual({ ...first, seed: other.seed });
  },
);

// Numbers that are the same in every run.
function numbers(seed: number) {
  return (below: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % below;
  };
}

for (const [size, seed, importsMissingPackage] of [
  [12, 1, false],
  [40, 2, false],
  [40, 3, false],
  [90, 4, false],
  [12, 5, true],
  [40, 6, true],
  [90, 7, true],
] as const) {
  const name = importsMissingPackage ? "modules, some of which import a package that is not installed," : "modules";
  test.concurrent(`${size} ${name} whose loads overlap, the ${seed}. graph`, async () => {
    const below = numbers(seed);
    const files: Record<string, string> = {};
    for (let i = 0; i < size; ++i) {
      const imports = new Set<string>();
      for (let n = below(3) + 1; i && n--;) imports.add(`m${Math.max(0, i - 1 - below(10))}.mjs`);
      if (below(12) == 0) imports.add(`m${below(size)}.mjs`);
      imports.delete(`m${i}.mjs`);
      if (importsMissingPackage && below(16) == 0) imports.add("missing.mjs");
      if (below(16) == 0) {
        imports.add(`c${i}.cjs`);
        files[`c${i}.cjs`] = `say("c${i}");
import("./m${below(size)}.mjs").then(() => say("c${i} imported"), error => say("c${i}", error.message));
try { require("./m${below(size)}.mjs"); say("c${i} required"); } catch (error) { say("c${i}", error.message); }
${below(4) ? "" : `throw new Error("c${i} throws");`}
`;
      }
      files[`m${i}.mjs`] = moduleText(`m${i}`, [...imports], below(20) ? "" : `throw new Error("m${i} throws");\n`);
    }
    if (importsMissingPackage) files["missing.mjs"] = `import "a-package-that-is-not-installed";\nsay("missing");\n`;
    files["main.mjs"] =
      jobs +
      (importsMissingPackage ? `if (globalThis.never) import("./missing.mjs");\n` : "") +
      [below(size >> 1), below(size >> 1), size - 1, size - 2, below(size)]
        .map((root, at) => `later(${[0, 0, 1, 7, 20][at]}, "${at}", () => import("./m${root}.mjs"));\n`)
        .join("");
    using dir = await build(files);
    const [first, ...others] = await outputs(String(dir));
    expect(first).toMatchObject({ stderr: "", exitCode: 0 });
    expect(first.stdout).toMatch(/ (loaded|failed) /);
    for (const other of others) expect(other).toEqual({ ...first, seed: other.seed });
  });
}
