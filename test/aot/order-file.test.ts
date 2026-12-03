import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, tempDir } from "harness";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canTrim, model } from "../bundler/compile-trim-features";
import { isHardened } from "./hardened";
import { afterAll } from "./harness/default-timeout";
import "./harness/real-executables";
import { run as runCommand } from "./harness/run";
import { test } from "./supported";
import { readRemovedFeatures, sayFeaturesAreRemoved } from "./trimmed-against-whole/removed-features";

const program = `import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { helper, unused } from "./helper";
const start = new Int32Array(isMainThread ? new SharedArrayBuffer(8) : workerData);
class Shape { constructor(public a: number) {} area() { return this.a * 2; } get twice() { return this.area() * 2; } }
class Round extends Shape { area() { return super.area() + helper(this.a); } }
function* steps(n: number) { for (let i = 0; i < n; i++) yield i; }
async function later(n: number) { await 0; return n + 1; }
async function work() {
  let total = 0;
  for (const value of steps(5)) total += new Round(value).twice + [3, 1].sort((a, b) => a - b).map(x => x + value)[0];
  try { JSON.parse("{"); } catch (error) { total += (error as Error).name.length; }
  return later(total);
}
if (isMainThread) {
  if (process.argv[2] === "never") setTimeout(unused);
  const count = 8;
  const url = new URL(import.meta.url);
  const workers = Array.from({ length: count }, () => new Worker(url, { workerData: start.buffer }));
  const results = workers.map(worker => new Promise<number>(resolve => worker.on("message", resolve)));
  while (Atomics.load(start, 1) < count) await Bun.sleep(1);
  Atomics.store(start, 0, 1);
  Atomics.notify(start, 0);
  console.log(new Set([...(await Promise.all(results)), await work()]).size, await work());
  await Promise.all(workers.map(worker => worker.terminate()));
} else {
  Atomics.add(start, 1, 1);
  Atomics.wait(start, 0, 0);
  parentPort!.postMessage(await work());
}
`;
const helper = `export function helper(n: number) { return n * 3 + 1; }
export function unused() { console.log("never"); return process.argv.length; }
`;
// work() returns 137 on every thread, so the set of what the threads return has one member.
const printed = { stdout: "1 137\n", stderr: "", exitCode: 0 };

async function run(cmd: string[], env: Record<string, string> = {}, cwd?: string) {
  const { stdout, stderr, exitCode } = await runCommand(cmd, cwd, { ...bunEnv, ...env });
  return { stdout, stderr, exitCode };
}

const pathsOf = (directory: string, order: string) =>
  order
    .split(",")
    .map(name => join(directory, name))
    .join(",");

const buildCommand = (directory: string, outfile: string, order?: string, flags: string[] = []) => [
  bunExe(),
  "build",
  "--compile",
  "--aot",
  ...flags,
  ...(order === undefined ? [] : [`--aot-order=${pathsOf(directory, order)}`]),
  join(directory, "program.ts"),
  "--outfile",
  join(directory, outfile),
];

async function build(directory: string, outfile: string, order?: string, flags: string[] = [], cwd?: string) {
  const built = await run(buildCommand(directory, outfile, order, flags), {}, cwd);
  // A build that succeeds says nothing on stderr but what it makes of the order files.
  const lines = built.stderr.split("\n").filter(line => line);
  const warnings = lines.filter(line => line.includes("--aot-order"));
  expect({ stderr: lines, exitCode: built.exitCode }).toEqual({ stderr: warnings, exitCode: 0 });
  return { executable: join(directory, outfile), warnings };
}

async function record(directory: string, name: string, flags: string[] = []) {
  const { executable } = await build(directory, "recorder", undefined, ["--aot-record-order", ...flags]);
  const { stdout, ...ended } = await run([executable], { BUN_AOT_ORDER_OUT: join(directory, name) });
  expect(ended).toEqual({ stderr: "", exitCode: 0 });
  return { stdout, order: readFileSync(join(directory, name), "utf8") };
}

