// Runs alone: beside other files the runner would allow it more time than its step has.
// Two groups of steps of .buildkite/ci.ts run this file (getCrossCompileSteps). In the first, a few platforms build for all that we release.
// In the second, each platform that runs tests holds what the others have built for it against what it builds itself, and runs it.
//
// By hand: put the bun-<platform>.zip of one build into a folder, name it in BUN_TEST_CROSS_COMPILE_FOLDER, set what those steps set, and pass --timeout.
import { expect } from "bun:test";
import { appendFileSync, chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { bunEnv, tempDir, tempDirWithBunTypes } from "harness";
import { dirname, join, resolve } from "path";
import { canTrim } from "../../bundler/compile-trim-features";
import { built, slot, spawned } from "../harness/commands";
import { afterAll } from "../harness/default-timeout";
import { buildFlags } from "../harness/flags";
import "../harness/real-executables";
import { removedAtTheEnd } from "../harness/run";
import { describe, test } from "../supported";
import { findImage, imageHeader } from "./compiled-image";
import { entryPoints, outputOn, project, projectToObfuscate } from "./cross-compile-project";

const listIn = (name: string) => process.env[`BUN_TEST_CROSS_COMPILE_${name}`]?.split(",").filter(Boolean) ?? [];
const [phase] = listIn("PHASE");
const [self = ""] = listIn("SELF");
const sharedFolder = resolve(import.meta.dir, "..", "..", "..", ...listIn("FOLDER"));
const hosts = listIn("HOSTS");
const targets = listIn("TARGETS");

// Below test/aot/parallel. None holds a path of the machine that builds it, or the time of a file.
const plainPrograms = [
  "byte-literals/buffer-from-every-encoding.ts",
  "byte-literals/hex-strings.ts",
  "coroutines/delegated-calls-run-generators.mjs",
  "coroutines/delegates-to-generators-that-may-be-changed.mjs",
  "gc/old-owners-take-new-cells.mjs",
  "gc/arrays-change-their-storage-in-every-way.cjs",
  "gc/a-timeout-stops-loops-and-recursions-of-setters.mjs",
  "regexp/wide-subjects-of-patterns.cjs",
  "regexp/patterns-of-many-groups.cjs",
  "remainders-of-numbers/numbers-of-every-kind.ts",
  "strings/words-found-by-compiled-code.cjs",
  "a-text-that-is-only-compared-with-written-texts-is-told-by-its-atom/a-switch-in-a-loop.ts",
  "webassembly/branch-tables/main.ts",
  "webassembly/exceptions/main.ts",
  "webassembly/gc-objects/main.ts",
  "webassembly/inlined-as-text/main.js",
  "webassembly/javascript-imports/main.ts",
  "webassembly/shared-memory-atomics/main.ts",
  "webassembly/six-arguments-through-a-table/main.ts",
  "webassembly/tail-calls-between-instances/main.ts",
  "webassembly/vectors/main.ts",
  "what-bun-ffi-hands-out/functions-of-the-c-library-are-asked.js",
  "workers/file-two-folders-above-entry/app/src/main.js",
];
const obfuscatedPrograms = [
  "modules/of-few-names-asked-require-resolve/main.cjs",
  "modules/paths-with-spaces-and-letters-outside-ascii/main.js",
  "what-grows-with-its-data/getters-setters-and-private-names.ts",
  "who-has-a-private-name/asked-beside-another-name-in-the-loops-of-two-functions.mjs",
];
const programs = [...plainPrograms, ...obfuscatedPrograms];

const suite = join(import.meta.dir, "cross-compile-suite.mjs");

const env = { ...bunEnv, NO_COLOR: "1" };
const trim = canTrim ? ["--trim"] : [];
const isWindows = (target: string) => target.includes("windows");
const exe = (name: string, target: string) => name + (isWindows(target) ? ".exe" : "");
// C++ for Windows evaluates the arguments of a call from the right, so the compiler emits some instructions in another order there.
const hostsThatBuildLikeThisOne = hosts.filter(host => isWindows(host) === isWindows(self));
const nameOf = (what: string, host: string, target: string) => `cross-compiled-${what}-by-${host}-for-${target}.gz`;

/** The package gets another name if the answer isn't the path as it is written, with the separators of the target. */
function resolveFileLeftOnDisk(project: string) {
  const path = join(project, "shared", "left-on-disk.txt");
  writeFileSync(path, "");
  const written = JSON.stringify(path.replace(/^[a-z]:/i, "").replaceAll("\\", "/"));
  appendFileSync(
    join(project, "app", "node_modules", "tool", "lib", "plugin.cjs"),
    `const answer = require.resolve(${written});
if (answer !== ${written}.replaceAll("/", require("node:path").sep)) exports.name = answer;
`,
  );
}

describe(`on ${self}`, () => {
  if (!phase) return void test.skip("the steps cross-compile-build and cross-compile-check run this file", () => {});

  const directory = tempDir("cross-compile-between-machines", {});
  const folder = String(directory);
  afterAll(() => directory[Symbol.dispose]());

  const send = (what: string, target: string, bytes: Uint8Array) =>
    writeFileSync(join(sharedFolder, nameOf(what, self, target)), bytes);
  const receive = (what: string, host: string, target: string) =>
    readFileSync(join(sharedFolder, nameOf(what, host, target)));

  const buns = new Map<string, Promise<string>>();
  const bunOf = (target: string) =>
    buns.getOrInsertComputed(target, async () => {
      await new Bun.Archive(readFileSync(join(sharedFolder, `${target}.zip`))).extract(folder);
      const path = join(folder, target, exe("bun", target));
      chmodSync(path, 0o755);
      return path;
    });

  async function compile(target: string, cwd: string, name: string, ...args: string[]) {
    const outfile = join(folder, "built", name, exe("program", target));
    mkdirSync(dirname(outfile), { recursive: true });
    const flags = [`--target=${target}`, `--compile-executable-path=${await bunOf(target)}`, `--outfile=${outfile}`];
    const build = await spawned([await bunOf(self), "compile", ...args, ...flags], cwd, env);
    built(build);
    // A Worker that seems to start from a file that isn't compiled.
    if (name === "project") expect(build.stderr).not.toContain("TS100081");
    const file = readFileSync(outfile);
    rmSync(outfile);
    return file;
  }

  /** With the Bun that the build is given, and with the one that it finds: a build looks in its folder in front of the cache. */
  async function compileProgramFile(target: string, cwd: string) {
    const given = await compile(target, cwd, "program-file", "--no-compile-runtime", ...entryPoints);
    const installed = join(cwd, `${target}-v${Bun.version.replace(/-.*/, "")}`);
    await using _ = removedAtTheEnd(installed);
    copyFileSync(await bunOf(target), installed);
    const outfile = join(folder, exe("program", target));
    const flags = [`--target=${target}`, "--no-compile-runtime", `--outfile=${outfile}`];
    built(await spawned([await bunOf(self), "compile", ...entryPoints, ...flags], cwd, env));
    const found = readFileSync(outfile);
    expect(Bun.hash(given)).toBe(Bun.hash(found));
    return found;
  }

  /** cross-compile.test.ts has the other direction. */
  async function findLoadedByText(target: string) {
    const names = ["inside", "outside"];
    using dir = tempDirWithBunTypes("cross-compile-external", {
      ...Object.fromEntries(names.map(name => [`${name}.cjs`, `console.log("text of ${name}.");`])),
      "main.cjs": `const { Worker } = require("node:worker_threads");
new Worker('require("' + __dirname + '/inside.cjs"); require("' + __dirname + '/outside.cjs");', { eval: true });
`,
    });
    const file = await compile(target, String(dir), "external", "main.cjs", "--external=./outside.cjs");
    return names.filter(name => file.includes(`text of ${name}.`));
  }

  /** The hash of each executable, and its image, which tells what differs. */
  async function compilePrograms(target: string) {
    const files: Record<string, Uint8Array | string> = {};
    const compileOne = async (program: string, index: number) => {
      const path = join(import.meta.dir, "..", "parallel", program);
      const obfuscate = obfuscatedPrograms.includes(program) ? [buildFlags.obfuscate] : [];
      const file = await compile(target, dirname(path), String(index), path, ...obfuscate, ...(index % 2 ? trim : []));
      const at = findImage(file);
      const size = Number(file.readBigUInt64LE(at + imageHeader.size));
      files[`${program}.sha256`] = Bun.SHA256.hash(file, "hex");
      files[`${program}.image`] = Uint8Array.from(file.subarray(at, at + size));
    };
    await Promise.all(programs.map((program, index) => slot(() => compileOne(program, index))));
    return files;
  }
  const sendPrograms = async (target: string, files: Awaited<ReturnType<typeof compilePrograms>>) =>
    send("programs", target, await new Bun.Archive(files, { compress: "gzip" }).bytes());

  test.skipIf(phase !== "build").each(targets.filter(target => target !== self))("build for %s", async target => {
    await sendPrograms(target, await compilePrograms(target));
    using dir = tempDirWithBunTypes("cross-compile-project", project);
    using toObfuscate = tempDirWithBunTypes("cross-compile-obfuscated", projectToObfuscate);
    resolveFileLeftOnDisk(String(toObfuscate));
    const sendExecutable = async (what: string, cwd: string, ...args: string[]) =>
      send(what, target, Bun.gzipSync(await compile(target, cwd, what, ...args, ...trim), { level: 1 }));
    await sendExecutable("project", join(String(dir), "app"), ...entryPoints);
    send("program-file", target, Bun.gzipSync(await compileProgramFile(target, join(String(dir), "app"))));
    await sendExecutable("obfuscated", join(String(toObfuscate), "app"), ...entryPoints, buildFlags.obfuscate);
    await sendExecutable("suite", dirname(suite), suite);
    if (isWindows(self) && !isWindows(target)) expect(await findLoadedByText(target)).toEqual(["inside"]);
    rmSync(join(folder, target), { recursive: true });
  });

  async function runBuiltBy(host: string, what: string) {
    const path = join(folder, exe(`${what}-by-${host}`, self));
    await using _ = removedAtTheEnd(path);
    writeFileSync(path, Bun.gunzipSync(receive(what, host, self)), { mode: 0o755 });
    const command = what === "program-file" ? [await bunOf(self), "--aot-program-file", path] : [path];
    const { stdout, stderr, exitCode } = await spawned(command, folder, {
      ...env,
      BUN_JSC_crashIfInterpreterIsUsed: "1",
    });
    return { stdout, stderr, exitCode };
  }

  test
    .skipIf(phase !== "check")
    .each(hosts.flatMap(host => ["project", "obfuscated", "program-file"].map(what => [host, what])))(
    "what %s builds runs: %s",
    async (host, what) => {
      const stdout = outputOn(process.platform, process.arch);
      expect(await runBuiltBy(host, what)).toEqual({ stdout, stderr: "", exitCode: 0 });
    },
  );

  test.skipIf(phase !== "check").each(hosts)("the suite that %s builds prints what plain Bun prints", async host => {
    const { stdout } = await spawned([await bunOf(self), suite], folder, env);
    expect(await runBuiltBy(host, "suite")).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test.skipIf(phase !== "check" || !hostsThatBuildLikeThisOne.length).each(targets)(
    "the others build the same bytes for %s",
    async target => {
      const here = await compilePrograms(target);
      const differences: string[] = [];
      for (const host of hostsThatBuildLikeThisOne) {
        const there = await new Bun.Archive(receive("programs", host, target)).files();
        for (const program of programs) {
          if ((await there.get(`${program}.sha256`)!.text()) === here[`${program}.sha256`]) continue;
          const ours = here[`${program}.image`] as Uint8Array;
          const theirs = await there.get(`${program}.image`)!.bytes();
          const offsets = ours.keys().filter(at => ours[at] !== theirs[at]);
          differences.push(
            `${host}: ${program}: images of ${theirs.length} and ${ours.length} bytes differ at [${offsets.take(8).toArray()}]`,
          );
        }
      }
      if (differences.length) await sendPrograms(target, here);
      expect(differences).toEqual([]);
    },
  );
});
