import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "compiled-arrays-fixture.js");
const cases = [
  "fill",
  "grow",
  "push",
  "take",
  "readWhileShrinking",
  "readWhileConverting",
  "readWhileBecomingExotic",
  "pushDoubles",
  "storeDoublesWhileConverting",
  "callbacksWhileChanging",
  "loopsOverTextAndList",
  "sortWhileChanging",
  "moveElements",
  "searchWhileMoving",
  "loopOverOwnList",
  "shortLoopsWhileGrowing",
  "collections",
  "walkWhileRehashing",
  "sharedIterators",
  "readOnly",
  "views",
  "restrict",
];

// Logs where the time of each process went, at once, since CI shows no times of tests and may end the file.
async function run(...cmd: string[]) {
  const start = performance.now();
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, BUN_JSC_logJSThreadScheduler: "1" }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const { cpuTime, contextSwitches } = proc.resourceUsage()!;
  const ms = (microseconds: number | bigint) => Math.round(Number(microseconds) / 1000);
  const counts = /^\[Threads: .*\r?\n/gm;
  console.log(
    `${cmd[1] ?? "program"}: ${Math.round(performance.now() - start)} ms, user ${ms(cpuTime.user)}, system ${ms(cpuTime.system)},`,
    `${contextSwitches.voluntary} sleeps, ${contextSwitches.involuntary} preemptions`,
    stderr.match(counts)?.at(-1)?.trim() ?? "",
  );
  return { stdout, stderr: stderr.replace(counts, ""), exitCode };
}

describe.each([
  ["as analyzed", ["--aot-testing=AnalyzeSharing"]],
  ["with proof checks", ["--aot-harden=proof-checks"]],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("shared arrays and collections, compiled %s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-arrays", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each(cases)("%s", async name => {
    expect(await run(executable, name)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });
});

async function compileAndRun(files: Record<string, string>, ...prefix: string[]) {
  using dir = tempDir("threads-compiled-alone", files);
  const executable = join(String(dir), isWindows ? "program.exe" : "program");
  const built = await run(bunExe(), "compile", join(String(dir), "main.mjs"), "--outfile", executable);
  expect(built).toMatchObject({ exitCode: 0 });
  return await run(...prefix, executable);
}

// In the fixture too little is known of the lists for these callbacks to be inlined.
test.concurrent.each([
  ["reduce", "list.reduce((wrong, value, i) => wrong + (value > i + 0.5 ? 1 : 0), 0)"],
  ["some", "+list.some((value, i) => value > i + 0.5)"],
  ["map", "+(list.map(value => Math.sqrt(Math.sqrt(value * value * value * value)))[1999] > 2000)"],
])(
  "an inlined %s holds its list while another thread boxes the elements",
  async (_, countWrong) => {
    const source = `
      const halves = () => Array.from({ length: 2000 }, (_, i) => i + 0.5);
      let current = halves();
      const done = new Int32Array(1);
      const reader = new Thread(() => {
        let wrong = 0;
        while (!Atomics.load(done, 0)) {
          const list = current;
          wrong += ${countWrong};
        }
        return wrong;
      });
      for (let round = 0; round < 6000; round++) {
        const next = halves();
        current[0] = Math.sqrt(-1 - round);
        current = next;
      }
      Atomics.store(done, 0, 1);
      console.log(reader.join());`;
    expect(await compileAndRun({ "main.mjs": source })).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

// Only on Linux does a large heap ask for whole huge pages.
test.concurrent.if(isLinux)(
  "threads fill long arrays with the system's allocator",
  async () => {
    const source = `
      const fill = () => Array.from({ length: 2e6 }, (_, i) => ({ i }));
      console.log([new Thread(fill), new Thread(fill)].map(thread => thread.join().at(-1).i).join());`;
    expect(await compileAndRun({ "main.mjs": source }, "env", "Malloc=1")).toEqual({
      stdout: "1999999,1999999\n",
      stderr: "",
      exitCode: 0,
    });
  },
  120_000,
);