// With sha256: of the 1.8 GB that a debug build writes for an executable it takes a second, and Bun.hash takes six.
const bytesOf = (path: string) => new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex");

function codeOfStart(path: string) {
  const file = readFileSync(path);
  const image = file.lastIndexOf("BUNAOT01");
  return { size: file.readUInt32LE(image + 76), executableSize: Number(file.readBigUInt64LE(image + 64)) };
}

// The bytes of an executable hold the paths of its files from the working directory. A build that is started in the folder of the program
// writes the same bytes whatever folder that is (two-builds-give-the-same-bytes.test.ts), so a case compares what it builds in its folder
// with what another case built in another.
const buildProgram = (directory: string, order?: string, flags?: string[]) =>
  build(directory, "program", order, flags, directory);

// What several cases ask for is made once, by the case that asks first.
const once = <T extends {}>(make: () => T) => {
  let made: T | undefined;
  return () => (made ??= make());
};

// The unordered and the ordered executable are removed once they have been read and run: with a sanitizer each is hundreds of megabytes.
const unorderedProgram = once(async () => {
  using dir = tempDir("aot-order-file-unordered", { "program.ts": program, "helper.ts": helper });
  const { executable } = await buildProgram(String(dir));
  const bytes = bytesOf(executable);
  const ran = await run([executable]);
  // It has no recorder: told where to record, it writes no file.
  const order = join(String(dir), "recorded");
  const toldToRecord = { ...(await run([executable], { BUN_AOT_ORDER_OUT: order })), recorded: existsSync(order) };
  return { bytes, ran, toldToRecord };
});

// Where a file was recorded doesn't matter: the recorder is built in a folder of its own and from another working directory, so its
// file names the program by another path than any build that the file orders.
// It stays until the last case has ended: one case runs it once more, and another builds its files again.
let folderOfRecorder: Disposable | undefined;
afterAll(() => folderOfRecorder?.[Symbol.dispose]());
const recorderOfProgram = once(async () => {
  const dir = tempDir("aot-order-file-recording", { "program.ts": program, "helper.ts": helper });
  folderOfRecorder = dir;
  const sources = String(dir);
  const { executable } = await build(sources, "recorder", undefined, ["--aot-record-order"]);
  // Read now, from memory. The one case that compares the bytes comes late, when the system may have let go of the file.
  return { sources, executable, bytes: bytesOf(executable) };
});
const recordingOfProgram = once(async () => {
  const { executable, sources } = await recorderOfProgram();
  expect(await run([executable], { BUN_AOT_ORDER_OUT: join(sources, "recorded") })).toEqual(printed);
  return readFileSync(join(sources, "recorded"), "utf8");
});

const orderedProgram = once(async () => {
  const recorded = await recordingOfProgram();
  using dir = tempDir("aot-order-file-ordered", { "program.ts": program, "helper.ts": helper, recorded });
  const { executable, warnings } = await buildProgram(String(dir), "recorded");
  return { warnings, bytes: bytesOf(executable), start: codeOfStart(executable), ran: await run([executable]) };
});

// With a sanitizer a number above 270_000 stands as it is written, and the runner gives a file that runs beside two others more than that (harness/default-timeout.ts).
const limitOfManyBuilds = isASAN ? 240_000 : 300_000;
const isSupported = isLinux && !isHardened;
const recorder = model.features.find(({ name }) => name === "OrderRecorder")!.index;

