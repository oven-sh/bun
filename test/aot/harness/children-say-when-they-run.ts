// Preloaded into one of Bun's own test files. Each `bun test` that the file starts runs as the file asked, without `--aot`. Beside it a question is asked that no
// expectation of the file asks: in a copy of the child's project every source file says, as its first statement, that it runs and in which realm. Is the list under
// `--aot` the list of a plain run: the same files, as often, in the same order? If not, the child's `exited` rejects (Bun.spawnSync throws), and the test that
// started it fails. A byte in the file AOT_CHILDREN_STARTED counts each compiled run. A child that the `$` shell starts is not asked yet.
// A run that was cut off, by a limit of time or by its death, ran fewer files than it would have: it is no list, plain or compiled. The test fails by what cut the run off, and a line
// in the file AOT_CHILDREN_STOPPED says so.
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";

type Options = { cmd: string[]; cwd?: string; env?: Record<string, string | undefined> };

const { spawn, spawnSync } = Bun;
// As in ./children-under-aot.ts.
process.env.BUN_FEATURE_FLAG_NO_ORPHANS = "1";
// A copy is asked what it runs, not how fast. Where the processors are busy, a full collection of 2 ms may wait longer for its helper threads than the 5 s that a test has by default.
// The last limit in a command counts, so one that the child's own command names stays.
const moreTime = ["--timeout=60000"];
const isSource = (name: string) => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(name) && !/\.d\.[cm]?ts$/.test(name);

function letFilesSayWhenTheyRun(folder: string, root = folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) letFilesSayWhenTheyRun(path, root);
    if (!entry.isFile() || !isSource(entry.name)) continue;
    const says = `console.error(${JSON.stringify(`RUNS ${relative(root, path)} `)} + (globalThis.__realmOfRuns ??= Math.random().toString(36).slice(2, 8)));`;
    const text = readFileSync(path, "utf8");
    // A hashbang or a directive stays first.
    const first =
      text.startsWith("#!") || /^\s*["']use /.test(text) ? text.slice(0, text.indexOf("\n") + 1 || text.length) : "";
    writeFileSync(path, first + (first && !first.endsWith("\n") ? "\n" : "") + says + " " + text.slice(first.length));
  }
}

/** The child's command on a copy of its project that says what runs. */
function copyOf({ cmd, cwd, env }: Options, bun: number, flags: string[]) {
  const from = realpathSync(cwd ?? process.cwd());
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "aot-runs-")));
  cpSync(from, folder, { recursive: true, verbatimSymlinks: true });
  letFilesSayWhenTheyRun(folder);
  const inCopy = (text: string) => text.replaceAll(from, folder);
  return {
    cmd: [...cmd.slice(0, bun + 2), ...moreTime, ...flags, ...cmd.slice(bun + 2).map(inCopy)],
    cwd: folder,
    env: Object.fromEntries(Object.entries(env ?? process.env).map(([name, value]) => [name, value && inCopy(value)])),
    stdio: ["ignore", "ignore", "pipe"] as ["ignore", "ignore", "pipe"],
    timeout: 240_000,
  };
}

type Ended = { exitCode: number | null; signalCode?: unknown };

function listRuns(flags: string[], stderr: string, { exitCode, signalCode }: Ended) {
  const cutOffBy = signalCode
    ? `was ended by ${signalCode}`
    : (exitCode ?? 128) >= 128
      ? `ended with the code ${exitCode}`
      : /\btimed out after \d+ms/.exec(stderr)?.[0];
  if (cutOffBy) {
    const says = `the ${flags.length ? "compiled" : "plain"} copy ${cutOffBy}: what it ran is no list of runs`;
    appendFileSync(process.env.AOT_CHILDREN_STOPPED!, says + "\n");
    // What stopped it and the stack stand in front. Behind them a sanitizer prints the memory around the fault.
    const stop = stderr.search(/ERROR: AddressSanitizer|ASSERTION FAILED|^panic/m);
    throw new Error(says + "\n" + (stop < 0 ? stderr.slice(-2000) : stderr.slice(stop, stop + 8000)));
  }
  const realms = new Map<string, number>();
  const numberOf = (realm: string) => realms.get(realm) ?? realms.set(realm, realms.size + 1).size;
  const runs = [...stderr.matchAll(/^RUNS (.*) (\w+)$/gm)].map(
    ([, file, realm]) => `${file} in realm ${numberOf(realm)}`,
  );
  // A list may differ because a test went wrong: how the copy's tests ended, and the first of what it said of that.
  const results = stderr.match(/^\((?:pass|fail|skip|todo)\) .*$/gm) ?? [];
  const errors = stderr.match(/^(?:error|[A-Za-z]*Error): .*$/gm) ?? [];
  const ended = [
    `the code ${exitCode}`,
    ...results.map(line => line.replace(/ \[[\d.]+ms\]$/, "")),
    ...errors.slice(0, 3),
  ];
  return { runs: runs.join("\n  "), ended: ended.join("\n  ") };
}

