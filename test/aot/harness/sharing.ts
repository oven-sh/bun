// The sharing analysis (aot/facts/AOTSharing*.cpp in JavaScriptCore), through `--explain=sharing`. A line that ends in `// shared`
// has an access that can race, and the report must name it: the code for one thread would corrupt the heap there.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { join } from "path";
import { describe } from "../supported";
import { slot, spawned } from "./commands";
import pins from "./shared-needlessly.json";

export type Program = string | Record<string, string>;

// Otherwise a program that calls process.emit() or evaluates text is not analyzed, because it could load one.
const noAddon = "--aot-testing=AssumeNoAddon";

// By default untracked code may have added to any built-in or prototype. What that shares can hide a mistake in another rule,
// and keeps a program from running the code for one thread.
export const nothingAdded = "--aot-testing=AssumeNothingAdded";

const checksAtRunTime = "--aot-testing=CheckSharingAtRunTime";

async function compileAndRun(program: Program, flags: string[]) {
  const files = typeof program === "string" ? { "main.mjs": program } : program;
  using dir = tempDir("what-threads-share", files);
  const spawn = (...cmd: string[]) => slot(() => spawned(cmd, String(dir), bunEnv));
  const entry = "main.mjs" in files ? "main.mjs" : "main.cjs";
  const build = await spawn(bunExe(), "compile", entry, noAddon, ...flags, "--explain=sharing", "--outfile=main.exe");
  expect(build).toMatchObject({ exitCode: 0 });
  const report = build.stdout + build.stderr;
  const places = new Set([...report.matchAll(/^aot: sharing: [^,\n]* at ([\w.]+:\d+):/gm)].map(match => match[1]));
  const lines = Object.entries(files).flatMap(([name, text]) =>
    text.split("\n").map((line, index) => ({ text: line.trim(), isNamed: places.has(`${name}:${index + 1}`) })),
  );
  const run = await spawn(join(String(dir), "main.exe"));
  expect(run.stderr.match(/sharing check failed.*/g)).toBeNull();
  return {
    missed: lines.filter(line => !line.isNamed && line.text.endsWith("// shared")).map(line => line.text),
    needless: lines.filter(line => line.isNamed && !/\/\/ (shared|either)$/.test(line.text)).map(line => line.text),
    untracked: report.match(/^aot: sharing: .*(untracked code|not analyzed).*/gm) ?? [],
    run: { stdout: run.stdout, stderr: run.stderr, exitCode: run.exitCode },
  };
}

// With these flags alone. A program in which untracked code does add something needs this.
export async function analyzeAsIs(program: Program, ...flags: string[]) {
  const result = await compileAndRun(program, flags);
  expect((await compileAndRun(program, [...flags, checksAtRunTime])).run).toMatchObject({
    exitCode: result.run.exitCode,
  });
  return result;
}

export async function analyze(program: Program, ...flags: string[]) {
  const result = await analyzeAsIs(program, ...flags);
  // The analysis is the same in every build, so the slow ones leave this to the others.
  if (!flags.includes(nothingAdded) && !isASAN && !isDebug) {
    const { missed, run } = await compileAndRun(program, [...flags, checksAtRunTime, nothingAdded]);
    expect({ missed, run }, nothingAdded).toMatchObject({
      missed: result.missed,
      run: { stdout: result.run.stdout, exitCode: result.run.exitCode },
    });
  }
  return result;
}

export const passed = { stdout: "true\n", stderr: "", exitCode: 0 };
export const isExact = { missed: [], needless: [], untracked: [], run: passed };

// What a program shares only because untracked code may have added to a built-in or a prototype. Nothing, unless it is listed.
export const needlessly = (name: string) => (pins as Record<string, object>)[name] ?? { needless: [], untracked: [] };

export async function expectAsListed(name: string, program: Program, exact: object = isExact) {
  if (!(name in pins)) return expect(await analyze(program)).toMatchObject(exact);
  expect(await analyzeAsIs(program)).toMatchObject({ ...exact, ...needlessly(name) });
  expect(await analyzeAsIs(program, nothingAdded)).toMatchObject(exact);
}

export const apart = "--aot-testing=TellLibraryApart";
export function inBothModes(title: string, body: (flags: string[]) => void) {
  describe.concurrent(title, () => body([]));
  describe.concurrent(`${title}, with TellLibraryApart`, () => body([apart]));
}

export type HeadsAndBodies = Record<string, [head: string, body: string]>;

// The main thread keeps changing what it has handed to the library.
export const besideMain = (head: string, body: string) => `
    import { EventEmitter } from "node:events";
    ${head}
    const emitter = new EventEmitter();
    const config = { list: [] };
    emitter.on("change", it => it.list.push(1));
    const threads = [0, 1].map(() => new Thread(async () => {
      const own = [];
      ${body}
    }).asyncJoin());
    emitter.emit("change", config);
    config.list.push(2);
    console.log((await Promise.all(threads)).every(result => result === true) && config.list.length === 2);`;

export const withLog = ([head, body]: [string, string]) =>
  besideMain(
    `const log = [];
      const note = () => void log.push(1); // ${/[^"]note\b/.test(" " + head + body) ? "shared" : "either"}
      ${head}`,
    `${body}
      return log.length > 0; // shared`,
  );

export const lose = `const lose = detail => new CustomEvent("", { detail }).detail;`;