test.skipIf(!isSupported)(
  "a run writes the order in which it entered the functions, and a build places the code by it",
  async () => {
    using dir = tempDir("aot-order-file", { "program.ts": program, "helper.ts": helper });
    const unordered = await unorderedProgram();
    expect(unordered.ran).toEqual(printed);
    expect(unordered.toldToRecord).toEqual({ ...printed, recorded: false });

    const recorded = await recordingOfProgram();
    writeFileSync(join(String(dir), "recorded"), recorded);
    const lines = recorded.split("\n");
    expect(lines[0]).toBe("aot-order v1");
    expect(lines.at(-1)).toBe("");
    const names = lines.filter(line => line.startsWith("F ")).map(line => line.split(" ").at(-1));
    expect(names).toContain("work");
    expect(names).not.toContain("unused");
    expect(lines.filter(line => line.startsWith("M ") && line.endsWith("program.ts"))).toHaveLength(1);

    const ordered = await orderedProgram();
    expect(ordered.warnings).toEqual([]);
    expect(ordered.ran).toEqual(printed);
    expect(ordered.start.size).toBeGreaterThan(0);
    expect(ordered.start.size).toBeLessThan(ordered.start.executableSize);
    expect(ordered.bytes).not.toBe(unordered.bytes);
    // A second build of each writes the same bytes: the first into this folder, the other over the executable of the first.
    expect(bytesOf((await buildProgram(String(dir), "recorded")).executable)).toBe(ordered.bytes);
    expect(bytesOf((await buildProgram(String(dir))).executable)).toBe(unordered.bytes);
  },
  240_000,
);

test.skipIf(!isSupported)(
  "a torn file, a file of another program and garbage place what they name and break nothing",
  async () => {
    using dir = tempDir("aot-order-file-garbage", { "program.ts": program, "helper.ts": helper });
    const unordered = await unorderedProgram();
    const recorded = await recordingOfProgram();
    const files = {
      torn: recorded.slice(0, recorded.length * 0.6),
      foreign: "aot-order v1\nM 0 nothing.ts\nF 0 0 b0 - 1:1 \nF 0 999999999 e7 - 1:1 work\nF 5 0 b0 - 1:1 work\n",
      broken: recorded.replaceAll(" b0 ", " q0 ") + "F\nF 0\nM x y\n\0\xff",
      empty: "",
      blanks: recorded.replaceAll("\n", " \n"),
      garbage: "\0\xff".repeat(1000),
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(String(dir), name + ".order"), text, "latin1");
    const notAnOrderFile = (name: string) =>
      `warn: --aot-order: ${join(String(dir), name)} is not an order file. Nothing is placed by it`;
    // What a build says of its files: nothing where one of them names a function of the program. Each build that places nothing follows one that places something.
    const said: Record<string, string[]> = {
      "torn.order": [],
      "foreign.order": [
        "warn: TS100058: --aot-order: the program has none of the functions that the order files list. Nothing is placed by them",
      ],
      "broken.order": [],
      "empty.order,blanks.order,garbage.order": ["empty.order", "blanks.order", "garbage.order"].map(notAnOrderFile),
    };
    for (const [name, warnings] of Object.entries(said)) {
      const built = await buildProgram(String(dir), name);
      expect({ name, ...(await run([built.executable])) }).toEqual({ name, ...printed });
      const placesSomething = bytesOf(built.executable) !== unordered.bytes;
      expect({ name, warnings: built.warnings, placesSomething }).toEqual({
        name,
        warnings,
        placesSomething: warnings.length === 0,
      });
    }
    const missing = await run(buildCommand(String(dir), "missing", "torn.order,no-such-file.order"));
    const cannotBeRead = `error: --aot-order: ${join(String(dir), "no-such-file.order")} cannot be read: `;
    expect(missing).toEqual({ stdout: "", stderr: expect.stringContaining(cannotBeRead), exitCode: 1 });
    expect(existsSync(join(String(dir), "missing"))).toBe(false);
  },
  600_000,
);