function hold(plain: ReturnType<typeof listRuns>, compiled: ReturnType<typeof listRuns>) {
  if (plain.runs === compiled.runs) return;
  const [ofPlain, ofCompiled] = [plain.runs.split("\n  "), compiled.runs.split("\n  ")];
  const differs = ofPlain.findIndex((run, index) => run !== ofCompiled[index]);
  const at = differs < 0 ? ofPlain.length : differs;
  // Whoever shows this may show its first lines alone, and a list may be hundreds of lines long: where the lists part and how the copies ended stand first.
  throw new Error(
    `the list of runs under --aot is not the list of a plain run\nplain has ${ofPlain.length} runs, compiled ${ofCompiled.length}. They part at run ${at + 1}:\n  plain: ${ofPlain[at] ?? "no more"}\n  compiled: ${ofCompiled[at] ?? "no more"}\nthe plain copy ended with:\n  ${plain.ended}\nthe compiled copy ended with:\n  ${compiled.ended}\nplain:\n  ${plain.runs}\ncompiled:\n  ${compiled.runs}`,
  );
}

// Plain Bun reads the files of three tests on one thread ("evicting modules stays fast while many loads are pending", "files that mock it between files that don't",
// "with jest.mock(), the mock reaches modules the preload loaded and mocked"): with threads it completes loads in the order in which the threads finish.
// In the third one the original of an automock races with the test file. Under --isolate it always comes behind the test file, but not on one thread.
const filesOfTestsOnOneThread = ["uses39.ts", "5.test.js"];
const runsOnOneThread = ({ cmd, cwd = process.cwd() }: Options) =>
  filesOfTestsOnOneThread.some(file => existsSync(join(cwd, file))) ||
  (!cmd.includes("--isolate") && existsSync(join(cwd, "automock.test.js")));
function asPlainRuns(options: Options) {
  if (!runsOnOneThread(options)) return options;
  return { ...options, env: { ...(options.env ?? process.env), BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER: "1" } };
}

const madeForTheRun = realpathSync(tmpdir()) + sep;
const findBun = ({ cmd, cwd }: Options) => {
  // ./run.ts puts words in front of a command.
  const bun = cmd.indexOf(process.execPath);
  // A project that the suite has made for the run is copied. A folder of the repository is not.
  return bun >= 0 && cmd[bun + 1] === "test" && realpathSync(cwd ?? process.cwd()).startsWith(madeForTheRun) ? bun : -1;
};
const optionsOf = (first: string[] | Options, second?: Omit<Options, "cmd">): Options =>
  Array.isArray(first) ? { ...second, cmd: first } : first;

Bun.spawn = function (this: unknown, first: string[] | Options, second?: Omit<Options, "cmd">) {
  const options = optionsOf(first, second);
  const bun = findBun(options);
  if (bun < 0) return spawn.call(this, first as never, second as never);
  appendFileSync(process.env.AOT_CHILDREN_STARTED!, ".");
  // Both copies are made before the child can write into its project.
  const lists = [[], ["--aot"]].map(async flags => {
    const copy = copyOf(flags.length ? options : asPlainRuns(options), bun, flags);
    const child = spawn(copy);
    const [stderr] = await Promise.all([child.stderr.text(), child.exited]);
    rmSync(copy.cwd, { recursive: true, force: true });
    return listRuns(flags, stderr, child);
  });
  const child = spawn.call(this, asPlainRuns(options) as never);
  const exited = Promise.all([child.exited, ...lists]).then(([code, plain, compiled]) => (hold(plain, compiled), code));
  return Object.defineProperty(child, "exited", { value: exited });
} as typeof Bun.spawn;

Bun.spawnSync = function (this: unknown, first: string[] | Options, second?: Omit<Options, "cmd">) {
  const options = optionsOf(first, second);
  const bun = findBun(options);
  if (bun < 0) return spawnSync.call(this, first as never, second as never);
  appendFileSync(process.env.AOT_CHILDREN_STARTED!, ".");
  const [plain, compiled] = [[], ["--aot"]].map(flags => {
    const copy = copyOf(flags.length ? options : asPlainRuns(options), bun, flags);
    const ended = spawnSync(copy);
    rmSync(copy.cwd, { recursive: true, force: true });
    return listRuns(flags, ended.stderr.toString(), ended);
  });
  hold(plain, compiled);
  return spawnSync.call(this, asPlainRuns(options) as never);
} as typeof Bun.spawnSync;
