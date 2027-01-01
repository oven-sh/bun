import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { badSchedules, compiled, run as runOnSchedule } from "./schedules";

const fixture = join(import.meta.dir, "compiled-repeated-reads-fixture.ts");

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.each([
  ["as analyzed", []],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("%s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-repeated-reads", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each([
    "readUnderOtherName",
    "readBehindAtomics",
    "readBehindOwnStore",
    "readInFrontOfLoop",
    "scanSeesOtherText",
    "scanSeesOtherEnd",
  ])("%s", async name => {
    expect(await run(executable, name)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });
});

// One read in the source can take several looks at its object. Which ones depends on the whole program, so each race is a program of its own.
const changesDuringRead = {
  "first stores an object in a field whose default is on the prototype": /* js */ `
    function Job() { this.id = 1; }
    Job.prototype.result = null;
    Job.prototype.finish = function () { this.result = { isDone: true }; };
    let current = new Job();
    function change() {
      const job = current;
      job.finish();
      current = new Job();
      nap();
    }
    // Under a name that the compiler does not know, it is not copied into the loop.
    globalThis.poll = () => current.result;
    const name = unknown("poll");
    function read() {
      for (let i = 0; i < 1000; i++) {
        const result = globalThis[name]();
        if (result !== null && result.isDone !== true) wrong++;
      }
    }`,
  "hides an inherited method behind a getter": /* js */ `
    const methodThatAdds = step => function () { return this.value + step; };
    class Base { value = 1; }
    class Derived extends Base { more = 1; }
    Base.prototype.method = methodThatAdds(1);
    globalThis.otherMethod = methodThatAdds(2);
    // Each call of the getter is followed by one of the function that it returns.
    const replacement = () => wrong--;
    const descriptor = { get: () => (wrong++, replacement) };
    let current = new Base(), sum = 0;
    function change() {
      const object = (current = new Derived());
      nap();
      Object.defineProperty(object, "method", descriptor);
    }
    function read() {
      for (let i = 0; i < 1000; i++) sum += current.method();
    }`,
  "adds properties to the target of a Proxy whose trap breaks an invariant": /* js */ `
    const keys = Array.from({ length: 12 }, (_, i) => "key" + i), name = unknown("fixed");
    const handler = { get: () => answer }, makeTarget = () => Object.defineProperty({ field: 1 }, name, { value: 1 });
    let answer, current = new Proxy(makeTarget(), handler);
    function change() {
      const target = makeTarget();
      current = new Proxy(target, handler);
      for (const key of keys) target[key] = 1;
    }
    // Only a read that does not throw is cached.
    function read() {
      for (answer = 1; answer <= 2; answer++) {
        if (answer === 2) nap();
        try {
          if (current.fixed !== 1) wrong++;
        } catch (error) {
          if (answer === 1 || !(error instanceof TypeError)) wrong++;
        }
      }
    }`,
};

describe.each(Object.entries(changesDuringRead))("during a read another thread %s", (_, program) => {
  const dir = tempDir("threads-compiled-repeated-reads", {
    "main.mjs": /* js */ `
      const unknown = text => (text + "?").slice(0, process.pid && -1);
      // On one core, waking up interrupts the other thread between any two instructions.
      const word = new Int32Array(new SharedArrayBuffer(4)), nap = () => Atomics.wait(word, 0, 0, 0.02);
      let wrong = 0, isOver = false;
      ${program}
      const thread = new Thread(() => { while (!isOver) change(); });
      for (const end = Date.now() + 1500; Date.now() < end; ) read();
      isOver = true;
      thread.join();
      console.log("wrong:", wrong);`,
  });
  afterAll(() => dir[Symbol.dispose]());
  const command = compiled(join(String(dir), "main.mjs"));

  test("and the read sees it before or after", async () => {
    const result = await runOnSchedule(command(), badSchedules["on one core"]);
    expect(result).toEqual({ stdout: "wrong: 0\n", stderr: "", exitCode: 0 });
  });
});