test.skipIf(!isSupported)(
  "a file that an editor or a checkout rewrote places what the recorded file places",
  async () => {
    using dir = tempDir("aot-order-file-rewritten", { "program.ts": program, "helper.ts": helper });
    const recorded = await recordingOfProgram();
    writeFileSync(join(String(dir), "rewritten"), "\ufeff# of one start\r\n\r\n" + recorded.replaceAll("\n", "\r\n"));
    const { executable, warnings } = await buildProgram(String(dir), "rewritten");
    const bytes = bytesOf(executable);
    const placed = (await orderedProgram()).bytes;
    expect({ bytes, warnings }).toEqual({ bytes: placed, warnings: [] });
  },
  240_000,
);

test.skipIf(!isSupported)(
  "the recorder leaves a killed process's file, listeners for SIGTRAP and a missing folder alone",
  async () => {
    const source = `process.on("SIGTRAP", () => {});
function first(n: number): number { return n ? first(n - 1) + first(n - 1) : 1; }
console.log(first(3));
if (process.argv[2] === "stay") setInterval(() => {}, 1000);
`;
    using dir = tempDir("aot-order-file-signals", { "program.ts": source });
    const { executable } = await build(String(dir), "program", undefined, ["--aot-record-order"]);
    const order = join(String(dir), "recorded");
    expect(await run([executable], { BUN_AOT_ORDER_OUT: order })).toEqual({ stdout: "8\n", stderr: "", exitCode: 0 });
    await using stays = Bun.spawn([executable, "stay"], {
      env: { ...bunEnv, BUN_AOT_ORDER_OUT: order + ".%p" },
      stdout: "pipe",
      stderr: "inherit",
    });
    const written = `${order}.${stays.pid}`;
    const listsFirst = () => existsSync(written) && readFileSync(written, "utf8").includes(" first\n");
    for (const end = Date.now() + 120_000; !listsFirst() && stays.exitCode === null && Date.now() < end;)
      await Bun.sleep(10);
    expect({ listsFirst: listsFirst(), exitCode: stays.exitCode }).toEqual({ listsFirst: true, exitCode: null });
    // The file lists `first` once it has started, which is before the program prints.
    let stdout = "";
    for await (const chunk of stays.stdout.pipeThrough(new TextDecoderStream())) {
      stdout += chunk;
      if (stdout.includes("\n")) stays.kill("SIGKILL");
    }
    await stays.exited;
    expect({ stdout, signalCode: stays.signalCode }).toEqual({ stdout: "8\n", signalCode: "SIGKILL" });
    expect(readFileSync(written, "utf8")).toContain(" first\n");
    const missing = await run([executable], { BUN_AOT_ORDER_OUT: join(String(dir), "missing", "file") });
    expect(missing).toEqual({ stdout: "8\n", stderr: expect.stringContaining("nothing is recorded"), exitCode: 0 });
  },
  240_000,
);

test.skipIf(!isSupported)(
  "a file of an older build places what is still there",
  async () => {
    using dir = tempDir("aot-order-file-stale", { "program.ts": program, "helper.ts": helper });
    writeFileSync(join(String(dir), "recorded"), await recordingOfProgram());

    writeFileSync(
      join(String(dir), "helper.ts"),
      `const added = (n: number) => n;
export function inFront(n: number) { return added(n) + 1; }
export function helper(n: number) { return inFront(n * 3); }
export function unused() { console.log("never"); }
`,
    );
    writeFileSync(join(String(dir), "program.ts"), "// A line in front.\n" + program.replaceAll("twice", "doubled"));
    const { executable } = await build(String(dir), "program");
    expect(await run([executable])).toEqual(printed);
    const unordered = bytesOf(executable);
    const ordered = await build(String(dir), "program", "recorded");
    expect(ordered.warnings).toEqual([]);
    expect(await run([ordered.executable])).toEqual(printed);
    expect(bytesOf(ordered.executable)).not.toBe(unordered);
  },
  240_000,
);

test.skipIf(!isSupported)(
  "a file that a build in another folder recorded places what a file of this folder places",
  async () => {
    using dir = tempDir("aot-order-file-folders", {
      "packages/app/program.ts": program.replace("./helper", "../shared/helper"),
      "packages/shared/helper.ts": helper,
    });
    const path = (name: string) => join(String(dir), name);
    const executable = path("program");
    const entries: Record<string, string> = {
      "packages/app": "./program.ts",
      "packages": "./app/program.ts",
      ".": "./packages/app/program.ts",
    };
    const buildIn = async (folder: string, ...flags: string[]) => {
      const command = [bunExe(), "build", "--compile", "--aot", ...flags, entries[folder], "--outfile", executable];
      const { stderr, exitCode } = await runCommand(command, path(folder), bunEnv);
      expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    };
    const sizes: number[] = [];
    for (const [recordedIn, folders] of [
      ["packages/app", Object.keys(entries)],
      [".", ["packages/app"]],
    ] as const) {
      await buildIn(recordedIn, "--aot-record-order");
      expect(await run([executable], { BUN_AOT_ORDER_OUT: path("recorded") })).toEqual(printed);
      for (const folder of folders) {
        await buildIn(folder, `--aot-order=${path("recorded")}`);
        sizes.push(codeOfStart(executable).size);
      }
    }
    expect(sizes[0]).toBeGreaterThan(0);
    expect(sizes).toEqual(sizes.map(() => sizes[0]));
  },
  limitOfManyBuilds,
);

test.skipIf(!isSupported)(
  "files that were moved or renamed since the recording are found by their functions",
  async () => {
    const functions = (prefix: string) =>
      Array.from(
        { length: 8 },
        (_, i) => `export function ${prefix}${i}(n: number): number {
  let sum = ${i};
  for (let k = 0; k < n; k++) sum = (sum * 31 + k * ${i + 3}) % 1000003;
  return sum;
}
`,
      ).join("");
    const table = (namespace: string, prefix: string) =>
      `[${Array.from({ length: 8 }, (_, i) => `${namespace}.${prefix}${i}`)}]`;
    const cold = functions("other");
    const setup =
      "globalThis.started = process.argv.length;\nexport function later(n: number): number { return n ? later(n - 1) + 1 : 0; }\n";
    const main = (places: Record<string, string>, setup: string) => `${Object.entries(places)
      .map(([name, place]) => `import * as ${name} from "${place}";\n`)
      .join("")}import { later } from "${setup}";
import * as cold from "./cold";
if (process.argv[2] === "never") console.log(later(process.argv.length));
const table = process.argv[2] === "never" ? ${table("cold", "other")} : [${Object.keys(places)
      .map(name => table(name, name))
      .join(", ")}].flat();
let sum = 0;
for (let i = 0; i < table.length; i++) sum += table[i]!(process.argv.length + i);
console.log(sum);
`;
    // Where the functions of that name lay, and where they lie now.
    const places = {
      moved: ["./lib/moved", "./moved"],
      renamed: ["./lib/renamed", "./lib/all"],
      movedAndRenamed: ["./lib/movedAndRenamed", "./src/deep/both"],
      movedAndEdited: ["./lib/movedAndEdited", "./src/movedAndEdited"],
      behindBarrel: ["./lib/behindBarrel", "./lib/behindBarrel"],
    };
    const placesAt = (index: number) =>
      Object.fromEntries(Object.entries(places).map(([name, at]) => [name, at[index]]));
    const filesAt = (index: number) =>
      Object.fromEntries(Object.entries(places).map(([name, at]) => [at[index].slice(2) + ".ts", functions(name)]));
    const now: Record<string, string> = {
      ...filesAt(1),
      "program.ts": main(placesAt(1), "./prepare"),
      "cold.ts": cold,
    };
    now["src/movedAndEdited.ts"] =
      "\nexport function added(n: number) {\n  return n + 1;\n}\n" + now["src/movedAndEdited.ts"];
    now["lib/behind.ts"] = now["lib/behindBarrel.ts"];
    now["lib/behindBarrel.ts"] = 'export * from "./behind";\n';
    // Of this file the module's body alone is recorded.
    now["prepare.ts"] = setup;
    const recorded = { ...filesAt(0), "program.ts": main(placesAt(0), "./setup"), "setup.ts": setup, "cold.ts": cold };
    using dir = tempDir("aot-order-file-moved", recorded);
    using changed = tempDir("aot-order-file-moved-now", now);
    const recordedBefore = await record(String(dir), "recorded");
    writeFileSync(join(String(changed), "before"), recordedBefore.order);
    const recordedAfter = await record(String(changed), "after");
    // Both call the same forty functions with the same numbers.
    expect(recordedBefore.stdout).toMatch(/^\d+\n$/);
    expect(recordedAfter.stdout).toBe(recordedBefore.stdout);
    const names = new Set(recordedAfter.order.split("\n").map(line => line.split(" ").at(-1)!));
    const before = codeOfStart((await build(String(changed), "program", "before")).executable).size;
    const after = codeOfStart((await build(String(changed), "program", "after")).executable).size;
    const found = Object.keys(places).map(name => [name, [...names].filter(each => each.slice(0, -1) === name).length]);
    expect({ found, before }).toEqual({ found: Object.keys(places).map(name => [name, 8]), before: after });
    expect(after).toBeGreaterThan(0);
  },
  limitOfManyBuilds,
);

test.skipIf(!isSupported)(
  "compile.aotOrder of Bun.build writes the same bytes as --aot-order",
  async () => {
    using dir = tempDir("aot-order-file-api", {
      "program.ts": program,
      "helper.ts": helper,
      "build.ts": `const [entry, outfile, ...names] = process.argv.slice(2);
let reads = 0;
const compile = { aot: true, outfile, get aotOrder() { reads++; return names.length > 1 ? names : (names[0] ?? false); } };
const { success } = await Bun.build({ entrypoints: [entry], compile });
if (!success || reads !== 1) process.exit(1);
`,
    });
    const unordered = (await unorderedProgram()).bytes;
    const order = join(String(dir), "recorded, by a start");
    writeFileSync(order, await recordingOfProgram());
    const executable = join(String(dir), "program");
    const script = join(String(dir), "build.ts");
    // Started in the folder, as the builds that it is compared with.
    const buildByApi = async (...aotOrder: string[]) => {
      const command = [bunExe(), script, join(String(dir), "program.ts"), executable, ...aotOrder];
      expect(await run(command, {}, String(dir))).toEqual({ stdout: "", stderr: "", exitCode: 0 });
      return bytesOf(executable);
    };
    // Each build writes other bytes than the file held, so one that wrote nothing would show.
    expect(await buildByApi()).toBe(unordered);
    const { bytes } = await orderedProgram();
    expect(bytes).not.toBe(unordered);
    // The flag alone is split at commas.
    expect(await buildByApi(order)).toBe(bytes);
    // An empty name is no file, as it is for the flag.
    expect(await buildByApi("")).toBe(unordered);
    expect(await buildByApi("", order)).toBe(bytes);
  },
  240_000,
);

test.skipIf(!isSupported)(
  "several files are joined, and the first that lists a function places it",
  async () => {
    using dir = tempDir("aot-order-file-joined", { "program.ts": program, "helper.ts": helper });
    // a.order is of a start without arguments, b.order of a start that enters `unused` too.
    writeFileSync(join(String(dir), "a.order"), await recordingOfProgram());
    const { executable } = await recorderOfProgram();
    const never = await run([executable, "never"], { BUN_AOT_ORDER_OUT: join(String(dir), "b.order") });
    expect(never).toEqual({ ...printed, stdout: "never\n" + printed.stdout });
    expect(readFileSync(join(String(dir), "b.order"), "utf8")).toContain(" unused\n");
    const start = async (order: string) => codeOfStart((await buildProgram(String(dir), order)).executable).size;
    const joined = await start("a.order,b.order");
    expect(await start("b.order,a.order")).toBe(joined);
    const repeated = ["a.order", "b.order"].map(name => `--aot-order=${join(String(dir), name)}`);
    const twice = await buildProgram(String(dir), undefined, repeated);
    expect(codeOfStart(twice.executable).size).toBe(joined);
    // a.order holds what the shared build is ordered by, so that build is the build by a.order alone.
    const alone = await orderedProgram();
    expect(alone.start.size).toBeGreaterThan(0);
    expect(joined).toBeGreaterThan(alone.start.size);
    expect(bytesOf((await buildProgram(String(dir), "a.order,a.order")).executable)).toBe(alone.bytes);
  },
  limitOfManyBuilds,
);

test.skipIf(!isSupported)(
  "a build that differs in a stamp alone finds every line",
  async () => {
    const stamped = (stamp: string) =>
      `const stamp = "${stamp}";\nif (process.argv[3]) console.log(stamp);\n${program}`;
    using dir = tempDir("aot-order-file-stamp", { "program.ts": stamped("1f0c2a9e"), "helper.ts": helper });
    expect((await record(String(dir), "first")).stdout).toBe(printed.stdout);
    writeFileSync(join(String(dir), "program.ts"), stamped("c4b07d3158"));
    expect((await record(String(dir), "second")).stdout).toBe(printed.stdout);
    const placedByFirst = codeOfStart((await build(String(dir), "program", "first")).executable).size;
    const placedBySecond = codeOfStart((await build(String(dir), "program", "second")).executable).size;
    expect(placedBySecond).toBeGreaterThan(0);
    expect(placedByFirst).toBe(placedBySecond);
    const linesOf = (name: string) =>
      readFileSync(join(String(dir), name), "utf8")
        .split("\n")
        .filter(line => line.startsWith("F "));
    expect(linesOf("first").length).toBe(linesOf("second").length);
  },
  limitOfManyBuilds,
);

test.skipIf(!isSupported)(
  "what the plain build recorded places the code of a build with --obfuscate",
  async () => {
    using dir = tempDir("aot-order-file-obfuscated", { "program.ts": program, "helper.ts": helper });
    writeFileSync(join(String(dir), "recorded"), await recordingOfProgram());
    const flags = ["--obfuscate", "--sourcemap=external"];
    const obfuscated = await build(String(dir), "program", "recorded", flags);
    expect(obfuscated.warnings).toEqual([]);
    expect(await run([obfuscated.executable])).toEqual(printed);
    expect(codeOfStart(obfuscated.executable).size).toBeGreaterThan(0);
  },
  limitOfManyBuilds,
);

test.skipIf(!isSupported)(
  "what a build with --minify recorded places what a build without it recorded, with --obfuscate too",
  async () => {
    using dir = tempDir("aot-order-file-minified", { "program.ts": program, "helper.ts": helper });
    await record(String(dir), "plain");
    await record(String(dir), "minified", ["--minify"]);
    const namesIn = (order: string) =>
      readFileSync(join(String(dir), order), "utf8")
        .split("\n")
        .filter(line => line.startsWith("F "))
        .map(line => line.split(" ").at(-1));
    expect(namesIn("plain")).toContain("work");
    expect(namesIn("minified")).not.toContain("work");
    for (const flags of [["--minify"], ["--minify", "--obfuscate"]]) {
      const start = async (order: string) =>
        codeOfStart((await build(String(dir), "program", order, flags)).executable).size;
      const plain = await start("plain");
      expect({ flags, minified: await start("minified") }).toEqual({ flags, minified: plain });
    }
  },
  limitOfManyBuilds,
);

test.skipIf(!isSupported)(
  "what the plain build recorded places the private methods of a build with --obfuscate",
  async () => {
    using dir = tempDir("aot-order-file-private", {
      "program.ts": `import { Database } from "bun:sqlite";
class First {
  // A method of bun:sqlite has this name too, and keeps it.
  #get = new Database(":memory:").query("select 1").get();
  #alike(text: string) { return text.padEnd(9, "a").toUpperCase(); }
  #unique(text: string) { return text.split("").reverse().join(); }
  run() { return [this.#alike, this.#unique].map(step => step(process.argv[0] + this.#get)); }
}
class Second {
  #alike(text: string) { return text.padStart(9, "b").toLowerCase(); }
  run() { return [this.#alike].map(step => step(process.argv[0])); }
}
console.log(new First().run(), new Second().run());
`,
    });
    await record(String(dir), "plain");
    await record(String(dir), "obfuscated", ["--obfuscate"]);
    const start = async (order: string) =>
      codeOfStart((await build(String(dir), "program", order, ["--obfuscate"])).executable).size;
    expect(await start("plain")).toBe(await start("obfuscated"));
  },
  limitOfManyBuilds,
);

test.skipIf(!isSupported)(
  "compile.aotRecordOrder of Bun.build builds an executable that records, as --aot-record-order",
  async () => {
    using dir = tempDir("aot-order-file-record-api", {
      "build.ts": `const [entry, outfile] = process.argv.slice(2);
const { success } = await Bun.build({ entrypoints: [entry], compile: { aot: true, outfile, aotRecordOrder: true } });
if (!success) process.exit(1);
`,
    });
    // The bytes hold the paths of the files and the name of the executable. This build takes both from the recorder that the flag built.
    const byFlag = await recorderOfProgram();
    const outfile = join(String(dir), "recorder");
    const built = await run([bunExe(), join(String(dir), "build.ts"), join(byFlag.sources, "program.ts"), outfile]);
    expect(built).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(bytesOf(outfile)).toBe(byFlag.bytes);
    const order = join(String(dir), "recorded");
    expect(await run([outfile], { BUN_AOT_ORDER_OUT: order })).toEqual(printed);
    expect(readFileSync(order, "utf8")).toStartWith("aot-order v1\n");
  },
  limitOfManyBuilds,
);

test.skipIf(!isSupported)(
  "an executable without --aot-record-order never enters the recorder",
  async () => {
    using dir = tempDir("aot-order-file-no-recorder", { "program.ts": "console.log([3, 1, 2].sort().join());\n" });
    const { executable } = await build(String(dir), "program");
    sayFeaturesAreRemoved(executable, [recorder]);
    expect(await run([executable], { BUN_AOT_ORDER_OUT: join(String(dir), "recorded") })).toEqual({
      stdout: "1,2,3\n",
      stderr: "",
      exitCode: 0,
    });
  },
  120_000,
);

test.skipIf(!isSupported || !canTrim)(
  "a trimmed executable without --aot-record-order has no recorder",
  async () => {
    using dir = tempDir("aot-order-file-trimmed", { "program.ts": "console.log([3, 1, 2].sort().join());\n" });
    const order = join(String(dir), "recorded");
    const plain = await build(String(dir), "plain", undefined, ["--trim"]);
    const recording = await build(String(dir), "recording", undefined, ["--trim", "--aot-record-order"]);
    const sorted = { stdout: "1,2,3\n", stderr: "", exitCode: 0 };
    expect(await run([plain.executable], { BUN_AOT_ORDER_OUT: order })).toEqual(sorted);
    expect(existsSync(order)).toBe(false);
    expect(await run([recording.executable], { BUN_AOT_ORDER_OUT: order })).toEqual(sorted);
    expect(readFileSync(order, "utf8")).toStartWith("aot-order v1\n");
    expect(readRemovedFeatures(plain.executable)).toContain(recorder);
    expect(readRemovedFeatures(recording.executable)).not.toContain(recorder);
  },
  limitOfManyBuilds,
);
